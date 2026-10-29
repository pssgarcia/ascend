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

/** One working set of a past session; `plannedIndex` is the routine set it came from (absent for sets added on the day). */
export interface ProgressionSetSample {
  plannedIndex?: number;
  reps: number;
  weightKg?: number;
}

/** What double progression needs from one past session: reps of each working set and the lightest working load. */
export interface ProgressionSample {
  repsPerSet: number[];
  minWeightKg?: number;
  /** The same working sets one by one, for the per-set rule ({@link perSetProgressionSteps}). */
  sets?: ProgressionSetSample[];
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

/** A planned working set of today's routine: the top of its own rep range and its own planned load. */
export interface PlannedSetGoal {
  plannedIndex: number;
  topReps: number;
  weightKg: number;
}

export interface SetProgressionStep extends ProgressionStep {
  plannedIndex: number;
}

/**
 * Double progression set by set (D49, D91): every planned working set is compared with its own counterpart in the last
 * session and must have reached the top of its own range at no less than its own planned load. Counterparts are matched
 * by `plannedIndex` when every planned set finds one; otherwise (the last session came from another routine, or a warmup
 * was inserted) all planned sets are matched by order among that session's planned working sets, or among all its
 * working sets when it recorded none. Sets added on the day are ignored, so a light back-off set does not hide the
 * progress of the planned ones. Each set steps up from the load it was lifted at, so a pyramid keeps its shape. Pure.
 */
export function perSetProgressionSteps(input: {
  planned: PlannedSetGoal[];
  incrementKg: number;
  last: ProgressionSample | undefined;
}): SetProgressionStep[] | undefined {
  const { planned, incrementKg, last } = input;
  if (incrementKg <= 0 || planned.length === 0 || !last?.sets) return undefined;
  const sets = last.sets;
  const own = planned.map((p) => sets.find((x) => x.plannedIndex === p.plannedIndex));
  const fromPlan = sets.filter((x) => x.plannedIndex !== undefined);
  const ordered = fromPlan.length ? fromPlan : sets;
  const matched = own.every((x) => x !== undefined) ? own : planned.map((_, k) => ordered[k]);
  const steps: SetProgressionStep[] = [];
  for (const [k, p] of planned.entries()) {
    const done = matched[k];
    if (!done || done.reps < p.topReps || (done.weightKg ?? 0) < p.weightKg) return undefined;
    const fromKg = done.weightKg ?? p.weightKg;
    steps.push({ plannedIndex: p.plannedIndex, fromKg, toKg: roundKg(fromKg + incrementKg) });
  }
  return steps;
}

/** Working sets (normal and failure) of a completed exercise, as a progression sample. */
export function progressionSample(e: CompletedExercise): ProgressionSample {
  const working = e.sets.filter((s) => s.type === "normal" || s.type === "failure");
  const weights = working.map((s) => s.weightKg).filter((x): x is number => x !== undefined);
  return {
    repsPerSet: working.map((s) => s.reps ?? 0),
    minWeightKg: weights.length ? Math.min(...weights) : undefined,
    sets: working.map((s) => ({ ...(s.plannedIndex !== undefined ? { plannedIndex: s.plannedIndex } : {}), reps: s.reps ?? 0, weightKg: s.weightKg })),
  };
}

export interface ProgressionHint extends ProgressionStep {
  /** Highest top of the planned ranges. */
  topReps: number;
  /** Number of planned working sets. */
  sets: number;
  /** The step of each planned set; `fromKg`/`toKg` above are those of the lightest set. */
  perSet: SetProgressionStep[];
  /** True when every set has the same top and load (the usual "3×10 at 60 kg" case), so one sentence describes it. */
  uniform: boolean;
}

/**
 * Double-progression hint for one exercise of the active workout, or undefined. Only for loaded exercises whose
 * planned normal sets all have a rep range (a fixed rep target follows the last workout when the routine is
 * auto-updated, so it cannot mark "the top"). The rule runs set by set ({@link perSetProgressionSteps}), so different
 * ranges per set, pyramids and extra back-off sets count. Hidden once no pending planned set is below its suggested
 * load. Reads history only; never changes anything.
 */
export function sessionProgressionHint(s: ActiveSession, i: number, history: HistoryIndex): ProgressionHint | undefined {
  const ex = s.exercises[i];
  if (!ex || ex.exercise.kind !== "weight_reps") return undefined;
  const incrementKg = loadIncrementKg(ex.exercise);
  const planned: PlannedSetGoal[] = [];
  for (const [j, x] of ex.sets.entries()) {
    if (x.type !== "normal" || !x.target) continue;
    const topReps = x.target.repRange?.max;
    if (topReps === undefined) return undefined;
    planned.push({ plannedIndex: x.plannedIndex ?? j, topReps, weightKg: x.target.weightKg ?? 0 });
  }
  if (incrementKg === 0 || planned.length === 0) return undefined;
  const occurrence = s.exercises.slice(0, i).filter((e) => e.exercise.exerciseId === ex.exercise.exerciseId).length;
  const last = history.lastExercise(ex.exercise.exerciseId, occurrence);
  const perSet = perSetProgressionSteps({ planned, incrementKg, last: last && progressionSample(last) });
  if (!perSet) return undefined;
  const toKgOf = new Map(perSet.map((p) => [p.plannedIndex, p.toKg]));
  const pendingBelow = ex.sets.some((x, j) => {
    const toKg = x.type === "normal" && !x.completed && x.target ? toKgOf.get(x.plannedIndex ?? j) : undefined;
    return toKg !== undefined && (x.values.weightKg ?? placeholderFor(s, i, j, history).weightKg ?? 0) < toKg;
  });
  if (!pendingBelow) return undefined;
  const lightest = perSet.reduce((a, b) => (b.fromKg < a.fromKg ? b : a));
  const uniform = perSet.every((p, k) => p.fromKg === perSet[0]!.fromKg && planned[k]!.topReps === planned[0]!.topReps);
  return { fromKg: lightest.fromKg, toKg: lightest.toKg, topReps: Math.max(...planned.map((p) => p.topReps)), sets: planned.length, perSet, uniform };
}
