import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser } from "./db";

// Deleting one's own account (0019, #127): nothing of the person is left in any table, and nobody else is touched.

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, 60_000);

const ENTITY_ROWS: [table: string, columns: string, values: string][] = [
  ["profiles", "data, deleted, updated_at", "'{\"displayName\":\"Ana\"}', false, 1"],
  ["custom_exercises", "id, data, deleted, updated_at", "'e1', '{\"name\":\"Curl\"}', false, 1"],
  ["routine_folders", "id, data, deleted, updated_at", "'f1', '{}', false, 1"],
  ["routines", "id, data, deleted, updated_at", "'r1', '{\"name\":\"A\"}', false, 1"],
  ["routine_versions", "routine_id, version, data, deleted, updated_at", "'r1', 1, '{}', false, 1"],
  ["programs", "id, data, deleted, updated_at", "'p1', '{}', false, 1"],
  ["workouts", "id, data, deleted, updated_at", "'w1', '{\"title\":\"Push\"}', false, 1"],
  ["workout_revisions", "id, data, deleted, updated_at", "'v1', '{\"workoutId\":\"w1\"}', false, 1"],
  ["recommendations", "id, data, deleted, updated_at", "'c1', '{}', false, 1"],
  ["diet_protocols", "id, data, deleted, updated_at", "'d1', '{}', false, 1"],
  ["diet_days", "date, data, deleted, updated_at", "'2026-11-29', '{}', false, 1"],
];

/** An account with data everywhere the app can put it: synced documents, feedback, a trial, coach usage, the flag. */
async function fullAccount(email: string): Promise<string> {
  const user = await newUser(db, email);
  await db.query("update public.app_flags set user_ids = array_append(user_ids, $1) where key = 'pro'", [user]);
  await as(db, { user }, async (tx) => {
    for (const [table, columns, values] of ENTITY_ROWS) await tx.exec(`insert into public.${table} (${columns}) values (${values})`);
    await tx.query("select public.app_submit_feedback($1)", [JSON.stringify({ kind: "problem", message: "hi", install_id: crypto.randomUUID(), platform: "web", app_version: "1", language: "pt" })]);
    await tx.query("select public.start_trial()");
    await tx.query("select public.share_workout($1, 'w1', 100, '{}')", [crypto.randomUUID()]);
  });
  await db.query("insert into public.coach_usage (user_id, day, calls) values ($1, current_date, 1)", [user]);
  return user;
}

/** Rows in schema public that mention the id anywhere (any column, arrays and JSON included). */
async function rowsMentioning(user: string): Promise<string[]> {
  const tables = await db.query<{ name: string }>(
    "select quote_ident(table_name) as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'",
  );
  const found: string[] = [];
  for (const { name } of tables.rows) {
    const hit = await db.query<{ n: number }>(`select count(*)::int as n from public.${name} t where t::text like '%' || $1 || '%'`, [user]);
    if (hit.rows[0]!.n > 0) found.push(name);
  }
  return found;
}

describe("delete_my_account", () => {
  it("leaves nothing of the person in any table, the account included", async () => {
    const user = await fullAccount("gone@example.com");
    expect((await rowsMentioning(user)).length).toBeGreaterThan(10);

    await as(db, { user }, (tx) => tx.query("select public.delete_my_account()"));

    expect(await rowsMentioning(user)).toEqual([]);
    expect((await db.query("select 1 from auth.users where id = $1", [user])).rows).toHaveLength(0);
    // The feedback row carried the e-mail in `contact`, not the id.
    expect((await db.query("select 1 from public.app_feedback where contact = 'gone@example.com'")).rows).toHaveLength(0);
  });

  it("does not touch anyone else", async () => {
    const stays = await fullAccount("stays@example.com");
    const goes = await fullAccount("goes@example.com");
    const before = await rowsMentioning(stays);

    await as(db, { user: goes }, (tx) => tx.query("select public.delete_my_account()"));

    expect(await rowsMentioning(stays)).toEqual(before);
    const flag = await db.query<{ user_ids: string[] }>("select user_ids from public.app_flags where key = 'pro'");
    expect(flag.rows[0]!.user_ids).toContain(stays);
    expect(flag.rows[0]!.user_ids).not.toContain(goes);
  });

  it("needs a signed-in caller", async () => {
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.delete_my_account()")))).toBe("42501");
  });
});
