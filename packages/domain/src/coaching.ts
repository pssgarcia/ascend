import { err } from "./errors";
import type { HistoryReader } from "./history";
import { createFolder, createRoutine, reviseRoutine, type PrescribedSet, type Routine, type RoutineFolder } from "./planning";
import type { Clock, IdGenerator } from "./ports";
import type { Actor, EpochMs, SetTarget } from "./types";
import type { PRType } from "./analytics/records";

// ---------------------------------------------------------------------------
// AI recommendations are proposals about PLANS. They never reference or modify completed workouts
// (SPEC AI1-AI4, DECISIONS D4). Applying one is a user action that creates new routine versions.
// ---------------------------------------------------------------------------

export type RecommendationKind = "new_routine" | "modify_routine" | "progression" | "deload" | "swap_exercise" | "note";
export type Confidence = "low" | "medium" | "high";
export type RecommendationStatus = "proposed" | "accepted" | "rejected" | "applied" | "superseded";

export type ProgressMetricName = "weight" | "one_rm" | "volume" | "reps" | "duration" | "distance";

/** A pointer to recorded facts a claim relies on. Must resolve against history. */
export type EvidenceRef =
  | { type: "workout"; workoutId: string }
  | { type: "exercise_trend"; exerciseId: string; metric: ProgressMetricName; fromMs: EpochMs; toMs: EpochMs }
  | { type: "record"; exerciseId: string; prType: PRType }
  | { type: "profile"; field: string };

export interface NewRoutineExerciseSpec {
  exerciseId: string;
  restSeconds: number;
  notes?: string;
  supersetGroup?: number;
  sets: PrescribedSet[];
}

/** Typed edits against routines. `rowId` is RoutineExercise.id of the routine version the proposal is based on. */
export type RoutineChange =
  | {
      op: "create_routine";
      name: string;
      notes?: string;
      /** Folder that groups the routines of one plan (e.g. "Push/Pull/Legs 3x"); found by name or created on apply. */
      folder?: string;
      exercises: NewRoutineExerciseSpec[];
    }
  | { op: "set_set_target"; routineId: string; rowId: string; setIndex: number; target: Partial<SetTarget> }
  | { op: "add_set"; routineId: string; rowId: string; set: PrescribedSet; index?: number }
  | { op: "remove_set"; routineId: string; rowId: string; setIndex: number }
  | { op: "set_rest"; routineId: string; rowId: string; restSeconds: number }
  | { op: "swap_exercise"; routineId: string; rowId: string; newExerciseId: string }
  | { op: "add_exercise"; routineId: string; exercise: NewRoutineExerciseSpec; index?: number }
  | { op: "remove_exercise"; routineId: string; rowId: string };

export interface ModelInfo {
  provider: string;
  model: string;
  promptVersion: string;
}

export interface Recommendation {
  id: string;
  createdAt: EpochMs;
  kind: RecommendationKind;
  title: string;
  /** Short plain-language summary for the card. */
  summary: string;
  /** Longer explanation: why, in terms of the user's recorded data. */
  rationale: string;
  evidence: EvidenceRef[];
  assumptions: string[];
  confidence: Confidence;
  changes: RoutineChange[];
  /** Routine versions the proposal was computed against; used to detect stale proposals. */
  basedOn: Record<string, number>;
  status: RecommendationStatus;
  model?: ModelInfo;
  decidedAt?: EpochMs;
  /** User's free-text reaction (why rejected / what felt wrong / how it went). */
  feedback?: string;
  /** Routine ids -> versions created when applied. */
  appliedVersions?: Record<string, number>;
}

interface Ctx {
  clock: Clock;
  ids: IdGenerator;
}

// ---------------------------------------------------------------------------
// Validation against facts
// ---------------------------------------------------------------------------

