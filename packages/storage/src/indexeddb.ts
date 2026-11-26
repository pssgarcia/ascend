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

const DB_VERSION = 2;

const STORES = {
  exercises: "exercises",
  routines: "routines",
  routineVersions: "routineVersions",
  folders: "folders",
  programs: "programs",
  kv: "kv",
  workouts: "workouts",
  revisions: "revisions",
  recommendations: "recommendations",
  dietProtocols: "dietProtocols",
  dietDays: "dietDays",
} as const;

function upgrade(db: IDBDatabase, oldVersion: number): void {
  if (oldVersion < 1) createV1(db);
  if (oldVersion < 2) {
    db.createObjectStore(STORES.dietProtocols, { keyPath: "id" });
    db.createObjectStore(STORES.dietDays, { keyPath: "date" });
  }
}

function createV1(db: IDBDatabase): void {
  db.createObjectStore(STORES.exercises, { keyPath: "id" });
  db.createObjectStore(STORES.routines, { keyPath: "id" });
  db.createObjectStore(STORES.routineVersions, { keyPath: ["id", "version"] });
  db.createObjectStore(STORES.folders, { keyPath: "id" });
  db.createObjectStore(STORES.programs, { keyPath: "id" });
  db.createObjectStore(STORES.kv);
  db.createObjectStore(STORES.workouts, { keyPath: "id" });
  const rev = db.createObjectStore(STORES.revisions, { keyPath: "id" });
  rev.createIndex("workoutId", "workoutId");
  db.createObjectStore(STORES.recommendations, { keyPath: "id" });
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
  });
}

export function openDatabase(name: string, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(name, DB_VERSION);
    open.onupgradeneeded = (e) => upgrade(open.result, e.oldVersion);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error("Database upgrade is blocked by another tab"));
  });
}

