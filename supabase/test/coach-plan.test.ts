import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser } from "./db";

// The coach by plan (0017; docs/specs/pro.md 2.1, D114, D116, D120): access needs the `pro` flag AND a plan with the coach;
// limits come from `plans.limits`; the annual bonus is used only after the normal quota and refunded on failure. The same
// rules hold for the synchronous coach (consume_coach_quota / finish_coach_call) and the background mailbox (coach_gen_*).

interface Quota {
  status: string;
  ticket: string | null;
  left: number;
  left_today: number;
  left_30d: number;
  bonus_left: number;
  renews_at: string;
}

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
  // Pro launched for everyone in these tests; the flag itself is tested below.
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
}, 60_000);

const ask = (user: string, limit: number | null = null) =>
  as(db, { user }, async (tx) => (await tx.query<{ q: Quota }>("select public.consume_coach_quota($1) as q", [limit])).rows[0]!.q);
const finish = (user: string, ticket: string, status: string) =>
  as(db, { user }, (tx) => tx.query("select public.finish_coach_call($1::uuid, $2::jsonb)", [ticket, JSON.stringify({ status, provider: "p", model: "m" })]));
const grant = (user: string, reason = "tester") => db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', $2)", [user, reason]);
async function proUser() {
  const user = await newUser(db);
  await grant(user);
  return user;
}
/** Questions already asked on earlier days of the last 30 (none today). */
async function usedEarlier(user: string, perDay: number[]) {
  for (const [i, calls] of perDay.entries()) {
    await db.query("insert into public.coach_usage (user_id, day, calls) values ($1, (now() at time zone 'America/Sao_Paulo')::date - $2::int, $3)", [user, i + 1, calls]);
  }
}
async function bonus(user: string, granted: number, opts: { used?: number; expiresIn?: string } = {}) {
  const sub = await db.query<{ id: string }>(
    `insert into public.subscriptions (user_id, provider, provider_subscription_id, plan_code, interval, price_cents, status, current_period_start, current_period_end)
     values ($1, 'web_test', gen_random_uuid()::text, 'pro', 'year', 13990, 'active', now(), now() + interval '1 year') returning id`,
    [user],
  );
  const row = await db.query<{ id: string }>(
    `insert into public.coach_bonus_credits (user_id, subscription_id, period_start, granted, used, expires_at)
     values ($1, $2, now(), $3, $4, now() + $5::interval) returning id`,
    [user, sub.rows[0]!.id, granted, opts.used ?? 0, opts.expiresIn ?? "300 days"],
  );
  return row.rows[0]!.id;
}
const bonusUsed = async (id: string) => (await db.query<{ used: number }>("select used from public.coach_bonus_credits where id = $1", [id])).rows[0]!.used;
const usedToday = async (user: string) =>
  (await db.query<{ n: number }>("select coalesce(sum(calls), 0)::int as n from public.coach_usage where user_id = $1 and day = (now() at time zone 'America/Sao_Paulo')::date", [user])).rows[0]!.n;
async function askN(user: string, n: number, limit: number | null = null) {
  const out: Quota[] = [];
  for (let i = 0; i < n; i++) out.push(await ask(user, limit));
  return out;
}

describe("access", () => {
  it("Free: plan_required, nothing counted", async () => {
    const user = await newUser(db);
    const q = await ask(user);
    expect(q).toMatchObject({ status: "plan_required", ticket: null, left: -1 });
    expect(await usedToday(user)).toBe(0);
  });

  it("flag off: plan_required even with a Pro grant; on for that person only: allowed", async () => {
    const user = await proUser();
    await db.query("update public.app_flags set enabled = false, user_ids = '{}' where key = 'pro'");
    try {
      expect((await ask(user)).status).toBe("plan_required");
      expect(await usedToday(user)).toBe(0);
      await db.query("update public.app_flags set user_ids = array[$1]::uuid[] where key = 'pro'", [user]);
      expect((await ask(user)).status).toBe("ok");
    } finally {
      await db.query("update public.app_flags set enabled = true where key = 'pro'");
    }
  });

  it("an expired or revoked grant is Free again", async () => {
    const user = await proUser();
    await db.query("update public.entitlement_grants set revoked_at = now() where user_id = $1", [user]);
    expect((await ask(user)).status).toBe("plan_required");
  });

  it("anonymous callers cannot reach it, and coach_reserve is internal", async () => {
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.consume_coach_quota(null)")))).toBe("42501");
    const user = await proUser();
    expect(await errorCode(() => as(db, { user }, (tx) => tx.query("select public.coach_reserve($1::uuid, null)", [user])))).toBe("42501");
  });
});

