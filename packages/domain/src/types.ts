// Core vocabulary shared across the domain. See docs/specs/tracker.md (C1, C2, S5).

export const EXERCISE_KINDS = [
  "weight_reps",
  "reps_only",
  "bodyweight_reps",
  "bodyweight_assisted_reps",
  "duration",
  "weight_duration",
  "distance_duration",
  "short_distance_weight",
  "floors_duration",
  "steps_duration",
] as const;
export type ExerciseKind = (typeof EXERCISE_KINDS)[number];

export const MUSCLES = [
  "abdominals",
  "abductors",
  "adductors",
  "biceps",
  "calves",
  "cardio",
  "chest",
  "forearms",
  "full_body",
  "glutes",
  "hamstrings",
  "lats",
  "lower_back",
  "neck",
  "other",
  "quadriceps",
  "shoulders",
  "traps",
  "triceps",
  "upper_back",
] as const;
export type Muscle = (typeof MUSCLES)[number];

export const EQUIPMENT = [
  "none",
  "barbell",
  "dumbbell",
  "kettlebell",
  "machine",
  "plate",
  "resistance_band",
  "suspension",
  "other",
] as const;
export type Equipment = (typeof EQUIPMENT)[number];

export const SIMPLIFIED_GROUPS = ["core", "shoulders", "arms", "legs", "back", "chest"] as const;
export type SimplifiedGroup = (typeof SIMPLIFIED_GROUPS)[number];

/**
 * `backoff`: a lighter work set after the heavy set(s). `cluster`: one set done in short blocks of reps with a short
 * rest between them (see cluster.ts). Neither takes part in double progression (D49).
 */
export const SET_TYPES = ["normal", "warmup", "dropset", "failure", "backoff", "cluster"] as const;
export type SetType = (typeof SET_TYPES)[number];

/** Who performs a change. The AI actor can never change history (see history.ts). */
export type Actor = "user" | "ai" | "system";

/** Epoch milliseconds. Time is always injected through Clock. */
export type EpochMs = number;

export interface SetValues {
  weightKg?: number;
  reps?: number;
  distanceMeters?: number;
  durationSeconds?: number;
  customMetric?: number;
}

export interface RepRange {
  min: number;
  max: number;
}

/** Prescribed target (from a routine). Used as placeholder source, never as a recorded value. */
export interface SetTarget {
  reps?: number;
  repRange?: RepRange;
  weightKg?: number;
  distanceMeters?: number;
  durationSeconds?: number;
  customMetric?: number;
  rpe?: number;
}

export interface ExerciseSnapshot {
  exerciseId: string;
  name: string;
  kind: ExerciseKind;
  equipment: Equipment;
  primaryMuscle: Muscle;
  secondaryMuscles: Muscle[];
}

export const LIMITS = {
  maxExercises: 50,
  maxSets: 150,
  maxTitle: 100,
  maxExerciseNotes: 2000,
  maxCustomExerciseName: 100,
} as const;
