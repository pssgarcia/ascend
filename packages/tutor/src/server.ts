import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { ModelInfo } from "@ascend/domain";
import OpenAI from "openai";
import { z } from "zod";
import { zodTextFormat } from "openai/helpers/zod";
import { runCoach, type CoachRun } from "./ask";
import { MAX_HISTORY_TURNS, MAX_TURN_CHARS, TutorOutputSchema, type ChatTurn, type TrainingContext, type TutorOutput } from "./contracts";
import { GatewayError } from "./gateway";
import type { ModelGateway, ModelResult, TutorRequest } from "./model";
import { PROMPT_VERSION, SYSTEM_PROMPT, renderUserTurn, renderUserTurnParts } from "./prompt";

// Server-only entry (@ascend/tutor/server). Holds the API key, the prompt and the coach loop; never import this
// from app code (test/boundary.test.ts and scripts/check-web-bundle.mjs enforce it).

export { InProcessCoach, runCoach, type CoachRun } from "./ask";
export { ScriptedGateway, type ModelGateway, type ModelResult, type TokenUsage, type TutorRequest } from "./model";
export { PROMPT_VERSION, SYSTEM_PROMPT, renderUserTurn, renderUserTurnParts } from "./prompt";

export const DEFAULT_MODEL = "claude-opus-5-5";

/**
 * Anthropic implementation. Server-side only (holds the API key). Uses structured outputs, so forced
 * tool use is not needed (it is rejected by the current models).
 */
export class AnthropicGateway implements ModelGateway {
  readonly info: ModelInfo;
  private client: Anthropic;
  private model: string;

  constructor(options: { apiKey?: string; model?: string; client?: Anthropic } = {}) {
    this.model = options.model ?? DEFAULT_MODEL;
    this.client = options.client ?? new Anthropic(options.apiKey ? { apiKey: options.apiKey } : undefined);
    this.info = { provider: "anthropic", model: this.model, promptVersion: PROMPT_VERSION };
  }

  async generate(req: TutorRequest): Promise<ModelResult> {
    // Prompt caching (D67): breakpoints after the training context (reused by the next questions of the chat while the
    // data is unchanged) and after the request (reused by the retry). The system prompt is part of both prefixes.
    const parts = renderUserTurnParts(req.context, req.request, req.priorIssues, req.history);
    const content: Anthropic.TextBlockParam[] = [
      { type: "text", text: parts.context, cache_control: { type: "ephemeral" } },
      { type: "text", text: parts.turn, cache_control: { type: "ephemeral" } },
    ];
    if (parts.problems) content.push({ type: "text", text: parts.problems });
    let response;
    try {
      response = await this.client.messages.parse({
        model: this.model,
        max_tokens: 16000,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content }],
        output_config: { effort: "high", format: zodOutputFormat(TutorOutputSchema) },
      });
    } catch (e) {
      if (e instanceof Anthropic.APIError) throw new GatewayError("api", `Model request failed (${e.status ?? "network"}): ${e.message}`);
      throw e;
    }
    if (response.stop_reason === "refusal") throw new GatewayError("refusal", "The model declined this request");
    if (response.stop_reason === "max_tokens") throw new GatewayError("truncated", "The model response was cut off");
    if (!response.parsed_output) throw new GatewayError("unparseable", "The model response did not match the expected format");
    const u = response.usage;
    // Anthropic reports uncached input apart from cache reads and writes; inputTokens is the total, as for OpenAI.
    const read = u?.cache_read_input_tokens ?? 0;
    const written = u?.cache_creation_input_tokens ?? 0;
    return { output: response.parsed_output, usage: u && { inputTokens: u.input_tokens + read + written, outputTokens: u.output_tokens, cachedInputTokens: read, cacheWriteTokens: written, reasoningTokens: 0 } };
  }
}

export const DEFAULT_OPENAI_MODEL = "gpt-5.5";

/** OpenAI implementation (Responses API with a strict structured output). Same prompt and contract as Anthropic. */
export class OpenAIGateway implements ModelGateway {
  readonly info: ModelInfo;
  private client: OpenAI;
  private model: string;

  constructor(options: { apiKey?: string; model?: string; client?: OpenAI } = {}) {
    this.model = options.model ?? DEFAULT_OPENAI_MODEL;
    this.client = options.client ?? new OpenAI(options.apiKey ? { apiKey: options.apiKey } : undefined);
    this.info = { provider: "openai", model: this.model, promptVersion: PROMPT_VERSION };
  }

