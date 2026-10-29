import { sameSnapshot as same } from "./util";
import {
  completedWorkoutSchema,
  defaultProfile,
  dietDaySchema,
  dietProtocolSchema,
  exerciseDefinitionSchema,
  partitionValid,
  programSchema,
  recommendationSchema,
  routineFolderSchema,
  routineSchema,
  sanitizeProfilePatch,
  workoutRevisionSchema,
} from "@ascend/domain";
import type {
  CompletedWorkout,
  DietDay,
  DietProtocol,
  ExerciseDefinition,
  Program,
  Recommendation,
  Routine,
  RoutineFolder,
  Storage,
  UserProfile,
  WorkoutRevision,
} from "@ascend/domain";

export interface BackupFile {
  /** "aft-backup" is the format id used before the app was named Ascend; still accepted on import. */
  format: "ascend-backup" | "aft-backup";
  version: 1;
  exportedAt: number;
  data: {
    profile?: UserProfile;
    customExercises: ExerciseDefinition[];
    folders: RoutineFolder[];
    routineVersions: Routine[];
    currentRoutines: Routine[];
    programs: Program[];
    workouts: CompletedWorkout[];
    revisions: WorkoutRevision[];
    recommendations: Recommendation[];
    /** Added after version 1 shipped; older files have none. */
    dietProtocols?: DietProtocol[];
    dietDays?: DietDay[];
  };
}

export async function exportBackup(storage: Storage, now: number): Promise<BackupFile> {
  const routines = await storage.routines.list({ includeArchived: true });
  const versions: Routine[] = [];
  for (const r of routines) versions.push(...(await storage.routines.listVersions(r.id)));
  const workouts = await storage.history.listWorkouts({ includeDeleted: true });
  const revisions: WorkoutRevision[] = [];
  for (const w of workouts) revisions.push(...(await storage.history.listRevisions(w.id)));
  return {
    format: "ascend-backup",
    version: 1,
    exportedAt: now,
    data: {
      profile: await storage.profile.get(),
      customExercises: (await storage.exercises.list()).filter((e) => e.isCustom),
      folders: await storage.routines.folders.list(),
      routineVersions: versions,
      currentRoutines: routines,
      programs: await storage.programs.list(),
      workouts,
      revisions,
      recommendations: await storage.recommendations.list(),
      dietProtocols: await storage.diet.protocols.list(),
      dietDays: await storage.diet.days.list(),
    },
  };
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupError";
  }
}

export function parseBackup(json: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new BackupError("Backup is not valid JSON");
  }
  const o = raw as Partial<BackupFile> | null;
  if (!o || (o.format !== "ascend-backup" && o.format !== "aft-backup") || o.version !== 1 || !o.data || typeof o.data !== "object") throw new BackupError("Not a supported backup file");
  const d = o.data;
  for (const key of ["customExercises", "folders", "routineVersions", "currentRoutines", "programs", "workouts", "revisions", "recommendations"] as const) {
    if (!Array.isArray(d[key])) throw new BackupError(`Backup is missing "${key}"`);
  }
  for (const key of ["dietProtocols", "dietDays"] as const) {
    if (d[key] !== undefined && !Array.isArray(d[key])) throw new BackupError(`Backup has an invalid "${key}"`);
  }
  // Items are checked one by one when the backup is previewed or imported (see sanitizeBackup).
  return o as BackupFile;
}

/** Items of a backup that do not have the shape of their kind; they are skipped, never written. */
export interface InvalidItems {
  customExercises: number;
  folders: number;
  routineVersions: number;
  currentRoutines: number;
  programs: number;
  workouts: number;
  revisions: number;
  recommendations: number;
  dietProtocols: number;
  dietDays: number;
  /** Profile fields that were missing their type or range (ignored). */
  profileFields: string[];
}

export const totalInvalid = (i: InvalidItems): number =>
  i.customExercises + i.folders + i.routineVersions + i.currentRoutines + i.programs + i.workouts + i.revisions + i.recommendations + i.dietProtocols + i.dietDays + i.profileFields.length;

type Collections = Omit<BackupFile["data"], "profile">;

