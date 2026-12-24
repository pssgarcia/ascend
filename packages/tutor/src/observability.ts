// Server-only (reached through @ascend/tutor/server): request-scoped stage events for operators.
//
// The interface cannot carry model or user content: every field is a number, a member of a closed enum, or a short
// string from a restricted alphabet, and the serializer drops everything else, even when an unsafe cast hands it more.
// Free text (upstream messages, validation values, exception messages, URLs, headers) never reaches a log line.

export const COACH_STAGES = [
  "request_received",
  "request_validate",
  "auth",
  "quota",
  "context_engine",
  "prompt_build",
  "provider_request",
  "provider_response",
  "parse",
  "runtime_validate",
  "semantic_validate",
  "normalize",
  "response",
  "quota_finalize",
  // Background generation (mailbox) stages.
  "generation_accept",
  "generation_claim",
  "generation_finish",
  "generation_reconcile",
  "generation_poll",
  "generation_ack",
] as const;
export type CoachStage = (typeof COACH_STAGES)[number];

export const COACH_PHASES = ["start", "end", "error", "skipped"] as const;
export type CoachPhase = (typeof COACH_PHASES)[number];

/** Every category a log line may carry: the public error codes plus the entry's early exits. */
export const COACH_ERROR_CATEGORIES = [
  "refusal",
  "truncated",
  "unparseable",
  "invalid_output",
  "api",
  "unauthorized",
  "forbidden",
  "plan_required",
  "rate_limited",
  "provider_unavailable",
  "timeout",
  "provider_policy",
  "provider_billing",
  "provider_bad_request",
  "provider_auth",
  "provider_rate_limited",
  "internal",
  "network",
  "bad_request",
  "too_large",
  "quota_exceeded",
  "auth_unavailable",
  "not_configured",
  "generation_expired",
  "interrupted",
  "conflict",
  "not_found",
] as const;
export type CoachErrorCategory = (typeof COACH_ERROR_CATEGORIES)[number];

export const EXCEPTION_CLASSES = ["TypeError", "RangeError", "ReferenceError", "SyntaxError", "ZodError", "GatewayError", "APIError", "Error", "other"] as const;
export type ExceptionClass = (typeof EXCEPTION_CLASSES)[number];

export const LIMIT_SOURCES = ["openrouter_credits", "key_limit", "unknown"] as const;
export type LimitSource = (typeof LIMIT_SOURCES)[number];

const ISSUE_CODES = ["too_big", "too_small", "invalid_type", "invalid_value", "invalid_format", "unrecognized_keys", "custom", "invalid_union", "not_multiple_of", "invalid_key", "invalid_element"] as const;

/** Property names of the model/answer schemas: the only path segments a log line may spell. */
const KNOWN_FIELDS: ReadonlySet<string> = new Set([
  "output",
  "flags",
  "retried",
  "model",
  "message",
  "followUp",
  "followUpQuestions",
  "question",
  "kind",
  "options",
  "analysis",
  "caution",
  "conclusion",
  "items",
  "fact",
  "reason",
  "nextStep",
  "insights",
  "text",
  "evidenceIds",
  "volumeFrequency",
  "observations",
  "imbalances",
  "potentialIssues",
  "recommendations",
  "explainsEngineRecommendation",
  "swapProposal",
  "routineId",
  "rowId",
  "currentExerciseId",
  "proposedExerciseId",
  "rationale",
  "assumptions",
]);

export interface ValidationIssueSummary {
  path: string;
  code: string;
}

/**
 * Known issue codes and schema property names only, at most 10: an unknown key becomes `unknown_field`, an array index
 * `#`, and the Zod message (which may interpolate the offending value) is never read.
 */
export function summarizeIssues(issues: ReadonlyArray<{ path?: ReadonlyArray<PropertyKey>; code?: unknown }>): ValidationIssueSummary[] {
  return issues.slice(0, 10).map((i) => ({
    path: (i.path ?? []).map((seg) => (typeof seg === "number" ? "#" : typeof seg === "string" && KNOWN_FIELDS.has(seg) ? seg : "unknown_field")).join(".") || "root",
    code: (ISSUE_CODES as readonly string[]).includes(String(i.code)) ? String(i.code) : "other",
  }));
}

