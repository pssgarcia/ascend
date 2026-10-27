import type { CompletedExercise } from "./history";
import type { HistoryIndex } from "./historyIndex";
import { builtinNamePt } from "./library";
import { placeholderFor, type ActiveSession } from "./session";
import type { Equipment } from "./types";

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

/** Cable stacks usually go up in small steps (or take a 1.25 kg add-on): 2.5 kg is a big jump on a light cable lift. */
export const CABLE_INCREMENT_KG = 1.25;
const CABLE = /cable|polia|pulley|\bcabo\b|crossover/i;

/** Load step for one exercise: the equipment's, smaller for cable exercises (by id, name or Portuguese name). */
export function loadIncrementKg(ex: { exerciseId: string; name: string; equipment: Equipment | string }): number {
  const inc = LOAD_INCREMENT_KG[ex.equipment] ?? 0;
  if (ex.equipment !== "machine") return inc;
  const cable = CABLE.test(ex.exerciseId) || CABLE.test(ex.name) || CABLE.test(builtinNamePt(ex.exerciseId) ?? "");
  return cable ? Math.min(inc, CABLE_INCREMENT_KG) : inc;
}

/** What double progression needs from one past session: reps of each working set and the lightest working load. */
export interface ProgressionSample {
  repsPerSet: number[];
  minWeightKg?: number;
}

export interface ProgressionStep {
  /** Load the lifter worked with in the qualifying sessions. */
  fromKg: number;
  /** Suggested next load. */
  toKg: number;
}

/** Drops floating-point noise (12 + 1.25) without snapping to a grid the lifted load may not be on (12 kg + 2.5 is 14.5, not 15). */
function roundKg(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Double progression (D49): when every working set reached the top of the rep range in the last session, at no
 * less than the prescribed load, add one load increment. One session is enough: the lifter aims to beat the last
 * workout every time. Pure; shared by the tutor's rule and the hint shown during a workout.
 */
export function doubleProgressionStep(input: {
  topReps: number;
  workingSets: number;
  prescribedWeightKg: number;
  incrementKg: number;
  last: ProgressionSample | undefined;
}): ProgressionStep | undefined {
  const { topReps, workingSets: n, prescribedWeightKg, incrementKg, last } = input;
  if (incrementKg <= 0 || n === 0 || !last) return undefined;
  const hitAll = last.repsPerSet.length >= n && last.repsPerSet.slice(0, n).every((r) => r >= topReps) && (last.minWeightKg ?? 0) >= prescribedWeightKg;
  if (!hitAll) return undefined;
  const fromKg = last.minWeightKg ?? prescribedWeightKg;
  return { fromKg, toKg: roundKg(fromKg + incrementKg) };
}

/** Working sets (normal and failure) of a completed exercise, as a progression sample. */
export function progressionSample(e: CompletedExercise): ProgressionSample {
  const working = e.sets.filter((s) => s.type === "normal" || s.type === "failure");
  const weights = working.map((s) => s.weightKg).filter((x): x is number => x !== undefined);
  return { repsPerSet: working.map((s) => s.reps ?? 0), minWeightKg: weights.length ? Math.min(...weights) : undefined };
}

export interface ProgressionHint extends ProgressionStep {
  topReps: number;
  sets: number;
}

/**
 * Double-progression hint for one exercise of the active workout, or undefined. Only for loaded exercises whose
 * planned normal sets all have a rep range (a fixed rep target follows the last workout when the routine is
 * auto-updated, so it cannot mark "the top"). Hidden once no pending normal set is below the suggested load.
 * Reads history only; never changes anything.
 */
export function sessionProgressionHint(s: ActiveSession, i: number, history: HistoryIndex): ProgressionHint | undefined {
  const ex = s.exercises[i];
  if (!ex || ex.exercise.kind !== "weight_reps") return undefined;
  const incrementKg = loadIncrementKg(ex.exercise);
  const planned = ex.sets.filter((x) => x.type === "normal" && x.target);
  if (incrementKg === 0 || planned.length === 0) return undefined;
  const tops = planned.map((x) => x.target!.repRange?.max);
  if (tops.some((x) => x === undefined)) return undefined;
  const topReps = Math.max(...(tops as number[]));
  const prescribedWeightKg = Math.max(...planned.map((x) => x.target!.weightKg ?? 0));
  const occurrence = s.exercises.slice(0, i).filter((e) => e.exercise.exerciseId === ex.exercise.exerciseId).length;
  const last = history.lastExercise(ex.exercise.exerciseId, occurrence);
  const step = doubleProgressionStep({ topReps, workingSets: planned.length, prescribedWeightKg, incrementKg, last: last && progressionSample(last) });
  if (!step) return undefined;
  const pendingBelow = ex.sets.some(
    (x, j) => x.type === "normal" && !x.completed && (x.values.weightKg ?? placeholderFor(s, i, j, history).weightKg ?? 0) < step.toKg,
  );
  return pendingBelow ? { ...step, topReps, sets: planned.length } : undefined;
}
