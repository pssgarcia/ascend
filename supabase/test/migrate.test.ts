import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, readMigrations } from "../migrate/runner";
import { migratedDb, migrationsDir } from "./db";

// The deploy runner (#122) against the real migrations on PGlite: the database starts where production was after 0018
// was run by hand (0001-0018 applied, history recorded without checksums); the migrations after it are pending.

const BOOTSTRAP = "0018";
const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
const pending = files.filter((f) => f.slice(0, 4) > BOOTSTRAP);
/** The version `n` after the last real migration. */
const next = (n: number) => String(files.length + n).padStart(4, "0");

let db: PGlite;
let dir: string;
const write = (file: string, sql: string) => writeFileSync(join(dir, file), sql);
const history = async () => (await db.query<{ version: string; sha256: string | null }>("select version, sha256 from private.schema_migrations order by version")).rows;
const silent = () => undefined;

beforeEach(async () => {
  db = await migratedDb(BOOTSTRAP);
  dir = mkdtempSync(join(tmpdir(), "migrations-"));
  cpSync(migrationsDir, dir, { recursive: true });
});
afterEach(async () => {
  await db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("migration runner", () => {
  it("after the bootstrap, applies the pending migrations once and fills in the missing checksums", async () => {
    expect(await applyMigrations(db, readMigrations(dir), silent)).toEqual(pending);
    expect(await applyMigrations(db, readMigrations(dir), silent)).toEqual([]);
    const rows = await history();
    expect(rows.map((r) => r.version)).toEqual(files.map((f) => f.slice(0, 4)));
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.sha256 ?? ""))).toBe(true);
  });

  it("applies a new migration once, in order, and records it", async () => {
    await applyMigrations(db, readMigrations(dir), silent);
    write(`${next(1)}_add_x.sql`, "create table public.x (id int primary key);");
    write(`${next(2)}_add_y.sql`, "create table public.y (id int references public.x);");
    expect(await applyMigrations(db, readMigrations(dir), silent)).toEqual([`${next(1)}_add_x.sql`, `${next(2)}_add_y.sql`]);
    expect(await applyMigrations(db, readMigrations(dir), silent)).toEqual([]);
    expect((await history()).slice(-2).map((r) => r.version)).toEqual([next(1), next(2)]);
  });

  it("rolls a failing migration back whole and records nothing for it", async () => {
    await applyMigrations(db, readMigrations(dir), silent);
    write(`${next(1)}_ok.sql`, "create table public.ok (id int);");
    write(`${next(2)}_broken.sql`, "create table public.half (id int); select no_such_function();");
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(new RegExp(`${next(2)}_broken\\.sql`));
    expect((await history()).at(-1)!.version).toBe(next(1));
    expect((await db.query("select to_regclass('public.half') as t")).rows[0]).toEqual({ t: null });
  });

  it("refuses to deploy when an applied migration was edited", async () => {
    await applyMigrations(db, readMigrations(dir), silent);
    write("0017_coach_by_plan.sql", "-- edited\n");
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(/0017.*changed/);
  });

  it("refuses when the database has a migration the files do not", async () => {
    await applyMigrations(db, readMigrations(dir), silent);
    await db.exec(`insert into private.schema_migrations (version, name) values ('${next(1)}', 'elsewhere')`);
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(new RegExp(next(1)));
  });

  it("refuses to run before the history table exists", async () => {
    await db.exec("drop table private.schema_migrations");
    await expect(applyMigrations(db, readMigrations(dir), silent)).rejects.toThrow(/0018/);
  });

  it("rejects a folder with a gap in the numbering", () => {
    write(`${next(2)}_skipped.sql`, "select 1;");
    expect(() => readMigrations(dir)).toThrow(new RegExp(next(1)));
  });
});
