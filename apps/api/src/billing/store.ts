import type { BillingEvent, SubscriptionState } from "./provider";

export type Interval = "month" | "year";
export type CheckoutRefusal = "unauthorized" | "pro_unavailable" | "already_subscribed";
export type CheckoutOffer = { userId: string; email: string; plan: "pro"; priceCents: number };
export type CancelRefusal = "unauthorized" | "nothing_to_cancel" | "not_refundable";
export type ApplyOutcome = "processed" | "duplicate" | "ignored" | "stale" | "failed";

export interface BillingStore {
  /** Runs as the signed-in person: the database decides whether they may buy, and the price. */
  beginCheckout(accessToken: string, interval: Interval): Promise<CheckoutOffer | { refused: CheckoutRefusal }>;
  /** Runs as the signed-in person: what they may cancel, or have refunded. */
  beginCancel(accessToken: string, refund: boolean): Promise<{ provider: string; subscriptionId: string } | { refused: CancelRefusal }>;
  customer(userId: string, provider: string): Promise<string | null>;
  /** Returns the linked customer, which is another one when a concurrent checkout linked first. */
  linkCustomer(userId: string, provider: string, customerId: string): Promise<string>;
  /** `fetchedAt`: when the state was asked for, so an older read never overwrites a newer one. */
  applyEvent(provider: string, event: BillingEvent, state: SubscriptionState | null, fetchedAt: string): Promise<ApplyOutcome>;
  /** Subscriptions the daily job should read again, longest unread first. */
  due(provider: string, limit: number): Promise<string[]>;
  /** Stores a state by the same rules as applyEvent, without a notification. */
  reconcile(provider: string, state: SubscriptionState, fetchedAt: string): Promise<"processed" | "stale" | "failed">;
}

/** Billing functions of 0020 over PostgREST. `dbToken` carries the role `billing_server`. */
export function supabaseBillingStore(
  { supabaseUrl, anonKey, dbToken }: { supabaseUrl: string; anonKey: string; dbToken: string },
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): BillingStore {
  const call = (fn: string, token: string, args: object) =>
    fetchImpl(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: anonKey, authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
  const asServer = async (fn: string, args: object): Promise<unknown> => {
    const res = await call(fn, dbToken, args);
    // Never include the response body in the error: it can echo parameters.
    if (!res.ok) throw new Error(`${fn} failed (${res.status})`);
    return res.json();
  };

  return {
    async beginCheckout(accessToken, interval) {
      const res = await call("begin_checkout", accessToken, { p_interval: interval });
      if (res.status === 401 || res.status === 403) return { refused: "unauthorized" };
      const body = (await res.json()) as Record<string, unknown>;
      if (body.message === "pro_unavailable" || body.message === "already_subscribed") return { refused: body.message };
      if (!res.ok) throw new Error(`begin_checkout failed (${res.status})`);
      const { user_id, email, price_cents } = body;
      if (typeof user_id !== "string" || typeof email !== "string" || typeof price_cents !== "number") throw new Error("begin_checkout returned an unexpected answer");
      return { userId: user_id, email, plan: "pro", priceCents: price_cents };
    },
    async beginCancel(accessToken, refund) {
      const res = await call("begin_cancel", accessToken, { p_refund: refund });
      if (res.status === 401 || res.status === 403) return { refused: "unauthorized" };
      const body = (await res.json()) as Record<string, unknown>;
      if (body.message === "nothing_to_cancel" || body.message === "not_refundable") return { refused: body.message };
      if (!res.ok) throw new Error(`begin_cancel failed (${res.status})`);
      if (typeof body.provider !== "string" || typeof body.subscription_id !== "string") throw new Error("begin_cancel returned an unexpected answer");
      return { provider: body.provider, subscriptionId: body.subscription_id };
    },
    async customer(userId, provider) {
      return (await asServer("billing_customer", { p_user: userId, p_provider: provider })) as string | null;
    },
    async linkCustomer(userId, provider, customerId) {
      return (await asServer("billing_link_customer", { p_user: userId, p_provider: provider, p_customer_id: customerId })) as string;
    },
    async applyEvent(provider, event, state, fetchedAt) {
      return (await asServer("apply_billing_event", {
        p_provider: provider,
        p_event_id: event.id,
        p_event_type: event.type,
        p_subscription: state && toRow(state, fetchedAt),
      })) as ApplyOutcome;
    },
    async due(provider, limit) {
      return (await asServer("billing_due", { p_provider: provider, p_limit: limit })) as string[];
    },
    async reconcile(provider, state, fetchedAt) {
      return (await asServer("reconcile_subscription", { p_provider: provider, p_subscription: toRow(state, fetchedAt) })) as "processed" | "stale" | "failed";
    },
  };
}

function toRow(s: SubscriptionState, fetchedAt: string) {
  return {
    customer_id: s.customerId,
    subscription_id: s.subscriptionId,
    kind: s.kind,
    plan: s.plan,
    interval: s.interval,
    price_cents: s.priceCents,
    status: s.status,
    fetched_at: fetchedAt,
    ...(s.kind === "recurring"
      ? { current_period_start: s.currentPeriodStart, current_period_end: s.currentPeriodEnd, cancel_at_period_end: s.cancelAtPeriodEnd }
      : { paid_at: s.paidAt }),
  };
}
