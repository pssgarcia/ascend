import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { createRoutine, defaultProfile, reviseRoutine, reviseWorkout, type Storage } from "@ascend/domain";
import { BackupError, createIndexedDbStorage, createMemoryStorage, createSqliteStorage, exportBackup, importBackup, parseBackup, type SqlDriver } from "../src";
import { makeWorkout, storageContract } from "./contract";

/** node:sqlite driver for tests; the app uses an expo-sqlite driver with the same shape. */
export function nodeSqliteDriver(): SqlDriver {
  // vite does not know node:sqlite as a builtin yet, so load it at runtime
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db: DatabaseSyncType = new DatabaseSync(":memory:");
  let depth = 0;
  return {
    exec: async (sql) => void db.exec(sql),
    run: async (sql, params = []) => void db.prepare(sql).run(...(params as never[])),
    all: async <T,>(sql: string, params: unknown[] = []) => db.prepare(sql).all(...(params as never[])) as T[],
    transaction: async (fn) => {
      if (depth > 0) return fn();
      db.exec("BEGIN");
      depth += 1;
      try {
        const out = await fn();
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      } finally {
        depth -= 1;
      }
    },
  };
}

storageContract("memory", async () => createMemoryStorage());
storageContract("sqlite", async () => createSqliteStorage(nodeSqliteDriver()));
storageContract("indexeddb", async () => createIndexedDbStorage(`t-${Math.random()}`, new IDBFactory()));

async function seeded(make: () => Promise<Storage>) {
  const s = await make();
  const ids = { next: () => `r-${Math.random()}` };
  const r = createRoutine({ name: "Push" }, { clock: { now: () => 1 }, ids });
  await s.routines.saveVersion(r);
  const w = makeWorkout("w1", 100);
  await s.history.append(w);
  await s.history.applyRevision(reviseWorkout({ actor: "user", revisionId: "rv", at: 5, before: w, change: (d) => void (d.title = "Edited") }));
  await s.profile.save({ ...defaultProfile(), goals: ["strength"] });
  return s;
}

describe("backup", () => {
  it("round-trips between adapters and keeps history, revisions and versions", async () => {
    const a = await seeded(async () => createMemoryStorage());
    const file = parseBackup(JSON.stringify(await exportBackup(a, 42)));
    const b = await createIndexedDbStorage(`b-${Math.random()}`, new IDBFactory());
    const report = await importBackup(b, file, { profileFields: ["goals"] });
    expect(report).toMatchObject({ workoutsAdded: 1, workoutsSkipped: 0, routinesImported: 1, profileFieldsApplied: ["goals"] });
    expect((await b.history.getWorkout("w1"))!.title).toBe("Edited");
    expect(await b.history.listRevisions("w1")).toHaveLength(1);
    expect((await b.profile.get())!.goals).toEqual(["strength"]);
    expect(await b.routines.list()).toHaveLength(1);
  });

  it("importing never overwrites existing recorded workouts", async () => {
    const source = await seeded(async () => createMemoryStorage());
    const file = await exportBackup(source, 1);
    const target = createMemoryStorage();
    await target.history.append({ ...makeWorkout("w1", 100), title: "Mine" });
    const report = await importBackup(target, file);
    expect(report.workoutsSkipped).toBe(1);
    expect((await target.history.getWorkout("w1"))!.title).toBe("Mine");
  });

  it("importing twice is idempotent", async () => {
    const file = await exportBackup(await seeded(async () => createMemoryStorage()), 1);
    const t = createMemoryStorage();
    await importBackup(t, file);
    const second = await importBackup(t, file);
    expect(second.workoutsAdded).toBe(0);
    expect(await t.history.listRevisions("w1")).toHaveLength(1);
  });

  it("still reads backups made before the rename", async () => {
    const file = { ...(await exportBackup(await seeded(async () => createMemoryStorage()), 1)), format: "aft-backup" as const };
    expect(parseBackup(JSON.stringify(file)).data.workouts).toHaveLength(1);
  });

  it("rejects malformed files", () => {
    expect(() => parseBackup("{")).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ format: "nope" }))).toThrow(/supported/);
    expect(() => parseBackup(JSON.stringify({ format: "aft-backup", version: 1, data: {} }))).toThrow(/missing/);
  });
});

describe("backup import and routine versions", () => {
  it("never rolls a routine back to an older version from a backup", async () => {
    const ids = { next: () => `r-${Math.random()}` };
    const ctx = { clock: { now: () => 1 }, ids };
    const s = createMemoryStorage();
    const v1 = createRoutine({ name: "Push" }, ctx);
    await s.routines.saveVersion(v1);
    const old = await exportBackup(s, 1); // holds v1
    const v2 = reviseRoutine(v1, (d) => void (d.name = "Push v2"), ctx);
    const v3 = reviseRoutine(v2, (d) => void (d.name = "Push v3"), ctx);
    await s.routines.saveVersion(v2);
    await s.routines.saveVersion(v3);
    const report = await importBackup(s, old);
    expect(report.routinesImported).toBe(0);
    expect((await s.routines.get(v1.id))!.version).toBe(3);
    expect((await s.routines.listVersions(v1.id)).map((v) => [v.version, v.name])).toEqual([[1, "Push"], [2, "Push v2"], [3, "Push v3"]]);
  });
});
