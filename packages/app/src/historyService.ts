import {
  BUILTIN_EXERCISES,
  buildHistoryIndex,
  createCustomExercise,
  planCsvImport,
  readCsvRows,
  computeRecords,
  defaultMetric,
  deleteWorkout,
  err,
  exerciseProgress,
  LIMITS,
  muscleDistribution,
  reviseWorkout,
  weeklyStreak,
  workoutsPerWeek,
  type CompletedWorkout,
  type ExerciseRecords,
  type HistoryIndex,
  type HistoryQuery,
  type ProgressMetric,
  type ProgressPoint,
  type SimplifiedGroup,
} from "@ascend/domain";
import type { AppDeps } from "./deps";
import { ProfileService } from "./profileService";

export interface TrainingStats {
  totalWorkouts: number;
  streakWeeks: number;
  workoutsPerWeek: number[];
  muscleDistribution: Record<SimplifiedGroup, number>;
}

/** Ids of custom exercises created by a CSV import start with this, so undoing the import can find them. */
export const IMPORTED_EXERCISE_PREFIX = "csv-ex-";

export interface CsvImportReport {
  workoutsAdded: number;
  /** Already in the history (same start time and title), left untouched. */
  workoutsSkipped: number;
  setsImported: number;
  exercisesMatched: number;
  exercisesCreated: string[];
  rowsSkipped: number;
  warnings: string[];
}

export class HistoryService {
  private profile: ProfileService;
  private cachedIndex?: HistoryIndex;
  constructor(private deps: AppDeps) {
    this.profile = new ProfileService(deps);
  }

  /**
   * Imports a workout-log CSV (one row per set). Unknown exercise names become custom exercises; workouts
   * already present are skipped, so importing the same file again changes nothing. Never edits existing history.
   */
  async importCsv(text: string): Promise<CsvImportReport> {
    const rows = readCsvRows(text);
    const library = [...BUILTIN_EXERCISES, ...(await this.deps.storage.exercises.list())];
    const plan = planCsvImport(rows, library, { newExerciseId: () => `${IMPORTED_EXERCISE_PREFIX}${this.deps.ids.next()}`, now: this.deps.clock.now() });
    for (const e of plan.newExercises) await this.deps.storage.exercises.save(createCustomExercise(e.input, { next: () => e.id }));
    const report: CsvImportReport = {
      workoutsAdded: 0,
      workoutsSkipped: 0,
      setsImported: 0,
      exercisesMatched: plan.matched.length,
      exercisesCreated: plan.newExercises.map((e) => e.input.name),
      rowsSkipped: plan.rowsSkipped,
      warnings: plan.warnings,
    };
    for (const w of plan.workouts) {
      if (await this.deps.storage.history.append(w)) {
        report.workoutsAdded += 1;
        report.setsImported += w.exercises.reduce((n, e) => n + e.sets.length, 0);
      } else report.workoutsSkipped += 1;
    }
    this.invalidate();
    return report;
  }

  /** Workouts that came from a CSV import (their ids are derived from the file). */
  async importedCount(): Promise<number> {
    return (await this.deps.storage.history.listWorkouts({ includeDeleted: true })).filter((w) => w.id.startsWith("csv-")).length;
  }

  /**
   * Undoes CSV imports: removes every imported workout (and its edit trail) and the custom exercises that no
   * routine and no remaining workout uses. Returns the sync keys of everything removed, so the removal can be
   * propagated to the cloud.
   */
  async removeImported(): Promise<{ workouts: number; exercises: number; keys: string[] }> {
    const s = this.deps.storage;
    const all = await s.history.listWorkouts({ includeDeleted: true });
    const imported = all.filter((w) => w.id.startsWith("csv-"));
    const keys: string[] = [];
    for (const w of imported) {
      keys.push(`workout:${w.id}`);
      for (const r of await s.history.listRevisions(w.id)) keys.push(`revision:${r.id}`);
    }
    const removed = await s.history.purge(imported.map((w) => w.id));
    // Remove only exercises the import brought in (created by it, or used by the imported workouts) and that
    // nothing else uses: routines, workouts the user logged, or the workout in progress. Exercises created by
    // hand are never touched.
    const fromImport = new Set<string>();
    for (const w of imported) for (const e of w.exercises) fromImport.add(e.exercise.exerciseId);
    const used = new Set<string>();
    for (const w of all) if (!w.id.startsWith("csv-")) for (const e of w.exercises) used.add(e.exercise.exerciseId);
    for (const r of await s.routines.list({ includeArchived: true })) {
      for (const v of await s.routines.listVersions(r.id)) for (const e of v.exercises) used.add(e.exerciseId);
    }
    try {
      const draft = await s.session.load();
      if (draft) for (const e of (JSON.parse(draft) as { exercises?: Array<{ exercise?: { exerciseId?: string } }> }).exercises ?? []) if (e.exercise?.exerciseId) used.add(e.exercise.exerciseId);
    } catch {
      // unreadable draft: nothing to protect
    }
    let exercises = 0;
    for (const e of await s.exercises.list()) {
      if (!e.isCustom || used.has(e.id)) continue;
      if (!e.id.startsWith(IMPORTED_EXERCISE_PREFIX) && !fromImport.has(e.id)) continue;
      await s.exercises.remove(e.id);
      keys.push(`exercise:${e.id}`);
      exercises += 1;
    }
    this.invalidate();
    return { workouts: removed, exercises, keys };
  }

