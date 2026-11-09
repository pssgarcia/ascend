import type { ModelInfo } from "@ascend/domain";
import type { ChatTurn, ReplyContext, TokenUsage, TrainingContext, TutorOutput } from "./contracts";

export type { TokenUsage };
import { GatewayError } from "./gateway";
import type { CoachObserver } from "./observability";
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

/**
 * How one model call is run, kept apart from {@link TutorRequest} so tracing and time limits can never end up in the
 * prompt or the provider request. Every field is optional for existing callers.
 */
export type ModelExecution = {
  observer?: CoachObserver;
  /** 1 for the first call, 2 for the existing semantic repair (never a transport retry). */
  attempt: number;
  /** Absolute time (same clock as `now`, ms) by which the whole invocation must be done; the call gets what is left of it. */
  deadlineMs?: number;
  /** The clock `deadlineMs` is measured on (default Date.now); tests inject a fake one. */
  now?: () => number;
};

/** Milliseconds a call may still use under its execution budget (Infinity without one). */
export function remainingBudgetMs(execution: ModelExecution | undefined): number {
  if (execution?.deadlineMs === undefined) return Number.POSITIVE_INFINITY;
  return execution.deadlineMs - (execution.now ?? Date.now)();
}

/** The tutor talks to a model only through this interface. Implementations hold no write access to app data. */
export interface ModelGateway {
  readonly info: ModelInfo;
  generate(req: TutorRequest, execution?: ModelExecution): Promise<ModelResult>;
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

  /** What each call was run with (attempt numbers and budgets), for tests; the request itself carries none of it. */
  readonly executions: Array<ModelExecution | undefined> = [];

  async generate(req: TutorRequest, execution?: ModelExecution): Promise<ModelResult> {
    this.requests.push(structuredClone(req));
    this.executions.push(execution && { attempt: execution.attempt, deadlineMs: execution.deadlineMs });
    if (remainingBudgetMs(execution) <= 0) throw new GatewayError("timeout", "The coach model took too long to answer");
    const next = this.outputs.shift();
    if (!next) throw new GatewayError("api", "ScriptedGateway has no more outputs");
    if (next instanceof Error) throw next;
    return { output: typeof next === "function" ? next(req) : next, usage: this.usage };
  }
}