/** The backup with every item that fails its schema removed, the surviving profile fields, and what was dropped. */
export function sanitizeBackup(backup: BackupFile): { data: Required<Collections>; profile: Partial<UserProfile>; invalid: InvalidItems } {
  const d = backup.data;
  const part = <T>(schema: Parameters<typeof partitionValid>[0], items: readonly unknown[] | undefined) => partitionValid<T>(schema, items ?? []);
  const customExercises = part<ExerciseDefinition>(exerciseDefinitionSchema, d.customExercises);
  const folders = part<RoutineFolder>(routineFolderSchema, d.folders);
  const routineVersions = part<Routine>(routineSchema, d.routineVersions);
  const currentRoutines = part<Routine>(routineSchema, d.currentRoutines);
  const programs = part<Program>(programSchema, d.programs);
  const workouts = part<CompletedWorkout>(completedWorkoutSchema, d.workouts);
  const revisions = part<WorkoutRevision>(workoutRevisionSchema, d.revisions);
  const recommendations = part<Recommendation>(recommendationSchema, d.recommendations);
  const dietProtocols = part<DietProtocol>(dietProtocolSchema, d.dietProtocols);
  const dietDays = part<DietDay>(dietDaySchema, d.dietDays);
  const { patch, rejected } = sanitizeProfilePatch(d.profile);
  return {
    data: {
      customExercises: customExercises.valid,
      folders: folders.valid,
      routineVersions: routineVersions.valid,
      currentRoutines: currentRoutines.valid,
      programs: programs.valid,
      workouts: workouts.valid,
      revisions: revisions.valid,
      recommendations: recommendations.valid,
      dietProtocols: dietProtocols.valid,
      dietDays: dietDays.valid,
    },
    profile: patch,
    invalid: {
      customExercises: customExercises.invalid,
      folders: folders.invalid,
      routineVersions: routineVersions.invalid,
      currentRoutines: currentRoutines.invalid,
      programs: programs.invalid,
      workouts: workouts.invalid,
      revisions: revisions.invalid,
      recommendations: recommendations.invalid,
      dietProtocols: dietProtocols.invalid,
      dietDays: dietDays.invalid,
      profileFields: rejected,
    },
  };
}

export interface ProfileChange {
  field: keyof UserProfile;
  from: unknown;
  to: unknown;
}

const profileChanges = (current: UserProfile, patch: Partial<UserProfile>): ProfileChange[] =>
  (Object.keys(patch) as Array<keyof UserProfile>).filter((field) => !same(current[field], patch[field])).map((field) => ({ field, from: current[field], to: patch[field] }));

export interface BackupPreview {
  workoutsNew: number;
  workoutsPresent: number;
  routinesChanged: number;
  invalid: InvalidItems;
  /** Profile fields the backup would change here. Nothing is applied unless the caller passes them to importBackup. */
  profileChanges: ProfileChange[];
}

/** Which routines a backup would bring in or update: the incoming current routine wins only if newer or different at the same version. */
function routineWinners(d: Required<Collections>, before: Map<string, Routine | undefined>): Map<string, { winner: Routine | undefined; incoming: Routine | undefined; changed: boolean }> {
  const out = new Map<string, { winner: Routine | undefined; incoming: Routine | undefined; changed: boolean }>();
  for (const [id, local] of before) {
    const incoming = d.currentRoutines.find((r) => r.id === id);
    const winner = !local ? incoming : !incoming ? local : incoming.version > local.version ? incoming : local;
    out.set(id, { winner, incoming, changed: !!winner && winner === incoming && (!local || incoming.version !== local.version || !same(incoming, local)) });
  }
  return out;
}

async function localRoutines(storage: Storage, d: Required<Collections>): Promise<Map<string, Routine | undefined>> {
  const before = new Map<string, Routine | undefined>();
  for (const id of new Set([...d.routineVersions.map((v) => v.id), ...d.currentRoutines.map((r) => r.id)])) before.set(id, await storage.routines.get(id));
  return before;
}

/** What importing `backup` would do, without writing anything. */
export async function previewBackup(storage: Storage, backup: BackupFile): Promise<BackupPreview> {
  const { data, profile, invalid } = sanitizeBackup(backup);
  let workoutsNew = 0;
  for (const w of data.workouts) if (!(await storage.history.getWorkout(w.id))) workoutsNew += 1;
  const routinesChanged = [...routineWinners(data, await localRoutines(storage, data)).values()].filter((r) => r.changed).length;
  const current = (await storage.profile.get()) ?? defaultProfile();
  return { workoutsNew, workoutsPresent: data.workouts.length - workoutsNew, routinesChanged, invalid, profileChanges: profileChanges(current, profile) };
}

