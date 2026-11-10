import { err } from "./errors";
import type { Actor, EpochMs, ExerciseSnapshot, SetType, SetValues } from "./types";

/** Reference to the plan a workout was started from. Values are always copied (SPEC H1). */
export interface RoutineRef {
  id: string;
  version: number;
  nameAtTime: string;
}

export interface CompletedSet extends SetValues {
  type: SetType;
  rpe?: number;
  completedAt?: EpochMs;
  /** Reps of each block of a cluster set, in order (they add up to `reps`; see `clusterBlocksOf`). */
  blocks?: number[];
  /** Routine set position this came from; lets the routine write-back match sets after skipped ones. */
  plannedIndex?: number;
}

export interface CompletedExercise {
  exercise: ExerciseSnapshot;
  restSeconds: number;
  notes: string;
  supersetGroup?: number;
  sets: CompletedSet[];
  /** Routine exercise position this came from. */
  plannedIndex?: number;
}

export interface CompletedWorkout {
  id: string;
  title: string;
  notes: string;
  startedAt: EpochMs;
  endedAt: EpochMs;
  /** Seconds of active time (paused time excluded). */
  durationSeconds: number;
  routineRef?: RoutineRef;
  programRef?: { programId: string; slotIndex: number };
  exercises: CompletedExercise[];
  createdAt: EpochMs;
  deleted?: boolean;
  schemaVersion: 1;
}

export interface WorkoutRevision {
  id: string;
  workoutId: string;
  at: EpochMs;
  actor: "user";
  reason?: string;
  kind: "edit" | "delete";
  before: CompletedWorkout;
  after: CompletedWorkout;
}

export interface HistoryQuery {
  since?: EpochMs;
  until?: EpochMs;
  limit?: number;
  includeDeleted?: boolean;
}

/** Read-only view of history. This is the ONLY history capability the tutor package receives. */
export interface HistoryReader {
  listWorkouts(query?: HistoryQuery): Promise<CompletedWorkout[]>;
  getWorkout(id: string): Promise<CompletedWorkout | undefined>;
  listRevisions(workoutId: string): Promise<WorkoutRevision[]>;
}

/** Append/revise capability. Never handed to the tutor. */
export interface HistoryWriter {
  /** Idempotent by workout id: returns false when the id already exists. */
  append(workout: CompletedWorkout): Promise<boolean>;
  /** Replaces the stored snapshot and appends the revision atomically. */
  applyRevision(revision: WorkoutRevision): Promise<void>;
  /**
   * Removes workouts and their revisions entirely. Only for undoing an import the user asked to undo;
   * normal deletes are soft (see deleteWorkout). Returns how many workouts were removed.
   */
  purge(workoutIds: readonly string[]): Promise<number>;
}

export interface HistoryStore extends HistoryReader, HistoryWriter {}

/**
 * The only path that changes a stored workout. Rejects every actor except the user (SPEC H2).
 * Pure: returns the revision to persist; the caller persists it through HistoryWriter.
 */
export function buildRevision(input: {
  actor: Actor;
  revisionId: string;
  at: EpochMs;
  before: CompletedWorkout;
  after: CompletedWorkout;
  reason?: string;
  kind?: "edit" | "delete";
}): WorkoutRevision {
  if (input.actor !== "user") throw err.forbiddenActor("modify completed workouts");
  if (input.before.id !== input.after.id) throw err.invalid("A revision cannot change the workout id");
  return {
    id: input.revisionId,
    workoutId: input.before.id,
    at: input.at,
    actor: "user",
    reason: input.reason,
    kind: input.kind ?? "edit",
    before: structuredClone(input.before),
    after: structuredClone(input.after),
  };
}

export function reviseWorkout(input: {
  actor: Actor;
  revisionId: string;
  at: EpochMs;
  before: CompletedWorkout;
  change: (draft: CompletedWorkout) => void;
  reason?: string;
}): WorkoutRevision {
  if (input.actor !== "user") throw err.forbiddenActor("modify completed workouts");
  const after = structuredClone(input.before);
  input.change(after);
  return buildRevision({
    actor: input.actor,
    revisionId: input.revisionId,
    at: input.at,
    before: input.before,
    after,
    reason: input.reason,
  });
}

export function deleteWorkout(input: {
  actor: Actor;
  revisionId: string;
  at: EpochMs;
  before: CompletedWorkout;
  reason?: string;
}): WorkoutRevision {
  if (input.actor !== "user") throw err.forbiddenActor("delete completed workouts");
  const after = { ...structuredClone(input.before), deleted: true };
  return buildRevision({
    actor: input.actor,
    revisionId: input.revisionId,
    at: input.at,
    before: input.before,
    after,
    reason: input.reason,
    kind: "delete",
  });
}

/**
 * New duration for a completed workout (edited by the user): the end moves by the same amount, so a workout that was
 * finished late no longer appears to end hours after it did. The start never moves.
 */
export function retimeWorkout(w: Pick<CompletedWorkout, "startedAt" | "endedAt" | "durationSeconds">, seconds: number): { durationSeconds: number; endedAt: EpochMs } {
  const durationSeconds = Math.max(0, Math.round(seconds));
  return { durationSeconds, endedAt: Math.max(w.startedAt, w.endedAt + (durationSeconds - w.durationSeconds) * 1000) };
}
