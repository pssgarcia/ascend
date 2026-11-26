import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser } from "./db";

// The Free plan's routine limit (0016, D108), as the app's sync writes routines: upserts on (user_id, id).

const CHECK_VIOLATION = "23514";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
  // Pro launched for everyone in these tests; the flag itself is tested in routine-limit.test.ts.
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
}, 60_000);

const upsertRoutine = (tx: Transaction, id: string, deleted = false, archived = false) =>
  tx.query(
    `insert into public.routines (id, data, deleted, updated_at) values ($1, $2, $3, 1)
     on conflict (user_id, id) do update set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at`,
    [id, JSON.stringify({ name: id, archived }), deleted],
  );

const upsertVersion = (tx: Transaction, routineId: string, version = 1) =>
  tx.query(
    `insert into public.routine_versions (routine_id, version, data, deleted, updated_at) values ($1, $2, '{}', false, 1)
     on conflict (user_id, routine_id, version) do update set data = excluded.data`,
    [routineId, version],
  );

async function withRoutines(user: string, n: number, opts: { archived?: number } = {}) {
  await as(db, { user }, async (tx) => {
    for (let i = 1; i <= n; i++) await upsertRoutine(tx, `r${i}`, false, i <= (opts.archived ?? 0));
  });
}

const tryRoutine = (user: string, id: string, deleted = false) => errorCode(() => as(db, { user }, (tx) => upsertRoutine(tx, id, deleted)));

const pro = (user: string) => db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [user]);

describe("Free routine limit", () => {
  it("refuses a sixth routine, even sent straight to the API", async () => {
    const user = await newUser(db);
    await withRoutines(user, 5);
    expect(await tryRoutine(user, "r6")).toBe(CHECK_VIOLATION);
    const msg = await as(db, { user }, (tx) => upsertRoutine(tx, "r6")).catch((e: Error) => e.message);
    expect(msg).toMatch(/^routine limit exceeded/);
  });

  it("counts archived routines", async () => {
    const user = await newUser(db);
    await withRoutines(user, 5, { archived: 2 });
    expect(await tryRoutine(user, "r6")).toBe(CHECK_VIOLATION);
  });

  it("frees a place when a routine is deleted", async () => {
    const user = await newUser(db);
    await withRoutines(user, 5);
    expect(await tryRoutine(user, "r1", true)).toBeNull();
    expect(await tryRoutine(user, "r6")).toBeNull();
  });

  it("frees the place within the same sync when the app sends the tombstone before the new routine", async () => {
    const user = await newUser(db);
    await withRoutines(user, 5);
    await as(db, { user }, (tx) => upsertVersion(tx, "r1"));
    // One upsert per table, tombstones first (syncStorage), as supabaseRemote sends them.
    const code = await errorCode(() =>
      as(db, { user }, async (tx) => {
        await tx.query(
          `insert into public.routines (id, data, deleted, updated_at) values ('r1', null, true, 2), ('r6', '{"name":"r6"}', false, 2)
           on conflict (user_id, id) do update set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at`,
        );
        await tx.query(
          `insert into public.routine_versions (routine_id, version, data, deleted, updated_at) values ('r1', 1, null, true, 2)
           on conflict (user_id, routine_id, version) do update set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at`,
        );
      }),
    );
    expect(code).toBeNull();
    const { rows } = await db.query<{ id: string; deleted: boolean }>("select id, deleted from public.routines where user_id = $1 order by id", [user]);
    expect(rows.filter((r) => !r.deleted).map((r) => r.id)).toEqual(["r2", "r3", "r4", "r5", "r6"]);
    const versions = await db.query<{ deleted: boolean }>("select deleted from public.routine_versions where user_id = $1", [user]);
    expect(versions.rows).toEqual([{ deleted: true }]);
  });

  it("refuses restoring a deleted routine when the plan is full", async () => {
    const user = await newUser(db);
    await withRoutines(user, 5);
    await tryRoutine(user, "r1", true);
    await tryRoutine(user, "r6");
    expect(await tryRoutine(user, "r1")).toBe(CHECK_VIOLATION);
  });

  it("always lets an account above the limit edit, archive and delete what it has", async () => {
    const user = await newUser(db);
    // Routines kept before the limit existed: written as the owner, past the trigger.
    await db.exec("alter table public.routines disable trigger enforce_routine_limit");
    try {
      await withRoutines(user, 7);
    } finally {
      await db.exec("alter table public.routines enable trigger enforce_routine_limit");
    }
    expect(await tryRoutine(user, "r3")).toBeNull();
    expect(await errorCode(() => as(db, { user }, (tx) => upsertRoutine(tx, "r4", false, true)))).toBeNull();
    expect(await tryRoutine(user, "r5", true)).toBeNull();
    expect(await tryRoutine(user, "r8")).toBe(CHECK_VIOLATION);
  });

  it("lets Pro keep more than five, by subscription, grant or trial", async () => {
    const user = await newUser(db);
    await pro(user);
    await withRoutines(user, 8);
    const trial = await newUser(db);
    await as(db, { user: trial }, (tx) => tx.query("select public.start_trial()"));
    await withRoutines(trial, 6);
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.routines where user_id = $1", [trial]);
    expect(rows[0]!.n).toBe(6);
  });

  it("after a downgrade keeps every routine and refuses new ones", async () => {
    const user = await newUser(db);
    await pro(user);
    await withRoutines(user, 6);
    await db.query("update public.entitlement_grants set revoked_at = now() where user_id = $1", [user]);
    expect(await tryRoutine(user, "r2")).toBeNull();
    expect(await tryRoutine(user, "r7")).toBe(CHECK_VIOLATION);
  });

  it("does not let two routines created at once both take the last place", async () => {
    const user = await newUser(db);
    await withRoutines(user, 4);
    // One transaction per sync: the second sees the first (the advisory lock serializes them on a real server).
    const results = [await tryRoutine(user, "a"), await tryRoutine(user, "b")];
    expect(results.sort()).toEqual([CHECK_VIOLATION, null].sort());
  });

  it("says nothing about someone else's plan", async () => {
    const user = await newUser(db);
    const other = await newUser(db);
    await withRoutines(other, 5);
    const code = await errorCode(() =>
      as(db, { user }, (tx) => tx.query("insert into public.routines (user_id, id, data, deleted, updated_at) values ($1, 'x', '{}', false, 1)", [other])),
    );
    expect(code).toBe("42501");
  });
});

