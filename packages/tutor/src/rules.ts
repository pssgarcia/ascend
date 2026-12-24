import { doubleProgressionStep, LOAD_INCREMENT_KG, loadIncrementKg, type EvidenceRef, type Recommendation, type RoutineChange } from "@ascend/domain";
import type { EngineProgressionRow, ExerciseSummary, RoutineSummary, TrainingContext } from "./contracts";
import { messages } from "./messages";

export { LOAD_INCREMENT_KG };

/** A recommendation before persistence (no id, time or status). */
export type RecommendationDraft = Omit<Recommendation, "id" | "createdAt" | "status">;

/** What the engine reads: the training context without the engine's own output. */
export type EngineInput = Omit<TrainingContext, "deterministicProgression">;

export const DELOAD_FACTOR = 0.9;
export const BREAK_DAYS = 28;

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Deload load: about 10% lighter, taken off in whole load steps of the exercise's equipment (at least one), so the
 * result is a load the lifter can actually put on the bar: 60 kg on a barbell (2.5 kg steps) gives 55, not 53.75.
 * Steps are counted down from the current load, so a load off the usual grid stays on its own. Undefined when a step
 * down would leave nothing to lift.
 */
export function deloadKg(baseKg: number, incrementKg: number): number | undefined {
  if (incrementKg <= 0) return undefined;
  const steps = Math.max(1, Math.round((baseKg * (1 - DELOAD_FACTOR)) / incrementKg));
  const toKg = r2(baseKg - steps * incrementKg);
  return toKg > 0 ? toKg : undefined;
}

type Row = RoutineSummary["exercises"][number];

function normalSetIndexes(row: Row): number[] {
  return row.sets.flatMap((s, i) => (s.type === "normal" ? [i] : []));
}

/** Top of the rep range. A fixed rep target is not used: with routine auto-update it follows the last workout. */
function topReps(target: Record<string, unknown>): number | undefined {
  return (target.repRange as { max?: number } | undefined)?.max;
}

function trendRef(ex: ExerciseSummary, ctx: EngineInput): EvidenceRef {
  const first = ex.recent[0];
  return {
    type: "exercise_trend",
    exerciseId: ex.exerciseId,
    metric: ex.kind === "weight_reps" ? "one_rm" : "reps",
    fromMs: first ? Date.parse(first.date) : ctx.generatedAtMs - 28 * 86_400_000,
    toMs: ctx.generatedAtMs,
  };
}

/** The engine's decision for one weight_reps routine row; null when the engine does not progress that row. */
type RowDecision =
  | { kind: "increase_load"; rule: "double_progression"; setIndexes: number[]; fromKg: number; toKg: number; topReps: number; lastWorkoutId: string }
  | { kind: "deload"; rule: "plateau_deload"; setIndexes: number[]; fromKg: number; toKg: number; sessionIds: string[] }
  | { kind: "hold"; rule: "hold" | "ease_back"; setIndexes: number[]; fromKg: number | null; toKg: number | null };

const isReturning = (ctx: EngineInput) => ctx.adherence.daysSinceLastWorkout !== undefined && ctx.adherence.daysSinceLastWorkout >= BREAK_DAYS;

/**
 * The single place where load progression is decided (D49 double progression, D13 priority over stalls, plateau
 * deload). Both the stored rule-based recommendations and the context given to the AI coach come from here.
 */
function analyzeRow(row: Row, ex: ExerciseSummary | undefined, ctx: EngineInput): RowDecision | null {
  if (!ex || row.kind !== "weight_reps") return null;
  const inc = loadIncrementKg(row);
  if (inc === 0) return null;
  const idx = normalSetIndexes(row);
  if (idx.length === 0) return null;
  const lastTwo = ex.recent.slice(-2);
  const tops = idx.map((i) => topReps(row.sets[i]!.target));
  const prescribedWeight = Math.max(...idx.map((i) => (row.sets[i]!.target.weightKg as number | undefined) ?? 0));
  const held = prescribedWeight > 0 ? prescribedWeight : null;

  // After a long break only the ease-back note applies; the engine proposes no load change.
  if (isReturning(ctx)) return { kind: "hold", rule: "ease_back", setIndexes: idx, fromKg: held, toKg: held };

  // --- progression (D49): every working set reached the top of the range in the last session ---
  // This takes priority over the stall rule: hitting the top of the range at an unchanged load means
  // the lifter is ready for more weight, not that they are stuck.
  const last = lastTwo[lastTwo.length - 1];
  if (last && tops.every((t) => t !== undefined)) {
    const needed = Math.max(...(tops as number[]));
    const step = doubleProgressionStep({ topReps: needed, workingSets: idx.length, prescribedWeightKg: prescribedWeight, incrementKg: inc, last });
    if (step) return { kind: "increase_load", rule: "double_progression", setIndexes: idx, fromKg: step.fromKg, toKg: step.toKg, topReps: needed, lastWorkoutId: last.workoutId };
  }

  // --- plateau / regression: reduce load and rebuild ---
  if (ex.signal.kind === "stalled" || ex.signal.kind === "regressing") {
    const baseWeight = Math.max(prescribedWeight, lastTwo[lastTwo.length - 1]?.minWeightKg ?? 0);
    const toKg = baseWeight > 0 ? deloadKg(baseWeight, inc) : undefined;
    if (toKg !== undefined) return { kind: "deload", rule: "plateau_deload", setIndexes: idx, fromKg: baseWeight, toKg, sessionIds: lastTwo.map((s) => s.workoutId) };
  }
  return { kind: "hold", rule: "hold", setIndexes: idx, fromKg: held, toKg: held };
}


