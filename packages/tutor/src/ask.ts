import type { CoachAnswer, ProposalOutput, TrainingContext } from "./contracts";
import { GatewayError, trimHistory, type CoachBackend, type CoachQuestion } from "./gateway";
import { DEFAULT_LIMITS, contextEvidence, normalizeProposal, validateDraft, type GuardrailIssue, type GuardrailLimits } from "./guardrails";
import { NO_USAGE, addUsage, type ModelGateway, type TokenUsage } from "./model";

// Server-only (reached through @ascend/tutor/server): the question -> model -> checks -> retry loop.

/** A coach answer plus what it cost and why proposals were sent back; the extra fields never reach the app. */
export interface CoachRun extends CoachAnswer {
  usage: TokenUsage;
  attempts: number;
  /** Guardrail codes of every rejected proposal, across attempts (e.g. "unknown_exercise"). */
  issueCodes: string[];
}

async function evaluate(proposals: ProposalOutput[], ctx: TrainingContext, limits: GuardrailLimits) {
  const valid: ProposalOutput[] = [];
  const rejected: Array<{ title: string; issues: GuardrailIssue[] }> = [];
  const check = contextEvidence(ctx);
  for (const p of proposals) {
    const draft = normalizeProposal(p, ctx);
    const issues = await validateDraft(draft, ctx, check, limits);
    if (issues.length === 0) valid.push(p);
    else rejected.push({ title: draft.title || p.title, issues });
  }
  return { valid, rejected };
}

const codesOf = (rejected: Array<{ issues: GuardrailIssue[] }>) => rejected.flatMap((r) => r.issues.map((i) => i.code));

/** Asks the model. Proposals are validated; invalid ones trigger one retry with the problems listed. */
export async function runCoach(gateway: ModelGateway, question: CoachQuestion, limits: GuardrailLimits = DEFAULT_LIMITS): Promise<CoachRun> {
  const { request, context: ctx } = question;
  const history = trimHistory(question.history);
  const first = await gateway.generate({ request, context: ctx, history });
  let output = first.output;
  let usage = addUsage(NO_USAGE, first.usage);
  let attempts = 1;
  let evaluated = await evaluate(output.proposals.slice(0, 3), ctx, limits);
  const issueCodes = codesOf(evaluated.rejected);

  if (evaluated.rejected.length > 0) {
    const problems = evaluated.rejected.flatMap((r) => r.issues.map((i) => `${r.title}: ${i.message}`));
    attempts = 2;
    try {
      const second = await gateway.generate({ request, context: ctx, history, priorIssues: problems });
      usage = addUsage(usage, second.usage);
      const retry = await evaluate(second.output.proposals.slice(0, 3), ctx, limits);
      issueCodes.push(...codesOf(retry.rejected));
      // The retry is a whole new answer (its message describes its own proposals), so the two are not merged: it
      // replaces the first unless it kept fewer valid proposals than the first already had.
      if (retry.valid.length >= evaluated.valid.length) {
        output = second.output;
        evaluated = retry;
      }
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      // Keep what was valid on the first attempt; report the rest as rejected.
    }
  }

  return { output: { ...output, proposals: evaluated.valid }, rejected: evaluated.rejected, retried: attempts > 1, model: gateway.info, usage, attempts, issueCodes };
}

/** Runs the coach loop in this process: tests, and tools that hold the key themselves. */
export class InProcessCoach implements CoachBackend {
  constructor(
    readonly gateway: ModelGateway,
    private limits: GuardrailLimits = DEFAULT_LIMITS,
  ) {}

  async ask(req: CoachQuestion): Promise<CoachAnswer> {
    // Same JSON round trip as the HTTP path, so tests see what the server would.
    const { output, rejected, retried, model } = await runCoach(this.gateway, JSON.parse(JSON.stringify(req)) as CoachQuestion, this.limits);
    return { output, rejected, retried, model };
  }
}
