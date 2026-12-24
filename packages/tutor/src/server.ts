import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { ModelInfo } from "@ascend/domain";
import OpenAI from "openai";
import { z } from "zod";
import { zodTextFormat } from "openai/helpers/zod";
import { runCoach, type CoachRun } from "./ask";
import { MAX_HISTORY_TURNS, MAX_TURN_CHARS, ReplyContextSchema, TutorModelOutputSchema, type ChatTurn, type TrainingContext, type TutorOutput } from "./contracts";
import { GatewayError, type CoachQuestion } from "./gateway";
import { remainingBudgetMs, type ModelExecution, type ModelGateway, type ModelResult, type TutorRequest } from "./model";
import { exceptionClassOf, summarizeIssues, traceStage, upstreamFacts, type CoachErrorCategory, type CoachObserver, type CoachStage, type ExceptionClass } from "./observability";
import { PROMPT_VERSION, SYSTEM_PROMPT, renderUserTurn, renderUserTurnParts } from "./prompt";
import { WeekReadingSchema } from "./weekly";
import { WEEKLY_PROMPT_VERSION, WEEKLY_SYSTEM_PROMPT, renderWeek, type WeeklyGateway, type WeeklyRequest, type WeeklyResult } from "./weeklyReading";

// Server-only entry (@ascend/tutor/server). Holds the API key, the prompt and the coach loop; never import this
// from app code (test/boundary.test.ts and scripts/check-web-bundle.mjs enforce it).

export { InProcessCoach, runCoach, type CoachRun } from "./ask";
export { ScriptedGateway, type ModelExecution, type ModelGateway, type ModelResult, type TokenUsage, type TutorRequest } from "./model";
export * from "./observability";
export * from "./generations";
export * from "./generationRepository";
export { PROMPT_VERSION, SYSTEM_PROMPT, renderUserTurn, renderUserTurnParts } from "./prompt";
export * from "./weeklyReading";
export * from "./weeklySummary";

export const DEFAULT_MODEL = "claude-opus-5-5";

/**
 * Default model on OpenRouter: the pinned DeepSeek V4.1 Flash build that the Contract A, concise-UX and conversational
 * benchmarks ran on (D122 in docs/DECISIONS.md). An explicit TUTOR_MODEL
 * still wins; the unversioned alias is not the default because it was not what was benchmarked.
 */
export const DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-v4.1-flash-1017";
export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * Privacy policy sent with EVERY OpenRouter request, including the repair attempt: only endpoints with zero data
 * retention, that do not collect or train on prompts, and that support every parameter we send (structured output).
 * If no endpoint qualifies the call fails (fail closed); the policy is never relaxed and there is no fallback model.
 */
export const OPENROUTER_PROVIDER_POLICY = Object.freeze({ zdr: true, data_collection: "deny", require_parameters: true } as const);

/** Reasoning models spend part of the budget thinking: below this the answer is cut off (seen in the Contract A benchmark at 4000). */
export const MIN_OUTPUT_TOKENS = 8000;
export const MAX_OUTPUT_TOKENS = 32000;
/** The OpenRouter default: what the passing benchmarks requested (8000 truncated volume answers). TUTOR_MAX_OUTPUT_TOKENS overrides it. */
export const DEFAULT_OPENROUTER_MAX_OUTPUT_TOKENS = 16_000;
/** Per model call. A Vercel function stops at its own maxDuration, so keep this below it. */
export const DEFAULT_TIMEOUT_MS = 55_000;
/** The configured duration of the tutor function (vercel.json functions["api/tutor.js"].maxDuration, checked by a test). */
export const TUTOR_FUNCTION_BUDGET_MS = 60_000;
/** Kept free at the end of an invocation for shaping the response and closing the quota ticket. */
export const DEADLINE_RESERVE_MS = 3_000;

// Provider errors: classified, with fixed public messages (an upstream message may carry provider internals)

/**
 * Maps an SDK error to a GatewayError without copying the provider's text. The upstream HTTP status is classified here,
 * before the error is replaced by a fixed public message, so an operator can tell a credit problem (402) from a bad key
 * (401/403) from a rejected request (400) and from a rate limit (429). 402 means "credit admission" only on OpenRouter.
 */
export function classifyProviderError(e: unknown, provider?: TutorProvider): GatewayError | undefined {
  const status = (e as { status?: unknown } | null)?.status;
  const name = (e as { constructor?: { name?: string } } | null)?.constructor?.name ?? "";
  const message = String((e as { message?: unknown } | null)?.message ?? "");
  // APIUserAbortError: the only signal aborted here is the server's own deadline, never a client's.
  if (/Timeout/i.test(name) || name === "APIUserAbortError" || /timed? ?out/i.test(message)) return new GatewayError("timeout", "The coach model took too long to answer");
  if (typeof status === "number") {
    if (provider === "openrouter" && status === 402) return new GatewayError("provider_billing", "The coach is temporarily unavailable");
    // OpenRouter answers 404 "No endpoints found matching your data policy" when no zero-retention endpoint is available.
    if ((status === 404 || status === 400) && /data policy|zero.?data|zdr|no endpoints?|require_parameters|support the (requested|provided)/i.test(message)) {
      return new GatewayError("provider_policy", "No private (zero data retention) model endpoint is available right now");
    }
    if (status === 429) return new GatewayError("provider_rate_limited", "The coach model is busy right now");
    if (status === 400) return new GatewayError("provider_bad_request", "The coach could not answer now; try rephrasing your message");
    if (status === 401 || status === 403) return new GatewayError("provider_auth", "The coach is temporarily unavailable");
    if (status >= 500 || status === 408 || status === 404) return new GatewayError("provider_unavailable", "The coach model is unavailable right now");
    return new GatewayError("api", "The coach model request failed");
  }
  if (/APIConnection|fetch failed|ECONN|ENOTFOUND|network/i.test(name + " " + message)) return new GatewayError("provider_unavailable", "The coach model is unavailable right now");
  return undefined;
}

