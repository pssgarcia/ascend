import type { CompletedSet, CompletedWorkout } from "../history";
import type { ActiveSession } from "../session";
import type { EpochMs, ExerciseKind, ExerciseSnapshot } from "../types";
import { estimateOneRepMax, type OneRepMaxEstimator } from "./oneRepMax";
import { setVolume, type VolumeOptions } from "./volume";

export const PR_TYPES = [
  "best_weight",
  "best_volume",
  "best_1rm",
  "best_reps",
  "best_distance",
  "best_duration",
  "most_floors",
  "most_steps",
] as const;
export type PRType = (typeof PR_TYPES)[number];

/** Which exercise kinds can hold which record (SPEC A3, from the observed support matrix). */
export const PR_SUPPORT: Readonly<Record<PRType, readonly ExerciseKind[]>> = {
  best_weight: ["weight_reps", "bodyweight_reps", "short_distance_weight", "weight_duration"],
  best_volume: ["weight_reps", "bodyweight_reps", "short_distance_weight", "weight_duration"],
  best_1rm: ["weight_reps"],
  best_reps: ["bodyweight_assisted_reps", "reps_only", "bodyweight_reps"],
  best_distance: ["distance_duration", "short_distance_weight"],
  best_duration: ["distance_duration", "duration", "weight_duration", "floors_duration", "steps_duration"],
  most_floors: ["floors_duration"],
  most_steps: ["steps_duration"],
};

export function supportedPRTypes(kind: ExerciseKind): PRType[] {
  return PR_TYPES.filter((t) => PR_SUPPORT[t].includes(kind));
}

/**
 * The records the app celebrates and counts (SPEC A3): things the person did. Estimated 1RM and set volume are
 * calculated and rise with almost every extra rep, so they feed charts and statistics but are never a badge.
 */
export function celebratedPRTypes(kind: ExerciseKind): PRType[] {
  return supportedPRTypes(kind).filter((t) => t !== "best_1rm" && t !== "best_volume");
}

export interface RecordOptions extends VolumeOptions {
  estimator?: OneRepMaxEstimator;
}

/** Value a set contributes to a record type, or undefined when it cannot contribute. */
export function recordValue(type: PRType, exercise: ExerciseSnapshot, set: CompletedSet, opts: RecordOptions = {}): number | undefined {
  if (!PR_SUPPORT[type].includes(exercise.kind)) return undefined;
  // The reps of a cluster set include rests inside the set, so they are not comparable with straight sets: only its load counts.
  if (set.type === "cluster" && (type === "best_1rm" || type === "best_volume" || type === "best_reps")) return undefined;
  let v: number | undefined;
  switch (type) {
    case "best_weight":
      v = set.weightKg;
      break;
    case "best_volume":
      v = setVolume(exercise, set, { ...opts, doubleDumbbell: false });
      break;
    case "best_1rm":
      v = set.weightKg !== undefined && set.reps !== undefined ? estimateOneRepMax(set.weightKg, set.reps, opts.estimator) : undefined;
      break;
    case "best_reps":
      // With weight added the reps are not comparable with bare bodyweight sets.
      v = exercise.kind === "bodyweight_reps" && set.weightKg ? undefined : set.reps;
      break;
    case "best_distance":
      v = set.distanceMeters;
      break;
    case "best_duration":
      v = set.durationSeconds;
      break;
    case "most_floors":
    case "most_steps":
      v = set.customMetric;
      break;
  }
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : undefined;
}

export interface RecordEntry {
  type: PRType;
  value: number;
  workoutId: string;
  achievedAt: EpochMs;
  setIndex: number;
}

export type ExerciseRecords = Partial<Record<PRType, RecordEntry>>;

/** Records are derived from history on demand; they are never stored as truth (DECISIONS D6). */
export function computeRecords(
  workouts: readonly CompletedWorkout[],
  exerciseId: string,
  opts: RecordOptions & { includeWarmups?: boolean } = {},
): ExerciseRecords {
  const out: ExerciseRecords = {};
  const ordered = workouts.filter((w) => !w.deleted).sort((a, b) => a.endedAt - b.endedAt);
  for (const w of ordered) {
    for (const ex of w.exercises) {
      if (ex.exercise.exerciseId !== exerciseId) continue;
      ex.sets.forEach((set, setIndex) => {
        if (set.type === "warmup" && !opts.includeWarmups) return;
        for (const type of supportedPRTypes(ex.exercise.kind)) {
          const v = recordValue(type, ex.exercise, set, opts);
          if (v === undefined) continue;
          const cur = out[type];
          if (!cur || v > cur.value) out[type] = { type, value: v, workoutId: w.id, achievedAt: set.completedAt ?? w.endedAt, setIndex };
        }
      });
    }
  }
  return out;
}

/** Margin a candidate must exceed the stored best by (observed constant). */
export const LIVE_PR_MARGIN = 0.0075;

export interface LivePR {
  type: PRType;
  newValue: number;
  oldValue: number;
}

/**
 * SPEC A4: live record badges for one completed set during a session.
 * - A first-ever lift is never a record (a stored best must exist).
 * - The value must beat the stored best by more than LIVE_PR_MARGIN.
 * - Only the best completed set of the session for that type is flagged; ties go to the earliest set.
 * Not evaluated while revising a saved workout (the caller simply does not call this).
 */
