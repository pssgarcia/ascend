import {
  completedWorkoutSchema,
  dietDaySchema,
  dietProtocolSchema,
  exerciseDefinitionSchema,
  programSchema,
  recommendationSchema,
  routineFolderSchema,
  routineSchema,
  sanitizeProfilePatch,
  workoutRevisionSchema,
  type CompletedWorkout,
  type Routine,
  type Storage,
  type WorkoutRevision,
} from "@ascend/domain";
import { exportBackup, importBackup, type BackupFile } from "./backup";
import { isPlanLimitMessage } from "./cloudTables";
import { sameSnapshot, stableStringify } from "./util";

// Local-first sync. The device database stays the source of truth for the UI; a remote document store
// (one row per document, per user) is merged in with a three-way comparison against the state both sides
// agreed on at the last sync ("base"):
//   - only one side changed  -> that side wins;
//   - both changed           -> this device wins (it is pushed), except completed workouts;
//   - completed workouts are append-only: edits travel as revisions and are replayed only when they apply
//     cleanly, so recorded history is never overwritten by a sync (see the tutor/history rules).

export type DocKind = "profile" | "exercise" | "folder" | "routine" | "routine_version" | "program" | "workout" | "revision" | "recommendation" | "diet_protocol" | "diet_day";

export interface SyncDoc {
  /** `${kind}:${id}`; unique per user. */
  key: string;
  kind: DocKind;
  data: unknown;
  deleted: boolean;
  updatedAt: number;
}

/** A document the remote refused (a value its table cannot hold); the rest of the batch was stored. */
export interface PushRejection {
  key: string;
  message: string;
}

export interface SyncRemote {
  /** Every document of the signed-in user, tombstones included. */
  pull(): Promise<SyncDoc[]>;
  /**
   * Stores the documents. A remote that can tell which documents it refuses (and still stored the others) lists
   * them instead of throwing, so one bad document cannot stop the sync of everything else. Throw for failures
   * that are not about a document (network, sign-in).
   */
  push(docs: SyncDoc[]): Promise<{ rejected?: PushRejection[] } | void>;
}

/** Hash of each document as of the last successful sync. Persist it between runs (per user). */
export interface SyncState {
  base: Record<string, string>;
  /**
   * Completed workouts edited on two devices: the local hash kept here when the cloud copy could not be
   * replaced. Such a workout is not pushed again until it is edited again locally (no ping-pong).
   */
  held?: Record<string, string>;
  /**
   * Documents the remote refused, by the local hash that was refused. They are not offered again until they change
   * (a retry would fail the same way); they stay listed in the report meanwhile.
   */
  quarantined?: Record<string, { hash: string; message: string }>;
}

/** A document that was left out of a sync, with why. */
export interface SkippedDoc {
  key: string;
  /** "pull": the cloud copy has the wrong shape, not stored here. "push": the local copy is not sent. */
  direction: "pull" | "push";
  /** "invalid": fails the document schema. "refused": the remote rejected it. */
  reason: "invalid" | "refused";
  message?: string;
}

export interface SyncReport {
  pulled: number;
  applied: number;
  pushed: number;
  /** Remote workout edits that could not be replayed because this device edited the same workout. */
  historyConflicts: number;
  /** Documents left out because they are malformed or refused by the cloud; everything else was synced. */
  skipped: SkippedDoc[];
}

const DOC_SCHEMAS: Partial<Record<DocKind, { safeParse(data: unknown): { success: boolean } }>> = {
  exercise: exerciseDefinitionSchema,
  folder: routineFolderSchema,
  routine: routineSchema,
  routine_version: routineSchema,
  program: programSchema,
  workout: completedWorkoutSchema,
  revision: workoutRevisionSchema,
  recommendation: recommendationSchema,
  diet_protocol: dietProtocolSchema,
  diet_day: dietDaySchema,
  // A profile syncs as a whole but is checked field by field: a missing field is fine (older app), a wrong one is not.
  profile: { safeParse: (data) => ({ success: sanitizeProfilePatch(data).rejected.length === 0 }) },
};

/** Does this document have the shape of its kind? Tombstones carry no data and always pass. */
export function isValidDoc(doc: Pick<SyncDoc, "kind" | "data" | "deleted">): boolean {
  if (doc.deleted) return true;
  const schema = DOC_SCHEMAS[doc.kind];
  return !schema || schema.safeParse(doc.data).success;
}

