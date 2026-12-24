import {
  BUILTIN_EXERCISES,
  bilingualExerciseName,
  createCustomExercise,
  csvRoutineCandidates,
  planCsvImport,
  planCsvRoutines,
  readCsvRows,
  type CsvRoutineCandidate,
  autoMatch,
  inferPlanExercise,
  matchPlanExercise,
  parseTrainingPlan,
  planRoutineInput,
  type CustomExerciseInput,
  type PlanExercise,
  advanceProgram,
  archiveRoutine,
  createFolder,
  createProgram,
  createRoutine,
  duplicateRoutine,
  err,
  moveItem,
  nextProgramSlot,
  parseSession,
  removeRoutineFromProgram,
  removeFolder,
  renameFolder,
  reviseRoutine,
  routineWithRepRanges,
  withRepRanges,
  type ActiveSession,
  type CompletedExercise,
  type CompletedWorkout,
  type ExerciseDefinition,
  type Program,
  type Routine,
  type RoutineFolder,
  type VersionSource,
  type NewRoutineInput,
  type PlanPage,
} from "@ascend/domain";
import type { AppDeps } from "./deps";
import { IMPORTED_EXERCISE_PREFIX } from "./historyService";

const norm = (n: string) => n.trim().toLowerCase();

export interface PlanDraftExercise extends PlanExercise {
  /** Library exercises it may be, best first. */
  candidates: string[];
  /** Preselected when one candidate clearly fits; otherwise `newExercise` is proposed. */
  exerciseId?: string;
  newExercise: CustomExerciseInput;
}

export interface PlanDraft {
  routines: Array<{ name: string; exists: boolean; exercises: PlanDraftExercise[] }>;
  restSeconds?: number;
  unread: string[];
}

export class RoutineService {
  constructor(private deps: AppDeps) {}

  private get repo() {
    return this.deps.storage.routines;
  }

  async list(opts?: { includeArchived?: boolean }): Promise<Routine[]> {
    return (await this.repo.list(opts)).map(routineWithRepRanges);
  }

  async get(id: string): Promise<Routine | undefined> {
    const routine = await this.repo.get(id);
    return routine && routineWithRepRanges(routine);
  }

  versions(id: string): Promise<Routine[]> {
    return this.repo.listVersions(id);
  }

  async create(input: NewRoutineInput): Promise<Routine> {
    const existing = await this.repo.list();
    const inFolder = existing.filter((r) => r.folderId === input.folderId);
    const order = inFolder.length === 0 ? 0 : Math.max(...inFolder.map((r) => r.order)) + 1;
    const routine = createRoutine(input, this.deps, order);
    await this.repo.saveVersion(routine);
    return routine;
  }

  async revise(id: string, change: (draft: Routine) => void, source: VersionSource = "user"): Promise<Routine> {
    const current = await this.repo.get(id);
    if (!current) throw err.notFound("Routine");
    const next = reviseRoutine(current, change, this.deps, source);
    await this.repo.saveVersion(next);
    return next;
  }

  async duplicate(id: string): Promise<Routine> {
    const current = await this.repo.get(id);
    if (!current) throw err.notFound("Routine");
    const copy = duplicateRoutine(current, this.deps, current.order + 1);
    await this.repo.saveVersion(copy);
    return copy;
  }

  async archive(id: string): Promise<Routine> {
    const current = await this.repo.get(id);
    if (!current) throw err.notFound("Routine");
    const next = archiveRoutine(current, this.deps);
    await this.repo.saveMetadata(next);
    return next;
  }

  /**
   * Deletes a routine with all its versions. Completed workouts keep their own copy of it (D5) and are not touched;
   * programs drop its slots (a program left with none is deleted); its folder stays. Refused while the workout in
   * progress started from it, or from a program that uses it (finishing it would update the routine or the program).
   * Returns the sync keys removed, so the cloud copy can be removed too.
   */
  async delete(id: string): Promise<{ keys: string[] }> {
    if (!(await this.repo.get(id))) throw err.notFound("Routine");
    const session = await this.inProgress();
    const programs = await this.deps.storage.programs.list();
    if (session) {
      const program = session.programRef && programs.find((p) => p.id === session.programRef!.programId);
      if (session.routineRef?.id === id || program?.slots.some((s) => s.routineId === id)) {
        throw err.invalid("Finish or discard the workout in progress before deleting this routine");
      }
    }
    for (const p of programs) {
      const next = removeRoutineFromProgram(p, id, this.deps);
      if (next === p) continue;
      if (next) await this.deps.storage.programs.save(next);
      else await this.deps.storage.programs.remove(p.id);
    }
    const versions = await this.repo.listVersions(id);
    await this.repo.remove(id);
    return { keys: [`routine:${id}`, ...versions.map((v) => `routine_version:${id}:${v.version}`)] };
  }

