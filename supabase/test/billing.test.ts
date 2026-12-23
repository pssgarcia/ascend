import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser } from "./db";

// Billing schema (0015, D107/D111/D114-D116): the plan catalog, subscriptions, grants and the bonus credits that
// decide a person's effective plan. Only functions and the server write them; people read at most their own rows and
// learn their plan through my_entitlement().

const RLS_VIOLATION = "42501";
const UNIQUE_VIOLATION = "23505";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
  // Pro launched for everyone in these tests; the flag itself is tested in routine-limit.test.ts.
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
}, 60_000);

type Entitlement = {
  plan: string;
  status: string;
  source: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  interval: string | null;
  founder: boolean;
  trial_used: boolean;
  features: Record<string, boolean>;
  limits: { routines: number | null; daily_coach: number; rolling_30d_coach: number; weekly_summary_retries: number };
  usage: { coach_left_today: number; coach_left_30d: number; coach_bonus_left: number; routines: number };
};

const mine = (user: string) =>
  as(db, { user }, async (tx) => (await tx.query<{ e: Entitlement }>("select public.my_entitlement() as e")).rows[0]!.e);

const startTrial = (user: string) =>
  as(db, { user }, async (tx) => (await tx.query<{ e: Entitlement }>("select public.start_trial() as e")).rows[0]!.e);

/** Inserts a subscription as the server would (superuser) and returns its id. */
async function subscribe(user: string, fields: Partial<Record<string, unknown>> = {}): Promise<string> {
  const row = {
    provider: "web_mock",
    provider_subscription_id: crypto.randomUUID(),
    plan_code: "pro",
    interval: "month",
    price_cents: 1990,
    founder: false,
    status: "active",
    current_period_start: new Date(Date.now() - 86_400_000).toISOString(),
    current_period_end: new Date(Date.now() + 29 * 86_400_000).toISOString(),
    cancel_at_period_end: false,
    ...fields,
  };
  const cols = Object.keys(row);
  const { rows } = await db.query<{ id: string }>(
    `insert into public.subscriptions (user_id, ${cols.join(", ")}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")}) returning id`,
    [user, ...Object.values(row)],
  );
  return rows[0]!.id;
}

const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

describe("plan catalog", () => {
  it("has Free and Pro with the agreed limits and prices", async () => {
    const { rows } = await db.query<{ code: string; limits: Record<string, number | null>; prices: Record<string, number> }>(
      "select code, limits, prices from public.plans order by code",
    );
    expect(rows.map((r) => r.code)).toEqual(["free", "pro"]);
    const [free, pro] = rows;
    expect(free!.limits).toMatchObject({ routines: 5, daily_coach: 0, rolling_30d_coach: 0 });
    expect(pro!.limits).toMatchObject({ routines: null, daily_coach: 10, rolling_30d_coach: 150, weekly_summary_retries: 1, annual_bonus_coach: 100 });
    expect(pro!.prices).toEqual({ month: 1990, year: 13990 });
  });
});

