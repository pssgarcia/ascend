import {
  DomainError,
  addClusterBlock,
  addExercise,
  addSet,
  addToSuperset,
  err,
  finishSession,
  parseSession,
  pauseSession,
  refreshRoutineFromWorkout,
  removeExercise,
  removeFromSuperset,
  removeLastClusterBlock,
  removeSet,
  reorderExercises,
  replaceExercise,
  resumeSession,
  setActiveDuration,
  setSessionStart,
  routineToSeed,
  serializeSession,
  setCompleted,
  setExerciseNotes,
  setExerciseRest,
  setNotes,
  setSetRpe,
  setPendingWeight,
  setPendingWeights,
  setSetType,
  setTitle,
  startEmptySession,
  startSessionFromRoutine,
  updateSetValues,
  type ActiveSession,
  type CompletedWorkout,
  type FinishWarning,
  type HistoryIndex,
  type Program,
  type Routine,
  type SessionContext,
  type SetType,
  type SetValues,
} from "@ascend/domain";
import type { AppDeps } from "./deps";
import { ExerciseService } from "./exerciseService";
import { HistoryService } from "./historyService";
import { ProfileService } from "./profileService";
import { RoutineService } from "./routineService";

export type StartSource = { kind: "empty" } | { kind: "routine"; routineId: string; program?: { programId: string; slotIndex: number } };

export interface CurrentSession {
  session?: ActiveSession;
  /** Set when a stored draft was unreadable and has been discarded (SPEC S13). */
  recovered?: string;
}

export interface StartResult {
  session: ActiveSession;
  /** True when a routine could not be resolved and an empty workout was started instead (SPEC S2). */
  fellBackToEmpty: boolean;
}

export interface FinishReport {
  workout: CompletedWorkout;
  warnings: FinishWarning[];
  /** The new routine version created by the finish write-back, if any (SPEC R5). */
  routineUpdated?: Routine;
  programAdvanced?: Program;
  /** True when the workout was already saved (idempotent retry, SPEC H3). */
  alreadySaved: boolean;
}

/** Orchestrates the single active workout: persistence after every command, finish, discard. */
export class SessionService {
  constructor(
    private deps: AppDeps,
    private exercises: ExerciseService,
    private routines: RoutineService,
    private history: HistoryService,
    private profile: ProfileService,
  ) {}

  // Every read-modify-write of the draft goes through this queue: two commands fired together (a cell commit
  // on blur and a checkbox tap) would otherwise both read the same draft and the last save would win.
  private queue: Promise<unknown> = Promise.resolve();
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private get repo() {
    return this.deps.storage.session;
  }

  private async context(): Promise<SessionContext> {
    const profile = await this.profile.get();
    return { clock: this.deps.clock, ids: this.deps.ids, defaultRestSeconds: profile.defaultRestSeconds, history: await this.history.index() };
  }

  async current(): Promise<CurrentSession> {
    const raw = await this.repo.load();
    if (raw === undefined) return {};
    try {
      return { session: parseSession(raw) };
    } catch (e) {
      if (e instanceof DomainError && e.code === "CorruptDraft") {
        await this.repo.clear();
        return { recovered: e.message };
      }
      throw e;
    }
  }

  private async require(): Promise<ActiveSession> {
    const { session } = await this.current();
    if (!session) throw err.noActiveSession();
    return session;
  }

  private async save(session: ActiveSession): Promise<ActiveSession> {
    await this.repo.save(serializeSession(session));
    return session;
  }

  start(source: StartSource): Promise<StartResult> {
    return this.serial(() => this.startNow(source));
  }

  private async startNow(source: StartSource): Promise<StartResult> {
    if ((await this.repo.load()) !== undefined) throw err.activeSessionExists();
    const ctx = await this.context();
    if (source.kind === "empty") return { session: await this.save(startEmptySession(ctx)), fellBackToEmpty: false };
    const routine = await this.routines.get(source.routineId);
    if (!routine || routine.archived) return { session: await this.save(startEmptySession(ctx)), fellBackToEmpty: true };
    const seed = routineToSeed(routine, await this.exercises.resolver(), source.program);
    return { session: await this.save(startSessionFromRoutine(seed, ctx)), fellBackToEmpty: false };
  }

  /** The session a routine would start now, without starting it, and the history its placeholders come from. */
  async preview(routineId: string): Promise<{ routine: Routine; session: ActiveSession; history: HistoryIndex } | undefined> {
    const routine = await this.routines.get(routineId);
    if (!routine || routine.archived) return undefined;
    const ctx = await this.context();
    return { routine, session: startSessionFromRoutine(routineToSeed(routine, await this.exercises.resolver()), ctx), history: ctx.history };
  }

  /** Discards the draft (SPEC S12). */
  discard(): Promise<void> {
    return this.serial(() => this.repo.clear());
  }

  /** Applies any pure session command and persists the result immediately. */
  edit(fn: (s: ActiveSession, ctx: SessionContext) => ActiveSession): Promise<ActiveSession> {
    return this.serial(async () => {
      const session = await this.require();
      return this.save(fn(session, await this.context()));
    });
  }

