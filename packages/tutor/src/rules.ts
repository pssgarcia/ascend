import type { EvidenceRef, Recommendation, RoutineChange } from "@ascend/domain";
import type { ExerciseSummary, RoutineSummary, TrainingContext } from "./contracts";
import { messages } from "./messages";

/** A recommendation before persistence (no id, time or status). */
export type RecommendationDraft = Omit<Recommendation, "id" | "createdAt" | "status">;

/** Smallest practical load step per equipment, in kg [R]. 0 means "not load-progressed". */
export const LOAD_INCREMENT_KG: Record<string, number> = {
  barbell: 2.5,
  dumbbell: 2,
  machine: 2.5,
  kettlebell: 2,
  plate: 2.5,
  other: 1.25,
  none: 0,
  suspension: 0,
  resistance_band: 0,
};

export const DELOAD_FACTOR = 0.9;
export const BREAK_DAYS = 28;

function roundTo(value: number, step: number): number {
  return step > 0 ? Math.round(value / step) * step : value;
}

type Row = RoutineSummary["exercises"][number];

function normalSetIndexes(row: Row): number[] {
  return row.sets.flatMap((s, i) => (s.type === "normal" ? [i] : []));
}

function topReps(target: Record<string, unknown>): number | undefined {
  const range = target.repRange as { max?: number } | undefined;
  const reps = target.reps as number | undefined;
  return range?.max ?? reps;
}

function trendRef(ex: ExerciseSummary, ctx: TrainingContext): EvidenceRef {
  const first = ex.recent[0];
  return {
    type: "exercise_trend",
    exerciseId: ex.exerciseId,
    metric: ex.kind === "weight_reps" ? "one_rm" : "reps",
    fromMs: first ? Date.parse(first.date) : ctx.generatedAtMs - 28 * 86_400_000,
    toMs: ctx.generatedAtMs,
  };
}

/**
 * Rule-based recommendations (double progression + plateau deload). Deterministic, needs no model, and
 * is the baseline the AI layer explains or adapts. Pure function of the training context.
 */
export function ruleBasedRecommendations(ctx: TrainingContext): RecommendationDraft[] {
  const drafts: RecommendationDraft[] = [];
  const byExercise = new Map(ctx.exercises.map((e) => [e.exerciseId, e]));
  const msg = messages(ctx.profile.language === "en" ? "en" : "pt");

  const returning = ctx.adherence.daysSinceLastWorkout !== undefined && ctx.adherence.daysSinceLastWorkout >= BREAK_DAYS;
  if (returning) {
    const days = ctx.adherence.daysSinceLastWorkout!;
    drafts.push({
      kind: "note",
      title: msg.easeBack.title,
      summary: msg.easeBack.summary(days),
      rationale: msg.easeBack.rationale(days),
      evidence: ctx.recentWorkouts.slice(-1).map((w) => ({ type: "workout" as const, workoutId: w.id })),
      assumptions: [msg.easeBack.assumption],
      confidence: "medium",
      changes: [],
      basedOn: {},
    });
  }

  for (const routine of ctx.routines) {
    const progress: RoutineChange[] = [];
    const deload: RoutineChange[] = [];
    const progressEvidence: EvidenceRef[] = [];
    const deloadEvidence: EvidenceRef[] = [];
    const progressNotes: string[] = [];
    const deloadNotes: string[] = [];

    // After a long break only the ease-back note applies; no load changes are proposed.
    if (returning) continue;

    for (const row of routine.exercises) {
      const ex = byExercise.get(row.exerciseId);
      if (!ex || row.kind !== "weight_reps") continue;
      const inc = LOAD_INCREMENT_KG[row.equipment] ?? 0;
      if (inc === 0) continue;
      const idx = normalSetIndexes(row);
      if (idx.length === 0) continue;
      const lastTwo = ex.recent.slice(-2);

      // --- progression: every working set reached the top of the range in the last two sessions ---
      // This takes priority over the stall rule: hitting the top of the range at an unchanged load means
      // the lifter is ready for more weight, not that they are stuck.
      const tops = idx.map((i) => topReps(row.sets[i]!.target));
      const prescribedWeight = Math.max(...idx.map((i) => (row.sets[i]!.target.weightKg as number | undefined) ?? 0));
      if (lastTwo.length >= 2 && ex.signal.kind !== "insufficient_data" && tops.every((t) => t !== undefined)) {
        const needed = Math.max(...(tops as number[]));
        const hitAll = lastTwo.every(
          (s) => s.repsPerSet.length >= idx.length && s.repsPerSet.slice(0, idx.length).every((r) => r >= needed) && (s.minWeightKg ?? 0) >= prescribedWeight,
        );
        if (hitAll) {
          const workedWeight = Math.min(...lastTwo.map((s) => s.minWeightKg ?? prescribedWeight));
          const next = roundTo(workedWeight + inc, inc);
          for (const i of idx) progress.push({ op: "set_set_target", routineId: routine.id, rowId: row.rowId, setIndex: i, target: { weightKg: next } });
          progressEvidence.push(trendRef(ex, ctx), ...lastTwo.map((s) => ({ type: "workout" as const, workoutId: s.workoutId })));
          progressNotes.push(msg.progression.note(row.name, idx.length, needed, workedWeight, next));
          continue;
        }
      }

      // --- plateau / regression: reduce load and rebuild ---
      if (ex.signal.kind === "stalled" || ex.signal.kind === "regressing") {
        const baseWeight = Math.max(prescribedWeight, lastTwo[lastTwo.length - 1]?.minWeightKg ?? 0);
        if (baseWeight > 0) {
          const next = roundTo(baseWeight * DELOAD_FACTOR, 1.25);
          for (const i of idx) deload.push({ op: "set_set_target", routineId: routine.id, rowId: row.rowId, setIndex: i, target: { weightKg: next } });
          deloadEvidence.push(trendRef(ex, ctx), ...lastTwo.map((s) => ({ type: "workout" as const, workoutId: s.workoutId })));
          deloadNotes.push(msg.deload.note(row.name, ex.signal, next));
        }
      }
    }

    if (progress.length > 0) {
      drafts.push({
        kind: "progression",
        title: msg.progression.title(routine.name),
        summary: msg.progression.summary(progressNotes.length),
        rationale: `${progressNotes.join(" ")} ${msg.progression.tail}`,
        evidence: dedupeEvidence(progressEvidence),
        assumptions: [msg.progression.assumption],
        confidence: "high",
        changes: progress,
        basedOn: { [routine.id]: routine.version },
      });
    }
    if (deload.length > 0) {
      drafts.push({
        kind: "deload",
        title: msg.deload.title(routine.name),
        summary: msg.deload.summary(deloadNotes.length),
        rationale: `${deloadNotes.join(" ")} ${msg.deload.tail}`,
        evidence: dedupeEvidence(deloadEvidence),
        assumptions: [msg.deload.assumption],
        confidence: "medium",
        changes: deload,
        basedOn: { [routine.id]: routine.version },
      });
    }
  }
  return drafts;
}

function dedupeEvidence(refs: EvidenceRef[]): EvidenceRef[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const key = JSON.stringify(r);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