  /** The workout in progress; a draft that cannot be read is no workout (the session service clears it). */
  private async inProgress(): Promise<ActiveSession | undefined> {
    const draft = await this.deps.storage.session.load();
    if (draft === undefined) return undefined;
    try {
      return parseSession(draft);
    } catch {
      return undefined;
    }
  }

  /** Workout titles found in a CSV workout log, newest first (candidates for routines). */
  async csvCandidates(text: string): Promise<CsvRoutineCandidate[]> {
    return csvRoutineCandidates(await this.csvPlan(text));
  }

  /**
   * Creates one routine per chosen title from a CSV workout log, copying the latest workout with that title.
   * When a routine with that name already exists it is kept as it is, unless its name is in `opts.replace`: then it
   * gets a new version with the file's content (earlier versions stay in its history).
   * Only the custom exercises those routines use are created.
   */
  async importFromCsv(
    text: string,
    titles: readonly string[],
    defaultRestSeconds: number,
    opts: { replace?: readonly string[] } = {},
  ): Promise<{ created: string[]; replaced: string[]; kept: string[]; exercisesCreated: number }> {
    const plan = planCsvRoutines(await this.csvPlan(text), titles, defaultRestSeconds);
    const existing = new Map((await this.list()).map((r) => [norm(r.name), r]));
    const replace = new Set((opts.replace ?? []).map(norm));
    const todo = plan.routines.filter((r) => !existing.has(norm(r.name)) || replace.has(norm(r.name)));
    // Validate every routine first, so a rejected one cannot leave exercises or half the routines behind.
    for (const r of todo) createRoutine(r, { clock: this.deps.clock, ids: { next: () => "check" } });
    const used = new Set(todo.flatMap((r) => r.exercises.map((e) => e.exerciseId)));
    let exercisesCreated = 0;
    for (const e of plan.newExercises) {
      if (!used.has(e.id)) continue;
      await this.deps.storage.exercises.save(createCustomExercise(e.input, { next: () => e.id }));
      exercisesCreated += 1;
    }
    // Custom exercises made by older imports may only have the name from the file: add the other language.
    for (const def of await this.deps.storage.exercises.list()) {
      if (!def.isCustom || def.namePt || !used.has(def.id)) continue;
      const names = bilingualExerciseName(def.name);
      if (names.en === names.pt) continue;
      await this.deps.storage.exercises.save({ ...def, name: names.en, namePt: names.pt, aliases: [...new Set([...def.aliases, def.name])] });
    }
    const { created, replaced } = await this.saveImported(todo, existing);
    const kept = plan.routines.filter((r) => !todo.includes(r)).map((r) => existing.get(norm(r.name))!.name);
    return { created, replaced, kept, exercisesCreated };
  }

  /** Creates the routines, or saves a new "import" version of the existing routine with the same name. */
  private async saveImported(todo: readonly NewRoutineInput[], existing: ReadonlyMap<string, Routine>): Promise<{ created: string[]; replaced: string[] }> {
    const created: string[] = [];
    const replaced: string[] = [];
    for (const r of todo) {
      const current = existing.get(r.name.trim().toLowerCase());
      if (!current) {
        created.push((await this.create(r)).name);
        continue;
      }
      await this.revise(
        current.id,
        (d) => {
          d.exercises = (r.exercises ?? []).map((e) => ({ ...e, id: this.deps.ids.next() }));
        },
        "import",
      );
      replaced.push(current.name);
    }
    return { created, replaced };
  }

  /**
   * Reads a training plan (the text of each page of a PDF, with its positions when known) and proposes, for every exercise, the library
   * exercises it may be, best first, with one preselected when it clearly fits. Nothing is saved.
   */
  async draftPlan(pages: readonly (readonly string[] | PlanPage)[]): Promise<PlanDraft> {
    const plan = parseTrainingPlan(pages);
    const library = [...BUILTIN_EXERCISES, ...(await this.deps.storage.exercises.list())];
    const used = new Map<string, number>();
    for (const w of await this.deps.storage.history.listWorkouts()) {
      for (const e of w.exercises) used.set(e.exercise.exerciseId, (used.get(e.exercise.exerciseId) ?? 0) + 1);
    }
    const names = new Set((await this.list()).map((r) => r.name.trim().toLowerCase()));
    return {
      restSeconds: plan.restSeconds,
      unread: plan.unread,
      routines: plan.routines.map((r) => ({
        name: r.name,
        exists: names.has(r.name.trim().toLowerCase()),
        exercises: r.exercises.map((e) => {
          const matches = matchPlanExercise(e, library, used);
          const chosen = autoMatch(matches);
          return { ...e, candidates: matches.map((m) => m.exercise.id), exerciseId: chosen?.id, newExercise: inferPlanExercise(e.name) };
        }),
      })),
    };
  }