export function detectLivePRs(
  session: ActiveSession,
  exerciseIndex: number,
  setIndex: number,
  stored: ExerciseRecords,
  opts: RecordOptions & { includeWarmups?: boolean } = {},
): LivePR[] {
  const target = session.exercises[exerciseIndex];
  const set = target?.sets[setIndex];
  if (!target || !set || !set.completed) return [];
  if (set.type === "warmup" && !opts.includeWarmups) return [];
  const exercise = target.exercise;

  const sameExercise: Array<{ key: string; set: CompletedSet }> = [];
  session.exercises.forEach((ex, i) => {
    if (ex.exercise.exerciseId !== exercise.exerciseId) return;
    ex.sets.forEach((s, j) => {
      if (!s.completed) return;
      if (s.type === "warmup" && !opts.includeWarmups) return;
      sameExercise.push({ key: `${i}:${j}`, set: { type: s.type, ...s.values, rpe: s.rpe } });
    });
  });
  const myKey = `${exerciseIndex}:${setIndex}`;
  const hits: LivePR[] = [];

  for (const type of celebratedPRTypes(exercise.kind)) {
    const best = stored[type];
    if (!best) continue;
    const mine = recordValue(type, exercise, { type: set.type, ...set.values }, opts);
    if (mine === undefined || mine <= best.value + LIVE_PR_MARGIN) continue;
    let beaten = false;
    for (const other of sameExercise) {
      if (other.key === myKey) continue;
      const v = recordValue(type, exercise, other.set, opts);
      if (v === undefined) continue;
      const earlier = sameExercise.findIndex((x) => x.key === other.key) < sameExercise.findIndex((x) => x.key === myKey);
      if (v > mine || (v === mine && earlier)) {
        beaten = true;
        break;
      }
    }
    if (!beaten) hits.push({ type, newValue: mine, oldValue: best.value });
  }
  return hits;
}

/**
 * Number of personal records each workout set, counted chronologically (SPEC A4 rule applied to history):
 * a record is a new best that beats the previous best for that exercise and type by more than the live margin.
 * The first time an exercise is ever logged does not count as a record.
 */
export function workoutRecordCounts(
  workouts: readonly CompletedWorkout[],
  opts: RecordOptions & { includeWarmups?: boolean } = {},
): Map<string, number> {
  const ordered = workouts.filter((w) => !w.deleted).sort((a, b) => a.endedAt - b.endedAt);
  const best = new Map<string, number>(); // `${exerciseId}|${type}` -> best so far
  const counts = new Map<string, number>();
  for (const w of ordered) {
    const inWorkout = new Map<string, number>();
    for (const ex of w.exercises) {
      for (const set of ex.sets) {
        if (set.type === "warmup" && !opts.includeWarmups) continue;
        for (const type of celebratedPRTypes(ex.exercise.kind)) {
          const v = recordValue(type, ex.exercise, set, opts);
          if (v === undefined) continue;
          const key = `${ex.exercise.exerciseId}|${type}`;
          if (v > (inWorkout.get(key) ?? 0)) inWorkout.set(key, v);
        }
      }
    }
    let n = 0;
    for (const [key, v] of inWorkout) {
      const prior = best.get(key);
      if (prior !== undefined && v > prior + LIVE_PR_MARGIN) n += 1;
      if (prior === undefined || v > prior) best.set(key, v);
    }
    counts.set(w.id, n);
  }
  return counts;
}

/**
 * Which sets of one workout set a personal record, with the same rule as `workoutRecordCounts`:
 * per exercise and record type, the workout's best set counts when it beats the best from earlier workouts
 * by more than the live margin. Keys are `${exerciseIndex}:${setIndex}`.
 */
export function workoutSetRecords(
  workouts: readonly CompletedWorkout[],
  workoutId: string,
  opts: RecordOptions & { includeWarmups?: boolean } = {},
): Map<string, PRType[]> {
  const out = new Map<string, PRType[]>();
  const target = workouts.find((w) => w.id === workoutId && !w.deleted);
  if (!target) return out;
  const earlier = workouts.filter((w) => !w.deleted && w.id !== workoutId && w.endedAt < target.endedAt);
  const prior = new Map<string, number>();
  for (const w of earlier) {
    for (const ex of w.exercises) {
      for (const set of ex.sets) {
        if (set.type === "warmup" && !opts.includeWarmups) continue;
        for (const type of celebratedPRTypes(ex.exercise.kind)) {
          const v = recordValue(type, ex.exercise, set, opts);
          if (v === undefined) continue;
          const key = `${ex.exercise.exerciseId}|${type}`;
          if (v > (prior.get(key) ?? -Infinity)) prior.set(key, v);
        }
      }
    }
  }
  const top = new Map<string, { v: number; at: string; type: PRType }>();
  target.exercises.forEach((ex, ei) =>
    ex.sets.forEach((set, si) => {
      if (set.type === "warmup" && !opts.includeWarmups) return;
      for (const type of celebratedPRTypes(ex.exercise.kind)) {
        const v = recordValue(type, ex.exercise, set, opts);
        if (v === undefined) continue;
        const key = `${ex.exercise.exerciseId}|${type}`;
        if (v > (top.get(key)?.v ?? -Infinity)) top.set(key, { v, at: `${ei}:${si}`, type });
      }
    }),
  );
  for (const [key, { v, at, type }] of top) {
    const before = prior.get(key);
    if (before !== undefined && v > before + LIVE_PR_MARGIN) out.set(at, [...(out.get(at) ?? []), type]);
  }
  return out;
}
