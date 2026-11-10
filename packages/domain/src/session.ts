import { CLUSTER_REST_SECONDS, MAX_CLUSTER_BLOCK_REPS, MAX_CLUSTER_BLOCKS } from "./cluster";
import { err } from "./errors";
import type { CompletedSet, RoutineRef } from "./history";
import type { HistoryIndex } from "./historyIndex";
import type { Clock, IdGenerator } from "./ports";
import { nextRepGoal } from "./repGoal";
import {
  LIMITS,
  type EpochMs,
  type ExerciseKind,
  type ExerciseSnapshot,
  type SetTarget,
  type SetType,
  type SetValues,
} from "./types";

// ---------------------------------------------------------------------------
// Model (SPEC S1-S16). All functions are pure: they never mutate their input.
// ---------------------------------------------------------------------------

export interface SessionSet {
  id: string;
  type: SetType;
  values: SetValues;
  completed: boolean;
  completedAt?: EpochMs;
  rpe?: number;
  /** True when the user tried to finish with an invalid set; cleared on edit (S7). */
  warning: boolean;
  /** Routine target, used as placeholder source only. */
  target?: SetTarget;
  /** Cluster sets only: reps of each block so far; `values.reps` is their sum while any exist. */
  blocks?: number[];
  /** Position of the routine set this set came from (absent for sets added during the workout). */
  plannedIndex?: number;
}

export interface SessionExercise {
  id: string;
  exercise: ExerciseSnapshot;
  restSeconds: number;
  notes: string;
  supersetGroup?: number;
  sets: SessionSet[];
  /** Position of the routine exercise this came from (absent for exercises added during the workout). */
  plannedIndex?: number;
}

export interface TimeEvent {
  type: "pause" | "resume";
  at: EpochMs;
}

export interface ActiveSession {
  id: string;
  startedAt: EpochMs;
  title: string;
  notes: string;
  source: "empty" | "routine";
  routineRef?: RoutineRef;
  programRef?: { programId: string; slotIndex: number };
  exercises: SessionExercise[];
  timeEvents: TimeEvent[];
  /**
   * Seconds added to the clock-based duration when the user corrects it ("forgot to finish": negative; "forgot to
   * start": positive). The clock keeps running from the corrected value.
   */
  durationAdjustSeconds?: number;
  /** Position of the most recently completed set, used for "next set" logic (S8). */
  lastCompleted?: { exerciseIndex: number; setIndex: number };
  schemaVersion: 1;
}

export interface SessionContext {
  clock: Clock;
  ids: IdGenerator;
  defaultRestSeconds: number;
  history: HistoryIndex;
}

/** Plain-data routine used to start a session. The planning module produces these. */
export interface RoutineSeed {
  routine: RoutineRef;
  programRef?: { programId: string; slotIndex: number };
  exercises: Array<{
    exercise: ExerciseSnapshot;
    restSeconds: number;
    notes?: string;
    supersetGroup?: number;
    sets: Array<{ type: SetType; target: SetTarget }>;
  }>;
}

const clone = <T>(v: T): T => structuredClone(v);

function edit(session: ActiveSession, fn: (draft: ActiveSession) => void): ActiveSession {
  const draft = clone(session);
  fn(draft);
  return draft;
}

function exerciseAt(s: ActiveSession, i: number): SessionExercise {
  const ex = s.exercises[i];
  if (!ex) throw err.invalidIndex("exercise");
  return ex;
}

function setAt(s: ActiveSession, i: number, j: number): SessionSet {
  const set = exerciseAt(s, i).sets[j];
  if (!set) throw err.invalidIndex("set");
  return set;
}

function totalSets(s: ActiveSession): number {
  return s.exercises.reduce((n, e) => n + e.sets.length, 0);
}

function blankSet(ctx: SessionContext, type: SetType = "normal", target?: SetTarget): SessionSet {
  return { id: ctx.ids.next(), type, values: {}, completed: false, warning: false, target };
}

// ---------------------------------------------------------------------------
// Start (S1, S2)
// ---------------------------------------------------------------------------

