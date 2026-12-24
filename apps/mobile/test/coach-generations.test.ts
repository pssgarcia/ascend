import type { CoachAnswer, GenerationView } from "@ascend/tutor";
import { createCoachChats, intentIsActive, type ChatMessage, type CoachChat } from "../src/core/coachChats";
import { createCoachGenerationCoordinator, createTabLock, SUBMISSION_WINDOW_MS, type Scheduler } from "../src/core/coachGenerationCoordinator";
import type { AckResult, GenerationClient, PollResult, SubmitResult } from "../src/core/coachGenerationClient";
import type { KvStore } from "../src/core/kvStore";

// The coordinator and the store with a fake clock, a fake server client and an in-memory device store: persistence order,
// recovery, polling cadence, exactly-once delivery, acknowledgement, manual retry identity and isolation.

const OWNER = "owner-1";
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};

function fakeScheduler() {
  let t = 1_700_000_000_000;
  const timers: Array<{ at: number; fn: () => void }> = [];
  const sched: Scheduler & { advance(ms: number): Promise<void>; pending(): number } = {
    now: () => t,
    after(ms, fn) {
      const timer = { at: t + ms, fn };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer) >>> 0, timers.includes(timer) ? 1 : 0);
    },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        await settle();
        const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        t = Math.max(t, next.at);
        next.fn();
      }
      t = end;
      await settle();
    },
    pending: () => timers.length,
  };
  return sched;
}

let ids = 0;
const uid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

const answer = (message: string, over: Partial<CoachAnswer["output"]> = {}): CoachAnswer => ({
  output: { message, followUp: null, analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] }, swapProposal: null, ...over },
  flags: [],
  retried: false,
  model: { provider: "p", model: "m", promptVersion: "1" },
});

interface Anchors {
  chatId: string;
  userMessageId: string;
}
function view(a: Anchors & { generationId: string; assistantMessageId?: string }, over: Partial<GenerationView> = {}): GenerationView {
  return {
    generationId: a.generationId,
    chatId: a.chatId,
    userMessageId: a.userMessageId,
    assistantMessageId: a.assistantMessageId ?? `asst-${a.generationId}`,
    swapRecommendationId: `swap-${a.generationId}`,
    status: "processing",
    attemptNo: 1,
    deadlineAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: null,
    errorCategory: null,
    delivered: false,
    deliveryExpired: false,
    result: null,
    ...over,
  };
}

/** A server client you script: queues per call kind; the last entry repeats. Every call is recorded with the clock. */
function fakeClient(now: () => number) {
  const calls: Array<{ kind: string; at: number; args: unknown }> = [];
  const queues = { create: [] as SubmitResult[], retry: [] as SubmitResult[], get: [] as PollResult[], ack: [] as AckResult[] };
  const hooks: { onAck?: () => void; onCreate?: () => void; onGet?: () => void | Promise<void> } = {};
  const take = <T>(q: T[], fallback: T): T => (q.length > 1 ? q.shift()! : (q[0] ?? fallback));
  const client: GenerationClient = {
    async create(a) {
      calls.push({ kind: "create", at: now(), args: a });
      hooks.onCreate?.();
      return take(queues.create, { kind: "transient" });
    },
    async retry(a) {
      calls.push({ kind: "retry", at: now(), args: a });
      return take(queues.retry, { kind: "transient" });
    },
    async get(id) {
      calls.push({ kind: "get", at: now(), args: id });
      await hooks.onGet?.();
      return take(queues.get, { kind: "transient" });
    },
    async ack(id, asst) {
      calls.push({ kind: "ack", at: now(), args: { id, asst } });
      hooks.onAck?.();
      return take(queues.ack, "ok");
    },
  };
  return { client, calls, queues, hooks, of: (kind: string) => calls.filter((c) => c.kind === kind) };
}

function setup(opts: { owner?: string | undefined; lock?: ReturnType<typeof createTabLock>; durable?: boolean } = {}) {
  const store = new Map<string, string>();
  const state = { failChatWrites: 0, owner: "owner" in opts ? opts.owner : OWNER };
  const kv: KvStore = {
    get: (k) => store.get(k) ?? null,
    set: (k, v) => {
      if (state.failChatWrites > 0 && k === "coach-chats.v1") {
        state.failChatWrites -= 1;
        throw new Error("storage full");
      }
      store.set(k, v);
    },
  };
  const sched = fakeScheduler();
  const chats = createCoachChats(kv, { now: sched.now });
  const server = fakeClient(sched.now);
  const materialized: string[] = [];
  const make = (extra: { owner?: () => string | undefined; lock?: ReturnType<typeof createTabLock>; durable?: boolean } = {}) =>
    createCoachGenerationCoordinator({
      chats,
      client: server.client,
      owner: extra.owner ?? (() => state.owner),
      buildContext: async () => ({ ctx: "fresh" }),
      materialize: async (a, o) => {
        materialized.push(o.recommendationId);
        return { message: a.output.message, followUp: a.output.followUp, answer: a.output.answer, recommendationIds: a.output.swapProposal ? [o.recommendationId] : [], discarded: 0 };
      },
      failureText: (f) => ("local" in f ? `local:${f.local}${f.error ? `:${f.error}` : ""}` : `failed:${f.category}`),
      scheduler: sched,
      random: () => 0.5,
      lock: extra.lock ?? opts.lock,
      durable: () => extra.durable ?? opts.durable ?? true,
    });
  // The app starts the coordinator once with the runtime (AppProvider); tests do the same.
  const coord = make();
  void coord.start();
  return { kv, store, state, sched, chats, server, materialized, make, coord };
}

