import { createHash } from "node:crypto";
import { runCoach, type CoachRun } from "./ask";
import { CoachAnswerSchema, type TrainingContext } from "./contracts";
import { GatewayError, type CoachQuestion } from "./gateway";
import {
  GENERATION_SCHEMA_VERSION,
  GenerationAckSchema,
  GenerationEnvelopeSchema,
  GenerationViewSchema,
  isTerminalStatus,
  isUuid,
  type GenerationAccepted,
  type GenerationErrorCategory,
  type GenerationView,
} from "./generationProtocol";
import type { ModelGateway } from "./model";
import { exceptionClassOf, traceStage, type CoachErrorCategory, type CoachObserver, type CoachStage, type ExceptionClass } from "./observability";
import { PROMPT_VERSION } from "./prompt";
import {
  GENERIC_FAILURE,
  PLAN_REQUIRED_MESSAGE,
  PUBLIC_ERRORS,
  QUOTA_EXCEEDED_MESSAGE,
  TUTOR_FUNCTION_BUDGET_MS,
  bearerToken,
  createGateway,
  dailyCap,
  invocationDeadlineMs,
  supabaseUser,
  validateTutorInput,
  type CoachCallRecord,
  type CoachQuota,
  type TutorEnv,
  type UserCheck,
} from "./server";

// Server-only. The mailbox executor (D121 in docs/DECISIONS.md): validate and
// authenticate, accept atomically (one quota ticket, one idempotency key), answer 202, and let the ACCEPTING invocation keep
// running the model through an already-invoked promise the host registers with waitUntil BEFORE it sends the 202. The model
// call never sees the client's AbortSignal: its only clock is this invocation's own deadline. GET, ACK and replayed POSTs
// never run a model; a crashed worker leaves a lease that turns the row into a recoverable failure.

/** Everything the lifecycle needs from storage. Implemented over service-role RPCs (apps/api) and by a fake in tests. */
export interface GenerationRepository {
  accept(a: {
    userId: string;
    chatId: string;
    userMessageId: string;
    fingerprint: string;
    requestId: string;
    generationId: string;
    assistantMessageId: string;
    swapRecommendationId: string;
    requestedModel: string;
    promptVersion: string;
    schemaVersion: string;
    deadlineAt: string;
    /** Emergency cap below the plan's daily limit (COACH_DAILY_LIMIT); null: the plan's limit. */
    dailyLimit: number | null;
  }): Promise<
    | { outcome: "created"; generation: GenerationView; quota: CoachQuota }
    | { outcome: "existing"; generation: GenerationView }
    | { outcome: "plan_required" | "over_quota"; quota: CoachQuota }
    | { outcome: "fingerprint_conflict" | "active_conflict" }
  >;
  claim(generationId: string, userId: string, claimToken: string): Promise<boolean>;
  finish(a: { generationId: string; userId: string; claimToken: string; result: unknown | null; errorCategory: GenerationErrorCategory | null; returnedModel?: string; metrics: CoachCallRecord }): Promise<"committed" | "ignored">;
  retry(a: {
    failedGenerationId: string;
    userId: string;
    fingerprint: string;
    generationId: string;
    assistantMessageId: string;
    swapRecommendationId: string;
    requestedModel: string;
    promptVersion: string;
    schemaVersion: string;
    deadlineAt: string;
    dailyLimit: number | null;
  }): Promise<
    | { outcome: "created"; generation: GenerationView; quota: CoachQuota }
    | { outcome: "existing" | "stale" | "not_failed"; generation: GenerationView }
    | { outcome: "plan_required" | "over_quota"; quota: CoachQuota }
    | { outcome: "not_found" | "active_conflict" }
  >;
  get(generationId: string, userId: string): Promise<GenerationView | null>;
  ack(generationId: string, userId: string, assistantMessageId: string): Promise<"ok" | "not_found">;
}

export type GenerationRoute = { kind: "create" } | { kind: "get"; id: string } | { kind: "ack"; id: string } | { kind: "retry"; id: string };