export function startEmptySession(ctx: SessionContext): ActiveSession {
  return {
    id: ctx.ids.next(),
    startedAt: ctx.clock.now(),
    title: "",
    notes: "",
    source: "empty",
    exercises: [],
    timeEvents: [],
    schemaVersion: 1,
  };
}

export function startSessionFromRoutine(seed: RoutineSeed, ctx: SessionContext): ActiveSession {
  const exercises = seed.exercises.slice(0, LIMITS.maxExercises);
  let budget = LIMITS.maxSets;
  return {
    id: ctx.ids.next(),
    startedAt: ctx.clock.now(),
    title: seed.routine.nameAtTime.slice(0, LIMITS.maxTitle),
    notes: "",
    source: "routine",
    routineRef: seed.routine,
    programRef: seed.programRef,
    exercises: exercises.map((e, ei) => {
      const sets = e.sets.slice(0, Math.max(budget, 0));
      budget -= sets.length;
      return {
        id: ctx.ids.next(),
        exercise: clone(e.exercise),
        restSeconds: e.restSeconds,
        notes: (e.notes ?? "").slice(0, LIMITS.maxExerciseNotes),
        supersetGroup: e.supersetGroup,
        sets: sets.map((s, si) => ({ ...blankSet(ctx, s.type, clone(s.target)), plannedIndex: si })),
        plannedIndex: ei,
      };
    }),
    timeEvents: [],
    schemaVersion: 1,
  };
}

// ---------------------------------------------------------------------------
// Simple field edits
// ---------------------------------------------------------------------------

export const setTitle = (s: ActiveSession, title: string) =>
  edit(s, (d) => void (d.title = title.slice(0, LIMITS.maxTitle)));

export const setNotes = (s: ActiveSession, notes: string) => edit(s, (d) => void (d.notes = notes));

export const setExerciseNotes = (s: ActiveSession, i: number, notes: string) =>
  edit(s, (d) => void (exerciseAt(d, i).notes = notes.slice(0, LIMITS.maxExerciseNotes)));

export const setExerciseRest = (s: ActiveSession, i: number, seconds: number) =>
  edit(s, (d) => {
    if (!Number.isFinite(seconds) || seconds < 0) throw err.invalid("Rest must be a non-negative number");
    exerciseAt(d, i).restSeconds = Math.round(seconds);
  });

export const setSetRpe = (s: ActiveSession, i: number, j: number, rpe: number | undefined) =>
  edit(s, (d) => {
    if (rpe !== undefined && (rpe < 1 || rpe > 10)) throw err.invalid("RPE must be between 1 and 10");
    setAt(d, i, j).rpe = rpe;
  });

// ---------------------------------------------------------------------------
// Exercises (S3, S4, S9)
// ---------------------------------------------------------------------------

export function addExercise(s: ActiveSession, snapshot: ExerciseSnapshot, ctx: SessionContext): ActiveSession {
  if (s.exercises.length >= LIMITS.maxExercises) throw err.limit("Exercises", LIMITS.maxExercises);
  const last = ctx.history.lastExercise(snapshot.exerciseId);
  const types: SetType[] = last && last.sets.length > 0 ? last.sets.map((x) => x.type) : ["normal"];
  if (totalSets(s) + types.length > LIMITS.maxSets) throw err.limit("Sets", LIMITS.maxSets);
  return edit(s, (d) => {
    d.exercises.push({
      id: ctx.ids.next(),
      exercise: clone(snapshot),
      restSeconds: last ? last.restSeconds : ctx.defaultRestSeconds,
      notes: "",
      sets: types.map((t) => blankSet(ctx, t)),
    });
  });
}

export function removeExercise(s: ActiveSession, i: number): ActiveSession {
  exerciseAt(s, i);
  const left = removeFromSuperset(s, i);
  return edit(left, (d) => {
    d.exercises.splice(i, 1);
    if (d.lastCompleted) {
      if (d.lastCompleted.exerciseIndex === i) d.lastCompleted = undefined;
      else if (d.lastCompleted.exerciseIndex > i) d.lastCompleted.exerciseIndex -= 1;
    }
  });
}

