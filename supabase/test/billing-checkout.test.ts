import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser, type Caller } from "./db";

// Checkout and gateway state (0020, #60, D134): who may buy and at what price, and what a gateway event does.

const FORBIDDEN = "42501";
const DAY = 86_400_000;
const days = (n: number) => new Date(Date.now() + n * DAY).toISOString();

let db: PGlite;
let user: string;
let customer: string;

beforeAll(async () => {
  db = await migratedDb();
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
}, 60_000);

beforeEach(async () => {
  user = await newUser(db);
  customer = `cus_${user}`;
  await as(db, "billing", (tx) => tx.query("select public.billing_link_customer($1, 'web_mock', $2)", [user, customer]));
});

const begin = (interval: string, caller: Caller = { user }) =>
  as(db, caller, async (tx) => (await tx.query<{ c: Record<string, unknown> }>("select public.begin_checkout($1) as c", [interval])).rows[0]!.c);

const refusal = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

const entitlement = () =>
  as(db, { user }, async (tx) => (await tx.query<{ e: Record<string, unknown> }>("select public.my_entitlement() as e")).rows[0]!.e);

const monthly = (over: Record<string, unknown> = {}) => ({
  customer_id: customer, subscription_id: `sub_${user}`, kind: "recurring", plan: "pro", interval: "month", price_cents: 1990,
  status: "active", current_period_start: days(0), current_period_end: days(30), cancel_at_period_end: false, fetched_at: days(0), ...over,
});
const annual = (over: Record<string, unknown> = {}) => ({
  customer_id: customer, subscription_id: `pay_${user}`, kind: "one_time", plan: "pro", interval: "year", price_cents: 13990,
  status: "active", paid_at: days(0), fetched_at: days(0), ...over,
});

const apply = (state: Record<string, unknown> | null, eventId: string = crypto.randomUUID(), caller: Caller = "billing") =>
  as(db, caller, async (tx) =>
    (await tx.query<{ r: string }>("select public.apply_billing_event('web_mock', $1, 'updated', $2::jsonb) as r", [eventId, state && JSON.stringify(state)])).rows[0]!.r);

const stored = async () =>
  (await db.query<{ provider_subscription_id: string; status: string; current_period_start: Date; current_period_end: Date }>(
    "select * from public.subscriptions where user_id = $1 order by current_period_end", [user])).rows;

describe("begin_checkout", () => {
  it("answers with the server's price for each interval", async () => {
    expect(await begin("month")).toMatchObject({ user_id: user, plan: "pro", interval: "month", price_cents: 1990 });
    expect(await begin("year")).toMatchObject({ interval: "year", price_cents: 13990 });
    expect(await refusal(() => begin("week"))).toBe("invalid_interval");
  });

  it("needs a signed-in person with the pro flag", async () => {
    expect(await errorCode(() => begin("month", "anon"))).toBe(FORBIDDEN);
    await db.query("update public.app_flags set enabled = false where key = 'pro'");
    try {
      expect(await refusal(() => begin("month"))).toBe("pro_unavailable");
    } finally {
      await db.query("update public.app_flags set enabled = true where key = 'pro'");
    }
  });

  it("refuses someone with a renewing subscription, also while a payment is late", async () => {
    await apply(monthly());
    expect(await refusal(() => begin("year"))).toBe("already_subscribed");
    await apply(monthly({ status: "past_due", fetched_at: days(1) }));
    expect(await refusal(() => begin("month"))).toBe("already_subscribed");
  });

  it("sells the next year only in the last 30 days of the current one", async () => {
    await apply(annual({ paid_at: days(-300) }));
    expect(await refusal(() => begin("year"))).toBe("already_subscribed");
    await db.query("update public.subscriptions set current_period_end = $2 where user_id = $1", [user, days(29)]);
    expect(await begin("year")).toMatchObject({ price_cents: 13990 });
    expect(await refusal(() => begin("month"))).toBe("already_subscribed");
  });

  it("does not block someone on the trial or with an ended subscription", async () => {
    await as(db, { user }, (tx) => tx.query("select public.start_trial()"));
    await apply(monthly({ status: "expired", current_period_end: days(-1) }));
    expect(await begin("month")).toMatchObject({ price_cents: 1990 });
  });
});

