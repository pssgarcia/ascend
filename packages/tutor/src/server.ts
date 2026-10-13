import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { ModelInfo } from "@ascend/domain";
import { TutorOutputSchema, type TutorOutput } from "./contracts";
import { GatewayError, type ModelGateway, type TutorRequest } from "./gateway";
import { PROMPT_VERSION, SYSTEM_PROMPT, renderUserTurn } from "./prompt";

// Server-only entry (@ascend/tutor/server). Holds the API key; never import this from browser code.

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

  async generate(req: TutorRequest): Promise<TutorOutput> {
    let response;
    try {
      response = await this.client.messages.parse({
        model: this.model,
        max_tokens: 16000,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: renderUserTurn(req.context, req.request, req.priorIssues) }],
        output_config: { effort: "high", format: zodOutputFormat(TutorOutputSchema) },
      });
    } catch (e) {
      if (e instanceof Anthropic.APIError) throw new GatewayError("api", `Model request failed (${e.status ?? "network"}): ${e.message}`);
      throw e;
    }
    if (response.stop_reason === "refusal") throw new GatewayError("refusal", "The model declined this request");
    if (response.stop_reason === "max_tokens") throw new GatewayError("truncated", "The model response was cut off");
    if (!response.parsed_output) throw new GatewayError("unparseable", "The model response did not match the expected format");
    return response.parsed_output;
  }
}


// ---------------------------------------------------------------------------
// HTTP-agnostic request handler used by the serverless function and the dev server.
// It can only call the model. It has no access to user data beyond the request body.
// ---------------------------------------------------------------------------

export interface TutorEnv {
  ANTHROPIC_API_KEY?: string;
  TUTOR_MODEL?: string;
  /** When set, requests must send the same value in the x-app-token header. Deters casual abuse of the key; it is not user authentication. */
  APP_TOKEN?: string;
}

export interface HandlerResult {
  status: number;
  json: unknown;
}

const MAX_BODY_CHARS = 600_000;

export function tutorStatus(env: TutorEnv): HandlerResult {
  return { status: 200, json: { configured: Boolean(env.ANTHROPIC_API_KEY), model: env.TUTOR_MODEL ?? DEFAULT_MODEL } };
}

function isStringArray(v: unknown, maxLen: number, maxItems: number): v is string[] {
  return Array.isArray(v) && v.length <= maxItems && v.every((x) => typeof x === "string" && x.length <= maxLen);
}

/** Constant-time string comparison. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Fixed-window in-memory limiter keyed by caller (IP or token). One instance per server process; expired keys are swept. */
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
  gatewayFactory?: (env: TutorEnv) => ModelGateway,
  meta: { token?: string | null } = {},
): Promise<HandlerResult> {
  if (env.APP_TOKEN && !(typeof meta.token === "string" && safeEqual(env.APP_TOKEN, meta.token))) {
    return { status: 401, json: { error: "unauthorized", message: "Missing or invalid app token" } };
  }
  const key = env.ANTHROPIC_API_KEY;
  if (!key && !gatewayFactory) return { status: 503, json: { error: "not_configured", message: "The coach is not configured on this server (missing API key)." } };

  const o = body as { request?: unknown; context?: unknown; priorIssues?: unknown } | null;
  if (!o || typeof o !== "object") return { status: 400, json: { error: "bad_request", message: "Expected a JSON object" } };
  if (typeof o.request !== "string" || o.request.trim().length === 0 || o.request.length > 2000) {
    return { status: 400, json: { error: "bad_request", message: "request must be 1-2000 characters" } };
  }
  if (!o.context || typeof o.context !== "object" || Array.isArray(o.context)) return { status: 400, json: { error: "bad_request", message: "context is required" } };
  if (JSON.stringify(o.context).length > MAX_BODY_CHARS) return { status: 413, json: { error: "too_large", message: "context is too large" } };
  if (o.priorIssues !== undefined && !isStringArray(o.priorIssues, 600, 40)) return { status: 400, json: { error: "bad_request", message: "priorIssues is invalid" } };

  const gateway = gatewayFactory ? gatewayFactory(env) : new AnthropicGateway({ apiKey: key, model: env.TUTOR_MODEL });
  try {
    const output = await gateway.generate({ request: o.request, context: o.context as never, priorIssues: o.priorIssues as string[] | undefined });
    return { status: 200, json: { output, model: gateway.info } };
  } catch (e) {
    if (e instanceof GatewayError) {
      const status = e.code === "refusal" ? 422 : 502;
      return { status, json: { error: e.code, message: e.message } };
    }
    return { status: 500, json: { error: "internal", message: "Unexpected error" } };
  }
}

export type { TutorOutput };