describe("my_entitlement", () => {
  it("needs a signed-in person", async () => {
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.my_entitlement()")))).toBe(RLS_VIOLATION);
  });

  it("is Free with nothing bought or granted", async () => {
    const user = await newUser(db);
    const e = await mine(user);
    expect(e).toMatchObject({ plan: "free", status: "none", source: null, trial_used: false });
    expect(e.features).toEqual({ coach: false, unlimited_routines: false, weekly_summary: false, full_post_workout_summary: false });
    expect(e.limits.routines).toBe(5);
    expect(e.usage).toEqual({ coach_left_today: 0, coach_left_30d: 0, coach_bonus_left: 0, routines: 0 });
  });

  it("is Pro with an active subscription, with its interval and founder flag", async () => {
    const user = await newUser(db);
    await subscribe(user, { interval: "year", price_cents: 13990, founder: true });
    const e = await mine(user);
    expect(e).toMatchObject({ plan: "pro", status: "active", source: "web_mock", interval: "year", founder: true });
    expect(e.features.coach).toBe(true);
    expect(e.limits).toMatchObject({ routines: null, daily_coach: 10, rolling_30d_coach: 150 });
  });

  it("keeps Pro after cancelling until the paid period ends", async () => {
    const user = await newUser(db);
    await subscribe(user, { status: "canceled", cancel_at_period_end: true, current_period_end: days(3) });
    expect(await mine(user)).toMatchObject({ plan: "pro", status: "canceled", cancel_at_period_end: true });

    const ended = await newUser(db);
    await subscribe(ended, { status: "canceled", cancel_at_period_end: true, current_period_end: days(-1) });
    expect((await mine(ended)).plan).toBe("free");
  });

  it("gives no access while pending, past due, expired or refunded", async () => {
    for (const status of ["pending", "past_due", "expired", "refunded"]) {
      const user = await newUser(db);
      await subscribe(user, { status });
      expect((await mine(user)).plan, status).toBe("free");
    }
  });

  it("is Pro with a valid grant, and Free once it expires or is revoked", async () => {
    const owner = await newUser(db);
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'owner')", [owner]);
    expect(await mine(owner)).toMatchObject({ plan: "pro", status: "granted", source: "owner", current_period_end: null });

    const expired = await newUser(db);
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason, expires_at) values ($1, 'pro', 'comp', $2)", [expired, days(-1)]);
    expect((await mine(expired)).plan).toBe("free");

    const revoked = await newUser(db);
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason, revoked_at) values ($1, 'pro', 'tester', now())", [revoked]);
    expect((await mine(revoked)).plan).toBe("free");
  });

  it("prefers a subscription over a grant as the source", async () => {
    const user = await newUser(db);
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [user]);
    await subscribe(user);
    expect((await mine(user)).source).toBe("web_mock");
  });

  it("reports coach usage of today and of the last 30 days, the bonus left and the routines kept", async () => {
    const user = await newUser(db);
    const sub = await subscribe(user, { interval: "year", price_cents: 13990 });
    await db.query(
      `insert into public.coach_usage (user_id, day, calls) values
         ($1, (now() at time zone 'America/Sao_Paulo')::date, 3),
         ($1, (now() at time zone 'America/Sao_Paulo')::date - 10, 40),
         ($1, (now() at time zone 'America/Sao_Paulo')::date - 30, 99)`,
      [user],
    );
    await db.query(
      `insert into public.coach_bonus_credits (user_id, subscription_id, period_start, granted, used, expires_at) values
         ($1, $2, now() - interval '1 day', 100, 12, $3),
         ($1, $2, now() - interval '400 days', 100, 0, $4)`,
      [user, sub, days(364), days(-35)],
    );
    await as(db, { user }, async (tx) => {
      for (const id of ["a", "b", "c"]) {
        await tx.query("insert into public.routines (id, data, deleted, updated_at) values ($1, '{}', $2, 1)", [id, id === "c"]);
      }
    });
    expect((await mine(user)).usage).toEqual({ coach_left_today: 7, coach_left_30d: 107, coach_bonus_left: 88, routines: 2 });
  });
});

describe("start_trial", () => {
  it("gives seven days of Pro once per account", async () => {
    const user = await newUser(db);
    const e = await startTrial(user);
    expect(e).toMatchObject({ plan: "pro", status: "trialing", source: "trial", trial_used: true });
    const end = new Date(e.current_period_end!).getTime();
    expect(Math.abs(end - (Date.now() + 7 * 86_400_000))).toBeLessThan(60_000);

    const again = await errorCode(() => startTrial(user));
    expect(again).toBe("P0001");
  });

  it("cannot be taken again after it ends", async () => {
    const user = await newUser(db);
    await startTrial(user);
    await db.query("update public.entitlement_grants set expires_at = now() - interval '1 second' where user_id = $1", [user]);
    expect(await mine(user)).toMatchObject({ plan: "free", trial_used: true });
    expect(await errorCode(() => startTrial(user))).toBe("P0001");
  });

  it("is refused to someone who already has Pro", async () => {
    const user = await newUser(db);
    await subscribe(user);
    expect(await errorCode(() => startTrial(user))).toBe("P0001");
    expect((await mine(user)).trial_used).toBe(false);
  });

  it("allows one trial grant per person even if two land at once", async () => {
    const user = await newUser(db);
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason, expires_at) values ($1, 'pro', 'trial', $2)", [user, days(7)]);
    const second = await errorCode(() =>
      db.query("insert into public.entitlement_grants (user_id, plan_code, reason, expires_at) values ($1, 'pro', 'trial', $2)", [user, days(7)]),
    );
    expect(second).toBe(UNIQUE_VIOLATION);
  });

  it("needs a signed-in person", async () => {
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.start_trial()")))).toBe(RLS_VIOLATION);
  });
});

