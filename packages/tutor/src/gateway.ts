import type { ModelInfo } from "@ascend/domain";
import { TutorOutputSchema, type TrainingContext, type TutorOutput } from "./contracts";
import { PROMPT_VERSION } from "./prompt";

export interface TutorRequest {
  request: string;
  context: TrainingContext;
  /** Problems found with a previous attempt; present on the single retry. */
  priorIssues?: string[];
}

export class GatewayError extends Error {
  constructor(
    readonly code: "refusal" | "truncated" | "unparseable" | "api",
    message: string,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

/** The tutor talks to a model only through this interface. Implementations hold no write access to app data. */
export interface ModelGateway {
  readonly info: ModelInfo;
  generate(req: TutorRequest): Promise<TutorOutput>;
}

/** Deterministic gateway for tests and offline demos: returns queued outputs in order. */
export class ScriptedGateway implements ModelGateway {
  readonly info: ModelInfo = { provider: "scripted", model: "scripted", promptVersion: PROMPT_VERSION };
  readonly requests: TutorRequest[] = [];
  constructor(private outputs: Array<TutorOutput | Error | ((req: TutorRequest) => TutorOutput)>) {}

  async generate(req: TutorRequest): Promise<TutorOutput> {
    this.requests.push(structuredClone(req));
    const next = this.outputs.shift();
    if (!next) throw new GatewayError("api", "ScriptedGateway has no more outputs");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(req) : next;
  }
}

/**
 * Browser-side gateway: sends the request to the app's own server route, which holds the API key.
 * The response is re-validated here, so a bad or tampered response can never become a proposal.
 */
export interface RemoteConfig {
  endpoint: string;
  /** Sent as the x-app-token header when present. */
  token?: string;
}

export class RemoteGateway implements ModelGateway {
  readonly info: ModelInfo = { provider: "anthropic", model: "server-configured", promptVersion: PROMPT_VERSION };
  private config: () => RemoteConfig;
  constructor(
    config: RemoteConfig | (() => RemoteConfig) = { endpoint: "/api/tutor" },
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {
    this.config = typeof config === "function" ? config : () => config;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const token = this.config().token;
    return { ...extra, ...(token ? { "x-app-token": token } : {}) };
  }

  async status(): Promise<{ configured: boolean; model?: string }> {
    try {
      const res = await this.fetchImpl(this.config().endpoint, { method: "GET", headers: this.headers() });
      if (!res.ok) return { configured: false };
      return (await res.json()) as { configured: boolean; model?: string };
    } catch {
      return { configured: false };
    }
  }

  async generate(req: TutorRequest): Promise<TutorOutput> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.config().endpoint, {
        method: "POST",
        headers: this.headers({ "content-type": "application/json" }),
        body: JSON.stringify({ request: req.request, context: req.context, priorIssues: req.priorIssues }),
      });
    } catch {
      throw new GatewayError("api", "Could not reach the coach service (are you offline?)");
    }
    const payload = (await res.json().catch(() => undefined)) as { output?: unknown; error?: string; message?: string; model?: ModelInfo } | undefined;
    if (!res.ok) {
      const code = payload?.error === "refusal" ? "refusal" : payload?.error === "truncated" ? "truncated" : "api";
      throw new GatewayError(code, payload?.message ?? `Coach service error (${res.status})`);
    }
    const parsed = TutorOutputSchema.safeParse(payload?.output);
    if (!parsed.success) throw new GatewayError("unparseable", "The coach response was not in the expected format");
    return parsed.data;
  }
}
