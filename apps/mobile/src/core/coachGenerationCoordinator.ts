import type { CoachAnswer, GenerationErrorCategory, GenerationView } from "@ascend/tutor";
import type { ChatMessage, CoachChats, LocalGenerationIntent, SubmissionSnapshot } from "./coachChats";
import { intentIsActive, intentIsWorking } from "./coachChats";
import type { GenerationClient, SubmitResult } from "./coachGenerationClient";
import type { KvStore } from "./kvStore";

// The app-lifetime owner of background coach sends (docs/superpowers/specs/2026-11-08-coach-background-generation-design.md).
// It is NOT a screen effect: it starts with the signed-in runtime, scans every conversation, and keeps each send moving no matter
// which screen is open or whether one is: persisted intent first, then submit (replaying the SAME persisted send until the server
// answers), poll with backoff, deliver the answer into its chat exactly once, and only then acknowledge it to the server.
//
// What it never does: call the model itself, invent a retry from a server failure (a manual retry is a persisted user action),
// acknowledge an answer before it is durably in the chat, or put an answer into a conversation it does not belong to.

export interface Scheduler {
  now(): number;
  /** Runs `run` once after `ms`; returns the cancel function. */
  after(ms: number, run: () => void): () => void;
}
export const realScheduler: Scheduler = {
  now: () => Date.now(),
  after: (ms, run) => {
    const h = setTimeout(run, ms);
    return () => clearTimeout(h);
  },
};

/** Poll again after these delays (then the last repeats); a first poll is immediate. ±20% jitter. */
export const POLL_STEPS_MS = [2_000, 3_000, 5_000, 8_000, 10_000] as const;
/** After a transport failure of a poll or an acknowledgement. */
export const TRANSPORT_STEPS_MS = [5_000, 10_000, 20_000, 30_000] as const;
/** Replaying a send whose answer never arrived (same persisted input, same server key). */
export const SUBMIT_STEPS_MS = [2_000, 5_000, 10_000, 30_000] as const;
/** A send the server never acknowledged for this long stops being replayed and is shown as failed. */
export const SUBMISSION_WINDOW_MS = 24 * 3_600_000;
export const MAX_CONCURRENT = 3;
const MAX_INVALID = 5;
/** How often saved sends nobody is working on (another account's, or a signed-out device's) are looked at again. */
const DORMANT_RECHECK_MS = 10_000;

const jitter = (ms: number, random: () => number) => Math.round(ms * (1 + (random() * 0.4 - 0.2)));

export type LocalFailure = "submission_expired" | "delivery_expired" | "rejected";

export interface CoordinatorDeps {
  chats: CoachChats;
  client: GenerationClient;
  /** The signed-in account's id, or undefined when signed out (the coordinator then pauses; nothing leaks across accounts). */
  owner: () => Promise<string | undefined> | string | undefined;
  /** The training context a send is made from (read at send time and kept in the persisted snapshot). */
  buildContext: () => Promise<unknown>;
  /** Turns a stored answer into what the chat shows, with a stable recommendation id (idempotent). */
  materialize: (answer: CoachAnswer, options: { recommendationId: string }) => Promise<{ message: string; followUp: ChatMessage["followUp"]; analysis: ChatMessage["analysis"]; recommendationIds: string[]; discarded: number }>;
  /** The text of a failed answer in the chat: a stored category with the server's safe message, or a local end. */
  failureText: (f: { category: GenerationErrorCategory; message?: string } | { local: LocalFailure; error?: string }) => string;
  /** Whether the chat store survives an app restart. When it does not, nothing is sent in the background and nothing is acknowledged (the server keeps the answer). */
  durable: () => boolean;
  scheduler?: Scheduler;
  random?: () => number;
  /** Web only: at most one tab drives the sends (a lease in storage); other tabs just show what is saved. */
  lock?: TabLock;
  /** A hook for tests and diagnostics: every state change worth seeing. */
  onEvent?: (e: { type: string; chatId: string; userMessageId: string; detail?: string }) => void;
}

export interface TabLock {
  /** True when this tab holds (or just took) the lease. */
  acquire(): boolean;
  release(): void;
}