  /**
   * Saves a reviewed plan: creates the new exercises it needs (once per name, reusing a custom exercise that already
   * has that name), then the routines, optionally inside a folder. Existing routine names are kept unless listed in
   * `replace` (then they get a new version, as with CSV imports).
   */
  async importPlan(input: {
    routines: ReadonlyArray<{ name: string; exercises: ReadonlyArray<PlanExercise & { exerciseId?: string; newExercise?: CustomExerciseInput }> }>;
    restSeconds: number;
    /** Intensity guidance written after each rep target in the exercise notes (see `planNotes`). */
    effort?: string;
    folderName?: string;
    replace?: readonly string[];
  }): Promise<{ created: string[]; replaced: string[]; kept: string[]; exercisesCreated: number }> {
    const existing = new Map((await this.list()).map((r) => [norm(r.name), r]));
    const replace = new Set((input.replace ?? []).map(norm));
    const chosen = input.routines.filter((r) => r.exercises.length > 0 && r.name.trim());
    const todo = chosen.filter((r) => !existing.has(norm(r.name)) || replace.has(norm(r.name)));

    // Exercise ids, deciding which new exercises to create; nothing is written until every routine validates.
    const library = await this.deps.storage.exercises.list();
    const byName = new Map<string, string>();
    for (const d of library) if (d.isCustom && !d.archived) for (const n of [d.name, d.namePt ?? ""]) if (n) byName.set(norm(n), d.id);
    const toCreate: Array<{ id: string; input: CustomExerciseInput }> = [];
    const idFor = (e: { exerciseId?: string; newExercise?: CustomExerciseInput; name: string }): string => {
      if (e.exerciseId) return e.exerciseId;
      const ni = e.newExercise ?? inferPlanExercise(e.name);
      const key = norm(ni.namePt ?? ni.name);
      const known = byName.get(key) ?? byName.get(norm(ni.name));
      if (known) return known;
      const id = this.deps.ids.next();
      toCreate.push({ id, input: ni });
      byName.set(key, id);
      return id;
    };
    let folderId: string | undefined;
    const folderName = input.folderName?.trim();
    const routines = todo.map((r) => planRoutineInput({ name: r.name, exercises: r.exercises.map((e) => ({ ...e, exerciseId: idFor(e) })) }, input.restSeconds, undefined, input.effort));
    for (const r of routines) createRoutine(r, { clock: this.deps.clock, ids: { next: () => "check" } });

    for (const e of toCreate) await this.deps.storage.exercises.save(createCustomExercise(e.input, { next: () => e.id }));
    if (folderName && routines.some((r) => !existing.has(norm(r.name)))) {
      const folders = await this.folders();
      folderId = folders.find((f) => norm(f.name) === norm(folderName))?.id ?? (await this.createFolder(folderName)).id;
    }
    const { created, replaced } = await this.saveImported(
      routines.map((r) => (folderId ? { ...r, folderId } : r)),
      existing,
    );
    const kept = chosen.filter((r) => !todo.includes(r)).map((r) => existing.get(norm(r.name))!.name);
    return { created, replaced, kept, exercisesCreated: toCreate.length };
  }

  private async csvPlan(text: string) {
    const library = [...BUILTIN_EXERCISES, ...(await this.deps.storage.exercises.list())];
    return planCsvImport(readCsvRows(text), library, { newExerciseId: () => `${IMPORTED_EXERCISE_PREFIX}${this.deps.ids.next()}`, now: this.deps.clock.now() });
  }

  /** Builds a routine from what was actually done in a completed workout ("save as routine"). */
  async createFromWorkout(workout: CompletedWorkout, name: string): Promise<Routine> {
    return this.create({
      name,
      exercises: workout.exercises.map((e) => ({
        exerciseId: e.exercise.exerciseId,
        restSeconds: e.restSeconds,
        notes: e.notes,
        supersetGroup: e.supersetGroup,
        sets: e.sets.map((s) => ({
          type: s.type,
          target: { reps: s.reps, weightKg: s.weightKg, distanceMeters: s.distanceMeters, durationSeconds: s.durationSeconds, customMetric: s.customMetric },
        })),
      })),
    });
  }