/** `POST /api/tutor/generations`, `GET /…/:id`, `POST /…/:id/ack`, `POST /…/:failedId/retry`; null for anything else (404). */
export function parseGenerationRoute(method: string, pathname: string): GenerationRoute | null {
  const parts = pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts.length < 3 || parts[0] !== "api" || parts[1] !== "tutor" || parts[2] !== "generations") return null;
  const rest = parts.slice(3);
  const m = method.toUpperCase();
  if (rest.length === 0) return m === "POST" ? { kind: "create" } : null;
  if (!isUuid(rest[0])) return null;
  const id = rest[0].toLowerCase();
  if (rest.length === 1) return m === "GET" ? { kind: "get", id } : null;
  if (rest.length === 2 && rest[1] === "ack" && m === "POST") return { kind: "ack", id };
  if (rest.length === 2 && rest[1] === "retry" && m === "POST") return { kind: "retry", id };
  return null;
}

const GENERATIONS_PREFIX = "/api/tutor/generations";

/**
 * The canonical `/api/tutor/generations…` path of a request, for `parseGenerationRoute`. vercel.json rewrites
 * `/api/tutor/generations/:path*` to the function as `/api/tutor-generations?path=:path*` (a bracket file name matched one
 * segment only in production). The runtime may show either the original URL or the rewritten one: a real
 * `/api/tutor/generations…` pathname wins, otherwise the `path` query value is appended. Nothing is trusted here:
 * the result is only ever handed to `parseGenerationRoute`, which accepts four exact shapes.
 */
export function generationRequestPath(url: URL): string {
  const p = url.pathname;
  if (p === GENERATIONS_PREFIX || p.startsWith(`${GENERATIONS_PREFIX}/`)) return p;
  const rest = url.searchParams.get("path");
  return rest === null ? p : `${GENERATIONS_PREFIX}/${rest}`;
}

export interface GenerationDeps {
  env: TutorEnv;
  repository: GenerationRepository;
  user?: UserCheck;
  gatewayFactory?: (env: TutorEnv) => ModelGateway;
  newId?: () => string;
  now?: () => number;
  /** Receives the safe stage events of this request. */
  observer?: CoachObserver;
  requestId?: string;
  /** When this invocation started (default: now): the whole execution budget counts from here, not from the model call. */
  startedAtMs?: number;
  /** The platform's own deadline for this invocation, when known (ms since epoch). */
  platformDeadlineMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface GenerationHttpResult {
  status: number;
  /** Absent for 204. */
  json?: unknown;
  /**
   * Work that continues after the response: the model run of a newly accepted attempt. It is an ALREADY INVOKED promise that
   * never rejects; the host must register it with waitUntil before it sends the response.
   */
  background?: Promise<void>;
  diag?: { failedStage?: CoachStage; errorCategory?: CoachErrorCategory; requestId?: string; exceptionClass?: ExceptionClass };
}

/** The settlement margin after the invocation's own duration: a worker that was killed is declared failed only after it. */
export const LEASE_MARGIN_MS = 5_000;

const hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** Stable JSON: keys sorted at every depth, so equal inputs always give equal digests. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** The private equality digest of a submission (never logged, never sent to the client). */
export function inputFingerprint(question: CoachQuestion): string {
  return hex(canonical({ request: question.request, context: question.context, history: question.history ?? [], replyContext: question.replyContext ?? null }));
}

/** Stored failure category for a gateway error code (the database enum has no "rate_limited"/"unauthorized"/"forbidden"). */
export function storedCategory(code: GatewayError["code"]): GenerationErrorCategory {
  if (code === "rate_limited") return "provider_rate_limited";
  if (code === "unauthorized" || code === "forbidden" || code === "plan_required") return "api";
  return code;
}

/** The fixed English source key a failed attempt shows (the app translates it); never provider or exception text. */
export function failureMessage(category: GenerationErrorCategory): string {
  const known = Object.values(PUBLIC_ERRORS).find((p) => p.error === category);
  return known?.message ?? GENERIC_FAILURE;
}

/** The view as the API sends it: the row plus the safe error object of a failed attempt. */
function present(view: GenerationView): GenerationView {
  const withError = view.errorCategory ? { ...view, error: { category: view.errorCategory, message: failureMessage(view.errorCategory) } } : { ...view, error: null };
  return withError;
}

const accepted = (v: GenerationView): GenerationAccepted => ({ generationId: v.generationId, chatId: v.chatId, userMessageId: v.userMessageId, status: v.status, deadlineAt: v.deadlineAt });

export async function handleGenerationRequest(route: GenerationRoute, body: unknown, authorization: string | null | undefined, deps: GenerationDeps): Promise<GenerationHttpResult> {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const startedAt = deps.startedAtMs ?? now();
  const { env, repository } = deps;
  let failedStage: CoachStage | undefined;
  const observer: CoachObserver = (ev) => {
    if (ev.phase === "error" && !ev.terminal) failedStage = ev.stage;
    deps.observer?.(ev);
  };
  const stop = (stage: CoachStage, status: number, error: CoachErrorCategory, message: string, span?: ReturnType<typeof traceStage>, publicError?: string): GenerationHttpResult => {
    span?.fail({ error_category: error, public_http_status: status });
    return { status, json: { error: publicError ?? error, message }, diag: { failedStage: stage, errorCategory: error, requestId: deps.requestId } };
  };

  const authConfigured = Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY);
  if (!deps.user && !authConfigured) return stop("request_validate", 503, "not_configured", "The coach is not configured on this server (missing Supabase settings).");
  const token = bearerToken(authorization);
  if (!token) return stop("auth", 401, "unauthorized", "Sign in to use the AI coach");

