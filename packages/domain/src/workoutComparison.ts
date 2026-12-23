import type { CompletedExercise, CompletedSet, CompletedWorkout } from "./history";
import type { ExerciseKind } from "./types";

export type ComparisonOutcome = "more_load" | "more_reps" | "same" | "below";

/** One exercise against the previous workout of the same routine; the deltas say by how much it changed. */
export interface ExerciseComparison {
  outcome: ComparisonOutcome;
  /** Largest load change of a set, signed. For assisted exercises it is the change in help (negative is better). */
  weightKg?: number;
  /** Change in total reps over the sets both workouts have. */
  reps?: number;
  /** Change in total seconds over the sets both workouts have. */
  seconds?: number;
  /** Working sets done less than last time (negative); only when nothing else changed. */
  sets?: number;
}

/** What tells two sets at the same load apart. Kinds left out (runs, stairs) have no single "better". */
const AMOUNT: Partial<Record<ExerciseKind, "reps" | "durationSeconds">> = {
  weight_reps: "reps",
  reps_only: "reps",
  bodyweight_reps: "reps",
  bodyweight_assisted_reps: "reps",
  duration: "durationSeconds",
  weight_duration: "durationSeconds",
};

/** The latest earlier workout started from the same routine. */
export function previousOfRoutine(workouts: readonly CompletedWorkout[], workout: CompletedWorkout): CompletedWorkout | undefined {
  const id = workout.routineRef?.id;
  if (id === undefined) return undefined;
  return workouts
    .filter((w) => !w.deleted && w.id !== workout.id && w.routineRef?.id === id && w.endedAt < workout.endedAt)
    .reduce<CompletedWorkout | undefined>((a, b) => (a && a.endedAt >= b.endedAt ? a : b), undefined);
}

const working = (s: CompletedSet) => s.type === "normal" || s.type === "failure";

/** Sets of both workouts side by side: working sets by order, back-off, drop and cluster sets with their own type. */
function pairs(now: CompletedExercise, before: CompletedExercise): Array<[CompletedSet, CompletedSet]> {
  const group = (s: CompletedSet) => (working(s) ? "working" : s.type);
  const waiting = before.sets.filter((s) => s.type !== "warmup");
  const out: Array<[CompletedSet, CompletedSet]> = [];
  for (const s of now.sets) {
    const k = waiting.findIndex((b) => group(b) === group(s));
    if (k >= 0) out.push([s, waiting.splice(k, 1)[0]!]);
  }
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;

function compareExercise(now: CompletedExercise, before: CompletedExercise): ExerciseComparison | undefined {
  const kind = now.exercise.kind;
  const amount = AMOUNT[kind];
  if (!amount || before.exercise.kind !== kind) return undefined;
  const all = pairs(now, before);
  // The other set types only decide when the exercise has no working set in common.
  const main = all.filter(([s]) => working(s));
  const sets = main.length ? main : all;
  if (sets.length === 0) return undefined;

  const loads = sets.map(([a, b]) => round((a.weightKg ?? 0) - (b.weightKg ?? 0)));
  const load = round(loads.reduce((x, y) => x + y, 0));
  if (load !== 0) {
    const better = kind === "bodyweight_assisted_reps" ? load < 0 : load > 0;
    return { outcome: better ? "more_load" : "below", weightKg: load > 0 ? Math.max(...loads) : Math.min(...loads) };
  }
  const gain = sets.reduce((n, [a, b]) => n + (a[amount] ?? 0) - (b[amount] ?? 0), 0);
  if (gain !== 0) return { outcome: gain > 0 ? "more_reps" : "below", ...(amount === "reps" ? { reps: gain } : { seconds: gain }) };
  const missing = now.sets.filter(working).length - before.sets.filter(working).length;
  return missing < 0 ? { outcome: "below", sets: missing } : { outcome: "same" };
}

/** Each exercise of a workout as it was done in the previous one (the same occurrence, when it repeats). */
export function matchPrevious(workout: CompletedWorkout, previous: CompletedWorkout | undefined): Array<CompletedExercise | undefined> {
  const seen = new Map<string, number>();
  return workout.exercises.map((e) => {
    const id = e.exercise.exerciseId;
    const occurrence = seen.get(id) ?? 0;
    seen.set(id, occurrence + 1);
    return previous?.exercises.filter((x) => x.exercise.exerciseId === id)[occurrence];
  });
}

/**
 * Each exercise of a workout against the previous workout of the same routine (docs/specs/pro.md 2.4), by the rule of
 * the engine (D50): more load is progress whatever the reps, and so is one more rep at the same load. One entry per
 * exercise, undefined when there is nothing to compare with.
 */
export function compareWithPrevious(workout: CompletedWorkout, previous: CompletedWorkout | undefined): Array<ExerciseComparison | undefined> {
  const before = matchPrevious(workout, previous);
  return workout.exercises.map((e, i) => before[i] && compareExercise(e, before[i]));
}
