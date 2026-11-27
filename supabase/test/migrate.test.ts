import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, readMigrations } from "../migrate/runner";
import { migratedDb, migrationsDir } from "./db";

// The deploy runner (#122) against the real migrations on PGlite: the database starts where production is after 0018
// was run by hand (every migration applied, history recorded without checksums).

let db: PGlite;
let dir: string;
const write = (file: string, sql: string) => writeFileSync(join(dir, file), sql);
const history = async () => (await db.query<{ version: string; sha256: string | null }>("select version, sha256 from private.schema_migrations order by version")).rows;
const silent = () => undefined;

beforeEach(async () => {
  db = await migratedDb();
  dir = mkdtempSync(join(tmpdir(), "migrations-"));
  cpSync(migrationsDir, dir, { recursive: true });
});
afterEach(async () => {
  await db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("migration runner", () => {
  it("after the bootstrap, applies nothing and fills in the missing checksums", async () => {
    expect(await applyMigrations(db, readMigrations(dir), silent)).toEqual([]);
    const rows = await history();
    expect(rows.at(-1)!.version).toBe("0018");
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.sha256 ?? ""))).toBe(true);
  });

  it("applies a new migration once, in order, and records it", async () => {
    write("0019_add_x.sql", "create table public.x (id int primary key);");
    write("0020_add_y.sql", "create table public.y (id int references public.x);");
    expect(await applyMigrations(db, readMigrations(dir), silent)).toEqual(["0019_add_x.sql", "0020_add_y.sql"]);
    expect(await applyMigrations(db, readMigrations(dir), silent)).toEqual([]);
    expect((await history()).slice(-2).map((r) => r.version)).toEqual(["0019", "0020"]);
  });

  it("rolls a failing migration back whole and records nothing for it", async () => {
    write("0019_ok.sql", "create table public.ok (id int);");
    write("0020_broken.sql", "create table public.half (id int); select no_such_function();");
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(/0020_broken\.sql/);
    expect((await history()).at(-1)!.version).toBe("0019");
    expect((await db.query("select to_regclass('public.half') as t")).rows[0]).toEqual({ t: null });
  });

  it("refuses to deploy when an applied migration was edited", async () => {
    await applyMigrations(db, readMigrations(dir), silent);
    write("0017_coach_by_plan.sql", "-- edited\n");
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(/0017.*changed/);
  });

  it("refuses when the database has a migration the files do not", async () => {
    await db.exec("insert into private.schema_migrations (version, name) values ('0019', 'elsewhere')");
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(/0019/);
  });

  it("refuses to run before the history table exists", async () => {
    await db.exec("drop table private.schema_migrations");
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(/0018/);
  });

  it("rejects a folder with a gap in the numbering", () => {
    write("0020_skipped.sql", "select 1;");
    expect(() => readMigrations(dir)).toThrow(/0019/);
  });
});