const userMsg = (id: string, text = "How is my bench?"): ChatMessage => ({ id, role: "user", text, at: 1 });
async function sendNew(w: ReturnType<typeof setup>, over: { chatId?: string; msgId?: string; text?: string } = {}) {
  const chatId = over.chatId ?? uid();
  const userMessageId = over.msgId ?? uid();
  const res = await w.coord.send({ chatId, title: "Bench", userMessage: userMsg(userMessageId, over.text), history: [] });
  return { res, chatId, userMessageId };
}
const accepted = (a: Anchors, generationId: string, status: "pending" | "processing" | "completed" | "failed" = "pending"): SubmitResult => ({
  kind: "accepted",
  accepted: { generationId, chatId: a.chatId, userMessageId: a.userMessageId, status, deadlineAt: "2026-01-01T00:00:00.000Z" },
});
const intentOf = (w: ReturnType<typeof setup>, a: Anchors) => w.chats.intentsOf(a.chatId).find((g) => g.userMessageId === a.userMessageId);
const messagesOf = (w: ReturnType<typeof setup>, chatId: string) => w.chats.get(chatId)?.messages ?? [];

describe("send persists first, then goes to the network", () => {
  it("the user message and the intent (with the exact input) are saved BEFORE the first request", async () => {
    const w = setup();
    const seenAtCreate: Array<{ messages: number; intent?: string; snapshot?: unknown }> = [];
    const chatId = uid();
    const userMessageId = uid();
    w.server.queues.create = [accepted({ chatId, userMessageId }, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ chatId, userMessageId, generationId: "g1" }) }];
    w.server.hooks.onCreate = () => {
      const chat = w.chats.get(chatId)!;
      const i = chat.generations?.[0];
      seenAtCreate.push({ messages: chat.messages.length, intent: i?.status, snapshot: i?.submissionSnapshot });
    };
    const res = await w.coord.send({ chatId, title: "Bench", userMessage: userMsg(userMessageId), history: [{ role: "user", text: "earlier" }], replyContext: { question: "Q?", kind: "open" } });
    expect(res).toEqual({ ok: true });
    await settle();
    expect(seenAtCreate).toEqual([
      { messages: 1, intent: "submitting", snapshot: { request: "How is my bench?", context: { ctx: "fresh" }, history: [{ role: "user", text: "earlier" }], replyContext: { question: "Q?", kind: "open" } } },
    ]);
  });

  it("a storage failure on that write sends nothing (and creates nothing)", async () => {
    const w = setup();
    w.state.failChatWrites = 1;
    const { res, chatId } = await sendNew(w);
    expect(res).toEqual({ ok: false, reason: "storage" });
    await w.sched.advance(60_000);
    expect(w.server.calls).toHaveLength(0);
    expect(w.chats.get(chatId)).toBeUndefined();
  });

  it("signed out: refuses without writing; a second message in a chat that is still being answered is refused", async () => {
    const out = setup({ owner: undefined });
    expect((await sendNew(out)).res).toEqual({ ok: false, reason: "signed_out" });
    expect(out.chats.list()).toHaveLength(0);

    const w = setup();
    const chatId = uid();
    w.server.queues.create = [accepted({ chatId, userMessageId: "x" }, "g1")];
    await w.coord.send({ chatId, title: "t", userMessage: userMsg(uid()), history: [] });
    expect(await w.coord.send({ chatId, userMessage: userMsg(uid(), "again"), history: [] })).toEqual({ ok: false, reason: "busy" });
    expect(messagesOf(w, chatId)).toHaveLength(1);
  });

  it("a deleted conversation id cannot be re-created by a late send", async () => {
    const w = setup();
    const { chatId } = await sendNew(w);
    w.chats.remove(chatId);
    expect((await w.coord.send({ chatId, title: "again", userMessage: userMsg(uid()), history: [] }))).toEqual({ ok: false, reason: "tombstoned" });
  });
});

