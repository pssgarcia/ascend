import { estimateOneRepMax } from "./analytics";
import type { CompletedWorkout } from "./history";

const WEEK_MS = 7 * 86_400_000;
export const EVOLUTION_WEEKS = 12;
/** Workouts of the routine, and of each exercise in it, before a curve means anything. */
export const EVOLUTION_MIN_WORKOUTS = 3;

export interface RoutineEvolution {
  /** One point per workout of the routine, oldest first; `value` is the average gain so far (0.08 is +8%). */
  points: Array<{ at: number; value: number }>;
  gain: number;
  weeks: number;
  /** The exercise that grew the most, when any did. */
  top?: { exerciseId: string; name: string; gain: number };
}

/**
 * The best estimated 1RM of an exercise in each workout, oldest first. Only sets at the heaviest load so far count: a lighter
 * set is easier to repeat, so its estimate does not prove growth (D142). A workout below that load has no mark.
 */
function marksOf(past: readonly CompletedWorkout[], exerciseId: string): Array<{ at: number; value?: number }> {
  let heaviest = 0;
  return past.flatMap((w) => {
    const sets = w.exercises
      .filter((e) => e.exercise.exerciseId === exerciseId)
      .flatMap((e) => e.sets)
      .flatMap((s) => (s.type !== "warmup" && s.weightKg && s.reps ? [{ kg: s.weightKg, reps: s.reps }] : []));
    if (sets.length === 0) return [];
    heaviest = Math.max(heaviest, ...sets.map((s) => s.kg));
    const top = sets.filter((s) => s.kg === heaviest).map((s) => estimateOneRepMax(s.kg, s.reps));
    return [{ at: w.endedAt, ...(top.length ? { value: Math.max(...top) } : {}) }];
  });
}

/**
 * How much the person's best marks grew in a routine, up to this workout: for each loaded exercise of the workout, the
 * best estimated 1RM so far against the one of its first workout in the window, averaged over the exercises. It follows
 * the best so far, not each day, because fewer reps right after a load step are progress, not a loss (D102).
 */
export function routineEvolution(workouts: readonly CompletedWorkout[], workout: CompletedWorkout): RoutineEvolution | undefined {
  const id = workout.routineRef?.id;
  if (id === undefined) return undefined;
  const past = workouts
    .filter((w) => !w.deleted && w.routineRef?.id === id && w.endedAt <= workout.endedAt && w.endedAt >= workout.endedAt - EVOLUTION_WEEKS * WEEK_MS)
    .sort((a, b) => a.endedAt - b.endedAt);
  if (past.length < EVOLUTION_MIN_WORKOUTS) return undefined;

  const names = new Map(workout.exercises.filter((e) => e.exercise.kind === "weight_reps").map((e) => [e.exercise.exerciseId, e.exercise.name]));
  const curves = [...names].flatMap(([exerciseId, name]) => {
    const marks = marksOf(past, exerciseId);
    if (marks.length < EVOLUTION_MIN_WORKOUTS) return [];
    const first = marks[0]!.value!;
    const gainAt = (at: number) => Math.max(first, ...marks.flatMap((m) => (m.value !== undefined && m.at <= at ? [m.value] : []))) / first - 1;
    return [{ exerciseId, name, gainAt, gain: gainAt(workout.endedAt) }];
  });
  if (curves.length === 0) return undefined;

  const points = past.map((w) => ({ at: w.endedAt, value: curves.reduce((n, c) => n + c.gainAt(w.endedAt), 0) / curves.length }));
  const best = curves.reduce((a, b) => (b.gain > a.gain ? b : a));
  return {
    points,
    gain: points[points.length - 1]!.value,
    weeks: Math.max(1, Math.round((workout.endedAt - past[0]!.endedAt) / WEEK_MS)),
    ...(best.gain > 0 ? { top: { exerciseId: best.exerciseId, name: best.name, gain: best.gain } } : {}),
  };
}
