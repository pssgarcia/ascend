import type {
  CompletedWorkout,
  DietDay,
  DietProtocol,
  ExerciseDefinition,
  HistoryQuery,
  Program,
  Recommendation,
  Routine,
  RoutineFolder,
  Storage,
  UserProfile,
  WorkoutRevision,
} from "@ascend/domain";
import { copy, filterDays, filterWorkouts, validateRevision } from "./util";

/** In-memory adapter: used by tests and as the reference behavior for every other adapter. */
export function createMemoryStorage(): Storage {
  const exercises = new Map<string, ExerciseDefinition>();
  const routines = new Map<string, Routine>();
  const versions = new Map<string, Routine>(); // `${id}@${version}`
  const folders = new Map<string, RoutineFolder>();
  const programs = new Map<string, Program>();
  const workouts = new Map<string, CompletedWorkout>();
  const revisions: WorkoutRevision[] = [];
  const recs = new Map<string, Recommendation>();
  const dietProtocols = new Map<string, DietProtocol>();
  const dietDays = new Map<string, DietDay>();
  let profile: UserProfile | undefined;
  let draft: string | undefined;
  let owner: string | undefined;

  return {
    exercises: {
      list: async () => [...exercises.values()].map(copy),
      save: async (e) => void exercises.set(e.id, copy(e)),
      remove: async (id) => void exercises.delete(id),
    },
    routines: {
      list: async (opts) => [...routines.values()].filter((r) => opts?.includeArchived || !r.archived).sort((a, b) => a.order - b.order).map(copy),
      get: async (id) => copy(routines.get(id)),
      saveVersion: async (r) => {
        routines.set(r.id, copy(r));
        versions.set(`${r.id}@${r.version}`, copy(r));
      },
      saveMetadata: async (r) => void routines.set(r.id, copy(r)),
      getVersion: async (id, v) => copy(versions.get(`${id}@${v}`)),
      listVersions: async (id) =>
        [...versions.values()].filter((r) => r.id === id).sort((a, b) => a.version - b.version).map(copy),
      remove: async (id) => {
        routines.delete(id);
        for (const [key, v] of versions) if (v.id === id) versions.delete(key);
      },
      folders: {
        list: async () => [...folders.values()].sort((a, b) => a.order - b.order).map(copy),
        save: async (f) => void folders.set(f.id, copy(f)),
        remove: async (id) => void folders.delete(id),
      },
    },
    programs: {
      list: async () => [...programs.values()].map(copy),
      get: async (id) => copy(programs.get(id)),
      save: async (p) => void programs.set(p.id, copy(p)),
      remove: async (id) => void programs.delete(id),
    },
    profile: {
      get: async () => copy(profile),
      save: async (p) => void (profile = copy(p)),
    },
    session: {
      load: async () => draft,
      save: async (s) => void (draft = s),
      clear: async () => void (draft = undefined),
    },
    history: {
      listWorkouts: async (q?: HistoryQuery) => filterWorkouts([...workouts.values()].map(copy), q),
      getWorkout: async (id) => copy(workouts.get(id)),
      listRevisions: async (id) => revisions.filter((r) => r.workoutId === id).map(copy),
      append: async (w) => {
        if (workouts.has(w.id)) return false;
        workouts.set(w.id, copy(w));
        return true;
      },
      applyRevision: async (rev) => {
        validateRevision(workouts.get(rev.workoutId), rev);
        workouts.set(rev.workoutId, copy(rev.after));
        revisions.push(copy(rev));
      },
      purge: async (ids) => {
        const gone = new Set(ids.filter((id) => workouts.delete(id)));
        for (let i = revisions.length - 1; i >= 0; i--) if (ids.includes(revisions[i]!.workoutId)) revisions.splice(i, 1);
        return gone.size;
      },
    },
    owner: {
      get: async () => owner,
      set: async (id) => void (owner = id),
    },
    wipe: async () => {
      for (const m of [exercises, routines, versions, folders, programs, workouts, recs, dietProtocols, dietDays]) m.clear();
      revisions.length = 0;
      profile = undefined;
      draft = undefined;
      owner = undefined;
    },
    recommendations: {
      list: async () => [...recs.values()].sort((a, b) => b.createdAt - a.createdAt).map(copy),
      get: async (id) => copy(recs.get(id)),
      save: async (r) => void recs.set(r.id, copy(r)),
    },
    diet: {
      protocols: {
        list: async () => [...dietProtocols.values()].sort((a, b) => a.createdAt - b.createdAt).map(copy),
        get: async (id) => copy(dietProtocols.get(id)),
        save: async (p) => void dietProtocols.set(p.id, copy(p)),
        remove: async (id) => void dietProtocols.delete(id),
      },
      days: {
        get: async (date) => copy(dietDays.get(date)),
        list: async (range) => filterDays([...dietDays.values()], range).map(copy),
        save: async (d) => void dietDays.set(d.date, copy(d)),
        remove: async (date) => void dietDays.delete(date),
      },
    },
  };
}