describe("acceptance, polling cadence and delivery", () => {
  it("saves the server id, drops the snapshot, polls at once then every 2 s (no jitter at random 0.5), delivers and only then acknowledges", async () => {
    const w = setup();
    const chatId = uid();
    const userMessageId = uid();
    const a = { chatId, userMessageId };
    w.server.queues.create = [accepted(a, "g1")];
    const processing = { kind: "view", view: view({ ...a, generationId: "g1" }) } as const;
    const done = { kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("Aqui esta") }) } as const;
    w.server.queues.get = [processing, processing, processing, processing, processing, processing, processing, done];
    let chatHadAnswerAtAck: boolean | undefined;
    w.server.hooks.onAck = () => (chatHadAnswerAtAck = messagesOf(w, chatId).some((m) => m.role === "coach" && m.text === "Aqui esta"));
    const t0 = w.sched.now();
    await w.coord.send({ chatId, title: "Bench", userMessage: userMsg(userMessageId), history: [] });
    await w.sched.advance(0);
    expect(intentOf(w, a)).toMatchObject({ generationId: "g1", status: "processing" });
    expect(intentOf(w, a)!.submissionSnapshot).toBeUndefined();
    await w.sched.advance(60_000);
    expect(w.server.of("get").map((c) => c.at - t0)).toEqual([0, 2000, 4000, 6000, 8000, 10_000, 12_000, 14_000]);
    expect(chatHadAnswerAtAck).toBe(true);
    const msgs = messagesOf(w, chatId);
    expect(msgs.map((m) => [m.role, m.text])).toEqual([["user", "How is my bench?"], ["coach", "Aqui esta"]]);
    expect(msgs[1]!.id).toBe("asst-g1");
    expect(w.server.of("ack")).toHaveLength(1);
    expect(w.server.of("ack")[0]!.args).toEqual({ id: "g1", asst: "asst-g1" });
    expect(intentOf(w, a)).toBeUndefined();
    expect(w.coord.jobCount()).toBe(0);
    expect(w.sched.pending()).toBe(0);
  });

  it("an answer that takes longer than a minute is looked for less often", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    const processing = { kind: "view", view: view({ ...a, generationId: "g1" }) } as const;
    w.server.queues.get = [...Array.from({ length: 40 }, () => processing), { kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("ok") }) }];
    const t0 = w.sched.now();
    await w.coord.send({ chatId: a.chatId, title: "Bench", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(110_000);
    const at = w.server.of("get").map((c) => c.at - t0);
    expect(at.filter((ms) => ms <= 60_000)).toHaveLength(31);
    expect(at.filter((ms) => ms > 60_000)).toEqual([65_000, 73_000, 83_000, 93_000, 103_000]);
  });

  it("transport failures of a poll back off 5,10,20,30 s and a recovered poll resets the cadence", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "transient" }, { kind: "transient" }, { kind: "transient" }, { kind: "transient" }, { kind: "transient" }, { kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("ok") }) }];
    const t0 = w.sched.now();
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(120_000);
    expect(w.server.of("get").map((c) => c.at - t0)).toEqual([0, 5000, 15_000, 35_000, 65_000, 95_000]);
  });

  it("a completed answer is delivered once even if the poll sees it again, and an existing coach answer is never overwritten", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("first") }) }];
    w.server.queues.ack = ["transient", "transient", "ok"];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(60_000);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "coach")).toHaveLength(1);
    expect(w.materialized).toEqual(["swap-g1"]);
    // Acknowledged on the third try; the answer was written once.
    expect(w.server.of("ack")).toHaveLength(3);
    expect(w.server.of("ack").map((c) => c.at - w.server.of("ack")[0]!.at)).toEqual([0, 5000, 15_000]);
    expect(intentOf(w, a)).toBeUndefined();
    // The store itself refuses to replace a delivered coach message.
    const r = w.chats.deliver(a.chatId, a.userMessageId, { id: "asst-g1", role: "coach", text: "overwritten", at: 9, failed: true });
    expect(r.ok && r.value.added).toBe(false);
    expect(messagesOf(w, a.chatId).find((m) => m.id === "asst-g1")!.text).toBe("first");
  });

  it("a local write failure at delivery means NO acknowledgement; the write is retried later and the answer arrives once", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("saved later") }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    // The delivery write (the first chat write after the answer is read) fails once.
    let armed = true;
    w.server.hooks.onGet = () => {
      if (armed) w.state.failChatWrites = 1;
      armed = false;
    };
    await w.sched.advance(0);
    expect(w.server.of("ack")).toHaveLength(0);
    expect(messagesOf(w, a.chatId).some((m) => m.role === "coach")).toBe(false);
    await w.sched.advance(30_000);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "coach")).toHaveLength(1);
    expect(w.server.of("ack")).toHaveLength(1);
    // The model is never involved: only get calls re-read the stored answer.
    expect(w.server.of("create")).toHaveLength(1);
  });

  it("an answer for another chat, message or attempt is dropped and never appended anywhere", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    const other = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...other, generationId: "g1" }, { status: "completed", result: answer("not yours") }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(30_000);
    expect(messagesOf(w, a.chatId).map((m) => m.role)).toEqual(["user"]);
    expect(w.server.of("ack")).toHaveLength(0);
    const w2 = setup();
    const b = { chatId: uid(), userMessageId: uid() };
    w2.server.queues.create = [accepted(b, "g-current")];
    w2.server.queues.get = [{ kind: "view", view: view({ ...b, generationId: "g-old-attempt" }, { status: "completed", result: answer("late attempt") }) }];
    await w2.coord.send({ chatId: b.chatId, title: "t", userMessage: userMsg(b.userMessageId), history: [] });
    await w2.sched.advance(30_000);
    expect(messagesOf(w2, b.chatId).map((m) => m.role)).toEqual(["user"]);
  });

  it("a conversation deleted while the answer was on its way is not brought back and the answer is not acknowledged as saved", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    w.server.hooks.onGet = () => gate;
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("late") }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(0);
    w.chats.remove(a.chatId);
    release();
    await w.sched.advance(30_000);
    expect(w.chats.get(a.chatId)).toBeUndefined();
    expect(w.chats.list()).toHaveLength(0);
    expect(w.server.of("ack")).toHaveLength(0);
    expect(w.chats.isTombstoned(a.chatId)).toBe(true);
  });

  it("the swap recommendation id is the server's stable one, so a redelivered answer cannot duplicate its card", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g9")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g9" }, { status: "completed", result: answer("swap", { swapProposal: { routineId: "r", rowId: "x", currentExerciseId: "a", proposedExerciseId: "b", rationale: "r", assumptions: [] } }) }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(10_000);
    expect(w.materialized).toEqual(["swap-g9"]);
    expect(messagesOf(w, a.chatId).find((m) => m.role === "coach")!.recommendationIds).toEqual(["swap-g9"]);
  });
});