export function replaceExercise(
  s: ActiveSession,
  i: number,
  snapshot: ExerciseSnapshot,
  ctx: SessionContext,
): ActiveSession {
  const old = exerciseAt(s, i);
  return edit(s, (d) => {
    d.exercises[i] = {
      id: ctx.ids.next(),
      exercise: clone(snapshot),
      restSeconds: old.restSeconds,
      notes: "",
      supersetGroup: old.supersetGroup,
      sets: old.sets.map((x) => blankSet(ctx, x.type)),
    };
    if (d.lastCompleted?.exerciseIndex === i) d.lastCompleted = undefined;
  });
}

/** `order[k]` is the current index of the exercise that should end up at position k. */
export function reorderExercises(s: ActiveSession, order: number[]): ActiveSession {
  const n = s.exercises.length;
  const valid = order.length === n && new Set(order).size === n && order.every((x) => Number.isInteger(x) && x >= 0 && x < n);
  if (!valid) throw err.invalid("Order must be a permutation of the exercise indexes");
  const last = s.lastCompleted;
  return edit(s, (d) => {
    d.exercises = order.map((from) => clone(s.exercises[from]!));
    if (last) {
      const moved = order.indexOf(last.exerciseIndex);
      d.lastCompleted = moved >= 0 ? { exerciseIndex: moved, setIndex: last.setIndex } : undefined;
    }
  });
}

export function addToSuperset(s: ActiveSession, a: number, b: number): ActiveSession {
  exerciseAt(s, a);
  exerciseAt(s, b);
  if (a === b) throw err.invalid("Cannot superset an exercise with itself");
  return edit(s, (d) => {
    const target = d.exercises[b]!.supersetGroup;
    if (target !== undefined) {
      d.exercises[a]!.supersetGroup = target;
      return;
    }
    const max = d.exercises.reduce((m, e) => (e.supersetGroup !== undefined && e.supersetGroup > m ? e.supersetGroup : m), -1);
    d.exercises[a]!.supersetGroup = max + 1;
    d.exercises[b]!.supersetGroup = max + 1;
  });
}

/** A group with fewer than 3 members dissolves entirely when one member leaves (S9). */
export function removeFromSuperset(s: ActiveSession, i: number): ActiveSession {
  const group = exerciseAt(s, i).supersetGroup;
  if (group === undefined) return s;
  return edit(s, (d) => {
    const members = d.exercises.filter((e) => e.supersetGroup === group);
    if (members.length < 3) members.forEach((m) => void (m.supersetGroup = undefined));
    d.exercises[i]!.supersetGroup = undefined;
  });
}

// ---------------------------------------------------------------------------
// Sets (S5, S6, S7)
// ---------------------------------------------------------------------------

export function addSet(s: ActiveSession, i: number, ctx: SessionContext, type: SetType = "normal"): ActiveSession {
  exerciseAt(s, i);
  if (totalSets(s) >= LIMITS.maxSets) throw err.limit("Sets", LIMITS.maxSets);
  return edit(s, (d) => void d.exercises[i]!.sets.push(blankSet(ctx, type)));
}

export function removeSet(s: ActiveSession, i: number, j: number): ActiveSession {
  setAt(s, i, j);
  return edit(s, (d) => {
    d.exercises[i]!.sets.splice(j, 1);
    const lc = d.lastCompleted;
    if (lc && lc.exerciseIndex === i) {
      if (lc.setIndex === j) d.lastCompleted = findPreviousCompleted(d, i, j);
      else if (lc.setIndex > j) lc.setIndex -= 1;
    }
  });
}

export function setSetType(s: ActiveSession, i: number, j: number, type: SetType): ActiveSession {
  setAt(s, i, j);
  return edit(s, (d) => {
    const set = d.exercises[i]!.sets[j]!;
    set.type = type;
    set.warning = false;
    if (type !== "cluster") delete set.blocks;
  });
}

function pendingClusterSet(s: ActiveSession, i: number, j: number): SessionSet {
  const set = setAt(s, i, j);
  if (set.type !== "cluster") throw err.invalid("Blocks belong to cluster sets");
  if (set.completed) throw err.invalid("A completed set cannot take more blocks");
  return set;
}

/**
 * Adds one block of reps to a pending cluster set: `values.reps` becomes the sum of the blocks (the load is the set's
 * own). Returns the short block rest to start, unless the exercise's rest timer is off.
 */