describe("limits from the plan", () => {
  it("Pro within quota: a ticket, what is left today and in 30 days, and the next midnight in Sao Paulo", async () => {
    const user = await proUser();
    const q = await ask(user);
    expect(q).toMatchObject({ status: "ok", left: 9, left_today: 9, left_30d: 149, bonus_left: 0 });
    expect(q.ticket).toEqual(expect.any(String));
    const { rows } = await db.query<{ ok: boolean }>(
      "select $1::timestamptz = (((now() at time zone 'America/Sao_Paulo')::date + 1)::timestamp at time zone 'America/Sao_Paulo') as ok",
      [q.renews_at],
    );
    expect(rows[0]!.ok).toBe(true);
  });

  it("10 a day: the eleventh is refused and not counted", async () => {
    const user = await proUser();
    const out = await askN(user, 11);
    expect(out.slice(0, 10).every((q) => q.status === "ok")).toBe(true);
    expect(out[9]!.left).toBe(0);
    expect(out[10]).toMatchObject({ status: "over_quota", ticket: null, left: -1, left_today: 0, left_30d: 140, bonus_left: 0 });
    expect(await usedToday(user)).toBe(10);
  });

  it("150 in 30 days: refused with today's quota still unused", async () => {
    const user = await proUser();
    await usedEarlier(user, Array.from({ length: 15 }, () => 10)); // 150 over the last 15 days
    expect(await ask(user)).toMatchObject({ status: "over_quota", left_today: 0, left_30d: 0 });
    const almost = await proUser();
    await usedEarlier(almost, Array.from({ length: 14 }, () => 10).concat([8])); // 148
    const out = await askN(almost, 3);
    expect(out.map((q) => q.status)).toEqual(["ok", "ok", "over_quota"]);
    expect(out[0]!).toMatchObject({ left: 1, left_30d: 1 });
  });

  describe("renews_at: when the next question by the plan becomes possible", () => {
    /** The Sao Paulo midnight `days` after today, as the database computes it. */
    const midnightIn = async (days: number) =>
      (await db.query<{ t: string }>("select (((now() at time zone 'America/Sao_Paulo')::date + $1::int)::timestamp at time zone 'America/Sao_Paulo') as t", [days])).rows[0]!.t;
    const same = async (a: string, b: string) => (await db.query<{ ok: boolean }>("select $1::timestamptz = $2::timestamptz as ok", [a, b])).rows[0]!.ok;

    it("only the day used up: the next midnight", async () => {
      const user = await proUser();
      await usedEarlier(user, [10, 10]);
      const out = await askN(user, 11);
      expect(await same(out[9]!.renews_at, await midnightIn(1))).toBe(true);
      expect(out[10]!.status).toBe("over_quota");
      expect(await same(out[10]!.renews_at, await midnightIn(1))).toBe(true);
    });

    it("the 30 days used up: the midnight the oldest usage leaves the window, not the next one", async () => {
      const user = await proUser();
      await usedEarlier(user, Array.from({ length: 15 }, () => 10)); // oldest: 15 days ago
      const q = await ask(user);
      expect(q.status).toBe("over_quota");
      expect(await same(q.renews_at, await midnightIn(15))).toBe(true);
      // Enough must leave: 1 question 21 days ago, 49 twenty days ago and 101 six days ago (151). The oldest leaves at +9
      // (150, still at the cap); the 49 leave at +10 (101).
      const late = await proUser();
      await usedEarlier(late, [0, 0, 0, 0, 0, 101, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 49, 1]);
      const r = await ask(late);
      expect(r.status).toBe("over_quota");
      expect(await same(r.renews_at, await midnightIn(10))).toBe(true);
    });

    it("the question that reaches the 30-day cap already says when the next one is possible", async () => {
      const user = await proUser();
      await usedEarlier(user, Array.from({ length: 14 }, () => 10).concat([8])); // 148, oldest (8) 15 days ago
      const out = await askN(user, 3);
      expect(out.map((q) => q.status)).toEqual(["ok", "ok", "over_quota"]);
      expect(await same(out[0]!.renews_at, await midnightIn(1))).toBe(true);
      expect(await same(out[1]!.renews_at, await midnightIn(15))).toBe(true);
      expect(await same(out[2]!.renews_at, await midnightIn(15))).toBe(true);
    });

    it("both used up (10 today, 150 in 30 days): the later of the two", async () => {
      const user = await proUser();
      await usedEarlier(user, Array.from({ length: 14 }, () => 10)); // 140 + 10 today = 150; oldest 14 days ago
      const out = await askN(user, 11);
      expect(out[10]!).toMatchObject({ status: "over_quota", left_today: 0, left_30d: 0 });
      // The oldest day (14 ago) leaves the window at +16 (a day leaves when it is 30 or more days back).
      expect(await same(out[10]!.renews_at, await midnightIn(16))).toBe(true);
    });
  });

  it("usage older than 30 days no longer counts", async () => {
    const user = await proUser();
    await db.query("insert into public.coach_usage (user_id, day, calls) values ($1, (now() at time zone 'America/Sao_Paulo')::date - 30, 150)", [user]);
    expect((await ask(user)).status).toBe("ok");
  });

  it("a week at the full daily quota: 10 every day, 70 used, nothing more", async () => {
    const user = await proUser();
    await usedEarlier(user, [10, 10, 10, 10, 10, 10]);
    const out = await askN(user, 11);
    expect(out.filter((q) => q.status === "ok")).toHaveLength(10);
    expect(out[9]).toMatchObject({ left: 0, left_30d: 80 });
  });

  it("p_limit (COACH_DAILY_LIMIT) can lower the daily limit but never raise it", async () => {
    const low = await proUser();
    expect((await askN(low, 3, 2)).map((q) => q.status)).toEqual(["ok", "ok", "over_quota"]);
    const high = await proUser();
    const out = await askN(high, 11, 1_000_000);
    expect(out.filter((q) => q.status === "ok")).toHaveLength(10);
    expect(out[0]!.left).toBe(9);
  });

  it("N questions with k left: exactly k pass", async () => {
    const user = await proUser();
    await askN(user, 7);
    const out = await askN(user, 6);
    expect(out.filter((q) => q.status === "ok")).toHaveLength(3);
    expect(await usedToday(user)).toBe(10);
  });

  it("a failed answer gives the question back, at most the daily limit of refunds a day (0007)", async () => {
    const user = await proUser();
    const first = await ask(user);
    await finish(user, first.ticket!, "timeout");
    expect(await usedToday(user)).toBe(0);
    for (let i = 0; i < 12; i++) {
      const q = await ask(user);
      if (q.ticket) await finish(user, q.ticket, "timeout");
    }
    const { rows } = await db.query<{ calls: number; refunds: number }>("select calls, refunds from public.coach_usage where user_id = $1", [user]);
    expect(rows[0]!.refunds).toBe(10);
    expect(rows[0]!.calls).toBe(3);
  });
});