const isZodError = (e: unknown): e is { name: string; issues: ReadonlyArray<{ path?: ReadonlyArray<PropertyKey>; code?: unknown }> } =>
  (e as { name?: unknown } | null)?.name === "ZodError" && Array.isArray((e as { issues?: unknown }).issues);

/**
 * A SyntaxError (the model's JSON is malformed) or a ZodError (it parsed but broke the schema or a bound) raised by the SDK's
 * structured parse is an OUTPUT failure. Only ever called on what the structured-parse call itself threw: request JSON,
 * auth and programming errors elsewhere are never reinterpreted.
 */
function classifyOutputFailure(e: unknown): GatewayError | undefined {
  if (e instanceof SyntaxError) return new GatewayError("unparseable", "The model response did not match the expected format");
  if (isZodError(e)) return new GatewayError("invalid_output", "The coach could not produce a reliable answer; try rephrasing the question");
  return undefined;
}

// Per-call observation. The context travels with the async call (AsyncLocalStorage), so two requests interleaved on
// one instance never see each other's observer, and nothing is stored globally.

interface CallContext {
  observer?: CoachObserver;
  base: { attempt: number; aggregator: "openrouter" | "openai" | "anthropic"; requested_model: string };
  request?: ReturnType<typeof traceStage>;
  parse?: ReturnType<typeof traceStage>;
  sawResponse: boolean;
  httpStatus?: number;
}
const callContext = new AsyncLocalStorage<CallContext>();

/**
 * Wraps the SDK's fetch to record when HTTP headers arrive and their status, BEFORE the SDK parses anything or raises.
 * It never reads or clones a body and does not change transport or retry behaviour.
 */
export function observedFetch(inner: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await inner(input, init);
    const ctx = callContext.getStore();
    if (ctx) {
      ctx.sawResponse = true;
      ctx.httpStatus = res.status;
      ctx.request?.end({ upstream_http_status: res.status });
      if (res.ok) {
        ctx.observer?.({ ...ctx.base, stage: "provider_response", phase: "end", outcome: "ok", upstream_http_status: res.status });
        ctx.parse = traceStage(ctx.observer, "parse", ctx.base);
      }
    }
    return res;
  }) as typeof fetch;
}

/** Starts the observation of one model call, or refuses when the invocation budget is already spent. */
function beginCall(provider: "openrouter" | "openai" | "anthropic", model: string, configuredTimeoutMs: number, execution: ModelExecution | undefined): { ctx: CallContext; budgetMs: number } {
  const base = { attempt: execution?.attempt ?? 1, aggregator: provider, requested_model: model };
  const budgetMs = Math.min(configuredTimeoutMs, remainingBudgetMs(execution));
  // No attempt starts once the shared deadline has passed (and none is given more time than is left).
  if (!(budgetMs > 0)) {
    execution?.observer?.({ ...base, stage: "provider_request", phase: "skipped", outcome: "skipped", error_category: "timeout" });
    throw new GatewayError("timeout", "The coach model took too long to answer");
  }
  return { ctx: { observer: execution?.observer, base, sawResponse: false }, budgetMs: Math.floor(budgetMs) };
}

/** Records how a model call failed (safe facts only) and returns the GatewayError the caller should throw, or the raw error for a bug. */
function failCall(ctx: CallContext, e: unknown, provider: TutorProvider): unknown {
  const classified = classifyProviderError(e, provider) ?? classifyOutputFailure(e);
  const facts = upstreamFacts(e);
  const status = facts.status ?? ctx.httpStatus;
  const common = { error_category: (classified?.code ?? "internal") as CoachErrorCategory, exception_class: exceptionClassOf(e) };
  if (ctx.parse) {
    // Headers said 2xx; the body or the structured parse failed.
    ctx.parse.fail({ ...common, ...(isZodError(e) ? { issues: summarizeIssues(e.issues) } : {}) });
  } else if (status !== undefined) {
    if (!ctx.sawResponse) ctx.request?.end({ upstream_http_status: status });
    ctx.observer?.({ ...ctx.base, stage: "provider_response", phase: "error", outcome: "error", upstream_http_status: status, upstream_code: facts.code ?? null, ...(facts.limitSource ? { limit_source: facts.limitSource } : {}), ...common });
  } else {
    ctx.request?.fail({ ...common, upstream_http_status: null });
  }
  if (!classified) return e;
  return new GatewayError(classified.code, classified.message, undefined, status === undefined ? undefined : { httpStatus: status });
}

/** One structured answer asked of a model, whatever it is about. */
interface StructuredCall<T> {
  promptVersion: string;
  schema: z.ZodType<T>;
}
type Answered<T> = Omit<ModelResult, "output"> & { output: T };

/**
 * Anthropic implementation. Server-side only (holds the API key). Uses structured outputs, so forced
 * tool use is not needed (it is rejected by the current models).
 */
export class AnthropicGateway implements ModelGateway, WeeklyGateway {
  readonly info: ModelInfo;
  private client: Anthropic;
  private model: string;
  private timeoutMs: number;