export function addClusterBlock(s: ActiveSession, i: number, j: number, reps: number): CompleteResult {
  const current = pendingClusterSet(s, i, j);
  if (!Number.isInteger(reps) || reps < 1 || reps > MAX_CLUSTER_BLOCK_REPS) throw err.invalid(`Block reps must be a whole number from 1 to ${MAX_CLUSTER_BLOCK_REPS}`);
  if ((current.blocks?.length ?? 0) >= MAX_CLUSTER_BLOCKS) throw err.limit("Blocks", MAX_CLUSTER_BLOCKS);
  const session = edit(s, (d) => {
    const set = d.exercises[i]!.sets[j]!;
    const blocks = [...(set.blocks ?? []), reps];
    set.blocks = blocks;
    set.values = { ...set.values, reps: blocks.reduce((sum, n) => sum + n, 0) };
    set.warning = false;
  });
  return { session, startRestTimerSeconds: s.exercises[i]!.restSeconds > 0 ? CLUSTER_REST_SECONDS : undefined };
}

/** Undoes the last block of a pending cluster set; with none left the reps are cleared. */
export function removeLastClusterBlock(s: ActiveSession, i: number, j: number): ActiveSession {
  const current = pendingClusterSet(s, i, j);
  if (!current.blocks?.length) return s;
  return edit(s, (d) => {
    const set = d.exercises[i]!.sets[j]!;
    const blocks = set.blocks!.slice(0, -1);
    if (blocks.length > 0) {
      set.blocks = blocks;
      set.values = { ...set.values, reps: blocks.reduce((sum, n) => sum + n, 0) };
    } else {
      delete set.blocks;
      const { reps: _reps, ...rest } = set.values;
      set.values = rest;
    }
    set.warning = false;
  });
}

const FIELD_ALIAS: Array<keyof SetValues> = ["weightKg", "reps", "distanceMeters", "durationSeconds", "customMetric"];

export function updateSetValues(s: ActiveSession, i: number, j: number, patch: Partial<SetValues>): ActiveSession {
  setAt(s, i, j);
  for (const key of FIELD_ALIAS) {
    const v = patch[key];
    if (v !== undefined && (!Number.isFinite(v) || v < 0)) throw err.invalid(`${key} must be a non-negative number`);
  }
  return edit(s, (d) => {
    const set = d.exercises[i]!.sets[j]!;
    set.values = { ...set.values, ...patch };
    set.warning = false;
    // A total typed by hand wins over the block breakdown, which would no longer add up.
    if ("reps" in patch) delete set.blocks;
  });
}

/** Sets the load of every pending normal set of one exercise (accepting a progression hint). */
export function setPendingWeight(s: ActiveSession, i: number, weightKg: number): ActiveSession {
  exerciseAt(s, i);
  if (!Number.isFinite(weightKg) || weightKg < 0) throw err.invalid("weightKg must be a non-negative number");
  return edit(s, (d) => {
    for (const set of d.exercises[i]!.sets) {
      if (set.type !== "normal" || set.completed) continue;
      set.values = { ...set.values, weightKg };
      set.warning = false;
    }
  });
}

/**
 * Applies a per-set progression hint: each pending normal set that came from a routine set listed in `byPlannedIndex`
 * gets that set's new load (a pyramid goes up one step per set). Sets added during the workout are left alone.
 */
export function setPendingWeights(s: ActiveSession, i: number, byPlannedIndex: ReadonlyArray<{ plannedIndex: number; toKg: number }>): ActiveSession {
  exerciseAt(s, i);
  const toKgOf = new Map(byPlannedIndex.map((p) => [p.plannedIndex, p.toKg]));
  for (const toKg of toKgOf.values()) if (!Number.isFinite(toKg) || toKg < 0) throw err.invalid("weightKg must be a non-negative number");
  return edit(s, (d) => {
    for (const [j, set] of d.exercises[i]!.sets.entries()) {
      const key = set.plannedIndex ?? (set.target ? j : undefined);
      const toKg = key === undefined ? undefined : toKgOf.get(key);
      if (set.type !== "normal" || set.completed || toKg === undefined) continue;
      set.values = { ...set.values, weightKg: toKg };
      set.warning = false;
    }
  });
}