export const emptySyncState = (): SyncState => ({ base: {} });

export function hashDoc(data: unknown): string {
  const s = stableStringify(data);
  // FNV-1a, 53-bit safe; collisions only cause an extra push.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return `${s.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`;
}

function localDocs(b: BackupFile): Map<string, { kind: DocKind; data: unknown }> {
  const out = new Map<string, { kind: DocKind; data: unknown }>();
  const put = (kind: DocKind, id: string, data: unknown) => out.set(`${kind}:${id}`, { kind, data });
  const d = b.data;
  if (d.profile) put("profile", "me", d.profile);
  for (const e of d.customExercises) put("exercise", e.id, e);
  for (const f of d.folders) put("folder", f.id, f);
  for (const r of d.currentRoutines) put("routine", r.id, r);
  for (const v of d.routineVersions) put("routine_version", `${v.id}:${v.version}`, v);
  for (const p of d.programs) put("program", p.id, p);
  for (const w of d.workouts) put("workout", w.id, w);
  for (const r of d.revisions) put("revision", r.id, r);
  for (const r of d.recommendations) put("recommendation", r.id, r);
  for (const p of d.dietProtocols ?? []) put("diet_protocol", p.id, p);
  for (const day of d.dietDays ?? []) put("diet_day", day.date, day);
  return out;
}

export interface SyncOptions {
  /**
   * Keys this device removed on purpose (e.g. undoing an import) that must be removed everywhere.
   * Only these become tombstones for workouts, revisions, exercises and diets: a document merely missing
   * locally is never treated as deleted, so an empty or reset database cannot wipe the cloud copy.
   */
  deletions?: readonly string[];
}