function engineReason(d: RowDecision, ex: ExerciseSummary, row: Row, ctx: EngineInput): string {
  switch (d.rule) {
    case "double_progression":
      return `All ${d.setIndexes.length} working sets reached ${d.topReps} reps at ${r2(d.fromKg)} kg in the last session (top of the rep range): add one load step, to ${r2(d.toKg)} kg.`;
    case "plateau_deload":
      return `Progress ${ex.signal.kind} (${ex.signal.reason}): rebuild from about 10% lighter, ${r2(d.toKg)} kg.`;
    case "ease_back":
      return `The last logged workout was ${ctx.adherence.daysSinceLastWorkout} days ago: the engine proposes no load change after a break of ${BREAK_DAYS}+ days.`;
    case "hold":
      if (d.setIndexes.some((i) => topReps(row.sets[i]!.target) === undefined)) return `The routine has no rep range for every working set of ${row.name}, so there is no top to reach and the engine proposes no load step.`;
      return `Not every working set of ${row.name} reached the top of the rep range in the last session: keep ${d.toKg === null ? "the current load" : `${r2(d.toKg)} kg`} and aim for one more rep than last time.`;
  }
}

/**
 * What the deterministic engine recommends for every routine row it evaluates, including "hold". It is given to the
 * AI coach as facts to explain: the coach never recomputes or overrides a load (Contract A). Pure function of the
 * training context (a value already in `ctx.deterministicProgression` is ignored).
 */
export function deterministicProgression(ctx: EngineInput): EngineProgressionRow[] {
  const byExercise = new Map(ctx.exercises.map((e) => [e.exerciseId, e]));
  const rows: EngineProgressionRow[] = [];
  for (const routine of ctx.routines) {
    for (const row of routine.exercises) {
      const ex = byExercise.get(row.exerciseId);
      const d = analyzeRow(row, ex, ctx);
      if (!d || !ex) continue;
      const reason = engineReason(d, ex, row, ctx);
      rows.push({ routineId: routine.id, rowId: row.rowId, exerciseId: row.exerciseId, rule: d.rule, kind: d.kind, fromKg: d.fromKg === null ? null : r2(d.fromKg), toKg: d.toKg === null ? null : r2(d.toKg), reason });
    }
  }
  return rows;
}

/**
 * Rule-based recommendations (double progression + plateau deload). Deterministic, needs no model, and
 * is the baseline the AI layer explains or adapts. Pure function of the training context.
 */
export function ruleBasedRecommendations(ctx: EngineInput): RecommendationDraft[] {
  const drafts: RecommendationDraft[] = [];
  const byExercise = new Map(ctx.exercises.map((e) => [e.exerciseId, e]));
  const msg = messages(ctx.profile.language === "en" ? "en" : "pt");

  const returning = isReturning(ctx);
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
      const d = analyzeRow(row, byExercise.get(row.exerciseId), ctx);
      if (!d) continue;
      const ex = byExercise.get(row.exerciseId)!;
      if (d.kind === "increase_load") {
        for (const i of d.setIndexes) progress.push({ op: "set_set_target", routineId: routine.id, rowId: row.rowId, setIndex: i, target: { weightKg: d.toKg } });
        progressEvidence.push(trendRef(ex, ctx), { type: "workout" as const, workoutId: d.lastWorkoutId });
        progressNotes.push(msg.progression.note(row.name, d.setIndexes.length, d.topReps, d.fromKg, d.toKg));
      } else if (d.kind === "deload") {
        for (const i of d.setIndexes) deload.push({ op: "set_set_target", routineId: routine.id, rowId: row.rowId, setIndex: i, target: { weightKg: d.toKg } });
        deloadEvidence.push(trendRef(ex, ctx), ...d.sessionIds.map((id) => ({ type: "workout" as const, workoutId: id })));
        deloadNotes.push(msg.deload.note(row.name, ex.signal, d.toKg));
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
