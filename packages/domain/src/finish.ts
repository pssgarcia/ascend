import { clusterBlocksOf } from "./cluster";
import { DomainError, err } from "./errors";
import type { CompletedExercise, CompletedWorkout } from "./history";
import { activeDurationSeconds, type ActiveSession, type SessionContext } from "./session";

export const MIN_REASONABLE_SECONDS = 3 * 60;
export const LONG_WORKOUT_ALERT_SECONDS = 420 * 60;
export const LONG_WORKOUT_CONFIRM_SECONDS = 5 * 60 * 60;

export type FinishWarning = "too_short" | "too_long";

export interface FinishResult {
  workout: CompletedWorkout;
  warnings: FinishWarning[];
}

/**
 * SPEC S11. Builds the immutable snapshot. Uncompleted sets and exercises left empty are dropped.
 * The caller persists the result through HistoryWriter.append (idempotent by id, H3).
 */
export function finishSession(
  session: ActiveSession,
  ctx: SessionContext,
  options: { acknowledgeLongWorkout?: boolean } = {},
): FinishResult {
  const now = ctx.clock.now();
  const durationSeconds = activeDurationSeconds(session, now);

  const kept = session.exercises
    .map((e) => ({ ...e, sets: e.sets.filter((s) => s.completed) }))
    .filter((e) => e.sets.length > 0);
  if (kept.length === 0) throw err.emptyWorkout();

  if (durationSeconds > LONG_WORKOUT_CONFIRM_SECONDS && !options.acknowledgeLongWorkout) {
    throw new DomainError("ConfirmationRequired", "This workout is longer than 5 hours; confirm to save");
  }

  // Supersets need at least two members after dropping exercises.
  const groupSize = new Map<number, number>();
  for (const e of kept) if (e.supersetGroup !== undefined) groupSize.set(e.supersetGroup, (groupSize.get(e.supersetGroup) ?? 0) + 1);

  const exercises: CompletedExercise[] = kept.map((e) => ({
    exercise: structuredClone(e.exercise),
    restSeconds: e.restSeconds,
    notes: e.notes,
    supersetGroup: e.supersetGroup !== undefined && (groupSize.get(e.supersetGroup) ?? 0) >= 2 ? e.supersetGroup : undefined,
    sets: e.sets.map((s) => ({
      type: s.type,
      ...s.values,
      rpe: s.rpe,
      completedAt: s.completedAt,
      ...(s.type === "cluster" && clusterBlocksOf({ blocks: s.blocks, reps: s.values.reps }) ? { blocks: [...s.blocks!] } : {}),
      ...(s.plannedIndex !== undefined ? { plannedIndex: s.plannedIndex } : {}),
    })),
    ...(e.plannedIndex !== undefined ? { plannedIndex: e.plannedIndex } : {}),
  }));

  const warnings: FinishWarning[] = [];
  if (durationSeconds < MIN_REASONABLE_SECONDS) warnings.push("too_short");
  if (durationSeconds > LONG_WORKOUT_ALERT_SECONDS) warnings.push("too_long");

  return {
    warnings,
    workout: {
      id: session.id,
      title: session.title.trim() || defaultTitle(session),
      notes: session.notes,
      startedAt: session.startedAt,
      // A shortened duration ("forgot to finish") moves the end back by the same amount.
      endedAt: Math.max(session.startedAt, now + Math.min(0, session.durationAdjustSeconds ?? 0) * 1000),
      durationSeconds,
      routineRef: session.routineRef,
      programRef: session.programRef,
      exercises,
      createdAt: now,
      schemaVersion: 1,
    },
  };
}

function defaultTitle(session: ActiveSession): string {
  return session.routineRef?.nameAtTime ?? "Workout";
}
