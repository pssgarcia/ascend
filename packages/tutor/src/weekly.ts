import { PR_TYPES, weeklyIndicators, type CompletedWorkout, type SummaryWeek, type UserProfile, type WeeklyIndicators } from "@ascend/domain";
import { z } from "zod";
import { buildTrainingContext } from "./context";
import type { ProgressSignal } from "./contracts";

export interface WeekSignal {
  exerciseId: string;
  name: string;
  kind: Exclude<ProgressSignal["kind"], "insufficient_data">;
}

export interface WeeklyFacts extends WeeklyIndicators {
  /** The engine's signal, at the end of the week, for each exercise trained in it that has enough data. */
  signals: WeekSignal[];
}

/** Everything the weekly summary states as fact (docs/specs/pro.md 2.3), from the whole history. */
export function weeklyFacts(workouts: readonly CompletedWorkout[], week: SummaryWeek, profile: UserProfile): WeeklyFacts {
  const history = workouts.filter((w) => !w.deleted && w.endedAt < week.to);
  const names = new Map(history.filter((w) => w.endedAt >= week.from).flatMap((w) => w.exercises.map((e) => [e.exercise.exerciseId, e.exercise.name] as const)));
  const context = buildTrainingContext({ workouts: history, routines: [], programs: [], exercises: [], profile, now: week.to - 1, maxExercises: Infinity });
  const kinds = new Map(context.exercises.map((e) => [e.exerciseId, e.signal.kind]));
  return {
    ...weeklyIndicators(workouts, week, profile),
    signals: [...names].flatMap(([exerciseId, name]) => {
      const kind = kinds.get(exerciseId);
      return kind === undefined || kind === "insufficient_data" ? [] : [{ exerciseId, name, kind }];
    }),
  };
}

/** What the AI writes about the week. It explains the facts; it never sets a load, sets or reps (coach.md, Contract A). */
export const WeekReadingSchema = z.object({
  focus: z.string().min(1).max(80).describe("The one thing to pay attention to this week, as a short headline without a final period"),
  text: z.string().min(1).max(320).describe("What the week means and why that focus, in at most two short sentences"),
});
export type WeekReading = z.infer<typeof WeekReadingSchema>;

const Totals = z.object({ start: z.string(), workouts: z.number(), sets: z.number(), volumeKg: z.number() });
/** The facts as stored with a summary: read back on another day, maybe by another version of the app. */
export const WeeklyFactsSchema: z.ZodType<WeeklyFacts> = Totals.extend({
  trainedDays: z.array(z.string()),
  goalDays: z.number().optional(),
  streakWeeks: z.number(),
  previous: z.array(Totals),
  usual: z.object({ sets: z.number(), volumeKg: z.number() }).optional(),
  records: z.array(z.object({ exerciseId: z.string(), name: z.string(), type: z.enum(PR_TYPES), from: z.number(), to: z.number() })),
  signals: z.array(z.object({ exerciseId: z.string(), name: z.string(), kind: z.enum(["progressing", "stalled", "regressing"]) })),
});

/**
 * Answer of POST /api/summary. `generating`: another opening is writing it, ask again in a moment. `empty`: the week has
 * no workout in the cloud. `failed` keeps the facts; `can_retry` says whether one more try is left.
 */
export const WeeklySummaryAnswerSchema = z.object({
  status: z.enum(["ready", "failed", "generating", "empty"]),
  week_start: z.string(),
  can_retry: z.boolean(),
  facts: WeeklyFactsSchema.nullable().catch(null),
  reading: WeekReadingSchema.nullable().catch(null),
});
export type WeeklySummaryAnswer = z.infer<typeof WeeklySummaryAnswerSchema>;