export interface ImportReport {
  workoutsAdded: number;
  workoutsSkipped: number;
  routinesImported: number;
  revisionsRestored: number;
  /** Workouts whose revision chain was inconsistent; restored as their final snapshot without a trail. */
  revisionChainsBroken: number;
  /** Items skipped because they did not have the shape of their kind. */
  invalid: InvalidItems;
  /** Profile fields written (the ones the caller confirmed). */
  profileFieldsApplied: Array<keyof UserProfile>;
}

export interface ImportOptions {
  /**
   * Profile fields of the backup to take over, chosen by the person after seeing the preview. The profile is
   * never touched unless this lists fields; the others keep their local value.
   */
  profileFields?: readonly (keyof UserProfile)[];
}

/**
 * Merge import. Existing workouts are never overwritten (append is idempotent), so importing a
 * backup cannot rewrite recorded history. Items that fail their schema are skipped and counted. Everything
 * else is upserted, except the profile, which only changes in the fields named in `options.profileFields`.
 */
export async function importBackup(storage: Storage, backup: BackupFile, options: ImportOptions = {}): Promise<ImportReport> {
  const { data: d, profile, invalid } = sanitizeBackup(backup);
  const report: ImportReport = { workoutsAdded: 0, workoutsSkipped: 0, routinesImported: 0, revisionsRestored: 0, revisionChainsBroken: 0, invalid, profileFieldsApplied: [] };
  const wanted = (options.profileFields ?? []).filter((f) => f in profile);
  if (wanted.length > 0) {
    const merged: Record<string, unknown> = { ...(await storage.profile.get() ?? defaultProfile()) };
    for (const f of wanted) merged[f] = profile[f];
    await storage.profile.save(merged as unknown as UserProfile);
    report.profileFieldsApplied = [...wanted];
  }
  for (const e of d.customExercises) await storage.exercises.save(e);
  for (const f of d.folders) await storage.routines.folders.save(f);
  // Routine versions are immutable snapshots: keep the ones already here. saveVersion also makes the snapshot
  // current, so remember each routine's current state first and settle it afterwards on the highest version,
  // otherwise an old backup would roll a routine back and the next edit would overwrite a stored version.
  const before = await localRoutines(storage, d);
  for (const v of d.routineVersions) {
    if (await storage.routines.getVersion(v.id, v.version)) continue;
    await storage.routines.saveVersion(v);
  }
  for (const { winner, changed } of routineWinners(d, before).values()) {
    if (!winner) continue;
    await storage.routines.saveMetadata(winner);
    if (changed) report.routinesImported += 1;
  }
  for (const p of d.programs) await storage.programs.save(p);
  const revsByWorkout = new Map<string, WorkoutRevision[]>();
  for (const rev of d.revisions) {
    const list = revsByWorkout.get(rev.workoutId) ?? [];
    list.push(rev);
    revsByWorkout.set(rev.workoutId, list);
  }
  for (const w of d.workouts) {
    const chain = (revsByWorkout.get(w.id) ?? []).sort((a, b) => a.at - b.at);
    if (chain.length === 0) {
      if (await storage.history.append(w)) report.workoutsAdded += 1;
      else report.workoutsSkipped += 1;
      continue;
    }
    // Exported workouts are already in their final (post-revision) state. Restore the original
    // snapshot and replay the chain so the audit trail survives. Local workouts are never rewritten.
    const consistent =
      chain.every((rev, k) => k === 0 || same(chain[k - 1]!.after, rev.before)) && same(chain[chain.length - 1]!.after, w);
    if (!consistent) {
      report.revisionChainsBroken += 1;
      if (await storage.history.append(w)) report.workoutsAdded += 1;
      else report.workoutsSkipped += 1;
      continue;
    }
    if (!(await storage.history.append(chain[0]!.before))) {
      report.workoutsSkipped += 1;
      continue;
    }
    report.workoutsAdded += 1;
    for (const rev of chain) {
      await storage.history.applyRevision(rev);
      report.revisionsRestored += 1;
    }
  }
  for (const r of d.recommendations) await storage.recommendations.save(r);
  for (const p of d.dietProtocols ?? []) await storage.diet.protocols.save(p);
  for (const day of d.dietDays ?? []) await storage.diet.days.save(day);
  return report;
}
