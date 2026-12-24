import { err } from "./errors";
import type { CompletedWorkout } from "./history";
import type { Clock, IdGenerator } from "./ports";
import type { RoutineSeed } from "./session";
import { LIMITS, type EpochMs, type ExerciseSnapshot, type RepRange, type SetTarget, type SetType } from "./types";

// Model (SPEC R1-R7). Routines are versioned plans; they are never history.

export interface PrescribedSet {
  type: SetType;
  target: SetTarget;
}

export interface RoutineExercise {
  id: string;
  exerciseId: string;
  restSeconds: number;
  notes: string;
  supersetGroup?: number;
  sets: PrescribedSet[];
}

/** Who caused a routine version. `tutor_approved` means the user accepted an AI proposal. */
export type VersionSource = "user" | "auto_update" | "tutor_approved" | "import";

export interface Routine {
  id: string;
  name: string;
  notes: string;
  folderId?: string;
  /** Position inside its folder (or root). */
  order: number;
  version: number;
  exercises: RoutineExercise[];
  createdAt: EpochMs;
  updatedAt: EpochMs;
  lastVersionSource: VersionSource;
  archived: boolean;
}

export interface RoutineFolder {
  id: string;
  name: string;
  order: number;
}

export interface ProgramSlot {
  id: string;
  label: string;
  routineId: string;
}

export interface Program {
  id: string;
  name: string;
  notes: string;
  slots: ProgramSlot[];
  /** Index of the slot suggested next (SPEC R6). */
  nextIndex: number;
  createdAt: EpochMs;
  updatedAt: EpochMs;
}

interface PlanningCtx {
  clock: Clock;
  ids: IdGenerator;
}

const clone = <T>(v: T): T => structuredClone(v);

/** The rep range that stands for a single number of reps: 10 is 8-12 (D143). */
export function rangeAround(reps: number): RepRange {
  const spread = Math.max(1, Math.round(reps / 5));
  return { min: Math.max(1, reps - spread), max: reps + spread };
}

/**
 * Prescribed sets with every single number of reps turned into a range, so there is always a goal and a top to reach
 * (D143). Sets of one type at the same load share the range of the best one: a rep or two lost between sets is not a
 * different plan. Warm-ups keep their number, since they never take part in progression.
 */
export function withRepRanges(sets: readonly PrescribedSet[]): PrescribedSet[] {
  const isFixed = (s: PrescribedSet) => s.type !== "warmup" && !s.target.repRange && s.target.reps !== undefined;
  return sets.map((s) => {
    if (!isFixed(s)) return s;
    const { reps, ...target } = s.target;
    const together = target.weightKg === undefined ? [s] : sets.filter((x) => isFixed(x) && x.type === s.type && x.target.weightKg === target.weightKg);
    const counts = together.map((x) => x.target.reps!).filter((n) => n >= 1);
    if (counts.length === 0) return { ...s, target };
    const best = rangeAround(Math.max(...counts));
    return { ...s, target: { ...target, repRange: { min: Math.min(best.min, ...counts), max: best.max } } };
  });
}

/** A routine as the app reads it: one stored before ranges were required gets them here, without a new version. */
export function routineWithRepRanges(routine: Routine): Routine {
  return { ...routine, exercises: routine.exercises.map((e) => ({ ...e, sets: withRepRanges(e.sets) })) };
}

export function validateRoutine(r: Routine): void {
  if (!r.name.trim()) throw err.invalid("Routine name is required");
  if (r.name.length > LIMITS.maxTitle) throw err.invalid(`Routine name is limited to ${LIMITS.maxTitle} characters`);
  if (r.exercises.length > LIMITS.maxExercises) throw err.limit("Exercises", LIMITS.maxExercises);
  const sets = r.exercises.reduce((n, e) => n + e.sets.length, 0);
  if (sets > LIMITS.maxSets) throw err.limit("Sets", LIMITS.maxSets);
  for (const e of r.exercises) {
    if (e.notes.length > LIMITS.maxExerciseNotes) throw err.invalid(`Exercise notes are limited to ${LIMITS.maxExerciseNotes} characters`);
    if (e.restSeconds < 0 || !Number.isFinite(e.restSeconds)) throw err.invalid("Rest must be a non-negative number");
    for (const s of e.sets) {
      const t = s.target;
      if (t.repRange && (t.repRange.min < 0 || t.repRange.max < t.repRange.min)) throw err.invalid("Rep range is invalid");
      for (const v of [t.reps, t.weightKg, t.distanceMeters, t.durationSeconds, t.customMetric]) {
        if (v !== undefined && (!Number.isFinite(v) || v < 0)) throw err.invalid("Targets must be non-negative numbers");
      }
    }
  }
}

