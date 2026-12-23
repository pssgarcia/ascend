import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser } from "./db";

// The life of a subscription (0022, #62): late payments, cancelling, refunds, the annual bonus and the founder price.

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
  as(db, "billing", async (tx) => (await tx.query<{ r: string }>("select public.reconcile_subscription('web_mock', $1::jsonb) as r", [JSON.stringify(state)])).rows[0]!.r);
const monthly = (over: Record<string, unknown> = {}) =>
  store({
    customer_id: `cus_${user}`, subscription_id: `sub_${user}`, kind: "recurring", plan: "pro", interval: "month", price_cents: 1990, status: "active",
    current_period_start: days(-30), current_period_end: days(0), cancel_at_period_end: false, fetched_at: days(0), ...over,
  });
const annual = (over: Record<string, unknown> = {}) =>
  store({
    customer_id: `cus_${user}`, subscription_id: `pay_${user}`, kind: "one_time", plan: "pro", interval: "year", price_cents: 13990, status: "active",
    paid_at: days(0), fetched_at: days(0), ...over,
  });

const call = async (sql: string, params: unknown[] = []) => as(db, { user }, async (tx) => (await tx.query<{ r: Record<string, unknown> }>(`select ${sql} as r`, params)).rows[0]!.r);
const plan = () => call("public.my_entitlement()") as Promise<{ plan: string; status: string; current_period_end: string; founder: boolean; usage: { coach_bonus_left: number } }>;
const refusal = (fn: () => Promise<unknown>) => fn().then(() => null, (e: Error) => e.message);

describe("late payment", () => {
  it("keeps Pro for 7 days from the first failure, then stops", async () => {
    await monthly({ fetched_at: days(-9) });
    await monthly({ status: "past_due", fetched_at: days(-6) });
    await monthly({ status: "past_due", fetched_at: days(-1) });
    const late = await plan();
    expect(late).toMatchObject({ plan: "pro", status: "past_due" });
    expect(Math.abs(Date.parse(late.current_period_end) - Date.parse(days(1)))).toBeLessThan(60_000);

    await db.query("update public.subscriptions set past_due_since = $2 where user_id = $1", [user, days(-7.01)]);
    expect((await plan()).plan).toBe("free");
  });

  it("starts the 7 days again only after a payment", async () => {
    await monthly({ fetched_at: days(-60) });
    await monthly({ status: "past_due", fetched_at: days(-40) });
    expect((await plan()).plan).toBe("free");
    await monthly({ fetched_at: days(-35) });
    await monthly({ status: "past_due", fetched_at: days(-2) });
    expect((await plan()).plan).toBe("pro");
  });

  it("gives nothing when the first charge is refused", async () => {
    await monthly({ status: "pending", current_period_start: null, current_period_end: null, fetched_at: days(-1) });
    await monthly({ status: "past_due", current_period_start: null, current_period_end: null });
    expect((await plan()).plan).toBe("free");
  });
});

describe("cancelling", () => {
  it("points to the renewing subscription, which keeps Pro until the paid period ends", async () => {
    await monthly({ current_period_end: days(10) });
    expect(await call("public.begin_cancel(false)")).toEqual({ provider: "web_mock", subscription_id: `sub_${user}` });
    await monthly({ cancel_at_period_end: true, current_period_end: days(10), fetched_at: days(1) });
    expect((await plan()).plan).toBe("pro");
    expect(await refusal(() => call("public.begin_cancel(false)"))).toBe("nothing_to_cancel");
    await monthly({ cancel_at_period_end: true, current_period_end: days(-1), fetched_at: days(2) });
    expect((await plan()).plan).toBe("free");
  });

  it("keeps the paid period when the gateway cancels at once and forgets it", async () => {
    await monthly({ current_period_end: days(10) });
    await monthly({ status: "canceled", current_period_start: null, current_period_end: null, fetched_at: days(1) });
    expect(await plan()).toMatchObject({ plan: "pro", status: "canceled" });
  });

  it("has no renewal to cancel on the annual, and none of anyone else's", async () => {
    await annual();
    expect(await refusal(() => call("public.begin_cancel(false)"))).toBe("nothing_to_cancel");
    user = await newUser(db);
    expect(await refusal(() => call("public.begin_cancel(true)"))).toBe("not_refundable");
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.begin_cancel(true)")))).toBe("42501");
  });
});