describe("annual bonus (D116)", () => {
  it("is used only after the daily quota runs out, soonest to expire first, and not counted in the day", async () => {
    const user = await proUser();
    const later = await bonus(user, 5, { expiresIn: "300 days" });
    const sooner = await bonus(user, 2, { expiresIn: "10 days" });
    const out = await askN(user, 10);
    expect(out[0]!.bonus_left).toBe(7);
    expect(await bonusUsed(sooner)).toBe(0);
    const b1 = await ask(user);
    expect(b1).toMatchObject({ status: "ok", left: 0, left_today: 0, bonus_left: 6 });
    expect(b1.ticket).toEqual(expect.any(String));
    expect(await bonusUsed(sooner)).toBe(1);
    await askN(user, 2);
    expect(await bonusUsed(sooner)).toBe(2);
    expect(await bonusUsed(later)).toBe(1);
    expect(await usedToday(user)).toBe(10);
  });

  it("is used when the 30-day cap runs out", async () => {
    const user = await proUser();
    await usedEarlier(user, Array.from({ length: 15 }, () => 10));
    const id = await bonus(user, 3);
    expect(await ask(user)).toMatchObject({ status: "ok", left_30d: 0, bonus_left: 2 });
    expect(await bonusUsed(id)).toBe(1);
  });

  it("a failed answer that used the bonus gives it back to the bonus, not to the day", async () => {
    const user = await proUser();
    const id = await bonus(user, 3);
    await askN(user, 10);
    const q = await ask(user);
    expect(await bonusUsed(id)).toBe(1);
    await finish(user, q.ticket!, "provider_unavailable");
    expect(await bonusUsed(id)).toBe(0);
    expect(await usedToday(user)).toBe(10);
    const { rows } = await db.query<{ refunds: number }>("select refunds from public.coach_usage where user_id = $1", [user]);
    expect(rows[0]!.refunds).toBe(0);
    // A successful answer keeps it used; a ticket closes once.
    const ok = await ask(user);
    await finish(user, ok.ticket!, "ok");
    await finish(user, ok.ticket!, "timeout");
    expect(await bonusUsed(id)).toBe(1);
  });

  it("an expired or used-up bonus is not used: 429 with nothing counted", async () => {
    const user = await proUser();
    const expired = await bonus(user, 5, { expiresIn: "-1 day" });
    const spent = await bonus(user, 2, { used: 2 });
    await askN(user, 10);
    expect(await ask(user)).toMatchObject({ status: "over_quota", bonus_left: 0 });
    expect(await bonusUsed(expired)).toBe(0);
    expect(await bonusUsed(spent)).toBe(2);
  });

  it("is not available to Free (the plan check comes first)", async () => {
    const user = await newUser(db);
    const id = await bonus(user, 5);
    // The subscription above is Pro: revoke it to make the person Free with a bonus row left over.
    await db.query("update public.subscriptions set status = 'expired' where user_id = $1", [user]);
    expect((await ask(user)).status).toBe("plan_required");
    expect(await bonusUsed(id)).toBe(0);
  });
});