export async function syncStorage(storage: Storage, remote: SyncRemote, state: SyncState, now: number, opts: SyncOptions = {}): Promise<{ state: SyncState; report: SyncReport }> {
  const deletions = new Set(opts.deletions ?? []);
  const report: SyncReport = { pulled: 0, applied: 0, pushed: 0, historyConflicts: 0, skipped: [] };
  const remoteDocs = new Map<string, SyncDoc>();
  for (const doc of await remote.pull()) {
    // A cloud copy with the wrong shape is never stored here (it would break screens and analytics); it is left
    // out as if the cloud did not have it, so this device's own copy, if any, replaces it below.
    if (!isValidDoc(doc)) report.skipped.push({ key: doc.key, direction: "pull", reason: "invalid" });
    else remoteDocs.set(doc.key, doc);
  }
  report.pulled = remoteDocs.size;
  const remoteHash = (doc: SyncDoc | undefined) => (doc ? (doc.deleted ? "deleted" : hashDoc(doc.data)) : undefined);

  // 1) Bring remote changes in, where this device did not change the same document.
  const before = localDocs(await exportBackup(storage, now));
  const incoming: SyncDoc[] = [];
  for (const [key, doc] of remoteDocs) {
    const base = state.base[key];
    const rh = remoteHash(doc);
    if (deletions.has(key)) continue;
    const local = before.get(key);
    if (rh === base) {
      // Remote unchanged since the last sync. Restore it only if it is missing here although it was never
      // deleted here (a reset or reinstalled database); folders and programs can be deleted locally.
      const restorable = !local && !doc.deleted && doc.kind !== "folder" && doc.kind !== "program";
      if (!restorable) continue;
      incoming.push(doc);
      continue;
    }
    const lh = local ? hashDoc(local.data) : undefined;
    if (lh === rh) continue; // already equal
    const localChanged = lh !== base;
    // A diet removed on another device stays removed, even if this one logged something on it meanwhile.
    const removedDiet = doc.deleted && (doc.kind === "diet_protocol" || doc.kind === "diet_day");
    if (localChanged && local && !removedDiet && doc.kind !== "workout" && doc.kind !== "revision") continue; // both changed: keep local, push below
    incoming.push(doc);
  }
  const deletedRoutines = [...remoteDocs.values()].filter((d) => d.kind === "routine" && d.deleted).map((d) => d.key.slice("routine:".length));
  report.applied = await applyIncoming(storage, incoming, before, report, deletedRoutines);

  // 2) Push what differs from the remote copy.
  const after = localDocs(await exportBackup(storage, now));
  const outgoing: SyncDoc[] = [];
  const held: Record<string, string> = { ...(state.held ?? {}) };
  const quarantined: NonNullable<SyncState["quarantined"]> = {};
  for (const [key, local] of after) {
    const lh = hashDoc(local.data);
    if (lh === remoteHash(remoteDocs.get(key))) {
      delete held[key];
      continue;
    }
    if (!isValidDoc({ kind: local.kind, data: local.data, deleted: false })) {
      report.skipped.push({ key, direction: "push", reason: "invalid" });
      continue;
    }
    const refused = state.quarantined?.[key];
    if (refused?.hash === lh) {
      quarantined[key] = refused;
      report.skipped.push({ key, direction: "push", reason: "refused", message: refused.message });
      continue;
    }
    if (local.kind === "workout") {
      // History never overwrites history: replace the cloud copy only if it has not moved since our last sync,
      // or if we edited this workout again after a conflict was recorded.
      const doc = remoteDocs.get(key);
      const remoteMoved = doc !== undefined && remoteHash(doc) !== state.base[key];
      if (remoteMoved && held[key] === undefined) {
        held[key] = lh; // already counted as a revision that could not be replayed
        continue;
      }
      if (held[key] === lh) continue;
      delete held[key];
    }
    outgoing.push({ key, kind: local.kind, data: local.data, deleted: false, updatedAt: now });
  }
  // Deleted here (folders, programs) and unchanged remotely since the last sync -> tombstone.
  for (const [key, base] of Object.entries(state.base)) {
    if (after.has(key)) continue;
    const doc = remoteDocs.get(key);
    if (!doc || doc.deleted) continue;
    if (remoteHash(doc) !== base) continue; // remote edited it meanwhile; it was re-applied above
    if (doc.kind !== "folder" && doc.kind !== "program") continue; // only these can be deleted locally
    outgoing.push({ key, kind: doc.kind, data: null, deleted: true, updatedAt: now });
  }
  for (const key of deletions) {
    const doc = remoteDocs.get(key);
    if (after.has(key) || (doc && doc.deleted)) continue;
    outgoing.push({ key, kind: key.slice(0, key.indexOf(":")) as DocKind, data: null, deleted: true, updatedAt: now });
  }
  // Tombstones first: a routine deleted here frees its place on the plan before a new one is sent (0016).
  outgoing.sort((a, b) => Number(b.deleted) - Number(a.deleted));
  const rejected = new Map<string, string>();
  if (outgoing.length > 0) {
    const result = await remote.push(outgoing);
    for (const r of result?.rejected ?? []) rejected.set(r.key, r.message);
  }
  const accepted = outgoing.filter((d) => !rejected.has(d.key));
  report.pushed = accepted.length;
  for (const doc of outgoing) {
    const message = rejected.get(doc.key);
    if (message === undefined) continue;
    report.skipped.push({ key: doc.key, direction: "push", reason: "refused", message });
    if (!doc.deleted && !isPlanLimitMessage(message)) quarantined[doc.key] = { hash: hashDoc(doc.data), message };
  }

  // 3) New base: what the remote now holds.
  const base: Record<string, string> = {};
  for (const [key, doc] of remoteDocs) base[key] = remoteHash(doc)!;
  for (const doc of accepted) base[doc.key] = doc.deleted ? "deleted" : hashDoc(doc.data);
  return {
    state: { base, ...(Object.keys(held).length ? { held } : {}), ...(Object.keys(quarantined).length ? { quarantined } : {}) },
    report,
  };
}

