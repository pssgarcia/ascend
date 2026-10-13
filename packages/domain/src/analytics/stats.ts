import { simplifiedGroup } from "../catalog";
import type { CompletedWorkout } from "../history";
import { SIMPLIFIED_GROUPS, type EpochMs, type ExerciseKind, type SimplifiedGroup } from "../types";
import { estimateOneRepMax, type OneRepMaxEstimator } from "./oneRepMax";
import { exerciseVolume, type VolumeOptions } from "./volume";

const DAY_MS = 86_400_000;

/** Start of the week containing `t`, as a day number, honoring a timezone offset (minutes east of UTC). */
function weekStartDay(t: EpochMs, weekStartsOn: number, tzOffsetMinutes: number): number {
  const local = t + tzOffsetMinutes * 60_000;
  const day = Math.floor(local / DAY_MS);
  const dow = (((day + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday (4)
  const back = (dow - weekStartsOn + 7) % 7;
  return day - back;
}

/**
 * SPEC A5 (Medium confidence): consecutive previous weeks with at least one workout, +1 if the
 * current week has one. A week without a workout ends the run.
 */
export function weeklyStreak(
  workouts: readonly CompletedWorkout[],
  now: EpochMs,
  weekStartsOn = 1,
  tzOffsetMinutes = 0,
): number {
  const weeks = new Set(workouts.filter((w) => !w.deleted).map((w) => weekStartDay(w.endedAt, weekStartsOn, tzOffsetMinutes)));
  const current = weekStartDay(now, weekStartsOn, tzOffsetMinutes);
  let streak = weeks.has(current) ? 1 : 0;
  for (let w = current - 7; weeks.has(w); w -= 7) streak += 1;
  return streak;
}

export function workoutsPerWeek(
  workouts: readonly CompletedWorkout[],
  now: EpochMs,
  weeks: number,
  weekStartsOn = 1,
  tzOffsetMinutes = 0,
): number[] {
  const current = weekStartDay(now, weekStartsOn, tzOffsetMinutes);
  const counts = new Array<number>(weeks).fill(0);
  for (const w of workouts) {
    if (w.deleted) continue;
    const idx = (current - weekStartDay(w.endedAt, weekStartsOn, tzOffsetMinutes)) / 7;
    if (idx >= 0 && idx < weeks) counts[weeks - 1 - idx] = (counts[weeks - 1 - idx] ?? 0) + 1;
  }
  return counts;
}

/** SPEC A6: primary muscle counts 1 per set, each secondary 0.5, a full_body primary gives 1/6 to every group. */
export function muscleDistribution(
  workouts: readonly CompletedWorkout[],
  opts: { includeWarmups?: boolean } = {},
): Record<SimplifiedGroup, number> {
  const out = Object.fromEntries(SIMPLIFIED_GROUPS.map((g) => [g, 0])) as Record<SimplifiedGroup, number>;
  for (const w of workouts) {
    if (w.deleted) continue;
    for (const e of w.exercises) {
      const sets = e.sets.filter((s) => s.type !== "warmup" || opts.includeWarmups).length;
      if (sets === 0) continue;
      if (e.exercise.primaryMuscle === "full_body") {
        for (const g of SIMPLIFIED_GROUPS) out[g] += (sets * 1) / SIMPLIFIED_GROUPS.length;
      } else {
        const g = simplifiedGroup(e.exercise.primaryMuscle);
        if (g) out[g] += sets;
      }
      for (const m of e.exercise.secondaryMuscles) {
        const g = simplifiedGroup(m);
        if (g) out[g] += sets * 0.5;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Exercise progress (SPEC A7)
// ---------------------------------------------------------------------------

export type ProgressMetric = "weight" | "one_rm" | "volume" | "reps" | "duration" | "distance";

export function defaultMetric(kind: ExerciseKind): ProgressMetric {
  switch (kind) {
    case "weight_reps":
      return "one_rm";
    case "bodyweight_reps":
    case "reps_only":
    case "bodyweight_assisted_reps":
      return "reps";
    case "weight_duration":
    case "duration":
    case "floors_duration":
    case "steps_duration":
      return "duration";
    case "distance_duration":
      return "distance";
    case "short_distance_weight":
      return "weight";
  }
}

export interface ProgressPoint {
  workoutId: string;
  at: EpochMs;
  value: number;
}

export function exerciseProgress(
  workouts: readonly CompletedWorkout[],
  exerciseId: string,
  metric: ProgressMetric,
  opts: VolumeOptions & { estimator?: OneRepMaxEstimator; since?: EpochMs } = {},
): ProgressPoint[] {
  const points: ProgressPoint[] = [];
  const ordered = workouts.filter((w) => !w.deleted && (opts.since === undefined || w.endedAt >= opts.since)).sort((a, b) => a.endedAt - b.endedAt);
  for (const w of ordered) {
    const exs = w.exercises.filter((e) => e.exercise.exerciseId === exerciseId);
    if (exs.length === 0) continue;
    let value = 0;
    for (const e of exs) {
      const sets = e.sets.filter((s) => s.type !== "warmup" || opts.includeWarmups);
      switch (metric) {
        case "weight":
          value = Math.max(value, ...sets.map((s) => s.weightKg ?? 0));
          break;
        case "one_rm":
          value = Math.max(value, ...sets.map((s) => (s.weightKg !== undefined && s.reps !== undefined ? estimateOneRepMax(s.weightKg, s.reps, opts.estimator) : 0)));
          break;
        case "volume":
          value += exerciseVolume(e, opts);
          break;
        case "reps":
          value = Math.max(value, ...sets.map((s) => s.reps ?? 0));
          break;
        case "duration":
          value = Math.max(value, ...sets.map((s) => s.durationSeconds ?? 0));
          break;
        case "distance":
          value = Math.max(value, ...sets.map((s) => s.distanceMeters ?? 0));
          break;
      }
    }
    if (value > 0) points.push({ workoutId: w.id, at: w.endedAt, value });
  }
  return points;
}