/** What one stage record may say. All optional except stage and phase; nothing here is free text. */
export interface CoachStageEvent {
  stage: CoachStage;
  phase: CoachPhase;
  /** Marks the single end-of-request record (event `coach_request_end`). */
  terminal?: boolean;
  outcome?: "ok" | "error" | "skipped";
  attempt?: number;
  duration_ms?: number;
  aggregator?: "openrouter" | "openai" | "anthropic";
  requested_model?: string;
  returned_model?: string;
  /** The endpoint provider behind an aggregator, only when the upstream names one; null when unknown. */
  endpoint_provider?: string | null;
  upstream_http_status?: number | null;
  upstream_code?: number | null;
  limit_source?: LimitSource;
  error_category?: CoachErrorCategory;
  exception_class?: ExceptionClass;
  issues?: ValidationIssueSummary[];
  prompt_version?: string;
  input_tokens?: number;
  output_tokens?: number;
  reasoning_tokens?: number;
  cost_usd?: number | null;
  public_http_status?: number;
  failed_stage?: CoachStage;
  attempts?: number;
  app_build?: string;
  schema_version?: string;
  generation_id?: string;
  generation_status?: "pending" | "processing" | "completed" | "failed";
  delivery?: "delivered" | "expired" | "pending";
}

export type CoachObserver = (event: CoachStageEvent) => void;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,127}$/;
const BUILD_RE = /^[A-Za-z0-9._+-]{1,64}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_ANY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);
const int = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined);
const id = (v: unknown, max = 128): string | undefined => (typeof v === "string" && v.length <= max && ID_RE.test(v) ? v : undefined);

type Out = Record<string, string | number | boolean | null | ValidationIssueSummary[]>;