  constructor(options: { apiKey?: string; model?: string; client?: Anthropic; timeoutMs?: number } = {}) {
    this.model = options.model ?? DEFAULT_MODEL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    // No transport retries: a failed call is reported, never silently repeated (and billed) by the SDK.
    this.client = options.client ?? new Anthropic({ ...(options.apiKey ? { apiKey: options.apiKey } : {}), maxRetries: 0, timeout: this.timeoutMs, fetch: observedFetch((...a) => fetch(...a)) });
    this.info = { provider: "anthropic", model: this.model, promptVersion: PROMPT_VERSION };
  }

  async generate(req: TutorRequest, execution?: ModelExecution): Promise<ModelResult> {
    // Prompt caching (D67): breakpoints after the training context (reused by the next questions of the chat while the
    // data is unchanged) and after the request (reused by the retry). The system prompt is part of both prefixes.
    return this.call({ promptVersion: PROMPT_VERSION, schema: TutorModelOutputSchema }, SYSTEM_PROMPT, () => {
      const parts = renderUserTurnParts(req.context, req.request, req.priorIssues, req.history, req.replyContext);
      const content: Anthropic.TextBlockParam[] = [
        { type: "text", text: parts.context, cache_control: { type: "ephemeral" } },
        { type: "text", text: parts.turn, cache_control: { type: "ephemeral" } },
      ];
      if (parts.problems) content.push({ type: "text", text: parts.problems });
      return content;
    }, execution);
  }

  async readWeek(req: WeeklyRequest, execution?: ModelExecution): Promise<WeeklyResult> {
    return this.call({ promptVersion: WEEKLY_PROMPT_VERSION, schema: WeekReadingSchema }, WEEKLY_SYSTEM_PROMPT, () => [{ type: "text", text: renderWeek(req) }], execution);
  }

  private async call<T>({ promptVersion, schema }: StructuredCall<T>, system: string, render: () => Anthropic.TextBlockParam[], execution?: ModelExecution): Promise<Answered<T>> {
    const { ctx, budgetMs } = beginCall("anthropic", this.model, this.timeoutMs, execution);
    const build = traceStage(ctx.observer, "prompt_build", ctx.base);
    const content = render();
    build.end({ prompt_version: promptVersion });
    ctx.request = traceStage(ctx.observer, "provider_request", ctx.base);
    let response;
    try {
      response = await callContext.run(ctx, () =>
        this.client.messages.parse(
          {
            model: this.model,
            max_tokens: 16000,
            system,
            messages: [{ role: "user", content }],
            output_config: { effort: "high", format: zodOutputFormat(schema) },
          },
          { timeout: budgetMs, signal: AbortSignal.timeout(budgetMs + 500) },
        ),
      );
    } catch (e) {
      throw failCall(ctx, e, "anthropic");
    }
    const bad = response.stop_reason === "refusal" ? new GatewayError("refusal", "The model declined this request") : response.stop_reason === "max_tokens" ? new GatewayError("truncated", "The model response was cut off") : !response.parsed_output ? new GatewayError("unparseable", "The model response did not match the expected format") : undefined;
    if (bad) {
      ctx.parse?.fail({ error_category: bad.code });
      throw bad;
    }
    const u = response.usage;
    ctx.parse?.end({ returned_model: response.model, input_tokens: u?.input_tokens, output_tokens: u?.output_tokens });
    // Anthropic reports uncached input apart from cache reads and writes; inputTokens is the total, as for OpenAI.
    const read = u?.cache_read_input_tokens ?? 0;
    const written = u?.cache_creation_input_tokens ?? 0;
    return { output: response.parsed_output!, model: response.model, usage: u && { inputTokens: u.input_tokens + read + written, outputTokens: u.output_tokens, cachedInputTokens: read, cacheWriteTokens: written, reasoningTokens: 0 } };
  }
}

export const DEFAULT_OPENAI_MODEL = "gpt-5.5";

/**
 * Routing key for the provider's prompt cache (#84): a digest of the cacheable prefix (prompt version and training
 * context), so every question about the same data lands where that prefix is already cached. Without it OpenRouter
 * spreads the questions of a conversation across upstream providers and the cache never hits. It names no account.
 */
export function cacheSessionKey(context: TrainingContext): string {
  const prefix = renderUserTurnParts(context, "").context;
  return `coach-${createHash("sha256").update(`${PROMPT_VERSION}\n${prefix}`).digest("hex").slice(0, 32)}`;
}

export type ReasoningEffort = "minimal" | "low" | "medium" | "high";

export interface OpenAIGatewayOptions {
  apiKey?: string;
  model?: string;
  client?: OpenAI;
  /** "openrouter" sends the privacy policy and reports itself as such; "openai" is any other OpenAI-compatible endpoint. */
  provider?: "openai" | "openrouter";
  baseURL?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  /** How much the model reasons before answering; undefined leaves the provider's default. */
  reasoningEffort?: ReasoningEffort;
  /** OpenRouter attribution headers (optional). */
  referer?: string;
  appTitle?: string;
  /** The transport under the SDK (tests mock it, so the real SDK parser runs). Ignored when `client` is given. */
  fetch?: typeof fetch;
}

/**
 * OpenAI-compatible implementation (Responses API with a strict structured output): OpenAI itself, or OpenRouter. Same
 * prompt and contract as Anthropic. The client never retries (maxRetries 0) and has a timeout.
 */
export class OpenAIGateway implements ModelGateway, WeeklyGateway {
  readonly info: ModelInfo;
  private client: OpenAI;
  private model: string;
  private provider: "openai" | "openrouter";
  private maxOutputTokens: number;
  private timeoutMs: number;
  private reasoningEffort: ReasoningEffort | undefined;

