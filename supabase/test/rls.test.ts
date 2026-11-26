import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { CLOUD_KINDS, CLOUD_TABLES } from "@ascend/storage";
import { as, errorCode, migratedDb, migrationsDir, newUser, readCheck } from "./db";

// Row Level Security and the database-side rules of the migrations, exercised as the app's roles would: one account
// must never read or change another's rows, anonymous callers reach only the three report functions, recorded history
// is never deleted, and the limits hold whatever the caller sends.

const RLS_VIOLATION = "42501"; // also "permission denied"

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, 60_000);

// The size cap of one document per table (0013), in KB.
const DOC_CAP_KB: Record<string, number> = {
  profiles: 32, custom_exercises: 8, routine_folders: 8, routines: 64, routine_versions: 64, programs: 64,
  workouts: 128, workout_revisions: 128, recommendations: 64, diet_protocols: 128, diet_days: 32,
};

const sampleId: Record<string, string> = { routine_version: "r1:1", diet_day: "2026-01-02" };

/** Inserts one row of `kind` as `user` and returns the key columns that identify it. */
async function insertOwn(kind: (typeof CLOUD_KINDS)[number], user: string, data: unknown = { n: 1 }) {
  const t = CLOUD_TABLES[kind];
  const keys = t.toKeys(sampleId[kind] ?? `${kind}-1`);
  const cols = [...Object.keys(keys), "data", "deleted", "updated_at"];
  const vals = [...Object.values(keys), JSON.stringify(data), false, 1];
  // A routine version needs its routine on the server (0016).
  if (kind === "routine_version") {
    await as(db, { user }, (tx) =>
      tx.query("insert into public.routines (id, data, deleted, updated_at) values ($1, '{}', false, 1) on conflict do nothing", [keys.routine_id]),
    );
  }
  await as(db, { user }, (tx) =>
    tx.query(`insert into public.${t.table} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, vals),
  );
  return keys;
}

const whereKeys = (keys: Record<string, unknown>, from = 1) =>
  Object.keys(keys).map((k, i) => `${k} = $${i + from}`).concat("true").join(" and ");

describe("security check (supabase/checks/security.sql)", () => {
  it("passes on the migrations", async () => {
    const { rows } = await db.query<{ area: string; object: string; status: string; detail: string }>(readCheck("security.sql"));
    expect(rows.length).toBeGreaterThan(30);
    expect(rows.filter((r) => r.status !== "ok")).toEqual([]);
  });

  it("flags a table without row level security", async () => {
    await db.exec("create table public.leaky (x int)");
    try {
      const { rows } = await db.query<{ object: string; status: string }>(readCheck("security.sql"));
      expect(rows).toContainEqual(expect.objectContaining({ object: "leaky", status: "FAIL" }));
    } finally {
      await db.exec("drop table public.leaky");
    }
  });

  it("the usage overview runs", async () => {
    const sql = readCheck("usage.sql");
    const overview = sql.slice(sql.indexOf("with today"), sql.indexOf("order by ord;") + "order by ord;".length);
    const { rows } = await db.query(overview);
    expect(rows).toHaveLength(19);
  });
});

describe.each(CLOUD_KINDS)("synced table of %s", (kind) => {
  const table = CLOUD_TABLES[kind].table;

  it("is private to its owner", async () => {
    const owner = await newUser(db);
    const other = await newUser(db);
    const keys = await insertOwn(kind, owner);
    const vals = Object.values(keys);

    // The owner reads it.
    const mine = await as(db, { user: owner }, (tx) => tx.query(`select * from public.${table} where ${whereKeys(keys)}`, vals));
    expect(mine.rows).toHaveLength(1);

    // Another account sees, changes and deletes nothing.
    const seen = await as(db, { user: other }, (tx) => tx.query(`select * from public.${table} where user_id = $1`, [owner]));
    expect(seen.rows).toHaveLength(0);
    const updated = await as(db, { user: other }, (tx) =>
      tx.query(`update public.${table} set data = '{"hacked":true}' where user_id = $1`, [owner]),
    );
    expect(updated.affectedRows).toBe(0);
    const deleted = await as(db, { user: other }, (tx) => tx.query(`delete from public.${table} where user_id = $1`, [owner]));
    expect(deleted.affectedRows).toBe(0);

    // Anonymous callers see nothing.
    const anon = await as(db, "anon", (tx) => tx.query(`select * from public.${table}`));
    expect(anon.rows).toHaveLength(0);

    const after = await db.query<{ data: unknown }>(`select data from public.${table} where user_id = $1`, [owner]);
    expect(after.rows.map((r) => r.data)).toEqual([{ n: 1 }]);
  });

  it("refuses rows written in someone else's name", async () => {
    const owner = await newUser(db);
    const intruder = await newUser(db);
    const keys = CLOUD_TABLES[kind].toKeys(sampleId[kind] ?? `${kind}-2`);
    const cols = ["user_id", ...Object.keys(keys), "data", "updated_at"];
    const vals = [owner, ...Object.values(keys), "{}", 1];
    const insert = `insert into public.${table} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`;
    expect(await errorCode(() => as(db, { user: intruder }, (tx) => tx.query(insert, vals)))).toBe(RLS_VIOLATION);
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query(insert, vals)))).toBe(RLS_VIOLATION);
  });

  it("cannot be handed over to another account", async () => {
    const owner = await newUser(db);
    const other = await newUser(db);
    await insertOwn(kind, owner);
    const code = await errorCode(() =>
      as(db, { user: owner }, (tx) => tx.query(`update public.${table} set user_id = $1 where user_id = $2`, [other, owner])),
    );
    expect(code).toBe(RLS_VIOLATION);
  });

  it(`caps a document at ${DOC_CAP_KB[table]} KB`, async () => {
    const owner = await newUser(db);
    const cap = DOC_CAP_KB[table]! * 1024;
    expect(await errorCode(() => insertOwn(kind, owner, { big: "x".repeat(cap) }))).toBe("23514"); // check_violation
    await insertOwn(kind, owner, { big: "x".repeat(cap - 100) });
  });
});

describe("storage quota", () => {
  const usage = async (user: string) =>
    (await db.query<{ row_count: number; bytes: number }>("select row_count::int, bytes::int from public.user_storage where user_id = $1", [user]))
      .rows[0];

  it("counts the documents and bytes an account stores, and follows updates and deletes", async () => {
    const user = await newUser(db);
    await as(db, { user }, async (tx) => {
      await tx.query(`insert into public.routines (id, data, updated_at) values ('a', '{"n": 1}', 1), ('b', '{"n": 22}', 1)`);
    });
    expect(await usage(user)).toEqual({ row_count: 2, bytes: 8 + 9 });
    await as(db, { user }, (tx) => tx.query(`update public.routines set data = '{"n": 333}' where id = 'b'`));
    expect(await usage(user)).toEqual({ row_count: 2, bytes: 8 + 10 });
    await as(db, { user }, (tx) => tx.query(`delete from public.routines where id = 'a'`));
    expect(await usage(user)).toEqual({ row_count: 1, bytes: 10 });
  });

  it("refuses an account's documents once they pass 50 MB, while others still write", async () => {
    const user = await newUser(db);
    const other = await newUser(db);
    const fill = (from: number, to: number) =>
      as(db, { user }, (tx) =>
        tx.query(
          `insert into public.workouts (id, data, updated_at)
           select 'w' || i, jsonb_build_object('blob', repeat('x', 120000)), 1 from generate_series($1::int, $2::int) i`,
          [from, to],
        ),
      );
    await fill(1, 400); // ~48 MB
    const before = await usage(user);
    expect(before!.bytes).toBeLessThan(50 * 1024 * 1024);

    expect(await errorCode(() => fill(401, 440))).toBe("23514"); // the whole statement is refused
    expect(await usage(user)).toEqual(before);
    const stored = await db.query<{ n: number }>("select count(*)::int as n from public.workouts where user_id = $1", [user]);
    expect(stored.rows[0]!.n).toBe(400);

    // Another account is not affected by it.
    await insertOwn("workout", other);
    expect((await usage(other))!.row_count).toBe(1);
  }, 120_000);

  it("refuses an account's documents once they pass 20 000, and replaces or removes still work", async () => {
    const user = await newUser(db);
    await as(db, { user }, (tx) =>
      tx.query(`insert into public.diet_days (date, data, updated_at) select date '1900-01-01' + i, '{}', 1 from generate_series(0, 19999) i`),
    );
    expect((await usage(user))!.row_count).toBe(20_000);

    expect(await errorCode(() => insertOwn("routine", user))).toBe("23514");
    expect(await errorCode(() => insertOwn("diet_day", user))).toBe("23514");
    // Replacing a document with a larger one is not a new row: allowed while the bytes stay under the ceiling.
    await as(db, { user }, (tx) => tx.query(`update public.diet_days set data = '{"a": 1}' where date = '1900-01-01'`));
    // Deleting makes room again.
    await as(db, { user }, (tx) => tx.query(`delete from public.diet_days where date = '1900-01-01'`));
    await insertOwn("routine", user);
    expect((await usage(user))!.row_count).toBe(20_000);
  }, 120_000);

  it("holds for upserts too (the way the app writes)", async () => {
    const user = await newUser(db);
    await as(db, { user }, (tx) =>
      tx.query(`insert into public.diet_days (date, data, updated_at) select date '1900-01-01' + i, '{}', 1 from generate_series(0, 19999) i`),
    );
    const upsert = (id: string) =>
      as(db, { user }, (tx) =>
        tx.query(
          `insert into public.routines as t (id, data, updated_at) values ($1, '{}', 1)
           on conflict (user_id, id) do update set data = excluded.data where t.updated_at <= excluded.updated_at`,
          [id],
        ),
      );
    expect(await errorCode(() => upsert("junk"))).toBe("23514");
  }, 120_000);

  it("is closed to the app roles", async () => {
    const user = await newUser(db);
    for (const caller of ["anon", { user }] as const) {
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select * from public.user_storage")))).toBe(RLS_VIOLATION);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("update public.user_storage set row_count = 0")))).toBe(RLS_VIOLATION);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select public.charge_user_storage(gen_random_uuid(), 0, 0)")))).toBe(RLS_VIOLATION);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select public.track_user_storage()")))).toBe(RLS_VIOLATION);
    }
  });

  it("deleting an account removes its documents and its counter", async () => {
    const user = await newUser(db);
    await insertOwn("routine", user);
    await insertOwn("workout", user);
    await db.query("delete from auth.users where id = $1", [user]);
    expect((await db.query("select 1 from public.workouts where user_id = $1", [user])).rows).toHaveLength(0);
    expect(await usage(user)).toBeUndefined();
  });

  it("starts from what is already stored when the migration runs", async () => {
    const user = await newUser(db);
    await insertOwn("routine", user, { n: 1 });
    await db.exec("update public.user_storage set row_count = 0, bytes = 0");
    await db.exec(readFileSync(join(migrationsDir, "0013_storage_quota.sql"), "utf8"));
    expect(await usage(user)).toEqual({ row_count: 1, bytes: 8 });
  });
});

describe("recorded history", () => {
  it("a workout is never deleted, not even by its owner", async () => {
    const owner = await newUser(db);
    await insertOwn("workout", owner);
    const deleted = await as(db, { user: owner }, (tx) => tx.query("delete from public.workouts where user_id = $1", [owner]));
    expect(deleted.affectedRows).toBe(0);
    for (const set of ["deleted = true", "data = null"]) {
      const code = await errorCode(() =>
        as(db, { user: owner }, (tx) => tx.query(`update public.workouts set ${set} where user_id = $1`, [owner])),
      );
      expect(code).toBe(RLS_VIOLATION);
    }
    const left = await db.query("select * from public.workouts where user_id = $1 and not deleted and data is not null", [owner]);
    expect(left.rows).toHaveLength(1);
  });

  it("a revision is never deleted either", async () => {
    const owner = await newUser(db);
    await as(db, { user: owner }, (tx) =>
      tx.query(`insert into public.workout_revisions (id, data, updated_at) values ('rev1', '{"workoutId":"w1"}', 1)`),
    );
    const code = await errorCode(() =>
      as(db, { user: owner }, (tx) => tx.query("update public.workout_revisions set deleted = true, data = null where user_id = $1", [owner])),
    );
    expect(code).toBe(RLS_VIOLATION);
  });

  it("undoing a CSV import removes the imported workouts and their revisions", async () => {
    const owner = await newUser(db);
    await as(db, { user: owner }, async (tx) => {
      await tx.query(`insert into public.workouts (id, data, updated_at) values ('csv-1', '{}', 1)`);
      await tx.query(`insert into public.workout_revisions (id, data, updated_at) values ('rev-csv', '{"workoutId":"csv-1"}', 1)`);
    });
    await as(db, { user: owner }, async (tx) => {
      await tx.query("update public.workouts set deleted = true, data = null where id = 'csv-1'");
      await tx.query("update public.workout_revisions set deleted = true, data = null where id = 'rev-csv'");
    });
    const rows = await db.query("select * from public.workouts where user_id = $1 and deleted", [owner]);
    expect(rows.rows).toHaveLength(1);
  });

  it("the legacy documents table and its forwarding are gone", async () => {
    const { rows } = await db.query<{ t: string | null; f: string | null }>(
      "select to_regclass('public.documents')::text as t, to_regproc('public.forward_document')::text as f",
    );
    expect(rows[0]).toEqual({ t: null, f: null });
  });
});

describe("profiles", () => {
  it("the e-mail comes from the account, not from the client", async () => {
    const owner = await newUser(db, "real@example.com");
    await as(db, { user: owner }, (tx) =>
      tx.query(`insert into public.profiles (data, updated_at, email) values ('{"displayName":"Ana"}', 1, 'fake@example.com')`),
    );
    const { rows } = await db.query<{ email: string; display_name: string }>("select email, display_name from public.profiles where user_id = $1", [owner]);
    expect(rows[0]).toEqual({ email: "real@example.com", display_name: "Ana" });
  });
});

describe("coach quota", () => {
  const proUser = async (user: string) => {
    await db.query("update public.app_flags set enabled = true where key = 'pro'");
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [user]);
  };

  it("only signed-in people can spend it", async () => {
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.consume_coach_quota(30)")))).toBe(RLS_VIOLATION);
  });

  it("Free people are refused; on Pro the daily limit is the plan's, whatever the caller passes (0017)", async () => {
    const user = await newUser(db);
    const ask = (limit: number) => as(db, { user }, async (tx) => (await tx.query<{ q: { left: number; status: string } }>("select public.consume_coach_quota($1) as q", [limit])).rows[0]!.q);
    expect(await ask(1_000_000)).toMatchObject({ status: "plan_required", left: -1 });
    await proUser(user);
    const left: number[] = [];
    for (let i = 0; i < 11; i++) left.push((await ask(1_000_000)).left);
    expect(left[0]).toBe(9);
    expect(left[9]).toBe(0);
    expect(left[10]).toBe(-1);
  });

  it("counts cannot be written directly, and each person reads only their own", async () => {
    const user = await newUser(db);
    const other = await newUser(db);
    await as(db, { user: other }, (tx) => tx.query("select public.consume_coach_quota(30)"));
    const insert = await errorCode(() =>
      as(db, { user }, (tx) => tx.query("insert into public.coach_usage (day, calls) values (current_date, -1000)")),
    );
    expect(insert).toBe(RLS_VIOLATION);
    const reset = await as(db, { user: other }, (tx) => tx.query("update public.coach_usage set calls = 0"));
    expect(reset.affectedRows).toBe(0);
    const seen = await as(db, { user }, (tx) => tx.query("select * from public.coach_usage where user_id = $1", [other]));
    expect(seen.rows).toHaveLength(0);
  });

  it("a ticket is closed only by its owner, once, and a failed answer gives the question back", async () => {
    const user = await newUser(db);
    const thief = await newUser(db);
    await proUser(user);
    const ticket = await as(db, { user }, async (tx) => {
      const { rows } = await tx.query<{ q: { ticket: string } }>("select public.consume_coach_quota(30) as q");
      return rows[0]!.q.ticket;
    });
    const failed = JSON.stringify({ status: "provider_error", input_tokens: 10 });
    await as(db, { user: thief }, (tx) => tx.query("select public.finish_coach_call($1, $2)", [ticket, failed]));
    await as(db, { user }, (tx) => tx.query("select public.finish_coach_call($1, $2)", [ticket, failed]));
    await as(db, { user }, (tx) => tx.query("select public.finish_coach_call($1, $2)", [ticket, failed]));

    const calls = await db.query("select user_id from public.coach_calls where user_id in ($1, $2)", [user, thief]);
    expect(calls.rows).toEqual([{ user_id: user }]);
    const usage = await db.query<{ calls: number; refunds: number }>("select calls, refunds from public.coach_usage where user_id = $1", [user]);
    expect(usage.rows[0]).toEqual({ calls: 0, refunds: 1 });
  });
});

describe("owner-only data", () => {
  const ownerTables = ["coach_tickets", "coach_model_prices", "app_pings", "app_errors", "app_feedback"];
  const ownerViews = ["coach_daily_stats", "coach_guardrail_issues", "coach_suggestion_outcomes", "coach_dismiss_notes",
    "app_usage_summary", "app_usage_daily", "app_installs", "app_error_groups", "app_feedback_recent"];

  beforeAll(async () => {
    await db.exec(`
      insert into public.coach_model_prices values ('anthropic', 'm', 1, 1, 1);
      insert into public.app_errors (install_id, platform, app_version, screen, fatal, message, stack)
        values (gen_random_uuid(), 'web', '1', '/', false, 'boom', '');
      insert into public.app_feedback (kind, message, platform, app_version, language) values ('praise', 'hi', 'web', '1', 'pt');
    `);
  });

  it.each(ownerTables)("%s is unreadable and unwritable by the app", async (table) => {
    const user = await newUser(db);
    for (const caller of ["anon", { user }] as const) {
      const read = await as(db, caller, (tx) => tx.query(`select * from public.${table}`)).then(
        (r) => r.rows.length,
        (e: { code?: string }) => e.code,
      );
      expect([0, RLS_VIOLATION]).toContain(read);
      const wiped = await as(db, caller, (tx) => tx.query(`delete from public.${table}`)).then(
        (r) => r.affectedRows,
        (e: { code?: string }) => e.code,
      );
      expect([0, RLS_VIOLATION]).toContain(wiped);
    }
  });

  it.each(ownerViews)("view %s is closed to the app", async (view) => {
    const user = await newUser(db);
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query(`select * from public.${view}`)))).toBe(RLS_VIOLATION);
    expect(await errorCode(() => as(db, { user }, (tx) => tx.query(`select * from public.${view}`)))).toBe(RLS_VIOLATION);
  });

  it("internal functions cannot be called by the app", async () => {
    const user = await newUser(db);
    for (const caller of ["anon", { user }] as const) {
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select public.notify_new_account()")))).toBe(RLS_VIOLATION);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select public.profiles_fill_email()")))).toBe(RLS_VIOLATION);
    }
  });
});

describe("anonymous reports", () => {
  const ping = (iid: string) => JSON.stringify({ install_id: iid, platform: "web", app_version: "1", signed_in: false });

  it("an install is counted once a day, with clamped values", async () => {
    const iid = crypto.randomUUID();
    await as(db, "anon", async (tx) => {
      await tx.query("select public.app_ping($1)", [ping(iid)]);
      await tx.query("select public.app_ping($1)", [JSON.stringify({ install_id: iid, platform: "x".repeat(500), app_version: "2" })]);
      await tx.query("select public.app_ping($1)", [JSON.stringify({ install_id: "not-a-uuid" })]);
    });
    const { rows } = await db.query<{ platform: string; app_version: string }>("select platform, app_version from public.app_pings where install_id = $1", [iid]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.platform).toHaveLength(20);
    expect(rows[0]!.app_version).toBe("2");
  });

  it("error reports stop at 30 a day per install", async () => {
    const iid = crypto.randomUUID();
    const report = JSON.stringify({ install_id: iid, platform: "web", app_version: "1", screen: "/", message: "m", stack: "s" });
    await as(db, "anon", async (tx) => {
      for (let i = 0; i < 35; i++) await tx.query("select public.app_report_error($1)", [report]);
    });
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.app_errors where install_id = $1", [iid]);
    expect(rows[0]!.n).toBe(30);
  });

  it("feedback needs an install id, is limited per install and keeps only a valid reply address", async () => {
    const iid = crypto.randomUUID();
    const send = (contact: string) =>
      as(db, "anon", (tx) =>
        tx.query("select public.app_submit_feedback($1)", [
          JSON.stringify({ install_id: iid, kind: "problem", message: "bug", contact, platform: "web", app_version: "1", language: "pt" }),
        ]),
      );
    const noId = await errorCode(() =>
      as(db, "anon", (tx) => tx.query("select public.app_submit_feedback($1)", [JSON.stringify({ message: "hi" })])),
    );
    expect(noId).not.toBeNull();
    await send("not an e-mail <script>");
    await send("me@example.com");
    for (let i = 0; i < 8; i++) await send("");
    expect(await errorCode(() => send(""))).not.toBeNull(); // 11th from the same install
    const { rows } = await db.query<{ contact: string | null }>("select contact from public.app_feedback where install_id = $1 order by id limit 2", [iid]);
    expect(rows.map((r) => r.contact)).toEqual([null, "me@example.com"]);
  });

  it("rotating install ids does not get past the hourly ceiling without an account", async () => {
    await db.exec("delete from public.app_feedback");
    const sent = await (async () => {
      let ok = 0;
      for (let i = 0; i < 40; i++) {
        const body = JSON.stringify({ install_id: crypto.randomUUID(), message: "spam", platform: "web", app_version: "1", language: "pt" });
        if ((await errorCode(() => as(db, "anon", (tx) => tx.query("select public.app_submit_feedback($1)", [body])))) === null) ok++;
      }
      return ok;
    })();
    expect(sent).toBe(30);
  });

  it("the new-account e-mail stops after 20 sign-ups in an hour", async () => {
    // A database of its own: the other tests have already signed people up within the hour.
    const fresh = await migratedDb();
    for (let i = 0; i < 30; i++) await newUser(fresh, `burst${i}@example.com`);
    const { rows } = await fresh.query<{ n: number }>("select count(*)::int as n from net.requests where body ->> 'subject' like 'Ascend: nova conta%'");
    expect(rows[0]!.n).toBe(20);
    await fresh.close();
  }, 60_000);
});