/**
 * Display labels: W / D / F / B / C or the running number. Warmup and dropset are not counted (S6); failure, back-off
 * and cluster sets are working sets and are.
 */
export function setLabels(sets: ReadonlyArray<{ type: SetType }>): string[] {
  let n = 0;
  return sets.map((set) => {
    if (set.type === "warmup") return "W";
    if (set.type === "dropset") return "D";
    n += 1;
    return set.type === "failure" ? "F" : set.type === "backoff" ? "B" : set.type === "cluster" ? "C" : String(n);
  });
}

// ---------------------------------------------------------------------------
// Placeholders (S10) - derived, never stored
// ---------------------------------------------------------------------------

function occurrenceIndexOf(s: ActiveSession, i: number): number {
  const id = exerciseAt(s, i).exercise.exerciseId;
  return s.exercises.slice(0, i).filter((e) => e.exercise.exerciseId === id).length;
}

function targetValues(t: SetTarget | undefined): SetValues {
  if (!t) return {};
  const out: SetValues = {};
  const reps = t.reps ?? t.repRange?.min;
  if (reps !== undefined) out.reps = reps;
  if (t.weightKg !== undefined) out.weightKg = t.weightKg;
  if (t.distanceMeters !== undefined) out.distanceMeters = t.distanceMeters;
  if (t.durationSeconds !== undefined) out.durationSeconds = t.durationSeconds;
  if (t.customMetric !== undefined) out.customMetric = t.customMetric;
  return out;
}

/**
 * Placeholder values for one set. Precedence: routine target, else last performance of the
 * same set, else the previous set in this exercise (entered value or its own placeholder).
 * A set planned with a rep range shows its rep goal instead of the bottom of the range (D50).
 */
export function placeholderFor(s: ActiveSession, i: number, j: number, history: HistoryIndex): SetValues {
  const ex = exerciseAt(s, i);
  const occ = occurrenceIndexOf(s, i);
  let carry: SetValues = {};
  for (let k = 0; k <= j; k++) {
    const set = ex.sets[k]!;
    const indexWithinType = ex.sets.slice(0, k).filter((x) => x.type === set.type).length;
    const prev = history.previousSet({
      exerciseId: ex.exercise.exerciseId,
      type: set.type,
      indexWithinType,
      occurrenceIndex: occ,
    });
    const fromHistory: SetValues = prev
      ? {
          weightKg: prev.weightKg,
          reps: prev.reps,
          distanceMeters: prev.distanceMeters,
          durationSeconds: prev.durationSeconds,
          customMetric: prev.customMetric,
        }
      : {};
    const base: SetValues = prev ? fromHistory : carry;
    const placeholder: SetValues = { ...strip(base), ...strip(targetValues(set.target)) };
    const range = set.target?.repRange;
    if (range && set.type !== "warmup") {
      const goal = nextRepGoal({ range, previous: prev, weightKg: set.values.weightKg ?? placeholder.weightKg, loaded: ex.exercise.kind === "weight_reps" });
      if (goal !== undefined) placeholder.reps = goal;
    }
    // What the next set would inherit: its entered value if any, else this placeholder.
    carry = { ...strip(placeholder), ...strip(set.values) };
    if (k === j) return placeholder;
  }
  return {};
}

/** Last performance of the equivalent set: same exercise occurrence, set type and position within that type. */
export function previousSetFor(s: ActiveSession, i: number, j: number, history: HistoryIndex): CompletedSet | undefined {
  const ex = exerciseAt(s, i);
  const set = setAt(s, i, j);
  return history.previousSet({
    exerciseId: ex.exercise.exerciseId,
    type: set.type,
    indexWithinType: ex.sets.slice(0, j).filter((x) => x.type === set.type).length,
    occurrenceIndex: occurrenceIndexOf(s, i),
  });
}

/** Rep goal of a set planned with a rep range, with the reps it has to beat (D50). */
export function repGoalFor(s: ActiveSession, i: number, j: number, history: HistoryIndex): { reps: number; previousReps: number } | undefined {
  const set = setAt(s, i, j);
  if (!set.target?.repRange || set.type === "warmup") return undefined;
  const previousReps = previousSetFor(s, i, j, history)?.reps;
  const reps = placeholderFor(s, i, j, history).reps;
  return previousReps === undefined || reps === undefined ? undefined : { reps, previousReps };
}