export interface NewRoutineInput {
  name: string;
  notes?: string;
  folderId?: string;
  exercises?: Array<Omit<RoutineExercise, "id"> & { id?: string }>;
}

export function createRoutine(input: NewRoutineInput, ctx: PlanningCtx, order = 0): Routine {
  const now = ctx.clock.now();
  const routine: Routine = {
    id: ctx.ids.next(),
    name: input.name.trim(),
    notes: input.notes ?? "",
    folderId: input.folderId,
    order,
    version: 1,
    exercises: (input.exercises ?? []).map((e) => ({ ...clone(e), sets: withRepRanges(clone(e.sets)), id: e.id ?? ctx.ids.next() })),
    createdAt: now,
    updatedAt: now,
    lastVersionSource: "user",
    archived: false,
  };
  validateRoutine(routine);
  return routine;
}

/**
 * Applies an edit and returns the next version. The caller stores every version
 * (RoutineRepository.saveVersion) so earlier versions stay available (SPEC R1, R4).
 */
export function reviseRoutine(
  routine: Routine,
  change: (draft: Routine) => void,
  ctx: PlanningCtx,
  source: VersionSource = "user",
): Routine {
  const draft = clone(routine);
  change(draft);
  const next = routineWithRepRanges(draft);
  next.id = routine.id;
  next.version = routine.version + 1;
  next.updatedAt = ctx.clock.now();
  next.lastVersionSource = source;
  next.name = next.name.trim();
  validateRoutine(next);
  return next;
}

/** SPEC R2: the duplicate is a new routine with " (copy)" appended and version 1. */
export function duplicateRoutine(routine: Routine, ctx: PlanningCtx, order = routine.order + 1): Routine {
  const now = ctx.clock.now();
  const copy: Routine = {
    ...clone(routine),
    id: ctx.ids.next(),
    name: `${routine.name} (copy)`.slice(0, LIMITS.maxTitle),
    order,
    version: 1,
    createdAt: now,
    updatedAt: now,
    lastVersionSource: "user",
    archived: false,
    exercises: routine.exercises.map((e) => ({ ...clone(e), id: ctx.ids.next() })),
  };
  validateRoutine(copy);
  return copy;
}

export function archiveRoutine(routine: Routine, ctx: PlanningCtx): Routine {
  return { ...clone(routine), archived: true, updatedAt: ctx.clock.now() };
}

// Folders and ordering (SPEC R3)

export function createFolder(name: string, ctx: PlanningCtx, order = 0): RoutineFolder {
  const n = name.trim();
  if (!n) throw err.invalid("Folder name is required");
  return { id: ctx.ids.next(), name: n, order };
}

export function renameFolder(folder: RoutineFolder, name: string): RoutineFolder {
  const n = name.trim();
  if (!n) throw err.invalid("Folder name is required");
  return { ...folder, name: n };
}

/** Deleting a folder moves its routines to the root rather than deleting them. */
export function removeFolder(folderId: string, routines: readonly Routine[]): Routine[] {
  return routines.map((r) => (r.folderId === folderId ? { ...r, folderId: undefined } : r));
}

/** Moves `items[from]` to `to` and renumbers `order` sequentially. */
export function moveItem<T extends { order: number }>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) throw err.invalidIndex("position");
  const list = items.map((i) => ({ ...i }));
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved!);
  return list.map((item, i) => ({ ...item, order: i }));
}

// Programs (SPEC R6)