  async generate(req: TutorRequest): Promise<ModelResult> {
    let response;
    try {
      response = await this.client.responses.parse({
        model: this.model,
        max_output_tokens: 16000,
        instructions: SYSTEM_PROMPT,
        input: renderUserTurn(req.context, req.request, req.priorIssues, req.history),
        text: { format: zodTextFormat(TutorOutputSchema, "coach_reply") },
      });
    } catch (e) {
      if (e instanceof OpenAI.APIError) throw new GatewayError("api", `Model request failed (${e.status ?? "network"}): ${e.message}`);
      throw e;
    }
    const refused = response.output.some((item) => item.type === "message" && item.content.some((c) => c.type === "refusal"));
    if (refused) throw new GatewayError("refusal", "The model declined this request");
    if (response.status === "incomplete") throw new GatewayError("truncated", "The model response was cut off");
    if (!response.output_parsed) throw new GatewayError("unparseable", "The model response did not match the expected format");
    const u = response.usage;
    return { output: response.output_parsed, usage: u && { inputTokens: u.input_tokens, outputTokens: u.output_tokens, cachedInputTokens: u.input_tokens_details?.cached_tokens ?? 0, cacheWriteTokens: u.input_tokens_details?.cache_write_tokens ?? 0, reasoningTokens: u.output_tokens_details?.reasoning_tokens ?? 0 } };
  }
}


// ---------------------------------------------------------------------------
// HTTP-agnostic request handler used by the serverless function and the dev server.
// It can only call the model. It has no access to user data beyond the request body.
// ---------------------------------------------------------------------------

export interface TutorEnv {
  /** "anthropic" (default) or "openai". */
  TUTOR_PROVIDER?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  /** Model id for the chosen provider (default claude-opus-5-5 / gpt-5.5). */
  TUTOR_MODEL?: string;
  /** The app's Supabase project: requests must carry a signed-in user's access token from it. */
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  /** Coach questions per user per day (default 30). */
  COACH_DAILY_LIMIT?: string;
}

export interface HandlerResult {
  status: number;
  json: unknown;
  /**
   * Work that finishes after the response is sent (the call record, and the refund of a failed answer). It never
   * rejects; the host keeps the process alive until it settles (Vercel `waitUntil`).
   */
  after?: Promise<void>;
}

/**
 * A ticket counts one question for the user and is closed once by the call log (which refunds a failed answer);
 * "over" means today's limit is used up.
 */
export type QuotaCheck = (accessToken: string) => Promise<{ ticket: string } | "over" | "unauthorized">;

// A real context is well under 100k characters (buildContext caps exercises, sessions and the catalog); everything past
// that would only be paid model input (D71).
export const MAX_CONTEXT_CHARS = 200_000;
const MAX_STRING_CHARS = 2_000;
const MAX_DEPTH = 12;
export const DEFAULT_DAILY_LIMIT = 30;

const authConfigured = (env: TutorEnv) => Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY);
const useOpenAI = (env: TutorEnv) => env.TUTOR_PROVIDER?.trim().toLowerCase() === "openai";
const providerKey = (env: TutorEnv) => (useOpenAI(env) ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY);

/** The model gateway for the configured provider. */
export function createGateway(env: TutorEnv): ModelGateway {
  const model = env.TUTOR_MODEL || undefined;
  return useOpenAI(env) ? new OpenAIGateway({ apiKey: env.OPENAI_API_KEY, model }) : new AnthropicGateway({ apiKey: env.ANTHROPIC_API_KEY, model });
}

/**
 * Says only whether the coach can answer: no keys or settings. (The model that answered a question is not secret:
 * it comes back with each answer and is stored on the suggestion, so its outcomes can be compared per model.)
 */
export function tutorStatus(env: TutorEnv): HandlerResult {
  return { status: 200, json: { configured: Boolean(providerKey(env)) && authConfigured(env) } };
}

/**
 * Authenticates and counts in one call: `consume_coach_quota` (supabase/migrations/0006, ticket since 0007) runs as
 * the user, so Supabase itself rejects a missing, forged or expired token, and the server needs no service key.
 */
