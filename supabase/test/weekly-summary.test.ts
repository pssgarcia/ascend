import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser } from "./db";

// The weekly summary's budget (0024, #66; docs/specs/pro.md 2.3): one generation per person and week, one retry after a
// failure, never from the coach quota, and only with the plan.

interface Claim {
  status: string;
  week_start: string;
  can_retry: boolean;
  claim?: string;
  facts?: unknown;
  reading?: unknown;
}

let db: PGlite;
let user: string;
beforeAll(async () => {
  db = await migratedDb();
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
}, 60_000);
const grant = (id: string) => db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [id]);
beforeEach(async () => {
  user = await newUser(db);
  await grant(user);
});

const claim = (retry = false, who = user) => as(db, { user: who }, async (tx) => (await tx.query<{ r: Claim }>("select public.claim_weekly_summary($1) as r", [retry])).rows[0]!.r);
const finish = (id: string | undefined, p: object, who = user) =>
  as(db, { user: who }, async (tx) => (await tx.query<{ r: boolean }>("select public.finish_weekly_summary($1::uuid, $2::jsonb) as r", [id, JSON.stringify(p)])).rows[0]!.r);
const READY = { status: "ready", facts: { sets: 10 }, reading: { focus: "Legs", text: "Keep going." }, call: { model: "m" } };
const FAILED = { status: "failed", facts: { sets: 10 }, reading: null, call: { error: "timeout" } };

describe("weekly summary budget", () => {
  it("covers the last full week, Monday to Sunday in Sao Paulo", async () => {
    const { week_start } = await claim();
    const { rows } = await db.query<{ dow: number; age: number }>("select extract(isodow from $1::date)::int as dow, (now() at time zone 'America/Sao_Paulo')::date - $1::date as age", [week_start]);
    expect(rows[0]!.dow).toBe(1);
    expect(rows[0]!.age).toBeGreaterThanOrEqual(7);
    expect(rows[0]!.age).toBeLessThanOrEqual(13);
  });

  it("two openings at the same time: one generates, the other waits for it", async () => {
    const [a, b] = await Promise.all([claim(), claim()]);
    expect([a.status, b.status].sort()).toEqual(["claimed", "generating"]);
  });

  it("is written once: later openings read what was stored, and the coach quota is untouched", async () => {
    const c = await claim();
    expect(await finish(c.claim, READY)).toBe(true);
    expect(await claim(true)).toMatchObject({ status: "ready", can_retry: false, facts: { sets: 10 }, reading: READY.reading });
    expect(await finish(c.claim, { ...READY, reading: { focus: "Other", text: "Other" } })).toBe(false);
    expect((await db.query("select 1 from public.coach_usage where user_id = $1", [user])).rows).toHaveLength(0);
  });

  it("a failure keeps the numbers and allows one retry, only when asked for", async () => {
    expect(await finish((await claim()).claim, FAILED)).toBe(true);
    expect(await claim()).toMatchObject({ status: "failed", can_retry: true, facts: { sets: 10 } });
    const again = await claim(true);
    expect(again).toMatchObject({ status: "claimed", can_retry: false });
    await finish(again.claim, FAILED);
    expect(await claim(true)).toMatchObject({ status: "failed", can_retry: false });
  });

  it("an invocation that died counts as a failed try, and can no longer write", async () => {
    const dead = await claim();
    await db.query("update public.weekly_summaries set claimed_at = now() - interval '2 minutes' where user_id = $1", [user]);
    expect(await claim()).toMatchObject({ status: "failed", can_retry: true });
    expect((await claim(true)).status).toBe("claimed");
    expect(await finish(dead.claim, READY)).toBe(false);
  });

  it("an empty week costs no try: the summary can be written once the workouts arrive", async () => {
    await finish((await claim()).claim, { status: "empty", facts: { sets: 0 } });
    expect(await claim()).toMatchObject({ status: "claimed", can_retry: true });
  });

  it("refuses a ready summary without a text", async () => {
    const { claim: id } = await claim();
    expect(await errorCode(() => finish(id, { status: "ready", reading: { focus: "Legs" } }))).toBe("22023");
  });
});

describe("access", () => {
  it("Free is refused and leaves nothing behind", async () => {
    const free = await newUser(db);
    expect(await claim(false, free)).toMatchObject({ status: "plan_required" });
    expect((await db.query("select 1 from public.weekly_summaries where user_id = $1", [free])).rows).toHaveLength(0);
  });

  it("a summary already written stays readable after a downgrade, but no new one is", async () => {
    await finish((await claim()).claim, READY);
    await db.query("update public.entitlement_grants set revoked_at = now() where user_id = $1", [user]);
    expect(await claim()).toMatchObject({ status: "ready", reading: READY.reading });
    await db.query("update public.weekly_summaries set week_start = week_start - 7 where user_id = $1", [user]);
    expect((await claim()).status).toBe("plan_required");
    const { rows } = await as(db, { user }, (tx) => tx.query("select reading from public.weekly_summaries"));
    expect(rows).toEqual([{ reading: READY.reading }]);
  });

  it("people read only their own, cannot write, and never see the claim", async () => {
    const { claim: id } = await claim();
    const other = await newUser(db);
    expect((await as(db, { user: other }, (tx) => tx.query("select week_start from public.weekly_summaries"))).rows).toHaveLength(0);
    expect(await finish(id, READY, other)).toBe(false);
    for (const sql of ["select claim from public.weekly_summaries", "update public.weekly_summaries set status = 'empty'", "delete from public.weekly_summaries"]) {
      expect(await errorCode(() => as(db, { user }, (tx) => tx.query(sql))), sql).toBe("42501");
    }
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.claim_weekly_summary(false)")))).toBe("42501");
  });
});

it("the trial's use counts the summaries written during it", async () => {
  const person = await newUser(db);
  await as(db, { user: person }, (tx) => tx.query("select public.start_trial()"));
  await finish((await claim(false, person)).claim, READY, person);
  const { rows } = await as(db, { user: person }, (tx) => tx.query<{ r: { trial: unknown } }>("select public.my_entitlement() as r"));
  expect(rows[0]!.r.trial).toMatchObject({ coach_questions: 0, weekly_summaries: 1 });
});