describe("recovery after the app was closed", () => {
  it("a fresh coordinator (new app run) resumes polling a saved id and delivers once", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(0);
    expect(intentOf(w, a)).toMatchObject({ generationId: "g1", status: "processing" });
    w.coord.stop();
    // "Kill and reopen": a second coordinator over the same stored chats, with the model long done.
    const fresh = w.make();
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("done while closed") }) }];
    await fresh.start();
    await w.sched.advance(30_000);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "coach").map((m) => m.text)).toEqual(["done while closed"]);
    expect(w.server.of("create")).toHaveLength(1);
    expect(w.server.of("ack")).toHaveLength(1);
    fresh.stop();
  });

  it("killed BEFORE the server answered: the same persisted snapshot is sent again with the same ids, never regenerated", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [{ kind: "transient" }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [{ role: "user", text: "h" }] });
    await w.sched.advance(0);
    const firstArgs = w.server.of("create")[0]!.args;
    w.coord.stop();
    const fresh = w.make();
    w.server.queues.create = [accepted(a, "g-same")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g-same" }, { status: "completed", result: answer("ok") }) }];
    await fresh.start();
    await w.sched.advance(30_000);
    const creates = w.server.of("create");
    expect(creates.length).toBeGreaterThanOrEqual(2);
    expect(creates[creates.length - 1]!.args).toEqual(firstArgs);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "coach")).toHaveLength(1);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "user")).toHaveLength(1);
    fresh.stop();
  });

  it("killed between saving the answer and acknowledging it: only the acknowledgement is repeated", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("saved") }) }];
    w.server.queues.ack = ["transient"];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(0);
    expect(intentOf(w, a)).toMatchObject({ terminal: "delivered" });
    w.coord.stop();
    const fresh = w.make();
    w.server.queues.ack = ["ok"];
    const gets = w.server.of("get").length;
    await fresh.start();
    await w.sched.advance(30_000);
    expect(w.server.of("get")).toHaveLength(gets);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "coach")).toHaveLength(1);
    expect(intentOf(w, a)).toBeUndefined();
    fresh.stop();
  });

  it("a send the server never acknowledged is replayed 2,5,10,30,30… s for 24 hours, then shown as failed (no endless spinner)", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [{ kind: "transient" }];
    const t0 = w.sched.now();
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(100_000);
    expect(w.server.of("create").slice(0, 6).map((c) => c.at - t0)).toEqual([0, 2000, 7000, 17_000, 47_000, 77_000]);
    await w.sched.advance(SUBMISSION_WINDOW_MS);
    expect(intentOf(w, a)).toMatchObject({ terminal: "submission_expired" });
    expect(intentOf(w, a)!.submissionSnapshot).toBeUndefined();
    expect(messagesOf(w, a.chatId).find((m) => m.role === "coach")).toMatchObject({ failed: true, text: "local:submission_expired" });
    expect(w.coord.jobCount()).toBe(0);
  });

  it("a server that refuses the send for good (the daily limit) stops the replays and says so", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [{ kind: "rejected", status: 429, error: "quota_exceeded" }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(60_000);
    expect(w.server.of("create")).toHaveLength(1);
    expect(messagesOf(w, a.chatId).find((m) => m.role === "coach")).toMatchObject({ failed: true, text: "local:rejected:quota_exceeded" });
  });

  it("a plan without the coach (403 plan_required) stops the replays and says so", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [{ kind: "rejected", status: 403, error: "plan_required" }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(60_000);
    expect(w.server.of("create")).toHaveLength(1);
    expect(messagesOf(w, a.chatId).find((m) => m.role === "coach")).toMatchObject({ failed: true, text: "local:rejected:plan_required" });
  });
});

