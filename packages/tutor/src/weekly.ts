import { weeklyIndicators, type CompletedWorkout, type SummaryWeek, type UserProfile, type WeeklyIndicators } from "@ascend/domain";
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