  constructor(options: OpenAIGatewayOptions = {}) {
    this.reasoningEffort = options.reasoningEffort;
    this.provider = options.provider ?? "openai";
    this.model = options.model ?? (this.provider === "openrouter" ? DEFAULT_OPENROUTER_MODEL : DEFAULT_OPENAI_MODEL);
    const defaultTokens = this.provider === "openrouter" ? DEFAULT_OPENROUTER_MAX_OUTPUT_TOKENS : MIN_OUTPUT_TOKENS;
    this.maxOutputTokens = Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, Math.floor(options.maxOutputTokens ?? defaultTokens)));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const headers: Record<string, string> = {};
    if (options.referer) headers["HTTP-Referer"] = options.referer;
    if (options.appTitle) headers["X-Title"] = options.appTitle;
    const baseURL = options.baseURL ?? (this.provider === "openrouter" ? DEFAULT_OPENROUTER_BASE_URL : undefined);
    const inner = options.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.client =
      options.client ??
      new OpenAI({
        ...(options.apiKey ? { apiKey: options.apiKey } : {}),
        ...(baseURL ? { baseURL } : {}),
        maxRetries: 0,
        timeout: this.timeoutMs,
        fetch: observedFetch(inner),
        ...(Object.keys(headers).length ? { defaultHeaders: headers } : {}),
      });
    this.info = { provider: this.provider, model: this.model, promptVersion: PROMPT_VERSION };
  }

  /** The request body, exposed for tests: what leaves for the provider. */
  buildParams(req: TutorRequest) {
    const input = renderUserTurn(req.context, req.request, req.priorIssues, req.history, req.replyContext);
    return this.params(TutorModelOutputSchema, "coach_reply", SYSTEM_PROMPT, input, cacheSessionKey(req.context));
  }

  buildWeekParams(req: WeeklyRequest) {
    return this.params(WeekReadingSchema, "week_reading", WEEKLY_SYSTEM_PROMPT, renderWeek(req));
  }

  private params<T>(schema: z.ZodType<T>, name: string, instructions: string, input: string, cacheKey?: string) {
    return {
      model: this.model,
      max_output_tokens: this.maxOutputTokens,
      instructions,
      input,
      text: { format: zodTextFormat(schema, name) },
      ...(this.reasoningEffort ? { reasoning: { effort: this.reasoningEffort } } : {}),
      // OpenRouter-only routing preferences, on every call. No `models` fallback list: one model, or fail closed.
      ...(this.provider === "openrouter" ? { provider: { ...OPENROUTER_PROVIDER_POLICY }, ...(cacheKey ? { session_id: cacheKey } : {}) } : {}),
      ...(this.provider === "openai" && cacheKey ? { prompt_cache_key: cacheKey } : {}),
    };
  }

  async generate(req: TutorRequest, execution?: ModelExecution): Promise<ModelResult> {
    return this.call({ promptVersion: PROMPT_VERSION, schema: TutorModelOutputSchema }, () => this.buildParams(req), execution);
  }

  async readWeek(req: WeeklyRequest, execution?: ModelExecution): Promise<WeeklyResult> {
    return this.call({ promptVersion: WEEKLY_PROMPT_VERSION, schema: WeekReadingSchema }, () => this.buildWeekParams(req), execution);
  }

  private async call<T>({ promptVersion }: StructuredCall<T>, render: () => ReturnType<typeof this.params<T>>, execution?: ModelExecution): Promise<Answered<T>> {
    const { ctx, budgetMs } = beginCall(this.provider, this.model, this.timeoutMs, execution);
    const build = traceStage(ctx.observer, "prompt_build", ctx.base);
    let params: ReturnType<typeof render>;
    try {
      params = render();
      build.end({ prompt_version: promptVersion });
    } catch (e) {
      build.fail({ exception_class: exceptionClassOf(e) });
      throw e;
    }
    ctx.request = traceStage(ctx.observer, "provider_request", ctx.base);
    let response;
    try {
      // `provider` is an OpenRouter extension of the Responses API body, unknown to the OpenAI SDK's types. The signal is
      // this call's own deadline (the SDK's timeout covers up to the headers; this one also covers reading the body).
      response = await callContext.run(ctx, () => this.client.responses.parse(params, { timeout: budgetMs, signal: AbortSignal.timeout(budgetMs + 500) }));
    } catch (e) {
      throw failCall(ctx, e, this.provider);
    }
    const refused = response.output.some((item) => item.type === "message" && item.content.some((c) => c.type === "refusal"));
    const bad = refused ? new GatewayError("refusal", "The model declined this request") : response.status === "incomplete" ? new GatewayError("truncated", "The model response was cut off") : !response.output_parsed ? new GatewayError("unparseable", "The model response did not match the expected format") : undefined;
    if (bad) {
      ctx.parse?.fail({ error_category: bad.code });
      throw bad;
    }
    const u = response.usage;
    const cost = (u as { cost?: unknown } | undefined)?.cost;
    const returned = typeof response.model === "string" && response.model ? response.model : undefined;
    const endpoint = (response as { provider?: unknown }).provider;
    ctx.parse?.end({
      ...(returned ? { returned_model: returned } : {}),
      endpoint_provider: typeof endpoint === "string" ? endpoint : null,
      input_tokens: u?.input_tokens,
      output_tokens: u?.output_tokens,
      reasoning_tokens: u?.output_tokens_details?.reasoning_tokens,
      cost_usd: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
    });
    return {
      output: response.output_parsed!,
      // The model that actually ran (OpenRouter reports it), not just the one asked for.
      model: returned,
      costUsd: typeof cost === "number" && Number.isFinite(cost) ? cost : undefined,
      usage: u && { inputTokens: u.input_tokens, outputTokens: u.output_tokens, cachedInputTokens: u.input_tokens_details?.cached_tokens ?? 0, cacheWriteTokens: u.input_tokens_details?.cache_write_tokens ?? 0, reasoningTokens: u.output_tokens_details?.reasoning_tokens ?? 0 },
    };
  }
}

