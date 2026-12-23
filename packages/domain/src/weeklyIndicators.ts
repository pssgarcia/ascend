import { celebratedPRTypes, computeRecords, weeklyStreak, workoutSetCount, workoutSetRecords, workoutVolume, type PRType } from "./analytics";
import { addDays, weekStartOf } from "./diet";
import type { CompletedWorkout } from "./history";
import type { UserProfile } from "./profile";
import type { EpochMs } from "./types";

/** São Paulo time. Fixed: Brazil has had no daylight saving time since 2019. */
const OFFSET_MINUTES = -180;
const DAY_MS = 86_400_000;
const MONDAY = 1;
/** Weeks before the summarized one that it is compared with. */
export const COMPARED_WEEKS = 4;

/** A Monday-to-Sunday week in São Paulo time, whatever the person's own first day of the week. */
export interface SummaryWeek {
  /** The Monday, as YYYY-MM-DD. */
  start: string;
  from: EpochMs;
  /** Exclusive. */
  to: EpochMs;
}

const localDate = (t: EpochMs) => new Date(t + OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);

/** The week that starts on the Monday `start` (YYYY-MM-DD). */
export function summaryWeek(start: string): SummaryWeek {
  const from = Date.parse(`${start}T00:00:00Z`) - OFFSET_MINUTES * 60_000;
  return { start, from, to: from + 7 * DAY_MS };
}

/** The week the summary covers when it is opened at `now`: the last one that is over. */
export function lastFullWeek(now: EpochMs): SummaryWeek {
  return summaryWeek(addDays(currentWeek(now).start, -7));
}

/** The week `now` is in. */
export function currentWeek(now: EpochMs): SummaryWeek {
  return summaryWeek(weekStartOf(localDate(now), MONDAY));
}

export interface WeekTotals {
  start: string;
  workouts: number;
  sets: number;
  volumeKg: number;
}

export interface WeekRecord {
  exerciseId: string;
  name: string;
  type: PRType;
  /** Best before the week's first record in this exercise. */
  from: number;
  to: number;
}

export interface WeeklyIndicators extends WeekTotals {
  /** Days with at least one workout (YYYY-MM-DD), to compare with `goalDays` (the profile's training days per week). */
  trainedDays: string[];
  goalDays?: number;
  /** Weeks in a row with a workout, up to and including this one; 0 when this one had none. */
  streakWeeks: number;
  /** Up to 4 weeks before this one, oldest first, none from before the first workout ever. */
  previous: WeekTotals[];
  /** Average of the previous weeks that had a workout: a week off does not make a normal week look big. */
  usual?: { sets: number; volumeKg: number };
  /** At most one per exercise. */
  records: WeekRecord[];
}

type IndicatorProfile = Pick<UserProfile, "warmupSetsCount" | "doubleDumbbellVolume" | "bodyweightKg" | "trainingDaysPerWeek">;

/**
 * The numbers of the weekly summary (docs/specs/pro.md 2.3). `workouts` is the whole history: a record is only a record
 * against everything before it. Workouts after the week are ignored, so opening the summary later gives the same numbers.
 */
export function weeklyIndicators(workouts: readonly CompletedWorkout[], week: SummaryWeek, profile: IndicatorProfile): WeeklyIndicators {
  const opts = { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg };
  const history = workouts.filter((w) => !w.deleted && w.endedAt < week.to).sort((a, b) => a.endedAt - b.endedAt);
  const within = (x: SummaryWeek) => history.filter((w) => w.endedAt >= x.from && w.endedAt < x.to);
  const totals = (x: SummaryWeek): WeekTotals => {
    const done = within(x);
    return {
      start: x.start,
      workouts: done.length,
      sets: done.reduce((n, w) => n + workoutSetCount(w, opts), 0),
      volumeKg: done.reduce((n, w) => n + workoutVolume(w, opts), 0),
    };
  };

  const done = within(week);
  const first = history[0];
  const previous = Array.from({ length: COMPARED_WEEKS }, (_, i) => summaryWeek(addDays(week.start, -7 * (COMPARED_WEEKS - i))))
    .filter((x) => first !== undefined && first.endedAt < x.to)
    .map(totals);
  const trained = previous.filter((x) => x.workouts > 0);
  const average = (key: "sets" | "volumeKg") => trained.reduce((n, x) => n + x[key], 0) / trained.length;

  return {
    ...totals(week),
    trainedDays: [...new Set(done.map((w) => localDate(w.endedAt)))],
    ...(profile.trainingDaysPerWeek !== undefined ? { goalDays: profile.trainingDaysPerWeek } : {}),
    streakWeeks: done.length ? weeklyStreak(history, week.to - 1, MONDAY, OFFSET_MINUTES) : 0,
    previous,
    ...(trained.length ? { usual: { sets: average("sets"), volumeKg: average("volumeKg") } } : {}),
    records: weekRecords(history, done, opts),
  };
}

/** The records the app celebrated in the week's workouts (tracker A3, A4), one per exercise: from the first to the last. */
function weekRecords(history: CompletedWorkout[], done: CompletedWorkout[], opts: { includeWarmups: boolean }): WeekRecord[] {
  const found = new Map<string, WeekRecord>();
  for (const w of done) {
    const earlier = history.filter((x) => x.endedAt < w.endedAt);
    for (const [at, types] of workoutSetRecords(history, w.id, opts)) {
      const { exerciseId, name } = w.exercises[Number(at.split(":")[0])]!.exercise;
      const before = computeRecords(earlier, exerciseId, opts);
      const now = computeRecords([w], exerciseId, opts);
      for (const type of types) {
        const key = `${exerciseId}|${type}`;
        found.set(key, { exerciseId, name, type, from: found.get(key)?.from ?? before[type]!.value, to: now[type]!.value });
      }
    }
  }
  const kinds = new Map(done.flatMap((w) => w.exercises.map((e) => [e.exercise.exerciseId, e.exercise.kind] as const)));
  return [...kinds].flatMap(([id, kind]) => celebratedPRTypes(kind).flatMap((type) => found.get(`${id}|${type}`) ?? []).slice(0, 1));
}