describe("routine versions", () => {
  it("are refused while their routine is not on the server", async () => {
    const user = await newUser(db);
    await withRoutines(user, 5);
    await tryRoutine(user, "r6"); // refused
    expect(await errorCode(() => as(db, { user }, (tx) => upsertVersion(tx, "r6")))).toBe(CHECK_VIOLATION);
    expect(await errorCode(() => as(db, { user }, (tx) => upsertVersion(tx, "r1")))).toBeNull();
    // Sent again (same version), still accepted.
    expect(await errorCode(() => as(db, { user }, (tx) => upsertVersion(tx, "r1")))).toBeNull();
  });
});

describe("the pro flag (D120)", () => {
  const setFlag = (enabled: boolean, users: string[] = []) =>
    db.query("update public.app_flags set enabled = $1, user_ids = $2::uuid[] where key = 'pro'", [enabled, users]);
  const entitlement = async (user: string) =>
    (await as(db, { user }, (tx) => tx.query<{ e: { pro_available: boolean } }>("select public.my_entitlement() as e"))).rows[0]!.e;

  it("off: no routine limit, no trial, and the app is told Pro does not exist", async () => {
    await setFlag(false);
    try {
      const user = await newUser(db);
      await withRoutines(user, 7);
      expect((await entitlement(user)).pro_available).toBe(false);
      const trial = await errorCode(() => as(db, { user }, (tx) => tx.query("select public.start_trial()")));
      expect(trial).toBe("P0001");
    } finally {
      await setFlag(true);
    }
  });

  it("on for listed people only: the limit applies to them, not to everyone else", async () => {
    const tester = await newUser(db);
    const someone = await newUser(db);
    await setFlag(false, [tester]);
    try {
      await withRoutines(tester, 5);
      await withRoutines(someone, 6);
      expect(await tryRoutine(tester, "r6")).toBe(CHECK_VIOLATION);
      expect((await entitlement(tester)).pro_available).toBe(true);
      expect((await entitlement(someone)).pro_available).toBe(false);
    } finally {
      await setFlag(true);
    }
  });

  it("cannot be read or changed by the app", async () => {
    const user = await newUser(db);
    const read = await as(db, { user }, (tx) => tx.query("select * from public.app_flags"));
    expect(read.rows).toHaveLength(0);
    const write = await as(db, { user }, (tx) => tx.query("update public.app_flags set enabled = true"));
    expect(write.affectedRows).toBe(0);
    expect(await errorCode(() => as(db, { user }, (tx) => tx.query("select public.flag_on('pro', $1)", [user])))).toBe("42501");
  });
});
