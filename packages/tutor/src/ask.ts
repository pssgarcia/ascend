import { answerMessage } from "./answer";
import { EMPTY_LEGACY_ANALYSIS, TutorAnswerSchema, type CoachAnswer, type TrainingContext } from "./contracts";
import { buildFacts } from "./facts";
import { GatewayError, trimHistory, type CoachBackend, type CoachQuestion, type GatewayErrorCode } from "./gateway";
import { NO_USAGE, addUsage, type ModelExecution, type ModelGateway, type TokenUsage } from "./model";
import { exceptionClassOf, summarizeIssues, traceStage, type CoachObserver } from "./observability";
import { deterministicProgression } from "./rules";
import { safetyFallback, saidByPerson } from "./safety";
import { validateCoachOutput, type CheckInput, type SemanticResult } from "./semantic";

// Server-only (reached through @ascend/tutor/server): the question -> model -> checks -> one repair loop.

/** A coach answer plus what it cost and what the checks found; the extra fields never reach the app. */
export interface CoachRun extends CoachAnswer {
  usage: TokenUsage;
  attempts: number;
  /** Codes of the hard issues found across attempts (e.g. "unknown_evidence_id"). */
  issueCodes: string[];
  /** Whether the answer carries a swap proposal. */
  swap: boolean;
  /** Why no answer could be produced, when the person got the fixed safety text in its place (AI20). */
  fallbackFor?: GatewayErrorCode;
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

function check(output: unknown, input: CheckInput, observer: CoachObserver | undefined, attempt: number, now: () => number): SemanticResult {
  // Defense in depth: the SDK already parsed against the schema; a gateway that did not (tests, other providers) is held to it too.
  const runtime = traceStage(observer, "runtime_validate", { attempt }, now);
  const parsed = TutorAnswerSchema.safeParse(output);
  if (!parsed.success) {
    // Shape, bounds and the follow-up consistency rules: an output failure, never an internal error. Only known codes/paths are logged.
    runtime.fail({ error_category: "invalid_output", issues: summarizeIssues(parsed.error.issues) });
    throw new GatewayError("invalid_output", UNRELIABLE);
  }
  runtime.end();
  const semantic = traceStage(observer, "semantic_validate", { attempt }, now);
  try {
    const result = validateCoachOutput(parsed.data, input);
    // Hard issues are expected input to the repair; the stage only fails when the checks themselves crash.
    semantic.end();
    return result;
  } catch (e) {
    semantic.fail({ exception_class: exceptionClassOf(e) });
    throw e;
  }
}

export interface RunCoachOptions {
  observer?: CoachObserver;
  /** Absolute time (ms, on `now`'s clock) by which the whole invocation must be done. No attempt starts after it, and none gets more than what is left. */
  deadlineMs?: number;
}

/**
 * Asks the model. The answer is validated (Contract A, see semantic.ts); hard issues (a load typed by hand, a
 * fact or id that does not exist, invented lab values) get one repair attempt with the problems listed, and a second
 * failure fails closed. Problems of form (a second sentence in the conclusion) get the same single attempt, but the answer
 * is served even if they remain. A swap that fails its checks is dropped, never repaired. Transport errors are not retried, and
 * schema or JSON failures are not repaired either: the repair is only for the semantic issues above, within the budget left.
 *
 * Whatever went wrong, someone who said they are in pain never gets the error alone: the fixed safety text answers instead.
 */
export async function runCoach(gateway: ModelGateway, question: CoachQuestion, now: () => number = Date.now, options: RunCoachOptions = {}): Promise<CoachRun> {
  try {
    return await askModel(gateway, question, now, options);
  } catch (e) {
    if (!(e instanceof GatewayError)) throw e;
    const answer = safetyFallback(saidByPerson(trimHistory(question.history), question.request, question.replyContext), question.context);
    if (!answer) throw e;
    const attempts = e.spent?.attempts ?? 1;
    return {
      output: { message: answerMessage(answer), answer, followUp: null, analysis: EMPTY_LEGACY_ANALYSIS, swapProposal: null },
      flags: ["safety_fallback"],
      retried: attempts > 1,
      model: gateway.info,
      usage: e.spent?.usage ?? NO_USAGE,
      attempts,
      issueCodes: [...(e.spent?.issueCodes ?? []), "safety_fallback"],
      swap: false,
      fallbackFor: e.code,
    };
  }
}

async function askModel(gateway: ModelGateway, question: CoachQuestion, now: () => number, options: RunCoachOptions): Promise<CoachRun> {
  const { request, replyContext } = question;
  const { observer, deadlineMs } = options;
  const started = now();
  const engine = traceStage(observer, "context_engine", {}, now);
  let ctx: TrainingContext;
  let facts: CheckInput["facts"];
  try {
    ctx = withEngineProgression(question.context);
    facts = buildFacts(ctx);
    engine.end();
  } catch (e) {
    engine.fail({ exception_class: exceptionClassOf(e) });
    throw e;
  }
  const history = trimHistory(question.history);
  const reply = replyContext ? { replyContext } : {};
  const input: CheckInput = { ctx, request, history, facts, ...reply };
  const execution = (attempt: number): ModelExecution => ({ observer, attempt, deadlineMs, now });
  const outOfTime = () => deadlineMs !== undefined && deadlineMs - now() <= 0;

  if (outOfTime()) throw new GatewayError("timeout", "The coach model took too long to answer");
  const first = await gateway.generate({ request, context: ctx, history, ...reply }, execution(1));
  let usage = addUsage(NO_USAGE, first.usage);
  let model = first.model;
  let cost = first.costUsd;
  let sem = check(first.output, input, observer, 1, now);
  const issueCodes = [...sem.hard, ...sem.soft].map((i) => i.code);
  let attempts = 1;

  const late = now() - started > REPAIR_MAX_ELAPSED_MS;
  if (sem.hard.length > 0 && late) throw new GatewayError("invalid_output", UNRELIABLE, { usage, attempts, issueCodes });
  // The repair gets only what is left of the shared budget, never a fresh one; with none left the answer times out.
  if (sem.hard.length > 0 && outOfTime()) throw new GatewayError("timeout", "The coach model took too long to answer", { usage, attempts, issueCodes });
  if (sem.hard.length > 0 || (sem.soft.length > 0 && !late && !outOfTime())) {
    attempts = 2;
    const usable = sem.hard.length === 0 ? sem : undefined;
    try {
      const second = await gateway.generate({ request, context: ctx, history, ...reply, priorIssues: [...sem.hard, ...sem.soft].map((i) => i.message) }, execution(2));
      usage = addUsage(usage, second.usage);
      cost = first.costUsd === undefined && second.costUsd === undefined ? undefined : (first.costUsd ?? 0) + (second.costUsd ?? 0);
      const repaired = check(second.output, input, observer, 2, now);
      issueCodes.push(...[...repaired.hard, ...repaired.soft].map((i) => i.code));
      if (repaired.hard.length > 0) throw new GatewayError("invalid_output", UNRELIABLE, { usage, attempts, issueCodes });
      sem = repaired;
      model = second.model ?? model;
    } catch (e) {
      // A first answer with problems of form only is still a good answer.
      if (!usable || !(e instanceof GatewayError)) throw e;
    }
  }

  const { output } = sem;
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