describe("provider failure and manual retry", () => {
  async function failedSend(w: ReturnType<typeof setup>) {
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1", assistantMessageId: "asst-1" }, { status: "failed", errorCategory: "provider_billing", error: { category: "provider_billing", message: "The coach is temporarily unavailable; try again later" } }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(10_000);
    return a;
  }

  it("a stored failure is shown once, stops all work, and starts NO retry by itself", async () => {
    const w = setup();
    const a = await failedSend(w);
    expect(messagesOf(w, a.chatId).map((m) => [m.role, m.text, m.failed])).toEqual([["user", "How is my bench?", undefined], ["coach", "failed:provider_billing", true]]);
    expect(intentOf(w, a)).toMatchObject({ terminal: "failed", generationId: "g1", errorCategory: "provider_billing" });
    await w.sched.advance(3_600_000);
    expect(w.server.of("create")).toHaveLength(1);
    expect(w.server.of("retry")).toHaveLength(0);
    expect(w.server.of("get")).toHaveLength(1);
    expect(w.coord.workingChatIds().has(a.chatId)).toBe(false);
  });

  it("the retry (naming the failed attempt, with fresh context) is saved BEFORE the request and replayed unchanged until answered", async () => {
    const w = setup();
    const a = await failedSend(w);
    let savedBeforeRequest: unknown;
    w.server.queues.retry = [{ kind: "transient" }, { kind: "transient" }, accepted(a, "g2")];
    const origRetry = w.server.client.retry;
    w.server.client.retry = async (x) => {
      savedBeforeRequest ??= JSON.parse(JSON.stringify(intentOf(w, a)));
      return origRetry(x);
    };
    expect(await w.coord.retry({ ...a, history: [] })).toEqual({ ok: true });
    await w.sched.advance(0);
    expect(savedBeforeRequest).toMatchObject({ status: "submitting", operation: { kind: "retry", retryOfGenerationId: "g1" }, submissionSnapshot: { request: "How is my bench?", context: { ctx: "fresh" } } });
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g2", assistantMessageId: "asst-2" }, { status: "completed", attemptNo: 2, result: answer("second try") }) }];
    await w.sched.advance(60_000);
    const retries = w.server.of("retry");
    expect(retries).toHaveLength(3);
    expect(new Set(retries.map((r) => JSON.stringify(r.args))).size).toBe(1);
    expect((retries[0]!.args as { failedGenerationId: string }).failedGenerationId).toBe("g1");
    // One user bubble; the failure was replaced in place by the new answer.
    expect(messagesOf(w, a.chatId).map((m) => [m.id.startsWith("asst") ? m.id : "user", m.role, m.text, m.failed])).toEqual([["user", "user", "How is my bench?", undefined], ["asst-2", "coach", "second try", undefined]]);
    expect(w.server.of("create")).toHaveLength(1);
    expect(intentOf(w, a)).toBeUndefined();
  });

  it("only a failed attempt can be retried, and a second tap while the retry is pending does nothing", async () => {
    const w = setup();
    const a = await failedSend(w);
    w.server.queues.retry = [{ kind: "transient" }];
    expect(await w.coord.retry({ ...a, history: [] })).toEqual({ ok: true });
    expect(await w.coord.retry({ ...a, history: [] })).toMatchObject({ ok: false });
    const working = setup();
    const b = { chatId: uid(), userMessageId: uid() };
    working.server.queues.create = [{ kind: "transient" }];
    await working.coord.send({ chatId: b.chatId, title: "t", userMessage: userMsg(b.userMessageId), history: [] });
    expect(await working.coord.retry({ ...b, history: [] })).toMatchObject({ ok: false });
    expect((await w.coord.retry({ chatId: uid(), userMessageId: uid(), history: [] })).ok).toBe(false);
  });

  it("a second failure of the retry replaces the first failure message (still one bubble) and waits for another manual retry", async () => {
    const w = setup();
    const a = await failedSend(w);
    w.server.queues.retry = [accepted(a, "g2")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g2", assistantMessageId: "asst-2" }, { status: "failed", errorCategory: "timeout", error: { category: "timeout", message: "x" } }) }];
    await w.coord.retry({ ...a, history: [] });
    await w.sched.advance(10_000);
    expect(messagesOf(w, a.chatId).map((m) => [m.id, m.role, m.text])).toEqual([[a.userMessageId, "user", "How is my bench?"], ["asst-2", "coach", "failed:timeout"]]);
    expect(intentOf(w, a)).toMatchObject({ terminal: "failed", generationId: "g2" });
  });

  it("an answer that is gone from the server (unknown id) or past its safety TTL is shown as unavailable, not as a model failure", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "not_found" }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(10_000);
    expect(messagesOf(w, a.chatId).find((m) => m.role === "coach")).toMatchObject({ failed: true, text: "local:delivery_expired" });
    const w2 = setup();
    const b = { chatId: uid(), userMessageId: uid() };
    w2.server.queues.create = [accepted(b, "g1")];
    w2.server.queues.get = [{ kind: "view", view: view({ ...b, generationId: "g1" }, { status: "completed", deliveryExpired: true, result: null }) }];
    await w2.coord.send({ chatId: b.chatId, title: "t", userMessage: userMsg(b.userMessageId), history: [] });
    await w2.sched.advance(10_000);
    expect(messagesOf(w2, b.chatId).find((m) => m.role === "coach")).toMatchObject({ failed: true, text: "local:delivery_expired" });
  });
});