export async function createIndexedDbStorage(name = "aft", factory: IDBFactory = indexedDB): Promise<Storage & { close(): void }> {
  const db = await openDatabase(name, factory);

  const getAll = async <T>(store: string): Promise<T[]> => request(db.transaction(store).objectStore(store).getAll() as IDBRequest<T[]>);
  const getOne = async <T>(store: string, key: IDBValidKey): Promise<T | undefined> =>
    request(db.transaction(store).objectStore(store).get(key) as IDBRequest<T | undefined>);
  const put = async (store: string, value: unknown, key?: IDBValidKey): Promise<void> => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(copy(value), key);
    await done(tx);
  };
  const del = async (store: string, key: IDBValidKey): Promise<void> => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).delete(key);
    await done(tx);
  };

  return {
    close: () => db.close(),
    exercises: {
      list: () => getAll<ExerciseDefinition>(STORES.exercises),
      save: (e) => put(STORES.exercises, e),
      remove: (id) => del(STORES.exercises, id),
    },
    routines: {
      list: async (opts) => (await getAll<Routine>(STORES.routines)).filter((r) => opts?.includeArchived || !r.archived).sort((a, b) => a.order - b.order),
      get: (id) => getOne<Routine>(STORES.routines, id),
      saveVersion: async (r) => {
        const tx = db.transaction([STORES.routines, STORES.routineVersions], "readwrite");
        tx.objectStore(STORES.routines).put(copy(r));
        tx.objectStore(STORES.routineVersions).put(copy(r));
        await done(tx);
      },
      saveMetadata: (r) => put(STORES.routines, r),
      getVersion: (id, v) => getOne<Routine>(STORES.routineVersions, [id, v]),
      listVersions: async (id) => {
        const all = await getAll<Routine>(STORES.routineVersions);
        return all.filter((r) => r.id === id).sort((a, b) => a.version - b.version);
      },
      remove: async (id) => {
        const versions = (await getAll<Routine>(STORES.routineVersions)).filter((r) => r.id === id);
        const tx = db.transaction([STORES.routines, STORES.routineVersions], "readwrite");
        tx.objectStore(STORES.routines).delete(id);
        for (const v of versions) tx.objectStore(STORES.routineVersions).delete([id, v.version]);
        await done(tx);
      },
      folders: {
        list: async () => (await getAll<RoutineFolder>(STORES.folders)).sort((a, b) => a.order - b.order),
        save: (f) => put(STORES.folders, f),
        remove: (id) => del(STORES.folders, id),
      },
    },
    programs: {
      list: () => getAll<Program>(STORES.programs),
      get: (id) => getOne<Program>(STORES.programs, id),
      save: (p) => put(STORES.programs, p),
      remove: (id) => del(STORES.programs, id),
    },
    profile: {
      get: () => getOne<UserProfile>(STORES.kv, "profile"),
      save: (p) => put(STORES.kv, p, "profile"),
    },
    session: {
      load: () => getOne<string>(STORES.kv, "draft"),
      save: (s) => put(STORES.kv, s, "draft"),
      clear: () => del(STORES.kv, "draft"),
    },
    history: {
      listWorkouts: async (q?: HistoryQuery) => filterWorkouts(await getAll<CompletedWorkout>(STORES.workouts), q),
      getWorkout: (id) => getOne<CompletedWorkout>(STORES.workouts, id),
      listRevisions: async (id) => {
        const idx = db.transaction(STORES.revisions).objectStore(STORES.revisions).index("workoutId");
        const all = await request(idx.getAll(id) as IDBRequest<WorkoutRevision[]>);
        return all.sort((a, b) => a.at - b.at);
      },
      append: async (w) => {
        const tx = db.transaction(STORES.workouts, "readwrite");
        const store = tx.objectStore(STORES.workouts);
        const existing = await request(store.get(w.id));
        if (existing) {
          await done(tx);
          return false;
        }
        store.add(copy(w));
        await done(tx);
        return true;
      },
      applyRevision: async (rev) => {
        const tx = db.transaction([STORES.workouts, STORES.revisions], "readwrite");
        const workouts = tx.objectStore(STORES.workouts);
        const current = await request(workouts.get(rev.workoutId) as IDBRequest<CompletedWorkout | undefined>);
        try {
          validateRevision(current, rev);
        } catch (e) {
          tx.abort();
          await done(tx).catch(() => undefined);
          throw e;
        }
        workouts.put(copy(rev.after));
        tx.objectStore(STORES.revisions).add(copy(rev));
        await done(tx);
      },
      purge: async (ids) => {
        const wanted = new Set(ids);
        const revs = (await getAll<WorkoutRevision>(STORES.revisions)).filter((r) => wanted.has(r.workoutId));
        const existing = (await getAll<CompletedWorkout>(STORES.workouts)).filter((w) => wanted.has(w.id));
        const tx = db.transaction([STORES.workouts, STORES.revisions], "readwrite");
        for (const w of existing) tx.objectStore(STORES.workouts).delete(w.id);
        for (const r of revs) tx.objectStore(STORES.revisions).delete(r.id);
        await done(tx);
        return existing.length;
      },
    },
    owner: {
      get: () => getOne<string>(STORES.kv, "owner"),
      set: (id) => put(STORES.kv, id, "owner"),
    },
    wipe: async () => {
      const names = Object.values(STORES);
      const tx = db.transaction(names, "readwrite");
      for (const n of names) tx.objectStore(n).clear();
      await done(tx);
    },
    recommendations: {
      list: async () => (await getAll<Recommendation>(STORES.recommendations)).sort((a, b) => b.createdAt - a.createdAt),
      get: (id) => getOne<Recommendation>(STORES.recommendations, id),
      save: (r) => put(STORES.recommendations, r),
    },
    diet: {
      protocols: {
        list: async () => (await getAll<DietProtocol>(STORES.dietProtocols)).sort((a, b) => a.createdAt - b.createdAt),
        get: (id) => getOne<DietProtocol>(STORES.dietProtocols, id),
        save: (p) => put(STORES.dietProtocols, p),
        remove: (id) => del(STORES.dietProtocols, id),
      },
      days: {
        get: (date) => getOne<DietDay>(STORES.dietDays, date),
        // IDBKeyRange is not available everywhere this runs (tests); the log is small, so filter here.
        list: async (range) => filterDays(await getAll<DietDay>(STORES.dietDays), range),
        save: (d) => put(STORES.dietDays, d),
        remove: (date) => del(STORES.dietDays, date),
      },
    },
  };
}