  /**
   * Keeps a workout someone else shared as a routine: exercises, sets and reps, without that person's loads. An exercise
   * they created is matched by name with the ones here, or created.
   */
  async createFromShared(workout: CompletedWorkout, name: string): Promise<Routine> {
    const library = [...BUILTIN_EXERCISES, ...(await this.deps.storage.exercises.list())];
    const created: ExerciseDefinition[] = [];
    const idOf = ({ exercise }: CompletedExercise): string => {
      const known = [...library, ...created];
      const found = known.find((d) => d.id === exercise.exerciseId) ?? known.find((d) => d.kind === exercise.kind && [d.name, d.namePt].some((n) => n && norm(n) === norm(exercise.name)));
      if (found) return found.id;
      const custom = createCustomExercise(exercise, this.deps.ids);
      created.push(custom);
      return custom.id;
    };
    const input = {
      name,
      exercises: workout.exercises.map((e) => ({
        exerciseId: idOf(e),
        restSeconds: e.restSeconds,
        notes: "",
        supersetGroup: e.supersetGroup,
        // The loads tell which sets share a rep range, and are left out afterwards.
        sets: withRepRanges(
          e.sets.map((s) => ({ type: s.type, target: { reps: s.reps, weightKg: s.weightKg, distanceMeters: s.distanceMeters, durationSeconds: s.durationSeconds } })),
        ).map((s) => ({ ...s, target: { ...s.target, weightKg: undefined } })),
      })),
    };
    // Checked before anything is written, so a routine that is refused leaves no exercise behind.
    createRoutine(input, { clock: this.deps.clock, ids: { next: () => "check" } });
    for (const e of created) await this.deps.storage.exercises.save(e);
    return this.create(input);
  }

  folders(): Promise<RoutineFolder[]> {
    return this.repo.folders.list();
  }

  async createFolder(name: string): Promise<RoutineFolder> {
    const all = await this.repo.folders.list();
    const f = createFolder(name, this.deps, all.length === 0 ? 0 : Math.max(...all.map((x) => x.order)) + 1);
    await this.repo.folders.save(f);
    return f;
  }

  async renameFolder(id: string, name: string): Promise<RoutineFolder> {
    const f = (await this.repo.folders.list()).find((x) => x.id === id);
    if (!f) throw err.notFound("Folder");
    const next = renameFolder(f, name);
    await this.repo.folders.save(next);
    return next;
  }

  /** Routines in the folder move to the root; nothing is deleted. */
  async deleteFolder(id: string): Promise<void> {
    const routines = await this.repo.list({ includeArchived: true });
    const changed = removeFolder(id, routines).filter((r, i) => r.folderId !== routines[i]!.folderId);
    for (const r of changed) await this.repo.saveMetadata(r);
    await this.repo.folders.remove(id);
  }

  async moveToFolder(routineId: string, folderId: string | undefined): Promise<Routine> {
    const r = await this.repo.get(routineId);
    if (!r) throw err.notFound("Routine");
    if (folderId && !(await this.repo.folders.list()).some((f) => f.id === folderId)) throw err.notFound("Folder");
    const siblings = (await this.repo.list()).filter((x) => x.folderId === folderId);
    const next = { ...r, folderId, order: siblings.length === 0 ? 0 : Math.max(...siblings.map((s) => s.order)) + 1 };
    await this.repo.saveMetadata(next);
    return next;
  }

  /** Moves a routine to a new position among routines of the same folder. */
  async reorder(routineId: string, toIndex: number): Promise<Routine[]> {
    const r = await this.repo.get(routineId);
    if (!r) throw err.notFound("Routine");
    const siblings = (await this.repo.list()).filter((x) => x.folderId === r.folderId);
    const from = siblings.findIndex((x) => x.id === routineId);
    const moved = moveItem(siblings, from, toIndex);
    for (const m of moved) await this.repo.saveMetadata(m);
    return moved;
  }

  programs(): Promise<Program[]> {
    return this.deps.storage.programs.list();
  }

  async createProgram(input: { name: string; routineIds: string[]; labels?: string[]; notes?: string }): Promise<Program> {
    for (const id of input.routineIds) if (!(await this.repo.get(id))) throw err.notFound(`Routine ${id}`);
    const p = createProgram(input, this.deps);
    await this.deps.storage.programs.save(p);
    return p;
  }

  async deleteProgram(id: string): Promise<void> {
    await this.deps.storage.programs.remove(id);
  }

  async nextInProgram(programId: string): Promise<{ program: Program; slotIndex: number; routine: Routine | undefined }> {
    const program = await this.deps.storage.programs.get(programId);
    if (!program) throw err.notFound("Program");
    const { slot, index } = nextProgramSlot(program);
    return { program, slotIndex: index, routine: await this.repo.get(slot.routineId) };
  }

  async advance(programId: string, slotIndex: number): Promise<Program> {
    const program = await this.deps.storage.programs.get(programId);
    if (!program) throw err.notFound("Program");
    const next = advanceProgram(program, slotIndex, this.deps);
    await this.deps.storage.programs.save(next);
    return next;
  }
}