describe("lifecycle: foreground, network, account and concurrency", () => {
  it("pauses in the background and offline with no request, and resumes at once", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(0);
    w.coord.setForeground(false);
    const before = w.server.calls.length;
    await w.sched.advance(120_000);
    expect(w.server.calls).toHaveLength(before);
    w.coord.setForeground(true);
    await w.sched.advance(0);
    expect(w.server.calls.length).toBeGreaterThan(before);
    w.coord.setOnline(false);
    const mid = w.server.calls.length;
    await w.sched.advance(120_000);
    expect(w.server.calls).toHaveLength(mid);
    w.coord.setOnline(true);
    await w.sched.advance(0);
    expect(w.server.calls.length).toBeGreaterThan(mid);
  });

  it("another account's sends are never processed, and signing out pauses everything", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(0);
    w.coord.stop();
    w.state.owner = "someone-else";
    const other = w.make();
    const before = w.server.calls.length;
    await other.start();
    await w.sched.advance(60_000);
    expect(w.server.calls).toHaveLength(before);
    expect(other.workingChatIds().has(a.chatId)).toBe(true); // still shown as pending, but not touched
    w.state.owner = undefined;
    await w.sched.advance(60_000);
    expect(w.server.calls).toHaveLength(before);
    other.stop();
  });

  it("never more than 3 requests in flight, one per send", async () => {
    const w = setup();
    const gates: Array<() => void> = [];
    let live = 0;
    let peak = 0;
    w.server.hooks.onGet = async () => {
      live++;
      peak = Math.max(peak, live);
      await new Promise<void>((r) => gates.push(r));
      live--;
    };
    const anchors: Anchors[] = [];
    for (let i = 0; i < 5; i++) {
      const a = { chatId: uid(), userMessageId: uid() };
      anchors.push(a);
      w.chats.append(a.chatId, [userMsg(a.userMessageId)], {
        create: { title: "t" },
        intent: { chatId: a.chatId, userMessageId: a.userMessageId, ownerScope: OWNER, status: "processing", generationId: `g${i}`, operation: { kind: "create" }, createdAt: new Date(w.sched.now()).toISOString() },
      });
    }
    w.server.queues.get = [{ kind: "view", view: view({ ...anchors[0]!, generationId: "g0" }) }];
    await w.coord.start();
    await w.sched.advance(0);
    expect(peak).toBe(3);
    expect(w.server.of("get")).toHaveLength(3);
    gates.splice(0).forEach((g) => g());
    await w.sched.advance(0);
    expect(peak).toBeLessThanOrEqual(3);
    w.coord.stop();
    gates.splice(0).forEach((g) => g());
  });

  it("two conversations run independently and each answer lands in its own chat", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    const b = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "ga")];
    await w.coord.send({ chatId: a.chatId, title: "A", userMessage: userMsg(a.userMessageId, "A?"), history: [] });
    w.server.queues.create = [accepted(b, "gb")];
    await w.coord.send({ chatId: b.chatId, title: "B", userMessage: userMsg(b.userMessageId, "B?"), history: [] });
    w.server.client.get = async (id) => ({ kind: "view", view: id === "ga" ? view({ ...a, generationId: "ga" }, { status: "completed", result: answer("answer A") }) : view({ ...b, generationId: "gb" }, { status: "completed", result: answer("answer B") }) });
    await w.sched.advance(30_000);
    expect(messagesOf(w, a.chatId).map((m) => m.text)).toEqual(["A?", "answer A"]);
    expect(messagesOf(w, b.chatId).map((m) => m.text)).toEqual(["B?", "answer B"]);
  });

  it("a second tab does not drive the sends while another holds the lease, and takes over when it goes stale", async () => {
    const shared = new Map<string, string>();
    const kv: KvStore = { get: (k) => shared.get(k) ?? null, set: (k, v) => void shared.set(k, v) };
    let now = 1_000;
    const tabA = createTabLock(kv, "A", () => now);
    const tabB = createTabLock(kv, "B", () => now);
    expect(tabA.acquire()).toBe(true);
    expect(tabB.acquire()).toBe(false);
    expect(tabA.acquire()).toBe(true);
    now += 20_000;
    expect(tabB.acquire()).toBe(true);
    expect(tabA.acquire()).toBe(false);
    tabB.release();
    expect(tabA.acquire()).toBe(true);
    const w = setup({ lock: createTabLock(kv, "C", () => now) });
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(10_000);
    expect(w.server.calls).toHaveLength(0);
  });
});