/** Allowlist serialization: unknown keys and any value outside its closed set or alphabet are dropped. */
export function serializeCoachEvent(requestId: string, elapsedMs: number, e: CoachStageEvent): string {
  const out: Out = {};
  const stage = oneOf(COACH_STAGES, e.stage);
  const phase = oneOf(COACH_PHASES, e.phase);
  const category = oneOf(COACH_ERROR_CATEGORIES, e.error_category);
  const failing = phase === "error" || e.outcome === "error";
  out.event = e.terminal ? "coach_request_end" : "coach_stage";
  out.level = failing ? "error" : "info";
  out.requestId = UUID_ANY.test(requestId) ? requestId.toLowerCase() : "invalid";
  if (stage) out.stage = stage;
  if (phase) out.phase = phase;
  out.elapsed_ms = int(elapsedMs, 0, 86_400_000) ?? 0;
  const put = (k: string, v: string | number | boolean | null | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  put("outcome", oneOf(["ok", "error", "skipped"], e.outcome));
  put("attempt", int(e.attempt, 1, 9));
  put("duration_ms", int(e.duration_ms, 0, 86_400_000));
  put("aggregator", oneOf(["openrouter", "openai", "anthropic"], e.aggregator));
  put("requested_model", id(e.requested_model));
  put("returned_model", id(e.returned_model));
  if (e.endpoint_provider === null) out.endpoint_provider = null;
  else put("endpoint_provider", id(e.endpoint_provider, 64));
  if (e.upstream_http_status === null) out.upstream_http_status = null;
  else put("upstream_http_status", int(e.upstream_http_status, 100, 599));
  if (e.upstream_code === null) out.upstream_code = null;
  else put("upstream_code", int(e.upstream_code, 0, 99_999));
  put("limit_source", oneOf(LIMIT_SOURCES, e.limit_source));
  put("error_category", category);
  put("exception_class", oneOf(EXCEPTION_CLASSES, e.exception_class));
  if (Array.isArray(e.issues)) {
    out.issues = e.issues.slice(0, 10).map((i) => ({
      // Re-validated here as well: only the closed vocabulary survives, whatever the caller passed.
      path: String(i?.path ?? "")
        .split(".")
        .map((seg) => (/^\d+$/.test(seg) ? "#" : seg === "#" || seg === "root" || KNOWN_FIELDS.has(seg) ? seg : "unknown_field"))
        .join("."),
      code: (ISSUE_CODES as readonly string[]).includes(String(i?.code)) ? String(i.code) : "other",
    }));
  }
  put("prompt_version", id(e.prompt_version, 64));
  put("input_tokens", int(e.input_tokens, 0, 100_000_000));
  put("output_tokens", int(e.output_tokens, 0, 100_000_000));
  put("reasoning_tokens", int(e.reasoning_tokens, 0, 100_000_000));
  if (e.cost_usd === null) out.cost_usd = null;
  else if (typeof e.cost_usd === "number" && Number.isFinite(e.cost_usd) && e.cost_usd >= 0 && e.cost_usd < 1000) out.cost_usd = e.cost_usd;
  put("public_http_status", int(e.public_http_status, 100, 599));
  put("failed_stage", oneOf(COACH_STAGES, e.failed_stage));
  put("attempts", int(e.attempts, 0, 9));
  put("app_build", typeof e.app_build === "string" && BUILD_RE.test(e.app_build) ? e.app_build : undefined);
  put("schema_version", oneOf(["coach.followup.v1", "unknown"], e.schema_version));
  put("generation_id", typeof e.generation_id === "string" && UUID_ANY.test(e.generation_id) ? e.generation_id.toLowerCase() : undefined);
  put("generation_status", oneOf(["pending", "processing", "completed", "failed"], e.generation_status));
  put("delivery", oneOf(["delivered", "expired", "pending"], e.delivery));
  return JSON.stringify(out);
}

/**
 * A per-request observer. It never throws (a sink failure cannot fail the answer) and emits the terminal record at
 * most once. Create one per request: nothing here is shared between requests.
 */
export function createCoachObserver(input: { requestId: string; now: () => number; startedAtMs: number; sink: (line: string) => void }): CoachObserver {
  let terminalDone = false;
  return (event) => {
    try {
      if (event.terminal) {
        if (terminalDone) return;
        terminalDone = true;
      }
      input.sink(serializeCoachEvent(input.requestId, input.now() - input.startedAtMs, event));
    } catch {
      // Observability is best effort.
    }
  };
}

/**
 * The labels the app sent, sanitized. Only a canonical UUIDv4 is echoed back; anything else is replaced by an id of the
 * server's own and the label `unknown`, and the rejected raw value is never kept. These are diagnostics, not access control.
 */
export function sanitizeRequestMetadata(headers: Headers, nextId: () => string): { requestId: string; appBuild: string; schemaVersion: string } {
  const rid = headers.get("x-ascend-request-id")?.trim();
  const build = headers.get("x-ascend-app-build")?.trim();
  const schema = headers.get("x-ascend-coach-schema")?.trim();
  return {
    requestId: rid && UUID_V4.test(rid) ? rid.toLowerCase() : nextId(),
    appBuild: build && BUILD_RE.test(build) ? build : "unknown",
    schemaVersion: schema === "coach.followup.v1" ? schema : "unknown",
  };
}

/** Closed class name of an exception, never its message. */
export function exceptionClassOf(e: unknown): ExceptionClass {
  const name = (e as { constructor?: { name?: string } } | null)?.constructor?.name ?? "";
  if ((e as { name?: string } | null)?.name === "ZodError") return "ZodError";
  if (/APIError|BadRequestError|AuthenticationError|PermissionDeniedError|NotFoundError|RateLimitError|InternalServerError|UnprocessableEntityError|ConflictError/.test(name)) return "APIError";
  return oneOf(EXCEPTION_CLASSES, name) ?? "other";
}

/** Upstream facts that are safe to log, read from an SDK error: numeric status/code and a known limit source. */
export function upstreamFacts(e: unknown): { status?: number; code?: number | null; limitSource?: LimitSource } {
  const err = e as { status?: unknown; error?: { code?: unknown; metadata?: { limit_source?: unknown } } } | null;
  const status = int(err?.status, 100, 599);
  const rawCode = err?.error?.code;
  const code = typeof rawCode === "number" ? int(rawCode, 0, 99_999) ?? null : null;
  const limit = err?.error?.metadata?.limit_source;
  return { status, code, limitSource: limit === undefined ? undefined : oneOf(LIMIT_SOURCES, limit) ?? "unknown" };
}

/** Times a stage: `start` now, then exactly one of `end` / `error`. A missing observer makes every call a no-op. */
export function traceStage(observer: CoachObserver | undefined, stage: CoachStage, base: Partial<CoachStageEvent> = {}, now: () => number = Date.now) {
  const t0 = now();
  observer?.({ ...base, stage, phase: "start" });
  return {
    end(extra: Partial<CoachStageEvent> = {}) {
      observer?.({ ...base, ...extra, stage, phase: "end", outcome: "ok", duration_ms: now() - t0 });
    },
    fail(extra: Partial<CoachStageEvent> = {}) {
      observer?.({ ...base, ...extra, stage, phase: "error", outcome: "error", duration_ms: now() - t0 });
    },
  };
}
