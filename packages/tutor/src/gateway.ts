import { CoachAnswerSchema, MAX_HISTORY_TURNS, MAX_TURN_CHARS, type ChatTurn, type CoachAnswer, type ReplyContext, type TokenUsage, type TrainingContext } from "./contracts";

export class GatewayError extends Error {
  constructor(
    /**
     * refusal / truncated / unparseable / invalid_output: the model answered, but not usably (fail closed).
     * api: other failure. unauthorized / forbidden: not signed in / not allowed to use the coach.
     * rate_limited: daily quota or provider limit. provider_unavailable / timeout: the model provider was down or slow.
     * provider_policy: no provider endpoint satisfies the privacy policy (zero data retention); never relaxed.
     */
    readonly code: "refusal" | "truncated" | "unparseable" | "invalid_output" | "api" | "unauthorized" | "forbidden" | "rate_limited" | "provider_unavailable" | "timeout" | "provider_policy",
    message: string,
    /** What a failed run already cost (tokens, attempts, check codes), so the metrics still see it. */
    readonly spent?: { usage: TokenUsage; attempts: number; issueCodes: string[] },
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
}

/** Error codes the server may answer with that the app handles by name. */
const SERVER_ERRORS: ReadonlySet<string> = new Set(["refusal", "truncated", "unparseable", "invalid_output", "provider_unavailable", "timeout", "provider_policy"]);

export class RemoteCoach implements CoachBackend {
  private config: () => RemoteConfig;
  constructor(
    config: RemoteConfig | (() => RemoteConfig),
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {
    this.config = typeof config === "function" ? config : () => config;
  }

  async status(): Promise<{ configured: boolean }> {
    try {
      const res = await this.fetchImpl(this.config().endpoint, { method: "GET" });
      if (!res.ok) return { configured: false };
      const body = (await res.json()) as { configured?: unknown };
      return { configured: body.configured === true };
    } catch {
      return { configured: false };
    }
  }

  async ask(req: CoachQuestion): Promise<CoachAnswer> {
    const { endpoint, accessToken } = this.config();
    const token = await accessToken();
    if (!token) throw new GatewayError("unauthorized", "Sign in to use the AI coach");
    let res: Response;
    try {
      res = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ request: req.request, context: req.context, history: trimHistory(req.history), ...(req.replyContext ? { replyContext: req.replyContext } : {}) }),
      });
    } catch {
      throw new GatewayError("api", "Could not reach the coach service (are you offline?)");
    }
    const payload = (await res.json().catch(() => undefined)) as { error?: string; message?: string } | undefined;
    if (!res.ok) {
      if (res.status === 401) throw new GatewayError("unauthorized", "Sign in to use the AI coach");
      if (res.status === 403) throw new GatewayError("forbidden", "The AI coach is not available for this account yet");
      if (res.status === 429) {
        throw new GatewayError("rate_limited", payload?.error === "quota_exceeded" ? "You reached today's limit of coach questions. Try again tomorrow." : "Too many requests; try again in a minute");
      }
      const code = SERVER_ERRORS.has(payload?.error ?? "") ? (payload!.error as GatewayError["code"]) : "api";
      throw new GatewayError(code, payload?.message ?? `Coach service error (${res.status})`);
    }
    const parsed = CoachAnswerSchema.safeParse(payload);
    if (!parsed.success) throw new GatewayError("unparseable", "The coach response was not in the expected format");
    return parsed.data;
  }
}