describe("apply_billing_event", () => {
  it("gives Pro for a paid monthly subscription, and none while pending", async () => {
    expect(await apply(monthly({ status: "pending" }))).toBe("processed");
    expect((await entitlement()).plan).toBe("free");
    await apply(monthly({ fetched_at: days(1) }));
    expect(await entitlement()).toMatchObject({ plan: "pro", interval: "month", cancel_at_period_end: false });
  });

  it("gives one year for the annual purchase, which never renews", async () => {
    await apply(annual());
    const [row] = await stored();
    expect(row!.current_period_end.getUTCFullYear() - row!.current_period_start.getUTCFullYear()).toBe(1);
    expect(await entitlement()).toMatchObject({ plan: "pro", interval: "year", cancel_at_period_end: true });
  });

  it("ends the annual access with its period though the gateway still says paid", async () => {
    await apply(annual({ paid_at: days(-400) }));
    expect((await stored())[0]!.status).toBe("active");
    expect((await entitlement()).plan).toBe("free");
  });

  it("starts an early renewal when the current year ends, losing no paid day", async () => {
    await apply(annual({ paid_at: days(-350) }));
    await apply(annual({ subscription_id: `pay2_${user}` }));
    const [first, second] = await stored();
    expect(second!.current_period_start).toEqual(first!.current_period_end);
    expect(new Date((await entitlement()).current_period_end as string)).toEqual(second!.current_period_end);
  });

  it("does not move the period when the same purchase is read again", async () => {
    await apply(annual());
    const before = await stored();
    await apply(annual({ paid_at: days(5), fetched_at: days(5) }));
    expect((await stored())[0]!.current_period_end).toEqual(before[0]!.current_period_end);
  });

  it("processes an event once", async () => {
    await apply(monthly(), "evt_once_" + user);
    expect(await apply(monthly({ status: "refunded", fetched_at: days(1) }), "evt_once_" + user)).toBe("duplicate");
    expect((await stored())[0]!.status).toBe("active");
  });

  it("keeps the newest gateway state when events arrive out of order", async () => {
    await apply(monthly({ status: "refunded", fetched_at: days(2) }));
    expect(await apply(monthly({ fetched_at: days(1) }))).toBe("stale");
    expect((await stored())[0]!.status).toBe("refunded");
    expect((await entitlement()).plan).toBe("free");
  });

  it("records an event of an unknown customer as failed and accepts it again once linked", async () => {
    const late = await newUser(db);
    const state = monthly({ customer_id: "cus_late", subscription_id: "sub_late" });
    expect(await apply(state, "evt_late")).toBe("failed");
    await as(db, "billing", (tx) => tx.query("select public.billing_link_customer($1, 'web_mock', 'cus_late')", [late]));
    expect(await apply(state, "evt_late")).toBe("processed");
  });

  it("never moves a subscription to another person", async () => {
    await apply(monthly());
    const other = await newUser(db);
    await as(db, "billing", (tx) => tx.query("select public.billing_link_customer($1, 'web_mock', $2)", [other, `cus_${other}`]));
    expect(await apply(monthly({ customer_id: `cus_${other}`, fetched_at: days(1) }))).toBe("failed");
    expect(await stored()).toHaveLength(1);
  });

  it("ignores an event without a subscription and keeps no customer id in the log", async () => {
    expect(await apply(null)).toBe("ignored");
    await apply(monthly(), "evt_log_" + user);
    const { rows } = await db.query<{ payload: object }>("select payload from public.billing_events where provider_event_id = $1", ["evt_log_" + user]);
    expect(rows[0]!.payload).not.toHaveProperty("customer_id");
  });
});

