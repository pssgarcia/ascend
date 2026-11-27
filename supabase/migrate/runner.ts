import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** What the runner needs from a Postgres connection (node-postgres in CI, PGlite in the tests). */
export interface Db {
  exec(sql: string): Promise<unknown>;
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export type Migration = { file: string; version: string; name: string; sql: string; sha256: string };

const NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;

/** The migrations of `dir`, in order. Throws on a bad name, a repeated number or a gap. */
export function readMigrations(dir: string): Migration[] {
  const migrations = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => {
      const m = NAME.exec(file);
      if (!m) throw new Error(`${file}: name must be NNNN_lower_snake.sql`);
      const sql = readFileSync(join(dir, file), "utf8");
      return { file, version: m[1]!, name: m[2]!, sql, sha256: createHash("sha256").update(sql).digest("hex") };
    });
  migrations.forEach((m, i) => {
    const expected = String(i + 1).padStart(4, "0");
    if (m.version !== expected) throw new Error(`migration ${expected} is missing or repeated (found ${m.file})`);
  });
  return migrations;
}

type Applied = { version: string; sha256: string | null };

/**
 * Applies the migrations the database has not recorded, in order, each in its own transaction together with its
 * history row, and returns their file names. Before applying anything it checks that the history matches the files:
 * same versions, same checksums (a missing checksum, left by the hand-run bootstrap 0018, is filled in from the file).
 */
export async function applyMigrations(db: Db, migrations: Migration[], log: (line: string) => void = console.log): Promise<string[]> {
  const { rows } = await db.query<{ t: string | null }>("select to_regclass('private.schema_migrations')::text as t");
  if (!rows[0]?.t) throw new Error("private.schema_migrations does not exist: run 0018_migration_history.sql by hand once (docs/CLOUD-SETUP.md)");

  await db.query("select pg_advisory_lock(hashtext('ascend:migrations'))");
  try {
    const applied = (await db.query<Applied>("select version, sha256 from private.schema_migrations order by version")).rows;
    const byVersion = new Map(migrations.map((m) => [m.version, m]));
    for (const row of applied) {
      const m = byVersion.get(row.version);
      if (!m) throw new Error(`the database has migration ${row.version}, which is not in supabase/migrations`);
      if (row.sha256 === null) {
        await db.query("update private.schema_migrations set sha256 = $1 where version = $2", [m.sha256, m.version]);
      } else if (row.sha256 !== m.sha256) {
        throw new Error(`${m.file} changed after it was applied: write a new migration instead`);
      }
    }

    const last = applied.at(-1)?.version ?? "0000";
    const done = new Set(applied.map((r) => r.version));
    const pending = migrations.filter((m) => !done.has(m.version));
    const hole = pending.find((m) => m.version < last);
    if (hole) throw new Error(`${hole.file} was never applied but later migrations were: apply it by hand, then record it`);

    for (const m of pending) {
      log(`applying ${m.file}`);
      await db.exec("begin");
      try {
        await db.exec("set local lock_timeout = '10s'");
        await db.exec(m.sql);
        await db.query("insert into private.schema_migrations (version, name, sha256) values ($1, $2, $3)", [m.version, m.name, m.sha256]);
        await db.exec("commit");
      } catch (e) {
        await db.exec("rollback");
        throw new Error(`${m.file}: ${(e as Error).message}`, { cause: e });
      }
    }
    return pending.map((m) => m.file);
  } finally {
    await db.query("select pg_advisory_unlock(hashtext('ascend:migrations'))");
  }
}
