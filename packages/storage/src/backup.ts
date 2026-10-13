import { sameSnapshot as same } from "./util";
import type {
  CompletedWorkout,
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
  if (!o || (o.format !== "ascend-backup" && o.format !== "aft-backup") || o.version !== 1 || !o.data) throw new BackupError("Not a supported backup file");
  const d = o.data;
  for (const key of ["customExercises", "folders", "routineVersions", "currentRoutines", "programs", "workouts", "revisions", "recommendations"] as const) {
    if (!Array.isArray(d[key])) throw new BackupError(`Backup is missing "${key}"`);
  }
  return o as BackupFile;
}

export interface ImportReport {
  workoutsAdded: number;
  workoutsSkipped: number;
  routinesImported: number;
  revisionsRestored: number;
  /** Workouts whose revision chain was inconsistent; restored as their final snapshot without a trail. */
  revisionChainsBroken: number;
}

/**
 * Merge import. Existing workouts are never overwritten (append is idempotent), so importing a
 * backup cannot rewrite recorded history. Everything else is upserted.
 */
export async function importBackup(storage: Storage, backup: BackupFile): Promise<ImportReport> {
  const d = backup.data;
  const report: ImportReport = { workoutsAdded: 0, workoutsSkipped: 0, routinesImported: 0, revisionsRestored: 0, revisionChainsBroken: 0 };
  if (d.profile) await storage.profile.save(d.profile);
  for (const e of d.customExercises) await storage.exercises.save(e);
  for (const f of d.folders) await storage.routines.folders.save(f);
  for (const v of d.routineVersions) await storage.routines.saveVersion(v);
  for (const r of d.currentRoutines) {
    await storage.routines.saveMetadata(r);
    report.routinesImported += 1;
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
  return report;
}