describe("reconciliation", () => {
  const due = () => as(db, "billing", async (tx) => (await tx.query<{ id: string }>("select public.billing_due('web_mock', 500) as id")).rows.map((r) => r.id));
  const reconcile = (state: Record<string, unknown>) =>
    as(db, "billing", async (tx) => (await tx.query<{ r: string }>("select public.reconcile_subscription('web_mock', $1::jsonb) as r", [JSON.stringify(state)])).rows[0]!.r);

  it("lists what can still change and was not read today", async () => {
    await apply(monthly({ fetched_at: days(-2) }));
    expect(await due()).toContain(`sub_${user}`);
    expect(await reconcile(monthly())).toBe("processed");
    expect(await due()).not.toContain(`sub_${user}`);
  });

  it("leaves alone an annual that is over", async () => {
    await apply(annual({ paid_at: days(-400), fetched_at: days(-2) }));
    expect(await due()).not.toContain(`pay_${user}`);
  });

  it("does not store a state older than the one a notification brought", async () => {
    await apply(monthly());
    expect(await reconcile(monthly({ status: "refunded", fetched_at: days(-1) }))).toBe("stale");
    expect((await stored())[0]!.status).toBe("active");
  });

  it("stores a purchase whose notification never came", async () => {
    expect(await reconcile(annual())).toBe("processed");
    expect((await entitlement()).plan).toBe("pro");
  });

  it("retries a failed notification and settles it once the customer is known", async () => {
    const late = await newUser(db);
    const state = monthly({ customer_id: `cus_${late}`, subscription_id: `sub_${late}` });
    await apply(state, `evt_${late}`);
    expect(await due()).toContain(`sub_${late}`);
    expect(await reconcile(state)).toBe("failed");
    await as(db, "billing", (tx) => tx.query("select public.billing_link_customer($1, 'web_mock', $2)", [late, `cus_${late}`]));
    expect(await reconcile(state)).toBe("processed");
    expect(await due()).not.toContain(`sub_${late}`);
    expect(await apply(state, `evt_${late}`)).toBe("duplicate");
  });
});

describe("billing_server", () => {
  it("is the only role that can run the billing functions", async () => {
    for (const caller of [{ user }, "anon", "service"] as Caller[]) {
      expect(await errorCode(() => apply(monthly(), "evt_x", caller))).toBe(FORBIDDEN);
      for (const sql of ["select public.billing_due('web_mock', 1)", "select public.reconcile_subscription('web_mock', '{}')", "select public.billing_store_state('web_mock', '{}')"]) {
        expect(await errorCode(() => as(db, caller, (tx) => tx.query(sql))), sql).toBe(FORBIDDEN);
      }
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select public.billing_customer($1, 'web_mock')", [user])))).toBe(FORBIDDEN);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select public.billing_link_customer($1, 'web_mock', 'x')", [user])))).toBe(FORBIDDEN);
    }
  });

  it("can touch no table and no other person's function", async () => {
    for (const sql of [
      "select * from public.subscriptions",
      "select * from public.workouts",
      "select * from auth.users",
      "insert into public.entitlement_grants (user_id, plan_code, reason) values (gen_random_uuid(), 'pro', 'owner')",
      "select public.begin_checkout('year')",
      "select public.my_entitlement()",
      "select public.billing_store_state('web_mock', '{}')",
    ]) {
      expect(await errorCode(() => as(db, "billing", (tx) => tx.query(sql))), sql).toBe(FORBIDDEN);
    }
  });

  it("keeps the first gateway customer of a person", async () => {
    const { rows } = await as(db, "billing", (tx) => tx.query<{ c: string }>("select public.billing_link_customer($1, 'web_mock', 'cus_second') as c", [user]));
    expect(rows[0]!.c).toBe(customer);
  });
});
