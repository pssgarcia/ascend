import { CoachAnswerSchema, MAX_HISTORY_TURNS, MAX_TURN_CHARS, type ChatTurn, type CoachAnswer, type ReplyContext, type TokenUsage, type TrainingContext } from "./contracts";

export type GatewayErrorCode =
  | "refusal"
  | "truncated"
  | "unparseable"
  | "invalid_output"
  | "api"
  | "unauthorized"
  | "forbidden"
  | "plan_required"
  | "rate_limited"
  | "provider_unavailable"
  | "timeout"
  | "provider_policy"
  | "provider_billing"
  | "provider_bad_request"
  | "provider_auth"
  | "provider_rate_limited";

export class GatewayError extends Error {
  constructor(
    /**
     * refusal / truncated / unparseable / invalid_output: the model answered, but not usably (fail closed).
     * api: other failure. unauthorized / forbidden: not signed in / not allowed to use the coach.
     * plan_required: signed in, but the person's plan has no coach (Ascend Pro, docs/specs/pro.md 2.1).
     * rate_limited: daily quota or provider limit. provider_unavailable / timeout: the model provider was down or slow.
     * provider_policy: no provider endpoint satisfies the privacy policy (zero data retention); never relaxed.
     * provider_billing / provider_bad_request / provider_auth / provider_rate_limited: the model provider refused the call
     * (credit admission, a request it rejected, our key, its own rate limit). They are NOT the user's own sign-in or daily
     * quota (unauthorized / forbidden / rate_limited), so the app never signs the user out because of them.
     */
    readonly code: GatewayErrorCode,
    message: string,
    /** What a failed run already cost (tokens, attempts, check codes), so the metrics still see it. */
    readonly spent?: { usage: TokenUsage; attempts: number; issueCodes: string[] },
    /** Safe, bounded operator diagnostics (never provider text): the request id and the upstream HTTP status. */
    readonly diagnostics?: { requestId?: string; httpStatus?: number },
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

/**
 * Where the app sends a question for the AI coach. The prompt, the model call and the retry loop live on the
 * server (@ascend/tutor/server), so none of them ship in the app.
 */
export interface CoachQuestion {
  request: string;
  context: TrainingContext;
  /** Earlier messages of the same conversation, oldest first. */
  history?: ChatTurn[];
  /** Set when `request` answers a question the coach asked. Context for the answer only; never authorization or swap consent. */
  replyContext?: ReplyContext;
}

export interface CoachBackend {
  ask(req: CoachQuestion): Promise<CoachAnswer>;
}

/** The most recent turns, each cut to the length the server accepts. */
export function trimHistory(history: ChatTurn[] = []): ChatTurn[] {
  return history.slice(-MAX_HISTORY_TURNS).map((h) => ({ role: h.role, text: h.text.slice(0, MAX_TURN_CHARS) }));
}

/**
 * App-side backend: sends the request to the coach server, which holds the API key, signed with the user's
 * Supabase session. The response is re-validated here, so a bad or tampered response can never become a recommendation.
 */
export interface RemoteConfig {
  endpoint: string;
  /** The signed-in user's access token (Supabase); undefined when signed out. */
  accessToken: () => Promise<string | undefined>;
  /**
   * Diagnostic labels sent as headers with each question (never authentication, never part of the prompt). Optional:
   * older callers and tests work without it.
   */
  requestMetadata?: () => CoachRequestMetadata;
}

/** Public correlation labels for one HTTP question: a fresh UUID, the app build and the wire schema. No device or user id. */
export type CoachRequestMetadata = {
  requestId: string;
  appBuild: string;
  schemaVersion: "coach.followup.v1";
};

/** Error codes the server may answer with that the app handles by name. */
const SERVER_ERRORS: ReadonlySet<string> = new Set([
  "refusal",
  "truncated",
  "unparseable",
  "invalid_output",
  "provider_unavailable",
  "timeout",
  "provider_policy",
  "provider_billing",
  "provider_bad_request",
  "provider_auth",
  "provider_rate_limited",
]);

export class RemoteCoach implements CoachBackend {
  private config: () => RemoteConfig;
  constructor(
    config: RemoteConfig | (() => RemoteConfig),
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {
    this.config = typeof config === "function" ? config : () => config;
  }

  async status(): Promise<{ configured: boolean; generations: boolean }> {
    try {
      const res = await this.fetchImpl(this.config().endpoint, { method: "GET" });
      if (!res.ok) return { configured: false, generations: false };
      const body = (await res.json()) as { configured?: unknown; generations?: unknown };
      return { configured: body.configured === true, generations: body.generations === true };
    } catch {
      return { configured: false, generations: false };
    }
  }

  async ask(req: CoachQuestion): Promise<CoachAnswer> {
    const { endpoint, accessToken } = this.config();
    const token = await accessToken();
    if (!token) throw new GatewayError("unauthorized", "Sign in to use the AI coach");
    let res: Response;
    const metadata = this.config().requestMetadata?.();
    const metaHeaders: Record<string, string> = metadata
      ? { "x-ascend-request-id": metadata.requestId, "x-ascend-app-build": metadata.appBuild, "x-ascend-coach-schema": metadata.schemaVersion }
      : {};
    try {
      res = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...metaHeaders },
        body: JSON.stringify({ request: req.request, context: req.context, history: trimHistory(req.history), ...(req.replyContext ? { replyContext: req.replyContext } : {}) }),
      });
    } catch {
      throw new GatewayError("api", "Could not reach the coach service (are you offline?)", undefined, { requestId: metadata?.requestId });
    }
    const payload = (await res.json().catch(() => undefined)) as { error?: string; message?: string } | undefined;
    // The id the server saw (ours when valid, otherwise its own): kept on the error for diagnostics, never shown in the chat.
    const requestId = metadata?.requestId ?? safeRequestId(res.headers?.get?.("x-ascend-request-id"));
    if (!res.ok) {
      const diagnostics = { requestId, httpStatus: res.status };
      // Only a genuine app 401/403 means "sign in" / "not allowed": a provider failure arrives as 502/503 with its own code.
      if (res.status === 401) throw new GatewayError("unauthorized", "Sign in to use the AI coach", undefined, diagnostics);
      if (res.status === 403 && payload?.error === "plan_required") throw new GatewayError("plan_required", "The AI coach is part of Ascend Pro", undefined, diagnostics);
      if (res.status === 403) throw new GatewayError("forbidden", "The AI coach is not available for this account yet", undefined, diagnostics);
      if (res.status === 429) {
        if (payload?.error === "provider_rate_limited") throw new GatewayError("provider_rate_limited", payload.message ?? "The coach is busy; wait a moment and try again", undefined, diagnostics);
        throw new GatewayError("rate_limited", payload?.error === "quota_exceeded" ? "You reached today's limit of coach questions. Try again tomorrow." : "Too many requests; try again in a minute", undefined, diagnostics);
      }
      const code = SERVER_ERRORS.has(payload?.error ?? "") ? (payload!.error as GatewayError["code"]) : "api";
      throw new GatewayError(code, payload?.message ?? `Coach service error (${res.status})`, undefined, diagnostics);
    }
    const parsed = CoachAnswerSchema.safeParse(payload);
    if (!parsed.success) throw new GatewayError("unparseable", "The coach response was not in the expected format", undefined, { requestId, httpStatus: res.status });
    return parsed.data;
  }
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function safeRequestId(v: string | null | undefined): string | undefined {
  return v && UUID_V4.test(v) ? v.toLowerCase() : undefined;
}