async function applyIncoming(
  storage: Storage,
  docs: SyncDoc[],
  local: Map<string, { kind: DocKind; data: unknown }>,
  report: SyncReport,
  deletedRoutines: readonly string[],
): Promise<number> {
  let applied = 0;
  const of = <T>(kind: DocKind) => docs.filter((d) => d.kind === kind && !d.deleted).map((d) => d.data as T);

  const profile = docs.find((d) => d.kind === "profile" && !d.deleted);
  if (profile) {
    await storage.profile.save(profile.data as never);
    applied += 1;
  }
  for (const e of of<never>("exercise")) {
    await storage.exercises.save(e);
    applied += 1;
  }
  for (const d of docs.filter((x) => x.kind === "folder")) {
    if (d.deleted) await storage.routines.folders.remove(d.key.slice("folder:".length));
    else await storage.routines.folders.save(d.data as never);
    applied += 1;
  }
  for (const d of docs.filter((x) => x.kind === "program")) {
    if (d.deleted) await storage.programs.remove(d.key.slice("program:".length));
    else await storage.programs.save(d.data as never);
    applied += 1;
  }

  // Routine versions are immutable snapshots, but saveVersion also makes the snapshot current.
  // Apply them first, then restore/replace the current routine explicitly.
  const versions = of<Routine>("routine_version").sort((a, b) => a.version - b.version);
  const currents = new Map(of<Routine>("routine").map((r) => [r.id, r]));
  for (const v of versions) {
    await storage.routines.saveVersion(v);
    applied += 1;
  }
  for (const id of new Set(versions.map((v) => v.id))) {
    if (currents.has(id)) continue;
    const mine = local.get(`routine:${id}`)?.data as Routine | undefined;
    if (mine) await storage.routines.saveMetadata(mine);
  }
  for (const r of currents.values()) {
    await storage.routines.saveMetadata(r);
    applied += 1;
  }
  // A routine deleted on another device goes with all its versions, unless this device edited it meanwhile (then it is
  // kept and pushed back). Versions arriving for a routine deleted in the cloud must not bring it back either.
  for (const id of deletedRoutines) {
    const tombstone = docs.some((d) => d.key === `routine:${id}`);
    const revived = !local.has(`routine:${id}`) && versions.some((v) => v.id === id);
    if (!tombstone && !revived) continue;
    await storage.routines.remove(id);
    applied += 1;
  }

  // Removals made on another device (undoing an import).
  // Only imported workouts can ever be removed (undoing an import); a tombstone for anything else is ignored,
  // so a buggy or hostile client cannot erase recorded history on other devices.
  const purged = docs
    .filter((d) => d.deleted && d.kind === "workout")
    .map((d) => d.key.slice("workout:".length))
    .filter((id) => id.startsWith("csv-"));
  if (purged.length > 0) applied += await storage.history.purge(purged);
  for (const d of docs.filter((x) => x.deleted && x.kind === "exercise")) {
    await storage.exercises.remove(d.key.slice("exercise:".length));
    applied += 1;
  }

  // Completed workouts: new ones arrive with their revision chain (replayed by the backup importer);
  // revisions to workouts that exist here are replayed in order only if they start from our copy.
  const newWorkouts = of<CompletedWorkout>("workout").filter((w) => !local.has(`workout:${w.id}`));
  const revisions = of<WorkoutRevision>("revision").sort((a, b) => a.at - b.at);
  if (newWorkouts.length > 0) {
    const ids = new Set(newWorkouts.map((w) => w.id));
    const r = await importBackup(storage, {
      format: "ascend-backup",
      version: 1,
      exportedAt: 0,
      data: { customExercises: [], folders: [], routineVersions: [], currentRoutines: [], programs: [], workouts: newWorkouts, revisions: revisions.filter((rv) => ids.has(rv.workoutId)), recommendations: [] },
    });
    applied += r.workoutsAdded + r.revisionsRestored;
  }
  const newIds = new Set(newWorkouts.map((w) => w.id));
  for (const rev of revisions) {
    if (newIds.has(rev.workoutId) || local.has(`revision:${rev.id}`)) continue;
    const current = await storage.history.getWorkout(rev.workoutId);
    if (current && sameSnapshot(current, rev.before)) {
      await storage.history.applyRevision(rev);
      applied += 1;
    } else {
      report.historyConflicts += 1;
    }
  }

  for (const rec of of<never>("recommendation")) {
    await storage.recommendations.save(rec);
    applied += 1;
  }
  for (const d of docs.filter((x) => x.kind === "diet_protocol")) {
    if (d.deleted) await storage.diet.protocols.remove(d.key.slice("diet_protocol:".length));
    else await storage.diet.protocols.save(d.data as never);
    applied += 1;
  }
  for (const d of docs.filter((x) => x.kind === "diet_day")) {
    if (d.deleted) await storage.diet.days.remove(d.key.slice("diet_day:".length));
    else await storage.diet.days.save(d.data as never);
    applied += 1;
  }
  return applied;
}