describe("the store", () => {
  const kvOf = () => {
    const m = new Map<string, string>();
    const kv: KvStore = { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
    return { kv, m };
  };

  it("reads chats written before background sends, unchanged", () => {
    const { kv } = kvOf();
    const legacy: CoachChat[] = [{ id: "c1", title: "Old", createdAt: 1, updatedAt: 5, messages: [{ id: "u", role: "user", text: "Q", at: 1 }, { id: "a", role: "coach", text: "A", at: 2, followUps: ["Q2?"] }] }];
    kv.set("coach-chats.v1", JSON.stringify(legacy));
    const chats = createCoachChats(kv);
    expect(chats.list()).toEqual(legacy);
    expect(chats.activeIntents()).toEqual([]);
    expect(chats.intentsOf("c1")).toEqual([]);
  });

  it("merges by id against the LATEST stored chat: simultaneous writers lose nothing and a duplicate id is a no-op", () => {
    const { kv } = kvOf();
    const chats = createCoachChats(kv);
    chats.append("c1", [{ id: "u1", role: "user", text: "one", at: 1 }], { create: { title: "t" } });
    // Two writers that both started from the same snapshot (the old stale-save bug): each adds its own message.
    chats.append("c1", [{ id: "x", role: "coach", text: "from A", at: 2 }]);
    chats.append("c1", [{ id: "y", role: "coach", text: "from B", at: 3 }]);
    chats.append("c1", [{ id: "x", role: "coach", text: "duplicate", at: 4 }]);
    expect(chats.get("c1")!.messages.map((m) => [m.id, m.text])).toEqual([["u1", "one"], ["x", "from A"], ["y", "from B"]]);
  });

  it("notifies subscribers only after a write that is stored and read back, and reports a failed one", () => {
    const { kv } = kvOf();
    let broken = false;
    const flaky: KvStore = { get: kv.get, set: (k, v) => (broken ? void 0 : kv.set(k, v)) }; // silently loses the write
    const chats = createCoachChats(flaky);
    const heard: number[] = [];
    chats.subscribe(() => heard.push(1));
    expect(chats.append("c1", [{ id: "u", role: "user", text: "a", at: 1 }], { create: { title: "t" } }).ok).toBe(true);
    broken = true;
    expect(chats.append("c1", [{ id: "v", role: "user", text: "b", at: 2 }])).toEqual({ ok: false, reason: "storage" });
    expect(heard).toHaveLength(1);
    expect(chats.get("c1")!.messages).toHaveLength(1);
  });

  it("a deleted conversation stays deleted: appends to it are refused, and its tombstone blocks re-creation", () => {
    const { kv } = kvOf();
    let t = 1_000;
    const chats = createCoachChats(kv, { now: () => t });
    chats.append("c1", [{ id: "u", role: "user", text: "a", at: 1 }], { create: { title: "t" } });
    chats.remove("c1");
    expect(chats.append("c1", [{ id: "late", role: "coach", text: "late", at: 2 }])).toEqual({ ok: false, reason: "missing" });
    expect(chats.append("c1", [{ id: "late", role: "coach", text: "late", at: 2 }], { create: { title: "t" } })).toEqual({ ok: false, reason: "tombstoned" });
    expect(chats.list()).toEqual([]);
    t += 31 * 24 * 3_600_000;
    expect(chats.isTombstoned("c1")).toBe(false);
  });

  it("protects chats and anchor messages of active sends from the 30-chat / 200-message limits, and refuses new work when every slot is protected", () => {
    const { kv } = kvOf();
    let t = 1;
    const chats = createCoachChats(kv, { now: () => t++ });
    const active = (c: string, m: string) => ({ chatId: c, userMessageId: m, ownerScope: OWNER, status: "processing" as const, generationId: `g-${c}`, operation: { kind: "create" as const }, createdAt: "2026-01-01T00:00:00.000Z" });
    chats.append("old", [{ id: "anchor", role: "user", text: "q", at: 1 }], { create: { title: "old" }, intent: active("old", "anchor") });
    for (let i = 0; i < 35; i++) chats.append(`n${i}`, [{ id: `m${i}`, role: "user", text: "q", at: 1 }], { create: { title: `n${i}` } });
    expect(chats.get("old")).toBeDefined();
    expect(chats.list()).toHaveLength(31);
    // 250 messages after the anchor: the anchor survives the 200-message cut.
    chats.append("old", Array.from({ length: 250 }, (_, i) => ({ id: `fill${i}`, role: "coach" as const, text: "x", at: 2 })));
    const old = chats.get("old")!;
    expect(old.messages.length).toBe(201);
    expect(old.messages[0]!.id).toBe("anchor");
    // All slots held by active sends: a new conversation is refused, not silently dropped.
    const full = createCoachChats(kvOf().kv, { now: () => t++ });
    for (let i = 0; i < 30; i++) full.append(`p${i}`, [{ id: `a${i}`, role: "user", text: "q", at: 1 }], { create: { title: "p" }, intent: active(`p${i}`, `a${i}`) });
    expect(full.hasRoom()).toBe(false);
    expect(full.append("extra", [{ id: "z", role: "user", text: "q", at: 1 }], { create: { title: "e" } })).toEqual({ ok: false, reason: "capacity" });
    expect(full.list()).toHaveLength(30);
  });

  it("a finished send whose question was removed leaves no orphan intent behind", () => {
    const { kv } = kvOf();
    const chats = createCoachChats(kv);
    const done = { chatId: "c", userMessageId: "q1", ownerScope: OWNER, status: "failed" as const, operation: { kind: "create" as const }, createdAt: "x", terminal: "failed" as const };
    chats.append("c", [{ id: "q1", role: "user", text: "q", at: 1 }], { create: { title: "t" }, intent: done });
    expect(intentIsActive(done)).toBe(false);
    chats.save({ ...chats.get("c")!, messages: [] });
    expect(chats.intentsOf("c")).toEqual([]);
  });
});

describe("ACK only after truly durable local storage", () => {
  it("an ephemeral (memory-only) chat store refuses background sends: no request is made", async () => {
    const w = setup({ durable: false });
    const { res } = await sendNew(w);
    expect(res).toEqual({ ok: false, reason: "ephemeral" });
    await w.sched.advance(60_000);
    expect(w.server.calls).toHaveLength(0);
  });

  it("a completed answer found while the store is ephemeral is NEVER acknowledged (the server keeps it)", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(0);
    w.coord.stop();
    // The app restarts in a fallback mode whose storage does not survive a restart.
    const volatile = w.make({ durable: false });
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("only in memory") }) }];
    await volatile.start();
    await w.sched.advance(60_000);
    expect(w.server.of("ack")).toHaveLength(0);
    volatile.stop();
  });
});

