import {
  addFeedback,
  markSuperseded,
  type Clock,
  type ExerciseDefinition,
  type HistoryReader,
  type IdGenerator,
  type Program,
  type Recommendation,
  type RecommendationRepository,
  type Routine,
  type UserProfile,
} from "@ascend/domain";
import { buildTrainingContext } from "./context";
import type { ChatTurn, TrainingContext } from "./contracts";
import { GatewayError, type CoachBackend } from "./gateway";
import { DEFAULT_LIMITS, historyEvidence, normalizeProposal, validateDraft, type GuardrailIssue, type GuardrailLimits } from "./guardrails";
import { ruleBasedRecommendations, type RecommendationDraft } from "./rules";

/**
 * Read-only view of plans and settings. The tutor deliberately gets no routine writer and no history
 * writer: it can only read facts and save Recommendation records (SPEC AI1, AI4).
 */
export interface PlanReader {
  routines(): Promise<Routine[]>;
  programs(): Promise<Program[]>;
  profile(): Promise<UserProfile>;
  exercises(): Promise<ExerciseDefinition[]>;
}

export interface CoachDeps {
  history: HistoryReader;
  plans: PlanReader;
  recommendations: RecommendationRepository;
  /** The AI coach (the server in the app). Without one, only rule-based suggestions work. */
  backend?: CoachBackend;
  clock: Clock;
  ids: IdGenerator;
  limits?: GuardrailLimits;
  tzOffsetMinutes?: number;
}

export interface RejectedProposal {
  title: string;
  issues: GuardrailIssue[];
}

export interface CoachReply {
  message: string;
  followUpQuestions: string[];
  recommendations: Recommendation[];
  rejected: RejectedProposal[];
  retried: boolean;
}

const RULES_MODEL = { provider: "rules", model: "double-progression", promptVersion: "1" } as const;

/** JSON with object keys sorted, so the same data always gives the same text (stored copies may reorder keys). */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) : v,
  );
}

export function dedupeKey(d: Pick<RecommendationDraft, "kind" | "basedOn" | "changes" | "title">): string {
  // The title is localized, so it is not part of the identity of a suggestion.
  return stableJson([d.kind, d.basedOn, d.changes]);
}

export class CoachService {
  constructor(private deps: CoachDeps) {}

  private get limits() {
    return this.deps.limits ?? DEFAULT_LIMITS;
  }

  async buildContext(): Promise<TrainingContext> {
    const { history, plans, clock } = this.deps;
    const [workouts, routines, programs, profile, exercises] = await Promise.all([
      history.listWorkouts(),
      plans.routines(),
      plans.programs(),
      plans.profile(),
      plans.exercises(),
    ]);
    return buildTrainingContext({ workouts, routines, programs, profile, exercises, now: clock.now(), tzOffsetMinutes: this.deps.tzOffsetMinutes });
  }

  /**
   * Computes rule-based recommendations from current data and stores new ones. Open rule-based proposals that
   * are no longer produced (data or routine changed) are marked superseded. Needs no model.
   */
  async refreshRuleBased(): Promise<Recommendation[]> {
    const ctx = await this.buildContext();
    const drafts = ruleBasedRecommendations(ctx);
    const existing = await this.deps.recommendations.list();
    const open = existing.filter((r) => r.status === "proposed" && r.model?.provider === "rules");
    const wanted = new Map(drafts.map((d) => [dedupeKey(d), d]));
    const haveKeys = new Set(open.map((r) => dedupeKey(r)));
    for (const r of open) if (!wanted.has(dedupeKey(r))) await this.deps.recommendations.save(markSuperseded(r));

    const created: Recommendation[] = [];
    for (const [key, d] of wanted) {
      if (haveKeys.has(key)) continue;
      // Rule output goes through the same validation as model output.
      const issues = await validateDraft(d, ctx, historyEvidence(this.deps.history), this.limits);
      if (issues.length > 0) continue;
      const rec: Recommendation = { ...d, id: this.deps.ids.next(), createdAt: this.deps.clock.now(), status: "proposed", model: { ...RULES_MODEL } };
      await this.deps.recommendations.save(rec);
      created.push(rec);
    }
    return created;
  }

  /**
   * Asks the AI coach. The server runs the model and its checks (with one retry); the proposals it returns are
   * checked again here against recorded history before anything is stored.
   */
  async ask(request: string, history: ChatTurn[] = []): Promise<CoachReply> {
    const backend = this.deps.backend;
    if (!backend) throw new GatewayError("api", "No model is configured for the tutor");
    const ctx = await this.buildContext();
    const answer = await backend.ask({ request, context: ctx, history });
    const { output } = answer;
    const evaluated = await this.evaluate(output.proposals.slice(0, 3), ctx);

    const saved: Recommendation[] = [];
    for (const d of evaluated.valid) {
      const rec: Recommendation = { ...d, id: this.deps.ids.next(), createdAt: this.deps.clock.now(), status: "proposed", model: { ...answer.model } };
      await this.deps.recommendations.save(rec);
      saved.push(rec);
    }
    return {
      message: output.message.slice(0, 4000),
      followUpQuestions: output.followUpQuestions.slice(0, 5).map((q) => q.slice(0, 300)),
      recommendations: saved,
      rejected: [...answer.rejected, ...evaluated.rejected],
      retried: answer.retried,
    };
  }

  private async evaluate(proposals: Parameters<typeof normalizeProposal>[0][], ctx: TrainingContext) {
    const valid: RecommendationDraft[] = [];
    const rejected: RejectedProposal[] = [];
    const check = historyEvidence(this.deps.history);
    for (const p of proposals) {
      const draft = normalizeProposal(p, ctx);
      const issues = await validateDraft(draft, ctx, check, this.limits);
      if (issues.length === 0) valid.push(draft);
      else rejected.push({ title: draft.title || p.title, issues });
    }
    return { valid, rejected };
  }

  list(): Promise<Recommendation[]> {
    return this.deps.recommendations.list();
  }

  /** Free-text feedback on any recommendation; it never changes a plan. */
  async giveFeedback(id: string, text: string): Promise<Recommendation> {
    const rec = await this.deps.recommendations.get(id);
    if (!rec) throw new Error(`Recommendation ${id} not found`);
    const next = addFeedback(rec, text.slice(0, 1000));
    await this.deps.recommendations.save(next);
    return next;
  }
}