export function supabaseQuota(env: TutorEnv, fetchImpl: typeof fetch = (...a) => fetch(...a)): QuotaCheck {
  const limit = Number(env.COACH_DAILY_LIMIT) > 0 ? Math.floor(Number(env.COACH_DAILY_LIMIT)) : DEFAULT_DAILY_LIMIT;
  return async (accessToken) => {
    const res = await fetchImpl(`${env.SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1/rpc/consume_coach_quota`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_ANON_KEY!, authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ p_limit: limit }),
    });
    if (res.status === 401 || res.status === 403) return "unauthorized";
    if (!res.ok) throw new Error(`Quota check failed (${res.status})`);
    const out = (await res.json()) as { left?: unknown; ticket?: unknown } | null;
    if (typeof out?.left !== "number") throw new Error("Quota check returned an unexpected answer");
    if (out.left < 0) return "over";
    if (typeof out.ticket !== "string") throw new Error("Quota check returned no ticket");
    return { ticket: out.ticket };
  };
}

/** Earlier turns as the app sends them: at most the turns kept, each within the accepted length. */
/**
 * Shape of a TrainingContext as buildContext makes it, with ceilings on every list: a caller with a valid token can
 * still send anything, and the context goes to the model as input. Entries keep their own fields (loose objects); the
 * ceilings and a size check on every string bound the cost.
 */
const item = z.looseObject({});
const ContextShape = z.looseObject({
  profile: z.looseObject({ goals: z.array(z.string()).max(20), availableEquipment: z.array(z.string()).max(30), constraints: z.array(z.string()).max(20) }),
  adherence: z.looseObject({ workoutsPerWeek: z.array(z.number()).max(60) }),
  routines: z.array(z.looseObject({ exercises: z.array(z.looseObject({ sets: z.array(item).max(50) })).max(60) })).max(150),
  programs: z.array(z.looseObject({ slots: z.array(item).max(30) })).max(20),
  recentWorkouts: z.array(item).max(30),
  exercises: z.array(z.looseObject({ recent: z.array(item).max(20) })).max(60),
  setsPerMuscleGroup: z.record(z.string(), z.number()),
  catalog: z.array(item).max(300),
});

/** No string longer than MAX_STRING_CHARS and no nesting deeper than MAX_DEPTH anywhere in the value. */
function boundedValue(v: unknown, depth = 0): boolean {
  if (typeof v === "string") return v.length <= MAX_STRING_CHARS;
  if (v === null || typeof v !== "object") return true;
  if (depth >= MAX_DEPTH) return false;
  return Object.entries(v).every(([k, x]) => k.length <= MAX_STRING_CHARS && boundedValue(x, depth + 1));
}

export function isTrainingContext(v: unknown): v is TrainingContext {
  return ContextShape.safeParse(v).success && boundedValue(v);
}

function isHistory(v: unknown): v is ChatTurn[] {
  return (
    Array.isArray(v) &&
    v.length <= MAX_HISTORY_TURNS &&
    v.every((h) => !!h && typeof h === "object" && ((h as ChatTurn).role === "user" || (h as ChatTurn).role === "coach") && typeof (h as ChatTurn).text === "string" && (h as ChatTurn).text.length <= MAX_TURN_CHARS)
  );
}

/** The token from an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | null | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  return m?.[1];
}

/** Fixed-window in-memory limiter keyed by caller (IP). One instance per server process; expired keys are swept. */
export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;
  return (key: string): boolean => {
    const t = now();
    // Drop expired windows now and then, so callers that come once do not accumulate forever.
    if (t >= nextSweep) {
      for (const [k, v] of hits) if (t >= v.resetAt) hits.delete(k);
      nextSweep = t + windowMs;
    }
    const cur = hits.get(key);
    if (!cur || t >= cur.resetAt) {
      hits.set(key, { count: 1, resetAt: t + windowMs });
      return true;
    }
    cur.count += 1;
    return cur.count <= max;
  };
}