/** A lease in key-value storage: a heartbeat in the value, taken over when it is older than `staleMs`. Not a mutex across processes, which localStorage cannot offer; it narrows the race to "two tabs take it in the same instant", and the idempotent server key makes that harmless. */
export function createTabLock(kv: KvStore, id: string, now: () => number = Date.now, staleMs = 15_000): TabLock {
  const KEY = "coach-coordinator.lock";
  return {
    acquire() {
      try {
        const cur = JSON.parse(kv.get(KEY) ?? "null") as { id?: string; at?: number } | null;
        if (cur && cur.id !== id && typeof cur.at === "number" && now() - cur.at < staleMs) return false;
        kv.set(KEY, JSON.stringify({ id, at: now() }));
        return (JSON.parse(kv.get(KEY) ?? "null") as { id?: string } | null)?.id === id;
      } catch {
        return true; // storage trouble must not stop the only tab there is
      }
    },
    release() {
      try {
        const cur = JSON.parse(kv.get(KEY) ?? "null") as { id?: string } | null;
        if (cur?.id === id) kv.set(KEY, "null");
      } catch {
        // nothing to release
      }
    },
  };
}

interface Job {
  key: string;
  chatId: string;
  userMessageId: string;
  /** When the next step may run (scheduler time). */
  nextAt: number;
  pollStep: number;
  failStep: number;
  submitStep: number;
  invalid: number;
  busy: boolean;
}

export type SendInput = {
  /** The conversation (an existing one, or the id of a new one together with `title`). */
  chatId: string;
  title?: string;
  /** The user's message, with its stable id. Written to the chat by the same write as the intent. */
  userMessage: ChatMessage;
  history: SubmissionSnapshot["history"];
  replyContext?: SubmissionSnapshot["replyContext"];
};
export type SendResult = { ok: true } | { ok: false; reason: "signed_out" | "busy" | "storage" | "capacity" | "tombstoned" | "missing" | "context" | "ephemeral" };

export type RetryInput = { chatId: string; userMessageId: string; history: SubmissionSnapshot["history"]; replyContext?: SubmissionSnapshot["replyContext"] };
export type RetryResult = { ok: true } | { ok: false; reason: "signed_out" | "busy" | "not_failed" | "storage" | "missing" | "context" | "ephemeral" };

