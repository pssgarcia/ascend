import { TutorOutputSchema, type CoachAnswer, type TrainingContext, type TutorOutput } from "./contracts";
import { GatewayError, trimHistory, type CoachBackend, type CoachQuestion } from "./gateway";
import { NO_USAGE, addUsage, type ModelGateway, type TokenUsage } from "./model";
import { deterministicProgression } from "./rules";
import { validateCoachOutput, type SemanticResult } from "./semantic";

// Server-only (reached through @ascend/tutor/server): the question -> model -> checks -> one repair loop.

/** A coach answer plus what it cost and what the checks found; the extra fields never reach the app. */
export interface CoachRun extends CoachAnswer {
  usage: TokenUsage;
  attempts: number;
  /** Codes of the hard issues found across attempts (e.g. "unknown_evidence_id"). */
  issueCodes: string[];
  /** Whether the answer carries a swap proposal. */
  swap: boolean;
  /** Cost reported by the provider across attempts; undefined when it reported none. */
  costUsd?: number;
}

/** A repair attempt only starts when the first call left time before the serverless function limit (60 s). */
export const REPAIR_MAX_ELAPSED_MS = 30_000;

const UNRELIABLE = "The coach could not produce a reliable answer; try rephrasing the question";

/** The context as the coach sees it: the engine's recommendations are recomputed here, whatever the request carried. */
export function withEngineProgression(ctx: TrainingContext): TrainingContext {
  return { ...ctx, deterministicProgression: { recommendations: deterministicProgression(ctx) } };
}

function check(output: unknown, ctx: TrainingContext, request: string): SemanticResult {
  // Defense in depth: the SDK already parsed against the schema; a gateway that did not (tests, other providers) is held to it too.
  const parsed = TutorOutputSchema.safeParse(output);
  if (!parsed.success) throw new GatewayError("unparseable", "The model response did not match the expected format");
  return validateCoachOutput(parsed.data, ctx, request);
}

/**
 * Asks the model. The answer is validated (Contract A, see semantic.ts); hard issues (fabricated evidence ids, a load
 * that contradicts the engine, invented lab values) get one repair attempt with the problems listed, and a second
 * failure fails closed. A swap that fails its checks is dropped, never repaired. Transport errors are not retried.
 */
export async function runCoach(gateway: ModelGateway, question: CoachQuestion, now: () => number = Date.now): Promise<CoachRun> {
  const { request, replyContext } = question;
  const started = now();
  const ctx = withEngineProgression(question.context);
  const history = trimHistory(question.history);
  const reply = replyContext ? { replyContext } : {};
  const first = await gateway.generate({ request, context: ctx, history, ...reply });
  let usage = addUsage(NO_USAGE, first.usage);
  let model = first.model;
  let cost = first.costUsd;
  let sem = check(first.output, ctx, request);
  const issueCodes = sem.hard.map((i) => i.code);
  let attempts = 1;

  if (sem.hard.length > 0) {
    if (now() - started > REPAIR_MAX_ELAPSED_MS) throw new GatewayError("invalid_output", UNRELIABLE, { usage, attempts, issueCodes });
    attempts = 2;
    const second = await gateway.generate({ request, context: ctx, history, ...reply, priorIssues: sem.hard.map((i) => i.message) });
    usage = addUsage(usage, second.usage);
    model = second.model ?? model;
    cost = first.costUsd === undefined && second.costUsd === undefined ? undefined : (first.costUsd ?? 0) + (second.costUsd ?? 0);
    sem = check(second.output, ctx, request);
    issueCodes.push(...sem.hard.map((i) => i.code));
    if (sem.hard.length > 0) throw new GatewayError("invalid_output", UNRELIABLE, { usage, attempts, issueCodes });
  }

  const output: TutorOutput = sem.output;
  return { output, flags: [...new Set(sem.flags)], retried: attempts > 1, model: { ...gateway.info, model: model ?? gateway.info.model }, usage, attempts, issueCodes, swap: output.swapProposal !== null, costUsd: cost };
}

/** Runs the coach loop in this process: tests, and tools that hold the key themselves. */
export class InProcessCoach implements CoachBackend {
  constructor(readonly gateway: ModelGateway) {}

  async ask(req: CoachQuestion): Promise<CoachAnswer> {
    // Same JSON round trip as the HTTP path, so tests see what the server would.
    const { output, flags, retried, model } = await runCoach(this.gateway, JSON.parse(JSON.stringify(req)) as CoachQuestion);
    return { output, flags, retried, model };
  }
}