  // Validation first, like the synchronous endpoint: an invalid body makes no database write and no model call.
  let envelope: { chatId: string; userMessageId: string; input: unknown } | undefined;
  let question: CoachQuestion | undefined;
  let ack: { assistantMessageId: string } | undefined;
  const validate = traceStage(observer, "request_validate", {}, now);
  if (route.kind === "create" || route.kind === "retry") {
    const parsed = GenerationEnvelopeSchema.safeParse(body);
    if (!parsed.success) return stop("request_validate", 400, "bad_request", "chatId, userMessageId and input are required", validate);
    envelope = { chatId: parsed.data.chatId.toLowerCase(), userMessageId: parsed.data.userMessageId.toLowerCase(), input: parsed.data.input };
    const input = validateTutorInput(envelope.input);
    if (!input.ok) return stop("request_validate", input.status, input.error, input.message, validate);
    question = input.question;
  } else if (route.kind === "ack") {
    const parsed = GenerationAckSchema.safeParse(body);
    if (!parsed.success) return stop("request_validate", 400, "bad_request", "assistantMessageId is required", validate);
    ack = { assistantMessageId: parsed.data.assistantMessageId.toLowerCase() };
  }
  validate.end();

  // Identity comes from the verified token only; never from the body. The plan is checked where a question is reserved
  // (coach_gen_accept / coach_gen_retry, 0017), before any model work.
  const authSpan = traceStage(observer, "auth", {}, now);
  let userId: string;
  try {
    const who = await (deps.user ?? supabaseUser(env))(token);
    if (who === "unauthorized") return stop("auth", 401, "unauthorized", "Sign in to use the AI coach", authSpan);
    userId = who.id.trim().toLowerCase();
  } catch {
    return stop("auth", 502, "auth_unavailable", "Could not check your account; try again in a moment", authSpan);
  }
  authSpan.end();

