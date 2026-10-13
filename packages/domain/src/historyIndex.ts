import type { CompletedExercise, CompletedSet, CompletedWorkout } from "./history";
import type { SetType } from "./types";

export interface PreviousSetQuery {
  exerciseId: string;
  type: SetType;
  /** Position among sets of the same type inside the exercise (0-based). */
  indexWithinType: number;
  /** Which occurrence of this exercise inside the workout (0-based) when it appears twice. */
  occurrenceIndex: number;
}

/**
 * Synchronous, in-memory view over history used while a workout is being logged.
 * Derived data only: nothing here is persisted (SPEC S10).
 */
export interface HistoryIndex {
  /** Most recent matching set, or undefined. */
  previousSet(query: PreviousSetQuery): CompletedSet | undefined;
  /** Most recent time the exercise was performed. */
  lastExercise(exerciseId: string, occurrenceIndex?: number): CompletedExercise | undefined;
}

export const emptyHistoryIndex: HistoryIndex = {
  previousSet: () => undefined,
  lastExercise: () => undefined,
};

function occurrences(workout: CompletedWorkout, exerciseId: string): CompletedExercise[] {
  return workout.exercises.filter((e) => e.exercise.exerciseId === exerciseId);
}

export function buildHistoryIndex(workouts: readonly CompletedWorkout[]): HistoryIndex {
  const ordered = workouts.filter((w) => !w.deleted).sort((a, b) => b.endedAt - a.endedAt);

  return {
    lastExercise(exerciseId, occurrenceIndex = 0) {
      for (const w of ordered) {
        const found = occurrences(w, exerciseId)[occurrenceIndex];
        if (found && found.sets.length > 0) return found;
      }
      return undefined;
    },
    previousSet(q) {
      for (const w of ordered) {
        const ex = occurrences(w, q.exerciseId)[q.occurrenceIndex];
        if (!ex) continue;
        const sameType = ex.sets.filter((s) => s.type === q.type);
        const match = sameType[q.indexWithinType];
        if (match) return match;
      }
      return undefined;
    },
  };
}
