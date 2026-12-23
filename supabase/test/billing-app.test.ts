import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser } from "./db";

// What `my_entitlement()` tells the plan screens (0023, #63): offers, refund window, late or pending payment, trial use.

const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

let db: PGlite;
let user: string;

beforeAll(async () => {
  db = await migratedDb();
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
}, 60_000);

beforeEach(async () => {
  user = await newUser(db);
  await db.query("insert into public.billing_customers (user_id, provider, provider_customer_id) values ($1, 'web_mock', $2)", [user, `cus_${user}`]);
  await db.query("update public.plans set founder_until = null, prices = '{\"month\": 1990, \"year\": 13990}' where code = 'pro'");
});

const store = (state: Record<string, unknown>) =>
  as(db, "billing", (tx) => tx.query("select public.reconcile_subscription('web_mock', $1::jsonb)", [JSON.stringify({ customer_id: `cus_${user}`, plan: "pro", fetched_at: days(0), ...state })]));
const monthly = (over: Record<string, unknown> = {}) =>
  store({ subscription_id: `sub_${user}`, kind: "recurring", interval: "month", price_cents: 1990, status: "active", current_period_start: days(-1), current_period_end: days(29), cancel_at_period_end: false, ...over });
const annual = (over: Record<string, unknown> = {}) =>
  store({ subscription_id: `pay_${user}`, kind: "one_time", interval: "year", price_cents: 13990, status: "active", paid_at: days(0), ...over });

interface Plan {
  trial_used: boolean;
  trial: { ends_at: string; coach_questions: number } | null;
  billing: { offers: { month: number | null; year: number | null }; founder_until: string | null; refundable_until: string | null; renews: boolean; overdue: boolean; pending: boolean };
}
const rpc = (sql: string) => as(db, { user }, async (tx) => (await tx.query<{ r: unknown }>(`select ${sql} as r`)).rows[0]!.r);
const plan = () => rpc("public.my_entitlement()") as Promise<Plan>;
/** What the checkout would really charge: the offers must never say otherwise. */
const charged = (interval: string) => rpc(`public.begin_checkout('${interval}')`).then((r) => (r as { price_cents: number }).price_cents, () => null);
const offersMatchCheckout = async () => {
  const { offers } = (await plan()).billing;
  expect(offers).toEqual({ month: await charged("month"), year: await charged("year") });
  return offers;
};

describe("billing", () => {
  it("offers both prices to someone who never bought", async () => {
    expect((await plan()).billing).toEqual({ offers: { month: 1990, year: 13990 }, founder_until: null, refundable_until: null, renews: false, overdue: false, pending: false });
    await offersMatchCheckout();
  });

  it("offers nothing while the monthly renews, and lets it be refunded and cancelled", async () => {
    await monthly();
    const { billing } = await plan();
    expect(billing).toMatchObject({ offers: { month: null, year: null }, renews: true, overdue: false });
    expect(Date.parse(billing.refundable_until!)).toBeGreaterThan(Date.now());
    await offersMatchCheckout();
  });

  it("says a renewal is unpaid even after the 7 days, when the plan is Free again", async () => {
    await monthly({ fetched_at: days(-20) });
    await monthly({ status: "past_due", fetched_at: days(-10) });
    expect(await plan()).toMatchObject({ plan: "free", billing: { renews: true, overdue: true, offers: { month: null, year: null } } });
  });

  it("offers the next year in the last 30 days, at the founder price", async () => {
    await db.query("update public.plans set founder_until = $1 where code = 'pro'", [days(1)]);
    expect((await plan()).billing.founder_until).not.toBeNull();
    await annual();
    expect(await offersMatchCheckout()).toEqual({ month: null, year: null });
    await db.query("update public.subscriptions set current_period_end = $2, paid_at = $3 where user_id = $1", [user, days(20), days(-345)]);
    await db.query("update public.plans set founder_until = $1, prices = '{\"month\": 1990, \"year\": 17990}' where code = 'pro'", [days(-1)]);
    expect(await offersMatchCheckout()).toEqual({ month: null, year: 13990 });
    expect((await plan()).billing).toMatchObject({ founder_until: null, refundable_until: null });
  });

  it("says a payment is being confirmed, for a day", async () => {
    await annual({ status: "pending", paid_at: null });
    expect((await plan()).billing).toMatchObject({ pending: true, offers: { month: 1990, year: 13990 } });
    await db.query("update public.subscriptions set created_at = $2 where user_id = $1", [user, days(-1.1)]);
    expect((await plan()).billing.pending).toBe(false);
  });

  it("keeps the offer function internal", async () => {
    expect(await errorCode(() => as(db, { user }, (tx) => tx.query("select public.billing_offer($1, 'year')", [user])))).toBe("42501");
  });
});

describe("trial", () => {
  it("counts the questions asked during the trial only", async () => {
    expect(await plan()).toMatchObject({ trial_used: false, trial: null });
    await rpc("public.start_trial()");
    await db.query("update public.entitlement_grants set created_at = $2, expires_at = $3 where user_id = $1", [user, days(-10), days(-3)]);
    for (const [ago, calls] of [[12, 9], [8, 4], [5, 2], [1, 7]]) {
      await db.query("insert into public.coach_usage (user_id, day, calls) values ($1, ((now() - make_interval(days => $2)) at time zone 'America/Sao_Paulo')::date, $3)", [user, ago, calls]);
    }
    expect(await plan()).toMatchObject({ plan: "free", trial_used: true, trial: { coach_questions: 6 } });
  });
});