// HTTP-agnostic request handler used by the serverless function and the dev server.
// It can only call the model. It has no access to user data beyond the request body.

/** Server settings. Only TUTOR_* name the model provider (no ANTHROPIC_API_KEY / OPENAI_API_KEY). */
export interface TutorEnv {
  /** "openrouter" (default), "openai" (any OpenAI-compatible endpoint) or "anthropic". */
  TUTOR_PROVIDER?: string;
  /** Key for the chosen provider. */
  TUTOR_API_KEY?: string;
  /** OpenAI-compatible base URL (default https://openrouter.ai/api/v1 for openrouter); ignored for anthropic. */
  TUTOR_BASE_URL?: string;
  /** Model id (default deepseek/deepseek-v4.1-flash-1017 on openrouter). */
  TUTOR_MODEL?: string;
  /** Per model call, milliseconds (default 55000). */
  TUTOR_TIMEOUT_MS?: string;
  /** Output token cap (default 16000 on openrouter, 8000 elsewhere; never below 8000). */
  TUTOR_MAX_OUTPUT_TOKENS?: string;
  /** OpenRouter attribution headers (optional). */
  TUTOR_HTTP_REFERER?: string;
  TUTOR_APP_TITLE?: string;
  /** The app's Supabase project: requests must carry a signed-in user's access token from it. */
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  /** Emergency cap on coach questions per user per day: it can only lower the plan's daily limit (0017), never raise it. */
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
  /**
   * Safe facts for the host's single end-of-request record: where it failed and the closed error category. Never text from
   * the model, the user or the provider.
   */
  diag?: { failedStage?: CoachStage; errorCategory?: CoachErrorCategory; attempts?: number; requestId?: string; exceptionClass?: ExceptionClass };
}

/**
 * What is left of the person's coach quota, sent with every answer and every 429 (docs/specs/pro.md 2.1): today, in the last
 * 30 days, in the annual bonus, and when the daily quota renews (next midnight in Sao Paulo, ISO time).
 */
export interface CoachQuota {
  left: number;
  left_30d: number;
  bonus_left: number;
  renews_at: string;
}

/**
 * A ticket counts one question for the user and is closed once by the call log (which refunds a failed answer).
 * `plan_required`: the plan has no coach (or Pro is not available to the person); `over_quota`: the day, the 30 days and
 * the bonus are used up. Both are refused before anything is counted.
 */
export type QuotaCheck = (
  accessToken: string,
) => Promise<{ ticket: string; quota: CoachQuota } | { refused: "plan_required" | "over_quota"; quota: CoachQuota } | "unauthorized">;

/** Who the access token belongs to, as Supabase Auth says; "unauthorized" for a missing, forged or expired token. */
export type UserCheck = (accessToken: string) => Promise<{ id: string } | "unauthorized">;

// A real context is well under 100k characters (buildContext caps exercises, sessions and the catalog); everything past
// that would only be paid model input (D71).
export const MAX_CONTEXT_CHARS = 200_000;
const MAX_STRING_CHARS = 2_000;
const MAX_DEPTH = 12;

export const PLAN_REQUIRED_MESSAGE = "The AI coach is part of Ascend Pro";
export const QUOTA_EXCEEDED_MESSAGE = "You reached today's limit of coach questions. Try again tomorrow.";

/** The server's COACH_DAILY_LIMIT, an emergency cap below the plan's limit; null (no cap) when unset or invalid. */
export function dailyCap(env: TutorEnv): number | null {
  const n = Number(env.COACH_DAILY_LIMIT);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

/** The quota fields of a database answer (0017 `coach_reserve`), with anything missing read as nothing left. */
export function quotaOf(raw: unknown): CoachQuota {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    left: count(r.left_today ?? r.left),
    left_30d: count(r.left_30d),
    bonus_left: count(r.bonus_left),
    renews_at: typeof r.renews_at === "string" && Number.isFinite(Date.parse(r.renews_at)) ? new Date(r.renews_at).toISOString() : "",
  };
}

export const authConfigured = (env: TutorEnv) => Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY);

export type TutorProvider = "openrouter" | "openai" | "anthropic";
/** The configured provider; undefined for an unrecognized TUTOR_PROVIDER (fail closed rather than guess). */
export function providerOf(env: TutorEnv): TutorProvider | undefined {
  const p = (env.TUTOR_PROVIDER?.trim().toLowerCase() || "openrouter") as string;
  return p === "openrouter" || p === "openai" || p === "anthropic" ? p : undefined;
}
export const providerKey = (env: TutorEnv) => (providerOf(env) ? env.TUTOR_API_KEY : undefined);

const positiveInt = (v: string | undefined): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
};

/** The model gateway for the configured provider. */
export function createGateway(env: TutorEnv): ModelGateway & WeeklyGateway {
  const provider = providerOf(env);
  if (!provider) throw new GatewayError("api", "Unknown TUTOR_PROVIDER");
  const model = env.TUTOR_MODEL?.trim() || undefined;
  const timeoutMs = positiveInt(env.TUTOR_TIMEOUT_MS);
  if (provider === "anthropic") return new AnthropicGateway({ apiKey: env.TUTOR_API_KEY, model, timeoutMs });
  return new OpenAIGateway({
    apiKey: env.TUTOR_API_KEY,
    model,
    provider,
    baseURL: env.TUTOR_BASE_URL?.trim() || undefined,
    timeoutMs,
    maxOutputTokens: positiveInt(env.TUTOR_MAX_OUTPUT_TOKENS),
    referer: env.TUTOR_HTTP_REFERER?.trim() || undefined,
    appTitle: env.TUTOR_APP_TITLE?.trim() || undefined,
  });
}