/** Evidence must point at things that exist in history; unresolved evidence invalidates a proposal. */
export async function unresolvedEvidence(rec: Pick<Recommendation, "evidence">, history: HistoryReader): Promise<EvidenceRef[]> {
  const missing: EvidenceRef[] = [];
  for (const ref of rec.evidence) {
    if (ref.type === "workout") {
      const w = await history.getWorkout(ref.workoutId);
      if (!w || w.deleted) missing.push(ref);
    } else if (ref.type === "exercise_trend" || ref.type === "record") {
      const all = await history.listWorkouts();
      if (!all.some((w) => w.exercises.some((e) => e.exercise.exerciseId === ref.exerciseId))) missing.push(ref);
    }
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Applying (user action only)
// ---------------------------------------------------------------------------

export interface ApplyResult {
  recommendation: Recommendation;
  /** Routines to persist: new routines (version 1) and revised routines (version + 1). */
  routines: Routine[];
  /** Folders to persist: those named by new routines that did not exist yet. */
  folders: RoutineFolder[];
}

const folderKey = (name: string) => name.trim().toLocaleLowerCase();

function rowIndex(r: Routine, rowId: string): number {
  const i = r.exercises.findIndex((e) => e.id === rowId);
  if (i < 0) throw err.notFound(`Routine exercise ${rowId}`);
  return i;
}

function applyChange(draft: Routine, change: RoutineChange, ctx: Ctx): void {
  switch (change.op) {
    case "set_set_target": {
      const set = draft.exercises[rowIndex(draft, change.rowId)]!.sets[change.setIndex];
      if (!set) throw err.invalidIndex("set");
      set.target = { ...set.target, ...change.target };
      return;
    }
    case "add_set": {
      const sets = draft.exercises[rowIndex(draft, change.rowId)]!.sets;
      sets.splice(change.index ?? sets.length, 0, structuredClone(change.set));
      return;
    }
    case "remove_set": {
      const sets = draft.exercises[rowIndex(draft, change.rowId)]!.sets;
      if (change.setIndex < 0 || change.setIndex >= sets.length) throw err.invalidIndex("set");
      sets.splice(change.setIndex, 1);
      return;
    }
    case "set_rest":
      draft.exercises[rowIndex(draft, change.rowId)]!.restSeconds = change.restSeconds;
      return;
    case "swap_exercise":
      draft.exercises[rowIndex(draft, change.rowId)]!.exerciseId = change.newExerciseId;
      return;
    case "add_exercise": {
      const row = { ...structuredClone(change.exercise), id: ctx.ids.next(), notes: change.exercise.notes ?? "" };
      draft.exercises.splice(change.index ?? draft.exercises.length, 0, row);
      return;
    }
    case "remove_exercise":
      draft.exercises.splice(rowIndex(draft, change.rowId), 1);
      return;
    case "create_routine":
      return;
  }
}

/**
 * Applies an accepted proposal to routines. Only the user may apply (SPEC AI3); the tutor cannot.
 * Stale proposals (routine changed since it was computed) are rejected, not merged.
 * Completed workouts are not an input and cannot be touched here.
 */
export function applyRecommendation(input: {
  actor: Actor;
  recommendation: Recommendation;
  routines: readonly Routine[];
  /** Existing folders, so a new routine joins a folder of the same name instead of a duplicate. */
  folders?: readonly RoutineFolder[];
  ctx: Ctx;
}): ApplyResult {
  const { actor, recommendation: rec, ctx } = input;
  if (actor !== "user") throw err.forbiddenActor("apply recommendations");
  if (rec.status !== "proposed" && rec.status !== "accepted") throw err.invalid(`A ${rec.status} recommendation cannot be applied`);

  const byId = new Map(input.routines.map((r) => [r.id, r]));
  for (const [routineId, version] of Object.entries(rec.basedOn)) {
    const current = byId.get(routineId);
    if (!current) throw err.notFound(`Routine ${routineId}`);
    if (current.version !== version) {
      throw err.invalid(`Routine "${current.name}" changed after this proposal was made (v${version} -> v${current.version})`);
    }
  }

  const touched = new Map<string, Routine>();
  const created: Routine[] = [];
  const grouped = new Map<string, RoutineChange[]>();
  const folders = new Map((input.folders ?? []).map((f) => [folderKey(f.name), f]));
  const newFolders: RoutineFolder[] = [];
  /** Next position inside a folder (or at the root), after what is already there and what this proposal adds. */
  const nextOrder = (folderId: string | undefined) => {
    // Stored or synced routines may carry folderId: null for the root.
    const inFolder = [...input.routines, ...created].filter((r) => (r.folderId ?? undefined) === folderId);
    return inFolder.length === 0 ? 0 : Math.max(...inFolder.map((r) => r.order)) + 1;
  };
  for (const change of rec.changes) {
    if (change.op === "create_routine") {
      let folderId: string | undefined;
      if (change.folder?.trim()) {
        let folder = folders.get(folderKey(change.folder));
        if (!folder) {
          folder = createFolder(change.folder, ctx, (input.folders?.length ?? 0) + newFolders.length);
          folders.set(folderKey(change.folder), folder);
          newFolders.push(folder);
        }
        folderId = folder.id;
      }
      created.push(
        createRoutine(
          { name: change.name, notes: change.notes, folderId, exercises: change.exercises.map((e) => ({ exerciseId: e.exerciseId, restSeconds: e.restSeconds, notes: e.notes ?? "", supersetGroup: e.supersetGroup, sets: e.sets })) },
          ctx,
          nextOrder(folderId),
        ),
      );
      continue;
    }
    const list = grouped.get(change.routineId) ?? [];
    list.push(change);
    grouped.set(change.routineId, list);
  }

  for (const [routineId, changes] of grouped) {
    const base = byId.get(routineId);
    if (!base) throw err.notFound(`Routine ${routineId}`);
    touched.set(
      routineId,
      reviseRoutine(
        base,
        (draft) => {
          for (const c of changes) applyChange(draft, c, ctx);
        },
        ctx,
        "tutor_approved",
      ),
    );
  }

  const routines = [...touched.values(), ...created.map((r) => ({ ...r, lastVersionSource: "tutor_approved" as const }))];
  const appliedVersions: Record<string, number> = {};
  for (const r of routines) appliedVersions[r.id] = r.version;
  return {
    routines,
    folders: newFolders,
    recommendation: { ...structuredClone(rec), status: "applied", decidedAt: ctx.clock.now(), appliedVersions },
  };
}

export function rejectRecommendation(rec: Recommendation, ctx: Ctx, feedback?: string): Recommendation {
  if (rec.status !== "proposed" && rec.status !== "accepted") throw err.invalid(`A ${rec.status} recommendation cannot be rejected`);
  return { ...structuredClone(rec), status: "rejected", decidedAt: ctx.clock.now(), feedback };
}

export function addFeedback(rec: Recommendation, feedback: string): Recommendation {
  return { ...structuredClone(rec), feedback };
}

export function markSuperseded(rec: Recommendation): Recommendation {
  return rec.status === "proposed" ? { ...structuredClone(rec), status: "superseded" } : rec;
}