/** How a completed set beat the same set last time: more load, or more reps at the same load (D50). */
export function setProgressFor(s: ActiveSession, i: number, j: number, history: HistoryIndex): { weightKg?: number; reps?: number } | undefined {
  const ex = exerciseAt(s, i);
  const set = setAt(s, i, j);
  if (!set.completed || set.type === "warmup") return undefined;
  const prev = previousSetFor(s, i, j, history);
  const reps = set.values.reps;
  if (!prev || prev.reps === undefined || reps === undefined) return undefined;
  if (ex.exercise.kind === "weight_reps") {
    const now = set.values.weightKg;
    if (now === undefined || prev.weightKg === undefined) return undefined;
    if (now > prev.weightKg) return { weightKg: Math.round((now - prev.weightKg) * 100) / 100 };
    if (now < prev.weightKg) return undefined;
  } else if (ex.exercise.kind !== "reps_only" && ex.exercise.kind !== "bodyweight_reps") {
    return undefined;
  }
  return reps > prev.reps ? { reps: reps - prev.reps } : undefined;
}

function strip(v: SetValues): SetValues {
  const out: SetValues = {};
  for (const k of FIELD_ALIAS) if (v[k] !== undefined) out[k] = v[k];
  return out;
}

/** Fields that must be filled for each exercise kind when a set is completed (S8). */
export const REQUIRED_FIELDS: Record<ExerciseKind, Array<keyof SetValues>> = {
  weight_reps: ["weightKg", "reps"],
  reps_only: ["reps"],
  bodyweight_reps: ["reps"],
  bodyweight_assisted_reps: ["weightKg", "reps"],
  duration: ["durationSeconds"],
  weight_duration: ["weightKg", "durationSeconds"],
  distance_duration: ["distanceMeters", "durationSeconds"],
  short_distance_weight: ["weightKg", "distanceMeters"],
  floors_duration: ["customMetric", "durationSeconds"],
  steps_duration: ["customMetric", "durationSeconds"],
};

// ---------------------------------------------------------------------------
// Completing sets and the rest timer trigger (S8)
// ---------------------------------------------------------------------------

export interface CompleteResult {
  session: ActiveSession;
  /** Present when a rest timer should start. */
  startRestTimerSeconds?: number;
}

function findPreviousCompleted(s: ActiveSession, i: number, j: number): { exerciseIndex: number; setIndex: number } | undefined {
  for (let a = i; a >= 0; a--) {
    const sets = s.exercises[a]!.sets;
    for (let b = a === i ? j - 1 : sets.length - 1; b >= 0; b--) {
      if (sets[b]!.completed) return { exerciseIndex: a, setIndex: b };
    }
  }
  return undefined;
}

export function setCompleted(
  s: ActiveSession,
  i: number,
  j: number,
  completed: boolean,
  ctx: SessionContext,
  options: { editingSavedWorkout?: boolean } = {},
): CompleteResult {
  setAt(s, i, j);
  const placeholder = completed ? placeholderFor(s, i, j, ctx.history) : {};
  let startRestTimerSeconds: number | undefined;
  const session = edit(s, (d) => {
    const ex = d.exercises[i]!;
    const set = ex.sets[j]!;
    set.completed = completed;
    set.warning = false;
    if (completed) {
      for (const field of REQUIRED_FIELDS[ex.exercise.kind]) {
        if (set.values[field] === undefined) set.values[field] = placeholder[field] ?? 0;
      }
      if (!options.editingSavedWorkout) set.completedAt = ctx.clock.now();
      d.lastCompleted = { exerciseIndex: i, setIndex: j };
      const nextIsDrop = ex.sets[j + 1]?.type === "dropset";
      if (!options.editingSavedWorkout && ex.restSeconds > 0 && !nextIsDrop) {
        startRestTimerSeconds = ex.restSeconds;
      }
    } else {
      if (!options.editingSavedWorkout) set.completedAt = undefined;
      d.lastCompleted = findPreviousCompleted(d, i, j);
    }
  });
  return { session, startRestTimerSeconds };
}