/**
 * Says only whether the coach can answer: no keys or settings. Configured is not available: the provider is not
 * probed (that would spend money on every status check), so a question may still end in 429, 502 or a timeout.
 */
export function tutorStatus(env: TutorEnv): HandlerResult {
  return { status: 200, json: { configured: Boolean(providerKey(env)) && authConfigured(env) } };
}

/**
 * Verifies the access token with Supabase Auth (`GET /auth/v1/user`, as the user: no service key, no JWT secret) and
 * returns the verified user id. Never trust an id sent by the client; this is the only source of identity.
 */
export function supabaseUser(env: TutorEnv, fetchImpl: typeof fetch = (...a) => fetch(...a)): UserCheck {
  return async (accessToken) => {
    const res = await fetchImpl(`${env.SUPABASE_URL!.replace(/\/+$/, "")}/auth/v1/user`, {
      method: "GET",
      headers: { apikey: env.SUPABASE_ANON_KEY!, authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 401 || res.status === 403) return "unauthorized";
    if (!res.ok) throw new Error(`Auth check failed (${res.status})`);
    const user = (await res.json()) as { id?: unknown } | null;
    if (typeof user?.id !== "string" || !user.id) return "unauthorized";
    return { id: user.id };
  };
}

/**
 * Authenticates, checks the plan and counts in one call: `consume_coach_quota` (0006, ticket since 0007, plan since 0017)
 * runs as the user, so Supabase itself rejects a missing, forged or expired token, and the server needs no service key.
 */
export function supabaseQuota(env: TutorEnv, fetchImpl: typeof fetch = (...a) => fetch(...a)): QuotaCheck {
  const limit = dailyCap(env);
  return async (accessToken) => {
    const res = await fetchImpl(`${env.SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1/rpc/consume_coach_quota`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_ANON_KEY!, authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ p_limit: limit }),
    });
    if (res.status === 401 || res.status === 403) return "unauthorized";
    if (!res.ok) throw new Error(`Quota check failed (${res.status})`);
    const out = (await res.json()) as { status?: unknown; left?: unknown; ticket?: unknown } | null;
    if (typeof out?.left !== "number") throw new Error("Quota check returned an unexpected answer");
    const quota = quotaOf(out);
    if (out.status === "plan_required") return { refused: "plan_required", quota };
    if (out.left < 0) return { refused: "over_quota", quota };
    if (typeof out.ticket !== "string") throw new Error("Quota check returned no ticket");
    return { ticket: out.ticket, quota };
  };
}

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

/** Earlier turns as the app sends them: at most the turns kept, each within the accepted length. */
function isHistory(v: unknown): v is ChatTurn[] {
  return (
    Array.isArray(v) &&
    v.length <= MAX_HISTORY_TURNS &&
    v.every((h) => !!h && typeof h === "object" && ((h as ChatTurn).role === "user" || (h as ChatTurn).role === "coach") && typeof (h as ChatTurn).text === "string" && (h as ChatTurn).text.length <= MAX_TURN_CHARS)
  );
}

export type TutorInputResult = { ok: true; question: CoachQuestion } | { ok: false; status: number; error: CoachErrorCategory; message: string };

/**
 * The checks every coach question passes before anything is counted or sent to a model: the same pure function serves the
 * synchronous endpoint and the background generation endpoints. Only these four fields are read; a user id (or anything
 * else) in the body is ignored, identity comes from the token.
 */
export function validateTutorInput(body: unknown): TutorInputResult {
  const fail = (status: number, error: CoachErrorCategory, message: string): TutorInputResult => ({ ok: false, status, error, message });
  const o = body as { request?: unknown; context?: unknown; history?: unknown; replyContext?: unknown } | null;
  if (!o || typeof o !== "object") return fail(400, "bad_request", "Expected a JSON object");
  if (typeof o.request !== "string" || o.request.trim().length === 0 || o.request.length > 2000) return fail(400, "bad_request", "request must be 1-2000 characters");
  if (!o.context || typeof o.context !== "object" || Array.isArray(o.context)) return fail(400, "bad_request", "context is required");
  if (JSON.stringify(o.context).length > MAX_CONTEXT_CHARS) return fail(413, "too_large", "context is too large");
  if (!isTrainingContext(o.context)) return fail(400, "bad_request", "context is invalid");
  if (o.history !== undefined && !isHistory(o.history)) return fail(400, "bad_request", "history is invalid");
  // An answer to a coach question: bounded context for the model, nothing else. selectedOption must be the user's actual text.
  const parsedReply = ReplyContextSchema.optional().safeParse(o.replyContext);
  if (!parsedReply.success || (parsedReply.data?.selectedOption !== undefined && parsedReply.data.selectedOption !== o.request.trim())) {
    return fail(400, "bad_request", "replyContext is invalid");
  }
  return { ok: true, question: { request: o.request, context: o.context as TrainingContext, history: o.history as ChatTurn[] | undefined, ...(parsedReply.data ? { replyContext: parsedReply.data } : {}) } };
}

/** The token from an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | null | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  return m?.[1];
}

export { createRateLimiter } from "./rateLimit";

/**
 * What the server tells the app about a failed answer: fixed text per code, never the provider's own message. The English
 * sentences are the i18n source keys of the app (apps/mobile/src/i18n/pt.ts holds the Portuguese). Upstream 401/403/402
 * answer 502/503, never 401/403, so the app does not sign the user out because of the provider's account.
 */
