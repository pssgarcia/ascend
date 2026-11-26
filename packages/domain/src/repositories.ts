import type { ExerciseDefinition } from "./catalog";
import type { Recommendation } from "./coaching";
import type { DietDay, DietProtocol } from "./diet";
import type { HistoryStore } from "./history";
import type { Program, Routine, RoutineFolder } from "./planning";
import type { UserProfile } from "./profile";
import type { ActiveSession } from "./session";

// Persistence ports. Adapters live in @ascend/storage. The domain never imports an adapter.

export interface ExerciseRepository {
  list(): Promise<ExerciseDefinition[]>;
  /** Custom exercises only; built-ins come from the bundled library. */
  save(exercise: ExerciseDefinition): Promise<void>;
  /** Deletes a custom exercise (used to clean up after undoing an import). */
  remove(id: string): Promise<void>;
}

export interface RoutineRepository {
  list(opts?: { includeArchived?: boolean }): Promise<Routine[]>;
  get(id: string): Promise<Routine | undefined>;
  /** Stores the routine as the current one AND keeps this version's snapshot. */
  saveVersion(routine: Routine): Promise<void>;
  /** Replaces the current routine without creating a version (ordering, folder moves). */
  saveMetadata(routine: Routine): Promise<void>;
  getVersion(id: string, version: number): Promise<Routine | undefined>;
  listVersions(id: string): Promise<Routine[]>;
  /** Deletes the routine and every version of it. Completed workouts keep their own copy (D5). */
  remove(id: string): Promise<void>;
  folders: {
    list(): Promise<RoutineFolder[]>;
    save(folder: RoutineFolder): Promise<void>;
    remove(id: string): Promise<void>;
  };
}

export interface ProgramRepository {
  list(): Promise<Program[]>;
  get(id: string): Promise<Program | undefined>;
  save(program: Program): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface ProfileRepository {
  get(): Promise<UserProfile | undefined>;
  save(profile: UserProfile): Promise<void>;
}

/** At most one in-progress workout (SPEC S1). Stored as serialized JSON (SPEC S13). */
export interface SessionRepository {
  load(): Promise<string | undefined>;
  save(serialized: string): Promise<void>;
  clear(): Promise<void>;
}

export interface RecommendationRepository {
  list(): Promise<Recommendation[]>;
  get(id: string): Promise<Recommendation | undefined>;
  save(rec: Recommendation): Promise<void>;
}

/** Diet protocols imported from a nutritionist's plan, and the per-day adherence log. */
export interface DietRepository {
  protocols: {
    /** Archived ones included, oldest first. */
    list(): Promise<DietProtocol[]>;
    get(id: string): Promise<DietProtocol | undefined>;
    save(protocol: DietProtocol): Promise<void>;
    remove(id: string): Promise<void>;
  };
  days: {
    get(date: string): Promise<DietDay | undefined>;
    /** Days between `from` and `to` (inclusive, "YYYY-MM-DD"), oldest first; every day when omitted. */
    list(range?: { from?: string; to?: string }): Promise<DietDay[]>;
    save(day: DietDay): Promise<void>;
    remove(date: string): Promise<void>;
  };
}

export interface Storage {
  exercises: ExerciseRepository;
  routines: RoutineRepository;
  programs: ProgramRepository;
  profile: ProfileRepository;
  session: SessionRepository;
  history: HistoryStore;
  recommendations: RecommendationRepository;
  diet: DietRepository;
  /** Id of the account this device's data belongs to; lives with the data, so a wipe clears it too. */
  owner: { get(): Promise<string | undefined>; set(accountId: string): Promise<void> };
  /** Deletes everything stored on this device (used when a different account takes the device over). */
  wipe(): Promise<void>;
}

export type { ActiveSession };
