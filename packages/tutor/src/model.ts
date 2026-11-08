import type { ModelInfo } from "@ascend/domain";
import type { ChatTurn, ReplyContext, TokenUsage, TrainingContext, TutorOutput } from "./contracts";

export type { TokenUsage };
import { GatewayError } from "./gateway";
import { PROMPT_VERSION } from "./prompt";

// Server-only (reached through @ascend/tutor/server). The app never talks to a model directly.

export interface TutorRequest {
  request: string;
  context: TrainingContext;
  /** Earlier messages of the conversation, oldest first. */
  history?: ChatTurn[];
  /** The coach question the request answers, when it does. */
  replyContext?: ReplyContext;
  /** Problems found with a previous attempt; present on the single retry. */
  priorIssues?: string[];
}

export interface ModelResult {
  output: TutorOutput;
  usage?: TokenUsage;
  /** The model that actually answered, when the provider reports it (routers may differ from the one asked for). */
  model?: string;
  /** Cost in USD as the provider reports it (OpenRouter), when present. Never estimated. */
  costUsd?: number;
}

/** The tutor talks to a model only through this interface. Implementations hold no write access to app data. */
export interface ModelGateway {
  readonly info: ModelInfo;
  generate(req: TutorRequest): Promise<ModelResult>;
}

export const NO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 };

export function addUsage(a: TokenUsage, b: TokenUsage | undefined): TokenUsage {
  if (!b) return a;
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
  };
}

/** Deterministic gateway for tests and offline demos: returns queued outputs in order. */
export class ScriptedGateway implements ModelGateway {
  readonly info: ModelInfo = { provider: "scripted", model: "scripted", promptVersion: PROMPT_VERSION };
  readonly requests: TutorRequest[] = [];
  constructor(
    private outputs: Array<TutorOutput | Error | ((req: TutorRequest) => TutorOutput)>,
    /** Reported for every call, to test usage accounting. */
    private usage?: TokenUsage,
  ) {}

  async generate(req: TutorRequest): Promise<ModelResult> {
    this.requests.push(structuredClone(req));
    const next = this.outputs.shift();
    if (!next) throw new GatewayError("api", "ScriptedGateway has no more outputs");
    if (next instanceof Error) throw next;
    return { output: typeof next === "function" ? next(req) : next, usage: this.usage };
  }
}