export async function handleTutorRequest(
  body: unknown,
  env: TutorEnv,
  opts: { authorization?: string | null; gatewayFactory?: (env: TutorEnv) => ModelGateway; quota?: QuotaCheck; callLog?: CallLog } = {},
): Promise<HandlerResult> {
  if (!providerKey(env) && !opts.gatewayFactory) return { status: 503, json: { error: "not_configured", message: "The coach is not configured on this server (missing API key)." } };
  if (!opts.quota && !authConfigured(env)) return { status: 503, json: { error: "not_configured", message: "The coach is not configured on this server (missing Supabase settings)." } };
  const token = bearerToken(opts.authorization);
  if (!token) return { status: 401, json: { error: "unauthorized", message: "Sign in to use the AI coach" } };

  const o = body as { request?: unknown; context?: unknown; history?: unknown } | null;
  if (!o || typeof o !== "object") return { status: 400, json: { error: "bad_request", message: "Expected a JSON object" } };
  if (typeof o.request !== "string" || o.request.trim().length === 0 || o.request.length > 2000) {
    return { status: 400, json: { error: "bad_request", message: "request must be 1-2000 characters" } };
  }
  if (!o.context || typeof o.context !== "object" || Array.isArray(o.context)) return { status: 400, json: { error: "bad_request", message: "context is required" } };
  if (JSON.stringify(o.context).length > MAX_CONTEXT_CHARS) return { status: 413, json: { error: "too_large", message: "context is too large" } };
  if (!isTrainingContext(o.context)) return { status: 400, json: { error: "bad_request", message: "context is invalid" } };
  if (o.history !== undefined && !isHistory(o.history)) return { status: 400, json: { error: "bad_request", message: "history is invalid" } };

  let quota: Awaited<ReturnType<QuotaCheck>>;
  try {
    quota = await (opts.quota ?? supabaseQuota(env))(token);
  } catch {
    return { status: 502, json: { error: "auth_unavailable", message: "Could not check your account; try again in a moment" } };
  }
  if (quota === "unauthorized") return { status: 401, json: { error: "unauthorized", message: "Sign in to use the AI coach" } };
  if (quota === "over") return { status: 429, json: { error: "quota_exceeded", message: "You reached today's limit of coach questions. Try again tomorrow." } };

  const gateway = (opts.gatewayFactory ?? createGateway)(env);
  const started = Date.now();
  const question = { request: o.request, context: o.context as TrainingContext, history: o.history as ChatTurn[] | undefined };
  let result: HandlerResult;
  let run: CoachRun | undefined;
  let outcome = "ok";
  try {
    run = await runCoach(gateway, question);
    const { output, rejected, retried, model } = run;
    result = { status: 200, json: { output, rejected, retried, model } };
  } catch (e) {
    outcome = e instanceof GatewayError ? e.code : "internal";
    result = e instanceof GatewayError ? { status: e.code === "refusal" ? 422 : 502, json: { error: e.code, message: e.message } } : { status: 500, json: { error: "internal", message: "Unexpected error" } };
  }

  // One row per question for usage and quality metrics (D64), written with the ticket, which also gives back the
  // question when the answer failed. It runs after the response; a failed log never fails the answer.
  const record: CoachCallRecord = {
    provider: gateway.info.provider,
    model: gateway.info.model,
    prompt_version: gateway.info.promptVersion,
    status: outcome,
    duration_ms: Date.now() - started,
    attempts: run?.attempts ?? 1,
    input_tokens: run?.usage.inputTokens ?? 0,
    output_tokens: run?.usage.outputTokens ?? 0,
    cached_input_tokens: run?.usage.cachedInputTokens ?? 0,
    cache_write_input_tokens: run?.usage.cacheWriteTokens ?? 0,
    reasoning_tokens: run?.usage.reasoningTokens ?? 0,
    proposals: run?.output.proposals.length ?? 0,
    rejected: run?.rejected.length ?? 0,
    issue_codes: run?.issueCodes ?? [],
    history_turns: question.history?.length ?? 0,
  };
  const after = (async () => {
    try {
      await (opts.callLog ?? supabaseCallLog(env))(token, quota.ticket, record);
    } catch {
      // Metrics are best effort.
    }
  })();
  return { ...result, after };
}

/** What is recorded about one coach question: no text of the question, the context or the answer. */
export interface CoachCallRecord {
  provider: string;
  model: string;
  prompt_version: string;
  status: string;
  duration_ms: number;
  attempts: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cache_write_input_tokens: number;
  reasoning_tokens: number;
  proposals: number;
  rejected: number;
  issue_codes: string[];
  history_turns: number;
}

/** Closes the ticket of one question with its record. */
export type CallLog = (accessToken: string, ticket: string, record: CoachCallRecord) => Promise<void>;

/**
 * Stores the record through `finish_coach_call` (supabase/migrations/0007), as the user, like the quota check. Each
 * ticket is closed once, so rows only exist for questions that were counted; a failed answer gets its question back.
 */
export function supabaseCallLog(env: TutorEnv, fetchImpl: typeof fetch = (...a) => fetch(...a)): CallLog {
  return async (accessToken, ticket, record) => {
    const res = await fetchImpl(`${env.SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1/rpc/finish_coach_call`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_ANON_KEY!, authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ p_ticket: ticket, p: record }),
    });
    if (!res.ok) throw new Error(`Call log failed (${res.status})`);
  };
}

export type { TutorOutput };