  async addExercise(exerciseId: string) {
    const snap = await this.exercises.snapshot(exerciseId);
    return this.edit((s, c) => addExercise(s, snap, c));
  }
  async replaceExercise(index: number, exerciseId: string) {
    const snap = await this.exercises.snapshot(exerciseId);
    return this.edit((s, c) => replaceExercise(s, index, snap, c));
  }
  removeExercise(i: number) {
    return this.edit((s) => removeExercise(s, i));
  }
  reorder(order: number[]) {
    return this.edit((s) => reorderExercises(s, order));
  }
  addSet(i: number, type: SetType = "normal") {
    return this.edit((s, c) => addSet(s, i, c, type));
  }
  removeSet(i: number, j: number) {
    return this.edit((s) => removeSet(s, i, j));
  }
  setType(i: number, j: number, type: SetType) {
    return this.edit((s) => setSetType(s, i, j, type));
  }
  updateValues(i: number, j: number, patch: Partial<SetValues>) {
    return this.edit((s) => updateSetValues(s, i, j, patch));
  }
  rpe(i: number, j: number, rpe: number | undefined) {
    return this.edit((s) => setSetRpe(s, i, j, rpe));
  }
  title(title: string) {
    return this.edit((s) => setTitle(s, title));
  }
  notes(notes: string) {
    return this.edit((s) => setNotes(s, notes));
  }
  exerciseNotes(i: number, notes: string) {
    return this.edit((s) => setExerciseNotes(s, i, notes));
  }
  /** Applies a progression hint: the new load goes on every pending normal set of exercise `i`. */
  pendingWeight(i: number, weightKg: number) {
    return this.edit((s) => setPendingWeight(s, i, weightKg));
  }
  /** Applies a per-set progression hint: each pending planned set gets its own new load. */
  pendingWeights(i: number, steps: ReadonlyArray<{ plannedIndex: number; toKg: number }>) {
    return this.edit((s) => setPendingWeights(s, i, steps));
  }
  exerciseRest(i: number, seconds: number) {
    return this.edit((s) => setExerciseRest(s, i, seconds));
  }
  superset(a: number, b: number) {
    return this.edit((s) => addToSuperset(s, a, b));
  }
  leaveSuperset(i: number) {
    return this.edit((s) => removeFromSuperset(s, i));
  }
  pause() {
    return this.edit((s, c) => pauseSession(s, c));
  }
  resume() {
    return this.edit((s, c) => resumeSession(s, c));
  }
  /** Corrects the workout duration (seconds), e.g. after forgetting to finish it. */
  duration(seconds: number) {
    return this.edit((s, c) => setActiveDuration(s, seconds, c));
  }
  /** Moves the start of the workout (epoch ms). */
  startTime(at: number) {
    return this.edit((s, c) => setSessionStart(s, at, c));
  }

  /** Adds a block of reps to a cluster set; returns the short block rest to start, if any. */
  clusterBlock(i: number, j: number, reps: number): Promise<{ session: ActiveSession; startRestTimerSeconds?: number }> {
    return this.serial(async () => {
      const session = await this.require();
      const result = addClusterBlock(session, i, j, reps);
      await this.save(result.session);
      return result;
    });
  }
  /** Undoes the last block of a cluster set. */
  removeClusterBlock(i: number, j: number) {
    return this.edit((s) => removeLastClusterBlock(s, i, j));
  }

  /** Returns the updated session and, when due, the rest timer length to start (SPEC S8). */
  complete(i: number, j: number, completed: boolean): Promise<{ session: ActiveSession; startRestTimerSeconds?: number }> {
    return this.serial(async () => {
      const session = await this.require();
      const result = setCompleted(session, i, j, completed, await this.context());
      await this.save(result.session);
      return result;
    });
  }

  /**
   * Finishes the workout (SPEC S11): local history write first, then the draft is cleared, then optional
   * write-backs. If anything after the history write fails, the workout is still safely recorded.
   */
  finish(options: { acknowledgeLongWorkout?: boolean } = {}): Promise<FinishReport> {
    return this.serial(() => this.finishNow(options));
  }

  private async finishNow(options: { acknowledgeLongWorkout?: boolean }): Promise<FinishReport> {
    const session = await this.require();
    const ctx = await this.context();
    const { workout, warnings } = finishSession(session, ctx, options);
    const added = await this.deps.storage.history.append(workout);
    await this.repo.clear();
    this.history.invalidate();

    const report: FinishReport = { workout, warnings, alreadySaved: !added };
    if (!added) return report;

    const profile = await this.profile.get();
    try {
      if (profile.autoUpdateRoutine && workout.routineRef) {
        const routine = await this.routines.get(workout.routineRef.id);
        // Only refresh when the routine is unchanged since the workout started (avoids mismatched positions).
        if (routine && !routine.archived && routine.version === workout.routineRef.version) {
          const refreshed = refreshRoutineFromWorkout(routine, workout, this.deps);
          if (refreshed) {
            await this.deps.storage.routines.saveVersion(refreshed);
            report.routineUpdated = refreshed;
          }
        }
      }
      if (workout.programRef) report.programAdvanced = await this.routines.advance(workout.programRef.programId, workout.programRef.slotIndex);
    } catch {
      // The workout is recorded; write-backs are best effort and never block or undo the save.
    }
    return report;
  }
}