describe("refund", () => {
  it("is open for 7 days from the first payment, not from each renewal", async () => {
    await annual({ paid_at: days(-6.9) });
    expect(await call("public.begin_cancel(true)")).toMatchObject({ subscription_id: `pay_${user}` });
    await db.query("update public.subscriptions set paid_at = $2 where user_id = $1", [user, days(-7.01)]);
    expect(await refusal(() => call("public.begin_cancel(true)"))).toBe("not_refundable");

    await monthly({ current_period_start: days(-31), fetched_at: days(-31) });
    await monthly({ current_period_start: days(-1), current_period_end: days(29) });
    expect(await refusal(() => call("public.begin_cancel(true)"))).toBe("not_refundable");
  });

  it("ends access and removes the bonus, and deletes nothing of the person's", async () => {
    await annual();
    await as(db, { user }, async (tx) => {
      for (let i = 0; i < 7; i++) await tx.query("insert into public.routines (id, data, deleted, updated_at) values ($1, '{}', false, 1)", [`r${i}`]);
    });
    expect((await plan()).usage.coach_bonus_left).toBe(100);
    await annual({ status: "refunded", fetched_at: days(1) });
    expect(await plan()).toMatchObject({ plan: "free", usage: { coach_bonus_left: 0, routines: 7 } });
    expect(await errorCode(() => as(db, { user }, (tx) => tx.query("insert into public.routines (id, data, deleted, updated_at) values ('r8', '{}', false, 1)")))).toBe("23514");
  });
});

describe("annual bonus", () => {
  it("comes once per annual purchase, and never with the monthly", async () => {
    await monthly({ current_period_end: days(5) });
    expect((await plan()).usage.coach_bonus_left).toBe(0);
    user = await newUser(db);
    await db.query("insert into public.billing_customers (user_id, provider, provider_customer_id) values ($1, 'web_mock', $2)", [user, `cus_${user}`]);
    await annual({ status: "pending", paid_at: null, fetched_at: days(-1) });
    expect((await plan()).usage.coach_bonus_left).toBe(0);
    await annual();
    await db.query("update public.coach_bonus_credits set used = 30 where user_id = $1", [user]);
    await annual({ fetched_at: days(1) });
    expect((await plan()).usage.coach_bonus_left).toBe(70);
    await annual({ subscription_id: `pay2_${user}` });
    expect((await plan()).usage.coach_bonus_left).toBe(170);
  });
});

describe("founder", () => {
  const raisePrice = () => db.query("update public.plans set prices = '{\"month\": 1990, \"year\": 17990}' where code = 'pro'");
  const price = async () => (await call("public.begin_checkout('year')")).price_cents;

  it("is an annual paid before the published end of the founder period", async () => {
    await annual();
    expect((await plan()).founder, "no founder period").toBe(false);
    user = await newUser(db);
    await db.query("insert into public.billing_customers (user_id, provider, provider_customer_id) values ($1, 'web_mock', $2)", [user, `cus_${user}`]);
    await db.query("update public.plans set founder_until = $1 where code = 'pro'", [days(-1)]);
    await annual({ paid_at: days(-2) });
    expect((await plan()).founder).toBe(true);
    await annual({ subscription_id: `late_${user}`, paid_at: days(0), status: "refunded" });
    expect((await plan()).founder).toBe(true);
  });

  it("keeps the price and the badge when the next year is bought in time", async () => {
    await db.query("update public.plans set founder_until = $1 where code = 'pro'", [days(-300)]);
    await annual({ paid_at: days(-350), fetched_at: days(-350) });
    await raisePrice();
    expect(await price()).toBe(13990);
    await annual({ subscription_id: `pay2_${user}` });
    const { rows } = await db.query<{ founder: boolean }>("select founder from public.subscriptions where user_id = $1", [user]);
    expect(rows.map((r) => r.founder)).toEqual([true, true]);
  });

  it("loses both once the year ends without buying the next", async () => {
    await db.query("update public.plans set founder_until = $1 where code = 'pro'", [days(-300)]);
    await annual({ paid_at: days(-400), fetched_at: days(-400) });
    await raisePrice();
    expect(await price()).toBe(17990);
    await annual({ subscription_id: `pay2_${user}`, price_cents: 17990 });
    expect((await plan()).founder).toBe(false);
  });
});
