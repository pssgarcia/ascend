import {
  BUILTIN_EXERCISES,
  archiveExercise,
  createCustomExercise,
  err,
  searchExercises,
  toSnapshot,
  updateCustomExercise,
  type CustomExerciseInput,
  type ExerciseDefinition,
  type ExerciseSnapshot,
  type SearchOptions,
} from "@ascend/domain";
import type { AppDeps } from "./deps";

export class ExerciseService {
  constructor(private deps: AppDeps) {}

  /** Built-in library plus the user's custom exercises. */
  async all(): Promise<ExerciseDefinition[]> {
    const custom = await this.deps.storage.exercises.list();
    return [...BUILTIN_EXERCISES, ...custom];
  }

  async search(opts: SearchOptions): Promise<ExerciseDefinition[]> {
    return searchExercises(await this.all(), opts);
  }

  async get(id: string): Promise<ExerciseDefinition | undefined> {
    return (await this.all()).find((e) => e.id === id);
  }

  async snapshot(id: string): Promise<ExerciseSnapshot> {
    const e = await this.get(id);
    if (!e) throw err.notFound(`Exercise ${id}`);
    return toSnapshot(e);
  }

  /** Resolver used when starting a workout from a routine. */
  async resolver(): Promise<(id: string) => ExerciseSnapshot | undefined> {
    const map = new Map((await this.all()).map((e) => [e.id, e]));
    return (id) => {
      const e = map.get(id);
      return e ? toSnapshot(e) : undefined;
    };
  }

  async createCustom(input: CustomExerciseInput): Promise<ExerciseDefinition> {
    const e = createCustomExercise(input, this.deps.ids);
    await this.deps.storage.exercises.save(e);
    return e;
  }

  async updateCustom(id: string, patch: Parameters<typeof updateCustomExercise>[1]): Promise<ExerciseDefinition> {
    const existing = await this.get(id);
    if (!existing) throw err.notFound(`Exercise ${id}`);
    const next = updateCustomExercise(existing, patch);
    await this.deps.storage.exercises.save(next);
    return next;
  }

  async archive(id: string, archived = true): Promise<ExerciseDefinition> {
    const existing = await this.get(id);
    if (!existing) throw err.notFound(`Exercise ${id}`);
    if (!existing.isCustom) throw err.invalid("Built-in exercises cannot be archived");
    const next = archiveExercise(existing, archived);
    await this.deps.storage.exercises.save(next);
    return next;
  }
}