  try {
    if (route.kind === "get") {
      const span = traceStage(observer, "generation_poll", { generation_id: route.id }, now);
      const view = await repository.get(route.id, userId);
      if (!view) return stop("generation_poll", 404, "not_found", "Generation not found", span);
      const checked = GenerationViewSchema.safeParse(view);
      if (!checked.success) return stop("generation_poll", 500, "internal", GENERIC_FAILURE, span);
      span.end({ generation_status: view.status, generation_id: view.generationId, delivery: view.delivered ? "delivered" : view.deliveryExpired ? "expired" : "pending" });
      return { status: 200, json: present(checked.data), diag: { requestId: deps.requestId } };
    }

    if (route.kind === "ack") {
      const span = traceStage(observer, "generation_ack", { generation_id: route.id }, now);
      const out = await repository.ack(route.id, userId, ack!.assistantMessageId);
      if (out !== "ok") return stop("generation_ack", 404, "not_found", "Generation not found", span);
      span.end({ generation_id: route.id, delivery: "delivered" });
      return { status: 204, diag: { requestId: deps.requestId } };
    }

    // create / retry: a gateway is needed to know the model this attempt will use; an unusable setting fails before any write.
    let gateway: ModelGateway;
    try {
      gateway = (deps.gatewayFactory ?? createGateway)(env);
    } catch {
      return stop("generation_accept", 503, "not_configured", "The coach is not configured on this server (missing or unknown provider settings).");
    }
    const platformEnd = deps.platformDeadlineMs;
    const cutoffMs = invocationDeadlineMs(startedAt, platformEnd);
    const leaseEnd = Math.min(startedAt + TUTOR_FUNCTION_BUDGET_MS, platformEnd ?? Number.POSITIVE_INFINITY) + LEASE_MARGIN_MS;
    const dailyLimit = dailyCap(env);
    const ids = { generationId: newId(), assistantMessageId: newId(), swapRecommendationId: newId() };
    const common = { userId, fingerprint: inputFingerprint(question!), ...ids, requestedModel: gateway.info.model, promptVersion: PROMPT_VERSION, schemaVersion: GENERATION_SCHEMA_VERSION, deadlineAt: new Date(leaseEnd).toISOString(), dailyLimit };

    const span = traceStage(observer, "generation_accept", {}, now);
    let outcome: Awaited<ReturnType<GenerationRepository["accept"]>> | Awaited<ReturnType<GenerationRepository["retry"]>>;
    if (route.kind === "create") {
      outcome = await repository.accept({ ...common, chatId: envelope!.chatId, userMessageId: envelope!.userMessageId, requestId: newId() });
    } else {
      // Retry anchors must equal the stored logical request: the named failed attempt must belong to this chat and message.
      const failed = await repository.get(route.id, userId);
      if (!failed) return stop("generation_accept", 404, "not_found", "Generation not found", span);
      if (failed.chatId !== envelope!.chatId || failed.userMessageId !== envelope!.userMessageId) return stop("generation_accept", 409, "conflict", "The retry does not match the original message", span);
      outcome = await repository.retry({ ...common, failedGenerationId: route.id });
    }
    switch (outcome.outcome) {
      case "fingerprint_conflict":
        return stop("generation_accept", 409, "conflict", "This message was already sent with different content", span);
      case "active_conflict":
        return stop("generation_accept", 409, "conflict", "The coach is still answering the previous message in this chat", span, "active_generation");
      case "plan_required": {
        const r = stop("generation_accept", 403, "plan_required", PLAN_REQUIRED_MESSAGE, span);
        return { ...r, json: { ...(r.json as object), ...outcome.quota } };
      }
      case "over_quota": {
        const r = stop("generation_accept", 429, "quota_exceeded", QUOTA_EXCEEDED_MESSAGE, span);
        return { ...r, json: { ...(r.json as object), ...outcome.quota } };
      }
      case "not_found":
        return stop("generation_accept", 404, "not_found", "Generation not found", span);
      case "not_failed":
        return stop("generation_accept", 409, "conflict", "Only a failed answer can be retried", span);
      default:
        break;
    }
    const { generation } = outcome as { generation: GenerationView };
    span.end({ generation_id: generation.generationId, generation_status: generation.status });
    const quota = outcome.outcome === "created" ? outcome.quota : {};
    const result: GenerationHttpResult = { status: 202, json: { ...accepted(generation), ...quota }, diag: { requestId: deps.requestId } };
    // Only the invocation that created the attempt may execute it; a replay (existing / stale) returns state and runs nothing.
    if (outcome.outcome === "created") {
      result.background = processGeneration({ deps: { ...deps, now, newId }, generation, userId, question: question!, gateway, cutoffMs, startedAt, observer });
    }
    return result;
  } catch (e) {
    return { status: 500, json: { error: "internal", message: GENERIC_FAILURE }, diag: { failedStage: failedStage ?? "generation_accept", errorCategory: "internal", requestId: deps.requestId, exceptionClass: exceptionClassOf(e) } };
  }
}

/** The call record of one generation, in the same numbers the synchronous endpoint writes: no question, context or answer. */
function callRecord(gateway: ModelGateway, status: string, durationMs: number, question: CoachQuestion, run?: CoachRun, spent?: GatewayError["spent"]): CoachCallRecord {
  const usage = run?.usage ?? spent?.usage;
  const info = run?.model ?? gateway.info;
  return {
    provider: info.provider,
    model: info.model,
    prompt_version: gateway.info.promptVersion,
    status,
    duration_ms: durationMs,
    attempts: run?.attempts ?? spent?.attempts ?? 1,
    input_tokens: usage?.inputTokens ?? 0,
    output_tokens: usage?.outputTokens ?? 0,
    cached_input_tokens: usage?.cachedInputTokens ?? 0,
    cache_write_input_tokens: usage?.cacheWriteTokens ?? 0,
    reasoning_tokens: usage?.reasoningTokens ?? 0,
    proposals: run?.swap ? 1 : 0,
    rejected: run?.flags.filter((f) => f.startsWith("swap_dropped")).length ?? 0,
    issue_codes: run?.issueCodes ?? spent?.issueCodes ?? [],
    history_turns: question.history?.length ?? 0,
  };
}