describe("billing tables", () => {
  it("cannot be written by the app", async () => {
    const user = await newUser(db);
    const writes = [
      "insert into public.entitlement_grants (user_id, plan_code, reason) values (auth.uid(), 'pro', 'owner')",
      `insert into public.subscriptions (user_id, provider, provider_subscription_id, plan_code, interval, price_cents, status)
         values (auth.uid(), 'web_mock', 'x', 'pro', 'year', 1, 'active')`,
      "insert into public.billing_customers (user_id, provider, provider_customer_id) values (auth.uid(), 'web_mock', 'c')",
      "insert into public.billing_events (provider, provider_event_id, event_type) values ('web_mock', 'e', 'x')",
      `insert into public.coach_bonus_credits (user_id, subscription_id, period_start, granted, expires_at)
         values (auth.uid(), gen_random_uuid(), now(), 1000, now() + interval '1 year')`,
    ];
    for (const sql of writes) {
      const code = await errorCode(() => as(db, { user }, (tx) => tx.query(sql)));
      expect(code, sql).toBe(RLS_VIOLATION);
    }
    await subscribe(user);
    const changed = await as(db, { user }, (tx) => tx.query("update public.subscriptions set status = 'active', current_period_end = now() + interval '10 years'"));
    expect(changed.affectedRows).toBe(0);
    const limits = await as(db, { user }, (tx) => tx.query("update public.plans set limits = '{}'"));
    expect(limits.affectedRows).toBe(0);
  });

  it("show each person only their own subscriptions, grants and bonus", async () => {
    const user = await newUser(db);
    const other = await newUser(db);
    const sub = await subscribe(other);
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'comp')", [other]);
    await db.query(
      "insert into public.coach_bonus_credits (user_id, subscription_id, period_start, granted, expires_at) values ($1, $2, now(), 100, $3)",
      [other, sub, days(300)],
    );
    for (const table of ["subscriptions", "entitlement_grants", "coach_bonus_credits"]) {
      const { rows } = await as(db, { user }, (tx) => tx.query(`select * from public.${table} where user_id = $1`, [other]));
      expect(rows, table).toHaveLength(0);
    }
    const own = await as(db, { user: other }, (tx) => tx.query("select * from public.subscriptions"));
    expect(own.rows).toHaveLength(1);
  });

  it("keeps the customer and event logs away from the app", async () => {
    const user = await newUser(db);
    await db.query("insert into public.billing_customers (user_id, provider, provider_customer_id) values ($1, 'web_mock', 'cus_1')", [user]);
    for (const table of ["billing_customers", "billing_events"]) {
      const { rows } = await as(db, { user }, (tx) => tx.query(`select * from public.${table}`));
      expect(rows, table).toHaveLength(0);
    }
  });

  it("records each gateway event once", async () => {
    await db.query("insert into public.billing_events (provider, provider_event_id, event_type) values ('web_mock', 'evt_1', 'paid')");
    const dup = await errorCode(() =>
      db.query("insert into public.billing_events (provider, provider_event_id, event_type) values ('web_mock', 'evt_1', 'paid')"),
    );
    expect(dup).toBe(UNIQUE_VIOLATION);
  });

  it("keeps effective_entitlement internal: the app asks through my_entitlement", async () => {
    const user = await newUser(db);
    const code = await errorCode(() => as(db, { user }, (tx) => tx.query("select * from public.effective_entitlement($1)", [user])));
    expect(code).toBe(RLS_VIOLATION);
  });
});
