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
import { copy, validateRevision } from "./util";

/** Minimal async SQL surface. Implemented over expo-sqlite on devices and node:sqlite in tests. */
export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: unknown[]): Promise<void>;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs `fn` atomically: commits when it resolves, rolls back when it throws. */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
}

const SCHEMA_VERSION = 2;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS exercises (id TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS routines (id TEXT PRIMARY KEY, ord INTEGER NOT NULL, archived INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS routine_versions (id TEXT NOT NULL, version INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (id, version));
CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, ord INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS programs (id TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS workouts (id TEXT PRIMARY KEY, ended_at INTEGER NOT NULL, deleted INTEGER NOT NULL, json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS workouts_ended_at ON workouts (ended_at);
CREATE TABLE IF NOT EXISTS revisions (id TEXT PRIMARY KEY, workout_id TEXT NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS revisions_workout ON revisions (workout_id, at);
CREATE TABLE IF NOT EXISTS recommendations (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS diet_protocols (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS diet_days (date TEXT PRIMARY KEY, json TEXT NOT NULL);
`;

const parse = <T>(row: { json: string }): T => JSON.parse(row.json) as T;

export async function createSqliteStorage(db: SqlDriver): Promise<Storage> {
  const version = await db.all<{ user_version: number }>("PRAGMA user_version");
  if ((version[0]?.user_version ?? 0) < SCHEMA_VERSION) {
    await db.exec(SCHEMA);
    await db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  const one = async <T>(sql: string, params: unknown[]): Promise<T | undefined> => {
    const rows = await db.all<{ json: string }>(sql, params);
    return rows[0] ? parse<T>(rows[0]) : undefined;
  };
  const many = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => (await db.all<{ json: string }>(sql, params)).map((r) => parse<T>(r));

  return {
    exercises: {
      list: () => many<ExerciseDefinition>("SELECT json FROM exercises ORDER BY rowid"),
      save: (e) => db.run("INSERT OR REPLACE INTO exercises (id, json) VALUES (?, ?)", [e.id, JSON.stringify(e)]),
      remove: (id) => db.run("DELETE FROM exercises WHERE id = ?", [id]),
    },
    routines: {
      list: (opts) =>
        many<Routine>(`SELECT json FROM routines ${opts?.includeArchived ? "" : "WHERE archived = 0"} ORDER BY ord, rowid`),
      get: (id) => one<Routine>("SELECT json FROM routines WHERE id = ?", [id]),
      saveVersion: (r) =>
        db.transaction(async () => {
          await db.run("INSERT OR REPLACE INTO routines (id, ord, archived, json) VALUES (?, ?, ?, ?)", [r.id, r.order, r.archived ? 1 : 0, JSON.stringify(r)]);
          await db.run("INSERT OR REPLACE INTO routine_versions (id, version, json) VALUES (?, ?, ?)", [r.id, r.version, JSON.stringify(r)]);
        }),
      saveMetadata: (r) => db.run("INSERT OR REPLACE INTO routines (id, ord, archived, json) VALUES (?, ?, ?, ?)", [r.id, r.order, r.archived ? 1 : 0, JSON.stringify(r)]),
      getVersion: (id, v) => one<Routine>("SELECT json FROM routine_versions WHERE id = ? AND version = ?", [id, v]),
      listVersions: (id) => many<Routine>("SELECT json FROM routine_versions WHERE id = ? ORDER BY version", [id]),
      remove: (id) =>
        db.transaction(async () => {
          await db.run("DELETE FROM routine_versions WHERE id = ?", [id]);
          await db.run("DELETE FROM routines WHERE id = ?", [id]);
        }),
      folders: {
        list: () => many<RoutineFolder>("SELECT json FROM folders ORDER BY ord, rowid"),
        save: (f) => db.run("INSERT OR REPLACE INTO folders (id, ord, json) VALUES (?, ?, ?)", [f.id, f.order, JSON.stringify(f)]),
        remove: (id) => db.run("DELETE FROM folders WHERE id = ?", [id]),
      },
    },
    programs: {
      list: () => many<Program>("SELECT json FROM programs ORDER BY rowid"),
      get: (id) => one<Program>("SELECT json FROM programs WHERE id = ?", [id]),
      save: (p) => db.run("INSERT OR REPLACE INTO programs (id, json) VALUES (?, ?)", [p.id, JSON.stringify(p)]),
      remove: (id) => db.run("DELETE FROM programs WHERE id = ?", [id]),
    },
    profile: {
      get: async () => {
        const rows = await db.all<{ value: string }>("SELECT value FROM kv WHERE key = 'profile'");
        return rows[0] ? (JSON.parse(rows[0].value) as UserProfile) : undefined;
      },
      save: (p) => db.run("INSERT OR REPLACE INTO kv (key, value) VALUES ('profile', ?)", [JSON.stringify(p)]),
    },
    session: {
      load: async () => (await db.all<{ value: string }>("SELECT value FROM kv WHERE key = 'draft'"))[0]?.value,
      save: (s) => db.run("INSERT OR REPLACE INTO kv (key, value) VALUES ('draft', ?)", [s]),
      clear: () => db.run("DELETE FROM kv WHERE key = 'draft'"),
    },
    history: {
      listWorkouts: (q?: HistoryQuery) => {
        const where: string[] = [];
        const params: unknown[] = [];
        if (!q?.includeDeleted) where.push("deleted = 0");
        if (q?.since !== undefined) {
          where.push("ended_at >= ?");
          params.push(q.since);
        }
        if (q?.until !== undefined) {
          where.push("ended_at <= ?");
          params.push(q.until);
        }
        let sql = `SELECT json FROM workouts ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ended_at DESC`;
        if (q?.limit !== undefined) {
          sql += " LIMIT ?";
          params.push(q.limit);
        }
        return many<CompletedWorkout>(sql, params);
      },
      getWorkout: (id) => one<CompletedWorkout>("SELECT json FROM workouts WHERE id = ?", [id]),
      listRevisions: (id) => many<WorkoutRevision>("SELECT json FROM revisions WHERE workout_id = ? ORDER BY at, rowid", [id]),
      append: (w) =>
        db.transaction(async () => {
          const existing = await db.all("SELECT 1 AS x FROM workouts WHERE id = ?", [w.id]);
          if (existing.length > 0) return false;
          await db.run("INSERT INTO workouts (id, ended_at, deleted, json) VALUES (?, ?, ?, ?)", [w.id, w.endedAt, w.deleted ? 1 : 0, JSON.stringify(copy(w))]);
          return true;
        }),
      applyRevision: (rev) =>
        db.transaction(async () => {
          const current = await one<CompletedWorkout>("SELECT json FROM workouts WHERE id = ?", [rev.workoutId]);
          validateRevision(current, rev);
          await db.run("UPDATE workouts SET ended_at = ?, deleted = ?, json = ? WHERE id = ?", [rev.after.endedAt, rev.after.deleted ? 1 : 0, JSON.stringify(rev.after), rev.workoutId]);
          await db.run("INSERT INTO revisions (id, workout_id, at, json) VALUES (?, ?, ?, ?)", [rev.id, rev.workoutId, rev.at, JSON.stringify(rev)]);
        }),
      purge: (ids) =>
        db.transaction(async () => {
          let removed = 0;
          for (let i = 0; i < ids.length; i += 400) {
            const chunk = ids.slice(i, i + 400);
            const marks = chunk.map(() => "?").join(",");
            removed += (await db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM workouts WHERE id IN (${marks})`, chunk))[0]?.n ?? 0;
            await db.run(`DELETE FROM revisions WHERE workout_id IN (${marks})`, chunk);
            await db.run(`DELETE FROM workouts WHERE id IN (${marks})`, chunk);
          }
          return removed;
        }),
    },
    owner: {
      get: async () => (await db.all<{ value: string }>("SELECT value FROM kv WHERE key = 'owner'"))[0]?.value,
      set: (id) => db.run("INSERT OR REPLACE INTO kv (key, value) VALUES ('owner', ?)", [id]),
    },
    wipe: () =>
      db.transaction(async () => {
        for (const table of ["exercises", "routines", "routine_versions", "folders", "programs", "kv", "workouts", "revisions", "recommendations", "diet_protocols", "diet_days"]) {
          await db.run(`DELETE FROM ${table}`);
        }
      }),
    recommendations: {
      list: () => many<Recommendation>("SELECT json FROM recommendations ORDER BY created_at DESC, rowid DESC"),
      get: (id) => one<Recommendation>("SELECT json FROM recommendations WHERE id = ?", [id]),
      save: (r) => db.run("INSERT OR REPLACE INTO recommendations (id, created_at, json) VALUES (?, ?, ?)", [r.id, r.createdAt, JSON.stringify(r)]),
    },
    diet: {
      protocols: {
        list: () => many<DietProtocol>("SELECT json FROM diet_protocols ORDER BY created_at, rowid"),
        get: (id) => one<DietProtocol>("SELECT json FROM diet_protocols WHERE id = ?", [id]),
        save: (p) => db.run("INSERT OR REPLACE INTO diet_protocols (id, created_at, json) VALUES (?, ?, ?)", [p.id, p.createdAt, JSON.stringify(p)]),
        remove: (id) => db.run("DELETE FROM diet_protocols WHERE id = ?", [id]),
      },
      days: {
        get: (date) => one<DietDay>("SELECT json FROM diet_days WHERE date = ?", [date]),
        list: (range) => many<DietDay>("SELECT json FROM diet_days WHERE date >= ? AND date <= ? ORDER BY date", [range?.from ?? "", range?.to ?? "9999-12-31"]),
        save: (d) => db.run("INSERT OR REPLACE INTO diet_days (date, json) VALUES (?, ?)", [d.date, JSON.stringify(d)]),
        remove: (date) => db.run("DELETE FROM diet_days WHERE date = ?", [date]),
      },
    },
  };
}