export function createProgram(input: { name: string; notes?: string; routineIds: string[]; labels?: string[] }, ctx: PlanningCtx): Program {
  const name = input.name.trim();
  if (!name) throw err.invalid("Program name is required");
  if (input.routineIds.length === 0) throw err.invalid("A program needs at least one routine");
  const now = ctx.clock.now();
  return {
    id: ctx.ids.next(),
    name,
    notes: input.notes ?? "",
    slots: input.routineIds.map((routineId, i) => ({ id: ctx.ids.next(), label: input.labels?.[i] ?? `Day ${i + 1}`, routineId })),
    nextIndex: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function nextProgramSlot(program: Program): { slot: ProgramSlot; index: number } {
  const index = program.nextIndex % program.slots.length;
  return { slot: program.slots[index]!, index };
}

/**
 * The program without the slots of a deleted routine, still suggesting the same next slot (or the one after it, when
 * the next one is removed). `undefined` when no slot is left: the program goes too. Unchanged when it does not use it.
 */
export function removeRoutineFromProgram(program: Program, routineId: string, ctx: PlanningCtx): Program | undefined {
  if (!program.slots.some((s) => s.routineId === routineId)) return program;
  const slots = program.slots.filter((s) => s.routineId !== routineId);
  if (slots.length === 0) return undefined;
  const { index } = nextProgramSlot(program);
  const next = program.slots.slice(index).concat(program.slots.slice(0, index)).find((s) => s.routineId !== routineId)!;
  return { ...clone(program), slots: clone(slots), nextIndex: slots.indexOf(next), updatedAt: ctx.clock.now() };
}

/** After finishing a workout started from slot `slotIndex`, suggest the following slot. */
export function advanceProgram(program: Program, slotIndex: number, ctx: PlanningCtx): Program {
  if (slotIndex < 0 || slotIndex >= program.slots.length) throw err.invalidIndex("slot");
  return { ...clone(program), nextIndex: (slotIndex + 1) % program.slots.length, updatedAt: ctx.clock.now() };
}

// Start a session from a routine (SPEC S2, R4)

export function routineToSeed(
  routine: Routine,
  resolve: (exerciseId: string) => ExerciseSnapshot | undefined,
  programRef?: { programId: string; slotIndex: number },
): RoutineSeed {
  const exercises: RoutineSeed["exercises"] = [];
  for (const e of routine.exercises) {
    const exercise = resolve(e.exerciseId);
    if (!exercise) continue; // exercise deleted from the catalog: skip rather than fail the workout
    exercises.push({
      exercise,
      restSeconds: e.restSeconds,
      notes: e.notes,
      supersetGroup: e.supersetGroup,
      sets: e.sets.map((s) => ({ type: s.type, target: clone(s.target) })),
    });
  }
  return { routine: { id: routine.id, version: routine.version, nameAtTime: routine.name }, programRef, exercises };
}

// Finish write-back (SPEC R5)

/**
 * Refreshes routine targets from a finished workout without changing structure.
 * Exercises match by id and occurrence; sets match by position. Weights always update;
 * rep ranges are kept, and a set left without reps gets its range from the reps done.
 * Returns undefined when nothing changed, so no empty version is created.
 */
export function refreshRoutineFromWorkout(routine: Routine, workout: CompletedWorkout, ctx: PlanningCtx): Routine | undefined {
  const seen = new Map<string, number>();
  let changed = false;
  const next = reviseRoutine(
    routine,
    (draft) => {
      // Workouts started from a routine remember which routine exercise/set each entry came from; match on that,
      // so skipped sets never shift values onto the wrong set. Older workouts fall back to position, but only
      // when nothing could have been skipped (same number of sets).
      const tracked = workout.exercises.some((e) => e.plannedIndex !== undefined);
      draft.exercises.forEach((re, ri) => {
        let done;
        if (tracked) {
          done = workout.exercises.find((e) => e.plannedIndex === ri && e.exercise.exerciseId === re.exerciseId);
        } else {
          const occ = seen.get(re.exerciseId) ?? 0;
          seen.set(re.exerciseId, occ + 1);
          done = workout.exercises.filter((e) => e.exercise.exerciseId === re.exerciseId)[occ];
        }
        if (!done) return;
        const bySet = done.sets.some((s) => s.plannedIndex !== undefined);
        if (!bySet && done.sets.length !== re.sets.length) return;
        re.sets.forEach((ps, k) => {
          const actual = bySet ? done.sets.find((s) => s.plannedIndex === k) : done.sets[k];
          if (!actual) return;
          const t = ps.target;
          if (actual.weightKg !== undefined && t.weightKg !== actual.weightKg) {
            t.weightKg = actual.weightKg;
            changed = true;
          }
          if (!t.repRange && actual.reps !== undefined && t.reps !== actual.reps) {
            t.reps = actual.reps;
            changed = true;
          }
          if (actual.durationSeconds !== undefined && t.durationSeconds !== actual.durationSeconds) {
            t.durationSeconds = actual.durationSeconds;
            changed = true;
          }
          if (actual.distanceMeters !== undefined && t.distanceMeters !== actual.distanceMeters) {
            t.distanceMeters = actual.distanceMeters;
            changed = true;
          }
        });
      });
    },
    ctx,
    "auto_update",
  );
  return changed ? next : undefined;
}