describe("recovery when the account becomes available again", () => {
  it("an intent saved while signed out is picked up after sign-in with NO new chat write and no restart", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(0);
    w.coord.stop();
    // New app run while signed out: the intent exists, but there is no owner to hydrate it for.
    w.state.owner = undefined;
    const fresh = w.make();
    await fresh.start();
    await w.sched.advance(60_000);
    expect(fresh.jobCount()).toBe(0);
    const getsBefore = w.server.of("get").length;
    // The user signs in: nothing else is written to the chat.
    w.state.owner = OWNER;
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("recovered after sign-in") }) }];
    await w.sched.advance(30_000);
    expect(w.server.of("get").length).toBeGreaterThan(getsBefore);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "coach").map((m) => m.text)).toEqual(["recovered after sign-in"]);
    expect(w.server.of("ack")).toHaveLength(1);
    fresh.stop();
  });

  it("switching accounts and back brings the first account's send back without a restart", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    await w.sched.advance(10_000);
    w.state.owner = "someone-else"; // another account signs in: the first account's job is dropped
    await w.sched.advance(30_000);
    expect(w.coord.jobCount()).toBe(0);
    w.state.owner = OWNER;
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "completed", result: answer("back again") }) }];
    await w.sched.advance(30_000);
    expect(messagesOf(w, a.chatId).filter((m) => m.role === "coach").map((m) => m.text)).toEqual(["back again"]);
    w.coord.stop();
  });
});

describe("a local write that is refused is not forgotten", () => {
  it("a server failure whose bubble could not be stored is shown by the next poll", async () => {
    const w = setup();
    const a = { chatId: uid(), userMessageId: uid() };
    w.server.queues.create = [accepted(a, "g1")];
    w.server.queues.get = [{ kind: "view", view: view({ ...a, generationId: "g1" }, { status: "failed", errorCategory: "timeout" }) }];
    await w.coord.send({ chatId: a.chatId, title: "t", userMessage: userMsg(a.userMessageId), history: [] });
    w.state.failChatWrites = 1; // the first write after the send (the accepted id or the failure bubble) is refused once
    await w.sched.advance(120_000);
    expect(intentOf(w, a)).toMatchObject({ terminal: "failed", errorCategory: "timeout" });
    expect(messagesOf(w, a.chatId).filter((m) => m.failed)).toHaveLength(1);
  });
});