const TEMPORARILY_UNAVAILABLE = "The coach is temporarily unavailable; try again later";
const UNAVAILABLE = "The coach is unavailable right now; try again later";
const UNRELIABLE_ANSWER = "The coach could not prepare a reliable answer; try again";
export const GENERIC_FAILURE = "The coach could not finish right now; try again";

export const PUBLIC_ERRORS: Record<GatewayError["code"], { status: number; error: string; message: string }> = {
  refusal: { status: 422, error: "refusal", message: "The model declined this request" },
  truncated: { status: 502, error: "truncated", message: "The model response was cut off" },
  unparseable: { status: 502, error: "unparseable", message: UNRELIABLE_ANSWER },
  invalid_output: { status: 422, error: "invalid_output", message: UNRELIABLE_ANSWER },
  api: { status: 502, error: "api", message: GENERIC_FAILURE },
  unauthorized: { status: 401, error: "unauthorized", message: "Sign in to use the AI coach" },
  forbidden: { status: 403, error: "forbidden", message: "The AI coach is not available for this account yet" },
  plan_required: { status: 403, error: "plan_required", message: PLAN_REQUIRED_MESSAGE },
  rate_limited: { status: 429, error: "provider_rate_limited", message: "The coach is busy; wait a moment and try again" },
  provider_rate_limited: { status: 429, error: "provider_rate_limited", message: "The coach is busy; wait a moment and try again" },
  provider_unavailable: { status: 502, error: "provider_unavailable", message: UNAVAILABLE },
  timeout: { status: 504, error: "timeout", message: "The coach took too long to answer; you can try again" },
  provider_policy: { status: 503, error: "provider_policy", message: UNAVAILABLE },
  provider_billing: { status: 503, error: "provider_billing", message: TEMPORARILY_UNAVAILABLE },
  provider_bad_request: { status: 502, error: "provider_bad_request", message: "The coach could not answer right now; try rephrasing your message" },
  provider_auth: { status: 502, error: "provider_auth", message: TEMPORARILY_UNAVAILABLE },
};

/** One structured line per question: no keys, tokens, question text, context or answer. */
export interface CoachLogEntry {
  event: "coach_call";
  provider: string;
  model: string;
  outcome: string;
  latency_ms: number;
  attempts: number;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  cost_usd: number | null;
  swap: boolean;
  flags: string[];
}

/** The deadline of one invocation, as an absolute time: its start plus the configured duration (or an earlier platform deadline), minus the reserve. */
export function invocationDeadlineMs(startedAtMs: number, platformDeadlineMs?: number): number {
  return Math.min(startedAtMs + TUTOR_FUNCTION_BUDGET_MS, platformDeadlineMs ?? Number.POSITIVE_INFINITY) - DEADLINE_RESERVE_MS;
}