// ---------------------------------------------------------------------------
// Time (S14)
// ---------------------------------------------------------------------------

export function pauseSession(s: ActiveSession, ctx: SessionContext): ActiveSession {
  if (s.timeEvents.at(-1)?.type === "pause") return s;
  return edit(s, (d) => void d.timeEvents.push({ type: "pause", at: ctx.clock.now() }));
}

export function resumeSession(s: ActiveSession, ctx: SessionContext): ActiveSession {
  if (s.timeEvents.at(-1)?.type !== "pause") return s;
  return edit(s, (d) => void d.timeEvents.push({ type: "resume", at: ctx.clock.now() }));
}

export function isPaused(s: ActiveSession): boolean {
  return s.timeEvents.at(-1)?.type === "pause";
}

/** Active seconds = elapsed minus paused intervals (an open pause runs until `now`), plus the user's correction. */
export function activeDurationSeconds(s: ActiveSession, now: EpochMs): number {
  return Math.max(0, clockDurationSeconds(s, now) + (s.durationAdjustSeconds ?? 0));
}

/**
 * Sets the duration shown now to `seconds` (for a workout left running, or started late). Only the correction is
 * stored: the start time stays the real one, and the clock goes on from the new value unless the workout is paused.
 */
export function setActiveDuration(s: ActiveSession, seconds: number, ctx: SessionContext): ActiveSession {
  const target = Math.max(0, Math.min(Math.round(seconds), MAX_DURATION_SECONDS));
  return edit(s, (d) => void (d.durationAdjustSeconds = target - clockDurationSeconds(d, ctx.clock.now())));
}

/**
 * Moves the start of the workout (started the app late, or early). The start cannot be in the future nor after the
 * first pause, and the clock keeps any duration correction already made.
 */
export function setSessionStart(s: ActiveSession, at: EpochMs, ctx: SessionContext): ActiveSession {
  const latest = Math.min(ctx.clock.now(), s.timeEvents[0]?.at ?? Infinity);
  if (!Number.isFinite(at) || at > latest) throw err.invalid("The start of a workout cannot be in the future or after its first pause");
  if (ctx.clock.now() - at > MAX_DURATION_SECONDS * 1000) throw err.invalid("The start of a workout cannot be more than 24 hours ago");
  return edit(s, (d) => void (d.startedAt = Math.round(at)));
}

/** Longest duration a user can type in (24 h). */
export const MAX_DURATION_SECONDS = 24 * 60 * 60;

function clockDurationSeconds(s: ActiveSession, now: EpochMs): number {
  let paused = 0;
  let pauseStart: EpochMs | undefined;
  for (const e of s.timeEvents) {
    if (e.type === "pause") pauseStart = e.at;
    else if (pauseStart !== undefined) {
      paused += e.at - pauseStart;
      pauseStart = undefined;
    }
  }
  if (pauseStart !== undefined) paused += now - pauseStart;
  return Math.max(0, Math.floor((now - s.startedAt - paused) / 1000));
}

// ---------------------------------------------------------------------------
// Draft serialization (S13)
// ---------------------------------------------------------------------------

export function serializeSession(s: ActiveSession): string {
  return JSON.stringify(s);
}

/** Throws CorruptDraft for anything that is not a structurally valid session. */
export function parseSession(json: string): ActiveSession {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw err.corruptDraft("Draft is not valid JSON");
  }
  const o = raw as Partial<ActiveSession> | null;
  const ok =
    !!o &&
    typeof o === "object" &&
    o.schemaVersion === 1 &&
    typeof o.id === "string" &&
    typeof o.startedAt === "number" &&
    Array.isArray(o.exercises) &&
    Array.isArray(o.timeEvents) &&
    o.exercises.every(
      (e) =>
        e &&
        typeof e.id === "string" &&
        e.exercise &&
        typeof e.exercise.exerciseId === "string" &&
        Array.isArray(e.sets) &&
        e.sets.every((x) => x && typeof x.type === "string" && typeof x.completed === "boolean" && typeof x.values === "object"),
    );
  if (!ok) throw err.corruptDraft("Draft has an unexpected shape");
  return o as ActiveSession;
}
