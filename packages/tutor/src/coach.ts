import {
  addFeedback,
  markSuperseded,
  validateSwap,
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
import type { AnswerBody, ChatTurn, CoachAnswer, FollowUp, ReplyContext, TrainingContext } from "./contracts";
import { GatewayError, type CoachBackend } from "./gateway";
import { DEFAULT_LIMITS, historyEvidence, validateDraft, type GuardrailLimits } from "./guardrails";
import { messages } from "./messages";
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

export interface CoachReply {
  message: string;
  /** At most one question the coach asks the user (open or with 2-4 quick answers); null when it needs nothing more. */
  followUp: FollowUp;
  /** The structured answer; undefined when the server answered in plain text only (a result stored before it existed). */
  answer?: AnswerBody;
  /** At most one: the exercise swap the coach proposed, saved as a recommendation the user may apply. */
  recommendations: Recommendation[];
  /** Codes of what the server or the app dropped or flagged (e.g. "swap_dropped:muscle_mismatch"). */
  flags: string[];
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
   * Asks the AI coach (Contract A). The server validates the answer; the only thing that can become a stored
   * recommendation is its swap proposal, and only after the app checks it again against the user's own routines and
   * exercise catalog. The coach cannot set loads: the rule engine does (refreshRuleBased).
   */
  async ask(request: string, history: ChatTurn[] = [], replyContext?: ReplyContext): Promise<CoachReply> {
    const backend = this.deps.backend;
    if (!backend) throw new GatewayError("api", "No model is configured for the tutor");
    const ctx = await this.buildContext();
    const answer = await backend.ask({ request, context: ctx, history, ...(replyContext ? { replyContext } : {}) });
    return this.materialize(answer, ctx);
  }

  /**
   * Turns an answer the server already produced (a background generation's stored result) into what the chat shows. Same
   * checks as ask(): the swap is validated against the user's CURRENT routines and exercise catalog, not the ones at send time.
   * `recommendationId` makes the stored swap idempotent: delivering the same result twice reuses the first record instead of
   * adding a second card. Nothing is applied; the user still confirms.
   */
  async materializeAnswer(answer: CoachAnswer, options: { recommendationId?: string } = {}): Promise<CoachReply> {
    return this.materialize(answer, await this.buildContext(), options.recommendationId);
  }

  private async materialize(answer: CoachAnswer, ctx: TrainingContext, recommendationId?: string): Promise<CoachReply> {
    const { output } = answer;
    const flags = [...answer.flags];

    const recommendations: Recommendation[] = [];
    const swap = output.swapProposal;
    if (swap) {
      const [routines, exercises, workouts, profile] = await Promise.all([this.deps.plans.routines(), this.deps.plans.exercises(), this.deps.history.listWorkouts(), this.deps.plans.profile()]);
      const used = new Set<string>([...workouts.flatMap((w) => w.exercises.map((e) => e.exercise.exerciseId)), ...routines.flatMap((r) => r.exercises.map((e) => e.exerciseId))]);
      const issues = validateSwap(swap, { routines, exercises, availableEquipment: profile.availableEquipment, usedExerciseIds: used });
      if (issues.length > 0) {
        flags.push(...issues.map((i) => `swap_dropped:${i.code}`));
      } else {
        const routine = routines.find((r) => r.id === swap.routineId)!;
        const msg = messages(ctx.profile.language === "en" ? "en" : "pt");
        const nameOf = (id: string) => ctx.catalog.find((c) => c.id === id)?.name ?? ctx.routines.flatMap((r) => r.exercises).find((e) => e.exerciseId === id)?.name ?? id;
        const existing = recommendationId ? await this.deps.recommendations.get(recommendationId) : undefined;
        const rec: Recommendation = existing ?? {
          id: recommendationId ?? this.deps.ids.next(),
          createdAt: this.deps.clock.now(),
          kind: "swap_exercise",
          title: msg.swap.title(nameOf(swap.currentExerciseId), nameOf(swap.proposedExerciseId)).slice(0, 100),
          summary: msg.swap.summary(routine.name).slice(0, 400),
          rationale: swap.rationale.trim().slice(0, 2500),
          evidence: [],
          assumptions: swap.assumptions.slice(0, 3).map((a) => a.trim().slice(0, 300)),
          confidence: "medium",
          changes: [{ op: "swap_exercise", routineId: swap.routineId, rowId: swap.rowId, newExerciseId: swap.proposedExerciseId }],
          basedOn: { [routine.id]: routine.version },
          status: "proposed",
          model: { ...answer.model },
        };
        if (!existing) await this.deps.recommendations.save(rec);
        recommendations.push(rec);
      }
    }
    return {
      message: output.message.slice(0, 4000),
      followUp: output.followUp && { question: output.followUp.question.trim(), kind: output.followUp.kind, options: output.followUp.options && output.followUp.options.map((o) => o.trim()) },
      ...(output.answer ? { answer: output.answer } : {}),
      recommendations,
      flags: [...new Set(flags)],
      retried: answer.retried,
    };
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