describe("the background mailbox obeys the same rules", () => {
  const uuid = () => crypto.randomUUID();
  const accept = (user: string, limit: number | null = 30) =>
    as(db, "service", async (tx) =>
      (
        await tx.query<{ r: { outcome: string; quota?: Partial<Quota>; generation?: { generationId: string } } }>(
          "select public.coach_gen_accept($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6::uuid,$7::uuid,$8::uuid,'m','v','s',now() + interval '65 seconds',$9) as r",
          [user, uuid(), uuid(), "1".padStart(64, "0"), uuid(), uuid(), uuid(), uuid(), limit],
        )
      ).rows[0]!.r,
    );

  it("Free and flag-off accounts get plan_required, with nothing stored", async () => {
    const free = await newUser(db);
    expect((await accept(free)).outcome).toBe("plan_required");
    const pro = await proUser();
    await db.query("update public.app_flags set enabled = false, user_ids = '{}' where key = 'pro'");
    try {
      expect((await accept(pro)).outcome).toBe("plan_required");
    } finally {
      await db.query("update public.app_flags set enabled = true where key = 'pro'");
    }
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.coach_generation_requests where user_id in ($1, $2)", [free, pro]);
    expect(rows[0]!.n).toBe(0);
  });

  it("Pro: the plan's 10 a day (a larger p_limit does not raise it), then the bonus, then over_quota with the renewal time", async () => {
    const user = await proUser();
    const id = await bonus(user, 1);
    const out = [];
    for (let i = 0; i < 12; i++) out.push(await accept(user, 1000));
    expect(out.slice(0, 11).every((o) => o.outcome === "created")).toBe(true);
    expect(out[0]!.quota).toMatchObject({ left: 9, left_30d: 149, bonus_left: 1 });
    expect(out[10]!.quota).toMatchObject({ left: 0, bonus_left: 0 });
    expect(out[11]!.outcome).toBe("over_quota");
    expect(out[11]!.quota).toMatchObject({ left: 0, bonus_left: 0, renews_at: expect.any(String) });
    expect(await bonusUsed(id)).toBe(1);
  });

  it("a failed mailbox answer that used the bonus gives it back to the bonus", async () => {
    const user = await proUser();
    const id = await bonus(user, 2);
    for (let i = 0; i < 10; i++) await accept(user);
    const g = await accept(user);
    expect(await bonusUsed(id)).toBe(1);
    const token = uuid();
    await as(db, "service", (tx) => tx.query("select public.coach_gen_claim($1::uuid, $2::uuid, $3::uuid)", [g.generation!.generationId, user, token]));
    await as(db, "service", (tx) =>
      tx.query("select public.coach_gen_finish($1::uuid, $2::uuid, $3::uuid, null, 'timeout', 'm', '{}'::jsonb)", [g.generation!.generationId, user, token]),
    );
    expect(await bonusUsed(id)).toBe(0);
    expect(await usedToday(user)).toBe(10);
  });

  it("each person reads their own mailbox rows (no hard-coded owner), never someone else's", async () => {
    const user = await proUser();
    const other = await proUser();
    await accept(user);
    const own = await as(db, { user }, (tx) => tx.query("select id from public.coach_generations"));
    expect(own.rows).toHaveLength(1);
    const theirs = await as(db, { user: other }, (tx) => tx.query("select id from public.coach_generations where user_id = $1", [user]));
    expect(theirs.rows).toHaveLength(0);
  });
});
