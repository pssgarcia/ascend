import type { CompletedExercise, CompletedSet, CompletedWorkout } from "../history";
import type { ExerciseKind } from "../types";

export interface VolumeOptions {
  /** Warm-up sets count (profile.warmupSetsCount). */
  includeWarmups?: boolean;
  /** Both hands count for dumbbell weight_reps exercises (profile.doubleDumbbellVolume). */
  doubleDumbbell?: boolean;
  bodyweightKg?: number;
}

/** Load used for volume of one set, per exercise kind (SPEC A2). */
export function effectiveLoadKg(exercise: CompletedExercise["exercise"], set: CompletedSet, opts: VolumeOptions = {}): number {
  const added = set.weightKg ?? 0;
  switch (exercise.kind as ExerciseKind) {
    case "weight_reps":
      return exercise.equipment === "dumbbell" && opts.doubleDumbbell ? added * 2 : added;
    case "bodyweight_reps":
      return (opts.bodyweightKg ?? 0) + added;
    case "bodyweight_assisted_reps":
      return opts.bodyweightKg === undefined ? 0 : Math.max(opts.bodyweightKg - added, 0);
    default:
      return added;
  }
}

/** Volume of a single set: load x reps for rep-based kinds, 0 otherwise. */
export function setVolume(exercise: CompletedExercise["exercise"], set: CompletedSet, opts: VolumeOptions = {}): number {
  if (set.reps === undefined) return 0;
  if (exercise.kind === "reps_only" || exercise.kind === "duration") return 0;
  return effectiveLoadKg(exercise, set, opts) * set.reps;
}

function counted(set: CompletedSet, opts: VolumeOptions): boolean {
  return set.type !== "warmup" || !!opts.includeWarmups;
}

export function exerciseVolume(e: CompletedExercise, opts: VolumeOptions = {}): number {
  return e.sets.filter((s) => counted(s, opts)).reduce((sum, s) => sum + setVolume(e.exercise, s, opts), 0);
}

/** Dropset and failure sets count; warm-ups only when enabled. */
export function workoutVolume(w: CompletedWorkout, opts: VolumeOptions = {}): number {
  return w.exercises.reduce((sum, e) => sum + exerciseVolume(e, opts), 0);
}

export function workoutSetCount(w: CompletedWorkout, opts: VolumeOptions = {}): number {
  return w.exercises.reduce((n, e) => n + e.sets.filter((s) => counted(s, opts)).length, 0);
}