export async function handleTutorRequest(
  body: unknown,
  env: TutorEnv,
  opts: {
    authorization?: string | null;
    gatewayFactory?: (env: TutorEnv) => ModelGateway;
    quota?: QuotaCheck;
    callLog?: CallLog;
    log?: (entry: CoachLogEntry) => void;
    /** Receives the safe stage events of this request (see observability.ts). */
    observer?: CoachObserver;
    /** The request's correlation id, echoed in the result for the host's terminal record. */
    requestId?: string;
    /** Absolute time (ms, same clock as `now`) by which the whole invocation must be done: auth, quota and every model attempt. */
    deadlineMs?: number;
    now?: () => number;
  } = {},
): Promise<HandlerResult> {
  const now = opts.now ?? Date.now;
  let failedStage: CoachStage | undefined;
  let providerCalls = 0;
  // Remembers where a request failed and how many provider calls it started, whatever the host does with the events.
  const observer: CoachObserver = (ev) => {
    if (ev.phase === "error" && !ev.terminal) failedStage = ev.stage;
    if (ev.stage === "provider_request" && ev.phase === "start") providerCalls++;
    opts.observer?.(ev);
  };
  const early = (stage: CoachStage, status: number, error: CoachErrorCategory, message: string, span?: ReturnType<typeof traceStage>): HandlerResult => {
    span?.fail({ error_category: error, public_http_status: status });
    return { status, json: { error, message }, diag: { failedStage: stage, errorCategory: error, attempts: 0, requestId: opts.requestId } };
  };

  if (!providerKey(env) && !opts.gatewayFactory) return early("request_validate", 503, "not_configured", "The coach is not configured on this server (missing or unknown provider settings).");
  if (!opts.quota && !authConfigured(env)) return early("request_validate", 503, "not_configured", "The coach is not configured on this server (missing Supabase settings).");
  const token = bearerToken(opts.authorization);
  if (!token) return early("auth", 401, "unauthorized", "Sign in to use the AI coach");

  // Only these four fields are read. A user id (or anything else) in the body is ignored: identity comes from the token.
  const validate = traceStage(observer, "request_validate", {}, now);
  const input = validateTutorInput(body);
  if (!input.ok) return early("request_validate", input.status, input.error, input.message, validate);
  validate.end();

  // The quota call is the authentication (401 for a token Supabase rejects) and the plan check: a person without the
  // coach in their plan (403 plan_required) or without questions left (429) is refused before anything is counted and
  // before any provider call.
  const quotaSpan = traceStage(observer, "quota", {}, now);
  let quota: Awaited<ReturnType<QuotaCheck>>;
  try {
    quota = await (opts.quota ?? supabaseQuota(env))(token);
  } catch {
    return early("quota", 502, "auth_unavailable", "Could not check your account; try again in a moment", quotaSpan);
  }
  if (quota === "unauthorized") return early("quota", 401, "unauthorized", "Sign in to use the AI coach", quotaSpan);
  if ("refused" in quota) {
    const refused = quota.refused === "plan_required" ? early("quota", 403, "plan_required", PLAN_REQUIRED_MESSAGE, quotaSpan) : early("quota", 429, "quota_exceeded", QUOTA_EXCEEDED_MESSAGE, quotaSpan);
    return { ...refused, json: { ...(refused.json as object), ...quota.quota } };
  }
  quotaSpan.end();

  let gateway: ModelGateway;
  const started = now();
  const question = input.question;
  let result: HandlerResult;
  let run: CoachRun | undefined;
  let outcome = "ok";
  let spent: GatewayError["spent"];
  let exceptionClass: ExceptionClass | undefined;
  try {
    gateway = (opts.gatewayFactory ?? createGateway)(env);
  } catch {
    // An unusable provider setting: the question was counted, so the record below gives it back.
    gateway = { info: { provider: env.TUTOR_PROVIDER ?? "unknown", model: env.TUTOR_MODEL ?? "unknown", promptVersion: PROMPT_VERSION }, generate: () => Promise.reject(new GatewayError("api", "not configured")) };
  }
  try {
    run = await runCoach(gateway, question, now, { observer, deadlineMs: opts.deadlineMs });
    const { output, flags, retried, model } = run;
    const normalize = traceStage(observer, "normalize", {}, now);
    try {
      // Installed clients require followUpQuestions: derived here from the validated canonical question (never asked of the
      // model) and removable once no supported client needs it (see D97 in docs/DECISIONS.md).
      const wireOutput = { ...output, followUpQuestions: output.followUp ? [output.followUp.question] : [] };
      result = { status: 200, json: { output: wireOutput, flags, retried, model, ...quota.quota } };
      normalize.end();
    } catch (err) {
      normalize.fail({ exception_class: exceptionClassOf(err) });
      throw err;
    }
  } catch (e) {
    outcome = e instanceof GatewayError ? e.code : "internal";
    if (e instanceof GatewayError) {
      spent = e.spent;
      const p = PUBLIC_ERRORS[e.code];
      result = { status: p.status, json: { error: p.error, message: p.message } };
    } else {
      exceptionClass = exceptionClassOf(e);
      result = { status: 500, json: { error: "internal", message: GENERIC_FAILURE } };
    }
  }

  const durationMs = now() - started;
  const modelInfo = run?.model ?? gateway.info;
  // A log that cannot be written never fails an answer that was produced.
  try {
    (opts.log ?? defaultLog)({
      event: "coach_call",
      provider: modelInfo.provider,
      model: modelInfo.model,
      outcome,
      latency_ms: durationMs,
      attempts: run?.attempts ?? spent?.attempts ?? 1,
      input_tokens: (run?.usage ?? spent?.usage)?.inputTokens ?? 0,
      output_tokens: (run?.usage ?? spent?.usage)?.outputTokens ?? 0,
      reasoning_tokens: (run?.usage ?? spent?.usage)?.reasoningTokens ?? 0,
      cost_usd: run?.costUsd ?? null,
      swap: run?.swap ?? false,
      flags: run?.flags ?? [],
    });
  } catch {
    // Observability is best effort.
  }

  // One row per question for usage and quality metrics (D64), written with the ticket, which also gives back the
  // question when the answer failed. It runs after the response; a failed log never fails the answer.
  const record: CoachCallRecord = {
    provider: modelInfo.provider,
    model: modelInfo.model,
    prompt_version: gateway.info.promptVersion,
    status: outcome,
    duration_ms: durationMs,
    attempts: run?.attempts ?? spent?.attempts ?? 1,
    input_tokens: (run?.usage ?? spent?.usage)?.inputTokens ?? 0,
    output_tokens: (run?.usage ?? spent?.usage)?.outputTokens ?? 0,
    cached_input_tokens: (run?.usage ?? spent?.usage)?.cachedInputTokens ?? 0,
    cache_write_input_tokens: (run?.usage ?? spent?.usage)?.cacheWriteTokens ?? 0,
    reasoning_tokens: (run?.usage ?? spent?.usage)?.reasoningTokens ?? 0,
    // Columns kept from before Contract A: "proposals" counts the swap proposal that stood, "rejected" the ones dropped.
    proposals: run?.swap ? 1 : 0,
    rejected: run?.flags.filter((f) => f.startsWith("swap_dropped")).length ?? 0,
    issue_codes: run?.issueCodes ?? spent?.issueCodes ?? [],
    history_turns: question.history?.length ?? 0,
  };
  const after = (async () => {
    const finalize = traceStage(opts.observer, "quota_finalize", {}, now);
    try {
      await (opts.callLog ?? supabaseCallLog(env))(token, quota.ticket, record);
      finalize.end();
    } catch {
      // Metrics are best effort.
      finalize.fail({ error_category: "api" });
    }
  })();
  const diag: NonNullable<HandlerResult["diag"]> = {
    ...(outcome === "ok" ? {} : { failedStage: failedStage ?? "context_engine", errorCategory: outcome as CoachErrorCategory }),
    attempts: providerCalls,
    requestId: opts.requestId,
    ...(exceptionClass ? { exceptionClass } : {}),
  };
  return { ...result, after, diag };
}

function defaultLog(entry: CoachLogEntry): void {
  console.log(JSON.stringify(entry));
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