export function createCoachGenerationCoordinator(deps: CoordinatorDeps) {
  const scheduler = deps.scheduler ?? realScheduler;
  const random = deps.random ?? Math.random;
  const { chats, client } = deps;
  const jobs = new Map<string, Job>();
  let running = false;
  let foreground = true;
  let online = true;
  let inFlight = 0;
  let cancelTimer: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  let ticking = false;
  let again = false;
  const deliveryListeners = new Set<() => void>();
  const keyOf = (chatId: string, userMessageId: string) => `${chatId}:${userMessageId}`;
  const emit = (type: string, i: { chatId: string; userMessageId: string }, detail?: string) => deps.onEvent?.({ type, chatId: i.chatId, userMessageId: i.userMessageId, detail });
  const iso = () => new Date(scheduler.now()).toISOString();
  const ownerNow = async () => {
    try {
      return await deps.owner();
    } catch {
      return undefined;
    }
  };
  const find = (chatId: string, userMessageId: string) => chats.intentsOf(chatId).find((g) => g.userMessageId === userMessageId);
  const stepOf = (list: readonly number[], n: number) => list[Math.min(n, list.length - 1)]!;

  function ensureJob(i: LocalGenerationIntent, soon = true): Job {
    const key = keyOf(i.chatId, i.userMessageId);
    let job = jobs.get(key);
    if (!job) {
      job = { key, chatId: i.chatId, userMessageId: i.userMessageId, nextAt: scheduler.now(), pollStep: 0, failStep: 0, submitStep: 0, invalid: 0, busy: false };
      jobs.set(key, job);
    } else if (soon) job.nextAt = Math.min(job.nextAt, scheduler.now());
    return job;
  }

  /** The state of every active send of this account becomes a job; sends of other accounts are ignored. */
  function adopt(owner: string): void {
    for (const i of chats.activeIntents()) if (i.ownerScope === owner) ensureJob(i, false);
  }
  async function hydrateAll(): Promise<void> {
    const owner = await ownerNow();
    if (owner) adopt(owner);
    void tick();
  }

  async function tick(): Promise<void> {
    if (ticking) {
      again = true;
      return;
    }
    ticking = true;
    try {
      do {
        again = false;
        cancelTimer?.();
        cancelTimer = undefined;
        if (!running || !foreground || !online) continue;
        // Not this tab's turn, or nobody signed in: look again later instead of spinning.
        if (deps.lock && !deps.lock.acquire()) {
          if (jobs.size > 0) cancelTimer = scheduler.after(5_000, () => void tick());
          continue;
        }
        const owner = await ownerNow();
        if (!owner) {
          // Signed out: saved sends of an account that may come back keep waiting, and are looked at again below.
          if (jobs.size > 0 || chats.activeIntents().length > 0) cancelTimer = scheduler.after(10_000, () => void tick());
          continue;
        }
        // Every look with a known account adopts its saved sends: sign-in, an account switch and a resume need no chat write.
        adopt(owner);
        const now = scheduler.now();
        const due = [...jobs.values()].filter((j) => !j.busy && j.nextAt <= now).sort((a, b) => a.nextAt - b.nextAt);
        for (const job of due) {
          if (inFlight >= MAX_CONCURRENT) break;
          void run(job, owner);
        }
        // Only FUTURE work needs a timer; a job that is due but waiting for a free slot starts when a running one ends.
        const waits = [...jobs.values()].filter((j) => !j.busy && j.nextAt > scheduler.now()).map((j) => j.nextAt);
        // A saved send of another account, or one that no job covers yet, is looked at again later: that account may return.
        const dormant = chats.activeIntents().some((i) => !jobs.has(keyOf(i.chatId, i.userMessageId)));
        if ((waits.length > 0 || dormant) && running) {
          const wake = waits.length > 0 ? Math.max(0, Math.min(...waits) - scheduler.now()) : DORMANT_RECHECK_MS;
          cancelTimer = scheduler.after(dormant ? Math.min(wake, DORMANT_RECHECK_MS) : wake, () => void tick());
        }
      } while (again);
    } finally {
      ticking = false;
    }
  }

  async function run(job: Job, owner: string): Promise<void> {
    job.busy = true;
    inFlight += 1;
    try {
      const intent = find(job.chatId, job.userMessageId);
      if (!intent || !intentIsActive(intent) || intent.ownerScope !== owner) {
        jobs.delete(job.key);
        return;
      }
      const next = await step(job, intent);
      if (next === "done") jobs.delete(job.key);
      else job.nextAt = scheduler.now() + next;
    } catch {
      // A step that throws unexpectedly is retried like a transport failure; it never ends the send.
      job.nextAt = scheduler.now() + stepOf(TRANSPORT_STEPS_MS, job.failStep++);
    } finally {
      job.busy = false;
      inFlight -= 1;
      void tick();
    }
  }

  /** Runs the one step the intent's state calls for. Returns the delay until the next step, or "done". */
  async function step(job: Job, intent: LocalGenerationIntent): Promise<number | "done"> {
    if (intent.terminal === "delivered") return ackStep(job, intent);
    if (!intent.generationId) return submitStep(job, intent);
    return pollStep(job, intent);
  }

  const transportDelay = (job: Job) => jitter(stepOf(TRANSPORT_STEPS_MS, job.failStep++), random);

  // ---- submit -------------------------------------------------------------------------------------------------------

  async function submitStep(job: Job, intent: LocalGenerationIntent): Promise<number | "done"> {
    if (scheduler.now() - Date.parse(intent.createdAt) > SUBMISSION_WINDOW_MS) {
      return endLocally(intent, "submission_expired") ? "done" : transportDelay(job);
    }
    const snapshot = intent.submissionSnapshot;
    if (!snapshot) {
      // Nothing to replay and no server id: cannot continue. Say so instead of spinning forever.
      return endLocally(intent, "submission_expired") ? "done" : transportDelay(job);
    }
    const result: SubmitResult =
      intent.operation.kind === "retry"
        ? await client.retry({ failedGenerationId: intent.operation.retryOfGenerationId, chatId: intent.chatId, userMessageId: intent.userMessageId, snapshot })
        : await client.create({ chatId: intent.chatId, userMessageId: intent.userMessageId, snapshot });
    switch (result.kind) {
      case "accepted": {
        const saved = chats.updateIntent(intent.chatId, intent.userMessageId, (g) => ({ ...g, generationId: result.accepted.generationId, status: result.accepted.status, submissionSnapshot: undefined }));
        job.submitStep = 0;
        job.failStep = 0;
        if (!saved.ok) {
          // The server owns it but the id could not be saved: the SAME send is replayed and returns the same id.
          if (saved.reason === "missing") return "done";
          return jitter(stepOf(SUBMIT_STEPS_MS, job.submitStep++), random);
        }
        emit("accepted", intent, result.accepted.generationId);
        job.pollStep = 0;
        return 0; // poll at once: a replayed send may already be finished
      }
      case "rejected":
        return endLocally(intent, "rejected", result.error) ? "done" : transportDelay(job);
      case "auth":
        emit("needs_auth", intent);
        return jitter(30_000, random);
      case "busy":
      case "transient":
        return jitter(stepOf(SUBMIT_STEPS_MS, job.submitStep++), random);
    }
  }

  // ---- poll ---------------------------------------------------------------------------------------------------------

  async function pollStep(job: Job, intent: LocalGenerationIntent): Promise<number | "done"> {
    const res = await client.get(intent.generationId!);
    switch (res.kind) {
      case "auth":
        emit("needs_auth", intent);
        return jitter(30_000, random);
      case "transient":
        return transportDelay(job);
      case "invalid":
        job.invalid += 1;
        if (job.invalid >= MAX_INVALID) {
          return failLocally(intent, { category: "api" }) ? "done" : transportDelay(job);
        }
        return transportDelay(job);
      case "not_found":
        // The server no longer knows the id (older than its retention, or not ours): the answer cannot be recovered.
        return endLocally(intent, "delivery_expired") ? "done" : transportDelay(job);
      case "view":
        job.failStep = 0;
        job.invalid = 0;
        return onView(job, intent, res.view);
    }
  }

  async function onView(job: Job, intent: LocalGenerationIntent, view: GenerationView): Promise<number | "done"> {
    // An answer is only ever used for the exact send and attempt it was made for.
    if (view.chatId !== intent.chatId || view.userMessageId !== intent.userMessageId || view.generationId !== intent.generationId) {
      emit("mismatch", intent);
      chats.dropIntent(intent.chatId, intent.userMessageId);
      return "done";
    }
    if (view.status === "pending" || view.status === "processing") {
      if (view.status !== intent.status || view.assistantMessageId !== intent.assistantMessageId) {
        chats.updateIntent(intent.chatId, intent.userMessageId, (g) => ({ ...g, status: view.status, assistantMessageId: view.assistantMessageId, swapRecommendationId: view.swapRecommendationId }));
      }
      return jitter(stepOf(POLL_STEPS_MS, job.pollStep++), random);
    }
    if (view.status === "failed") {
      return failLocally(intent, { category: view.errorCategory ?? "api", message: view.error?.message, assistantMessageId: view.assistantMessageId }) ? "done" : transportDelay(job);
    }
    // completed
    if (view.result) return deliver(job, intent, view, view.result);
    // No stored answer: acknowledged earlier (maybe we saved it and the ack answer was lost) or past the safety TTL.
    const chat = chats.get(intent.chatId);
    if (view.delivered && chat?.messages.some((m) => m.id === view.assistantMessageId && !m.failed)) {
      chats.dropIntent(intent.chatId, intent.userMessageId);
      return "done";
    }
    return endLocally(intent, "delivery_expired") ? "done" : transportDelay(job);
  }

  // ---- deliver and acknowledge ----------------------------------------------------------------------------------------

  async function deliver(job: Job, intent: LocalGenerationIntent, view: GenerationView, answer: CoachAnswer): Promise<number | "done"> {
    if (!chats.get(intent.chatId) || chats.isTombstoned(intent.chatId)) {
      // The conversation was deleted while the answer was on its way: never bring it back, and do not claim it was saved.
      emit("chat_gone", intent);
      chats.dropIntent(intent.chatId, intent.userMessageId);
      return "done";
    }
    const reply = await deps.materialize(answer, { recommendationId: view.swapRecommendationId });
    const message: ChatMessage = {
      id: view.assistantMessageId,
      role: "coach",
      text: reply.message,
      at: scheduler.now(),
      recommendationIds: reply.recommendationIds,
      followUp: reply.followUp,
      analysis: reply.analysis,
      discarded: reply.discarded,
    };
    const saved = chats.deliver(intent.chatId, intent.userMessageId, message, {
      replaceId: intent.failedMessageId,
      intent: (g) => g && { ...g, status: "completed", terminal: "delivered", assistantMessageId: view.assistantMessageId, swapRecommendationId: view.swapRecommendationId, failedMessageId: undefined, errorCategory: undefined },
    });
    if (!saved.ok) {
      if (saved.reason === "storage") return transportDelay(job); // no ack: the local write is retried, never the model
      emit("chat_gone", intent);
      chats.dropIntent(intent.chatId, intent.userMessageId);
      return "done";
    }
    emit("delivered", intent, view.generationId);
    // Screens that list suggestions reload: the answer may carry a new swap card.
    for (const l of [...deliveryListeners]) {
      try {
        l();
      } catch {
        // a broken listener never blocks the acknowledgement
      }
    }
    return ackStep(job, { ...intent, terminal: "delivered", assistantMessageId: view.assistantMessageId });
  }

  async function ackStep(job: Job, intent: LocalGenerationIntent): Promise<number | "done"> {
    if (!intent.generationId || !intent.assistantMessageId) {
      chats.dropIntent(intent.chatId, intent.userMessageId);
      return "done";
    }
    // The server deletes the stored answer on acknowledgement: never when the local copy would not survive a restart.
    if (!deps.durable()) {
      // Nothing durable to protect and nothing to recover later: the local intent ends, the server keeps its copy until its TTL.
      chats.dropIntent(intent.chatId, intent.userMessageId);
      emit("ack_skipped_ephemeral", intent);
      return "done";
    }
    const out = await client.ack(intent.generationId, intent.assistantMessageId);
    if (out === "ok" || out === "not_found") {
      // The answer is safe in the chat; the send is finished (a missing id on the server needs nothing more from us).
      chats.dropIntent(intent.chatId, intent.userMessageId);
      emit("acknowledged", intent, out);
      return "done";
    }
    if (out === "auth") return jitter(30_000, random);
    return transportDelay(job);
  }

  // ---- ends that are shown in the chat ------------------------------------------------------------------------------

  const failureId = (userMessageId: string) => `local-failure-${userMessageId}`;

  /** The server failed this attempt: show it, keep the intent so the user can retry exactly this attempt. */
  function failLocally(intent: LocalGenerationIntent, f: { category: GenerationErrorCategory; message?: string; assistantMessageId?: string }): boolean {
    const id = f.assistantMessageId ?? failureId(intent.userMessageId);
    const message: ChatMessage = { id, role: "coach", text: deps.failureText({ category: f.category, message: f.message }), at: scheduler.now(), failed: true };
    const saved = chats.deliver(intent.chatId, intent.userMessageId, message, {
      replaceId: intent.failedMessageId,
      intent: (g) => g && { ...g, status: "failed", terminal: "failed", errorCategory: f.category, failedMessageId: id, submissionSnapshot: undefined },
    });
    // A storage refusal leaves the intent active: the next step shows the failure again instead of leaving it dormant.
    if (!saved.ok && saved.reason === "storage") return false;
    emit("failed", intent, f.category);
    return true;
  }

  /** An end that was decided here (not the server's failure): shown as a failure, resent as a fresh question. */
  function endLocally(intent: LocalGenerationIntent, local: LocalFailure, error?: string): boolean {
    const id = failureId(intent.userMessageId);
    const message: ChatMessage = { id, role: "coach", text: deps.failureText({ local, error }), at: scheduler.now(), failed: true };
    const saved = chats.deliver(intent.chatId, intent.userMessageId, message, {
      replaceId: intent.failedMessageId,
      intent: (g) => g && { ...g, terminal: local, failedMessageId: id, submissionSnapshot: undefined },
    });
    if (!saved.ok && saved.reason === "storage") return false;
    if (!saved.ok) chats.dropIntent(intent.chatId, intent.userMessageId);
    emit(local, intent, error);
    return true;
  }

  // ---- public ---------------------------------------------------------------------------------------------------------

  return {
    /** Starts once at runtime start (not per screen): hydrates every conversation's sends and begins working. */
    async start(): Promise<void> {
      if (running) return;
      running = true;
      unsubscribe = chats.subscribe(() => void hydrateAll());
      await hydrateAll();
    },
    stop(): void {
      running = false;
      cancelTimer?.();
      cancelTimer = undefined;
      unsubscribe?.();
      unsubscribe = undefined;
      deps.lock?.release();
    },
    hydrateAll,

    /** App moved to the background or came back; coming back polls everything at once. */
    setForeground(on: boolean): void {
      foreground = on;
      if (on) this.kick();
      else {
        cancelTimer?.();
        cancelTimer = undefined;
      }
    },
    /** Network lost or restored; restoring polls everything at once. */
    setOnline(on: boolean): void {
      online = on;
      if (on) this.kick();
    },
    /** Polls now: the app resumed, the network is back, or a pending conversation was opened. */
    kick(chatId?: string): void {
      for (const job of jobs.values()) {
        if (chatId && job.chatId !== chatId) continue;
        job.nextAt = scheduler.now();
        job.pollStep = 0;
        job.failStep = 0;
        job.submitStep = 0;
      }
      void hydrateAll();
    },

    /**
     * Sends the user's message: ONE write puts the message and the persisted intent (with the exact input) into its
     * conversation; only then does anything go to the network. A storage failure sends nothing.
     */
    async send(input: SendInput): Promise<SendResult> {
      if (!deps.durable()) return { ok: false, reason: "ephemeral" };
      const owner = await ownerNow();
      if (!owner) return { ok: false, reason: "signed_out" };
      if (chats.intentsOf(input.chatId).some(intentIsWorking)) return { ok: false, reason: "busy" };
      let context: unknown;
      try {
        context = await deps.buildContext();
      } catch {
        return { ok: false, reason: "context" };
      }
      const intent: LocalGenerationIntent = {
        chatId: input.chatId,
        userMessageId: input.userMessage.id,
        ownerScope: owner,
        status: "submitting",
        operation: { kind: "create" },
        createdAt: iso(),
        submissionSnapshot: { request: input.userMessage.text, context, history: input.history, ...(input.replyContext ? { replyContext: input.replyContext } : {}) },
      };
      const saved = chats.append(input.chatId, [input.userMessage], { ...(input.title ? { create: { title: input.title } } : {}), intent });
      if (!saved.ok) return { ok: false, reason: saved.reason };
      emit("persisted", intent);
      ensureJob(intent);
      void tick();
      return { ok: true };
    },

    /**
     * The user asks to retry a failed answer: the retry (naming exactly the failed attempt, with fresh context) is persisted
     * BEFORE the request and replayed unchanged if the answer is lost. The same user message stays; no second bubble.
     */
    async retry(input: RetryInput): Promise<RetryResult> {
      if (!deps.durable()) return { ok: false, reason: "ephemeral" };
      const owner = await ownerNow();
      if (!owner) return { ok: false, reason: "signed_out" };
      const current = find(input.chatId, input.userMessageId);
      if (!current) return { ok: false, reason: "missing" };
      if (current.terminal !== "failed" || !current.generationId) return { ok: false, reason: intentIsWorking(current) ? "busy" : "not_failed" };
      const question = chats.get(input.chatId)?.messages.find((m) => m.id === input.userMessageId);
      if (!question) return { ok: false, reason: "missing" };
      let context: unknown;
      try {
        context = await deps.buildContext();
      } catch {
        return { ok: false, reason: "context" };
      }
      const failedId = current.generationId;
      const saved = chats.updateIntent(input.chatId, input.userMessageId, (g) =>
        // Re-checked on the latest copy: only a failed attempt can be retried, and only once for this failure.
        g.terminal === "failed" && g.generationId === failedId
          ? { ...g, ownerScope: owner, status: "submitting", terminal: undefined, generationId: undefined, operation: { kind: "retry", retryOfGenerationId: failedId }, createdAt: iso(), errorCategory: undefined, submissionSnapshot: { request: question.text, context, history: input.history, ...(input.replyContext ? { replyContext: input.replyContext } : {}) } }
          : g,
      );
      if (!saved.ok) return { ok: false, reason: saved.reason === "storage" ? "storage" : "missing" };
      if (saved.value.operation.kind !== "retry" || saved.value.generationId !== undefined || saved.value.terminal !== undefined) return { ok: false, reason: "busy" };
      emit("retry_persisted", saved.value, failedId);
      ensureJob(saved.value);
      void tick();
      return { ok: true };
    },

    /** Called after an answer was saved into its chat. Returns the unsubscribe. */
    subscribeDeliveries(listener: () => void): () => void {
      deliveryListeners.add(listener);
      return () => void deliveryListeners.delete(listener);
    },

    /** Conversations that have an answer on its way (for the typing indicator). */
    workingChatIds(): ReadonlySet<string> {
      return new Set(chats.activeIntents().filter(intentIsWorking).map((g) => g.chatId));
    },
    /** Whether background sends are allowed at all (the chat store survives a restart). */
    durable: (): boolean => deps.durable(),
    /** For tests and diagnostics. */
    jobCount: () => jobs.size,
    inFlightCount: () => inFlight,
  };
}

export type CoachGenerationCoordinator = ReturnType<typeof createCoachGenerationCoordinator>;