  /** Call after any history change so placeholder lookups see fresh data. */
  invalidate(): void {
    this.cachedIndex = undefined;
  }

  async index(): Promise<HistoryIndex> {
    if (!this.cachedIndex) this.cachedIndex = buildHistoryIndex(await this.deps.storage.history.listWorkouts({ limit: 300 }));
    return this.cachedIndex;
  }

  list(query?: HistoryQuery): Promise<CompletedWorkout[]> {
    return this.deps.storage.history.listWorkouts(query);
  }

  get(id: string): Promise<CompletedWorkout | undefined> {
    return this.deps.storage.history.getWorkout(id);
  }

  /** The only user path that edits recorded workouts. Produces an auditable revision. */
  async revise(workoutId: string, change: (draft: CompletedWorkout) => void, reason?: string): Promise<CompletedWorkout> {
    const before = await this.get(workoutId);
    if (!before || before.deleted) throw err.notFound("Workout");
    const rev = reviseWorkout({ actor: "user", revisionId: this.deps.ids.next(), at: this.deps.clock.now(), before, change, reason });
    this.validateWorkout(rev.after);
    await this.deps.storage.history.applyRevision(rev);
    this.invalidate();
    return rev.after;
  }

  async remove(workoutId: string, reason?: string): Promise<void> {
    const before = await this.get(workoutId);
    if (!before || before.deleted) throw err.notFound("Workout");
    await this.deps.storage.history.applyRevision(
      deleteWorkout({ actor: "user", revisionId: this.deps.ids.next(), at: this.deps.clock.now(), before, reason }),
    );
    this.invalidate();
  }

  private validateWorkout(w: CompletedWorkout): void {
    if (w.title.length > LIMITS.maxTitle) throw err.invalid("Title is too long");
    if (w.exercises.length === 0) throw err.invalid("A workout needs at least one exercise");
    for (const e of w.exercises) {
      if (e.sets.length === 0) throw err.invalid("Every exercise needs at least one set");
      for (const s of e.sets) {
        for (const v of [s.weightKg, s.reps, s.distanceMeters, s.durationSeconds, s.customMetric]) {
          if (v !== undefined && (!Number.isFinite(v) || v < 0)) throw err.invalid("Set values must be non-negative numbers");
        }
      }
    }
  }

  async records(exerciseId: string): Promise<ExerciseRecords> {
    const profile = await this.profile.get();
    const workouts = await this.list();
    return computeRecords(workouts, exerciseId, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg });
  }

  async progress(exerciseId: string, metric?: ProgressMetric, since?: number): Promise<{ metric: ProgressMetric; points: ProgressPoint[] }> {
    const profile = await this.profile.get();
    const workouts = await this.list();
    const kind = workouts.flatMap((w) => w.exercises).find((e) => e.exercise.exerciseId === exerciseId)?.exercise.kind;
    const m = metric ?? (kind ? defaultMetric(kind) : "weight");
    return { metric: m, points: exerciseProgress(workouts, exerciseId, m, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg, doubleDumbbell: profile.doubleDumbbellVolume, since }) };
  }

  async stats(tzOffsetMinutes = 0, weeks = 8): Promise<TrainingStats> {
    const profile = await this.profile.get();
    const workouts = await this.list();
    const now = this.deps.clock.now();
    return {
      totalWorkouts: workouts.length,
      streakWeeks: weeklyStreak(workouts, now, profile.weekStartsOn, tzOffsetMinutes),
      workoutsPerWeek: workoutsPerWeek(workouts, now, weeks, profile.weekStartsOn, tzOffsetMinutes),
      muscleDistribution: muscleDistribution(workouts.filter((w) => w.endedAt >= now - weeks * 7 * 86_400_000), { includeWarmups: profile.warmupSetsCount }),
    };
  }
}