interface WorkerInput {
  deps: GenerationDeps & { now: () => number; newId: () => string };
  generation: GenerationView;
  userId: string;
  question: CoachQuestion;
  gateway: ModelGateway;
  /** Absolute end of model work: invocation start + the function duration, minus the storage reserve. */
  cutoffMs: number;
  startedAt: number;
  observer: CoachObserver;
}

/**
 * Runs ONE accepted generation to a terminal state. Returns an already-running promise that never rejects. It claims the
 * row (only the accepting invocation holds the token), runs the coach loop under this invocation's own deadline (never a
 * client signal), validates the answer, and commits it once. If the commit outcome is unclear it rereads and retries the
 * SAME terminal write; it never calls the model again. A killed worker leaves no terminal write: the lease fails the row.
 */
export function processGeneration(input: WorkerInput): Promise<void> {
  return (async () => {
    const { deps, generation, userId, question, gateway, cutoffMs, observer } = input;
    const { now, repository } = { now: deps.now, repository: deps.repository };
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const claimToken = deps.newId();
    const eventBase = { generation_id: generation.generationId } as const;
    try {
      const claim = traceStage(observer, "generation_claim", eventBase, now);
      let claimed = false;
      try {
        claimed = await repository.claim(generation.generationId, userId, claimToken);
      } catch (e) {
        claim.fail({ exception_class: exceptionClassOf(e) });
        return; // the lease settles the row
      }
      if (!claimed) {
        claim.fail({ error_category: "conflict" });
        return;
      }
      claim.end({ generation_status: "processing" });

      const t0 = now();
      let run: CoachRun | undefined;
      let failure: { category: GenerationErrorCategory; spent?: GatewayError["spent"]; exceptionClass?: ExceptionClass } | undefined;
      try {
        run = await runCoach(gateway, question, now, { observer, deadlineMs: cutoffMs });
      } catch (e) {
        if (e instanceof GatewayError) failure = { category: storedCategory(e.code), spent: e.spent };
        else failure = { category: "internal", exceptionClass: exceptionClassOf(e) };
      }
      let result: unknown | null = null;
      if (run && !failure) {
        const wire = CoachAnswerSchema.safeParse({ output: run.output, flags: run.flags, retried: run.retried, model: run.model });
        if (wire.success) result = wire.data;
        else failure = { category: "internal" };
      }
      const status = result !== null ? "ok" : failure!.category;
      const record = callRecord(gateway, status, now() - t0, question, run, failure?.spent);
      const returned = run?.model.model;

      const finish = traceStage(observer, "generation_finish", eventBase, now);
      // Same terminal write, up to three times, never a second model call. A thrown write may still have committed: look first.
      const hardEnd = input.startedAt + TUTOR_FUNCTION_BUDGET_MS - 500;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const out = await repository.finish({ generationId: generation.generationId, userId, claimToken, result, errorCategory: result === null ? failure!.category : null, returnedModel: returned, metrics: record });
          const generation_status = result !== null ? ("completed" as const) : ("failed" as const);
          if (out === "committed") finish.end({ generation_status, ...(failure ? { error_category: failure.category as CoachErrorCategory } : {}), ...(failure?.exceptionClass ? { exception_class: failure.exceptionClass } : {}) });
          else finish.fail({ error_category: "conflict", generation_status });
          return;
        } catch {
          try {
            const seen = await repository.get(generation.generationId, userId);
            if (seen && isTerminalStatus(seen.status)) {
              finish.end({ generation_status: seen.status });
              return;
            }
          } catch {
            // unknown: try the same write again
          }
          if (now() >= hardEnd) break;
          await sleep(200 * 2 ** attempt);
        }
      }
      finish.fail({ error_category: "api" });
    } catch {
      // Never reject: the lease resolves whatever was left undone.
    }
  })();
}
