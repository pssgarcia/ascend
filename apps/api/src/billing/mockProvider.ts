import type { BillingEvent, CheckoutRequest, PaymentProvider, SubscriptionState, SubscriptionStatus } from "./provider";

export const MOCK_WEBHOOK_SECRET = "mock-webhook-secret";
const MONTH_MS = 30 * 86_400_000;

/** An in-memory gateway for development and tests. `pay` and `setStatus` stand in for the person and the gateway. */
export class MockProvider implements PaymentProvider {
  readonly name = "web_mock";
  private readonly subscriptions = new Map<string, SubscriptionState>();
  private readonly changedAt = new Map<string, number>();
  private next = 0;

  constructor(private readonly now: () => number = Date.now) {}

  async ensureCustomer({ userId }: { userId: string }) {
    return `mock_cus_${userId}`;
  }

  async createCheckout({ customerId, purchase, successUrl }: CheckoutRequest) {
    const id = `mock_sub_${++this.next}`;
    const base = { subscriptionId: id, customerId, plan: purchase.plan, priceCents: purchase.priceCents, status: "pending" as const };
    this.save(
      purchase.kind === "recurring"
        ? { ...base, kind: "recurring", interval: "month", currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false }
        : { ...base, kind: "one_time", interval: "year", paidAt: null },
    );
    return { id, url: successUrl };
  }

  async cancelAtPeriodEnd(subscriptionId: string) {
    const s = await this.getSubscription(subscriptionId);
    if (s.kind !== "recurring") throw new Error("A one-time purchase has no renewal to cancel");
    this.save({ ...s, cancelAtPeriodEnd: true });
  }

  async refund(subscriptionId: string) {
    await this.setStatus(subscriptionId, "refunded");
  }

  async getSubscription(subscriptionId: string) {
    const s = this.subscriptions.get(subscriptionId);
    if (!s) throw new Error("Unknown subscription");
    return s;
  }

  async changedSince(since: Date) {
    return [...this.changedAt].filter(([, at]) => at >= since.getTime()).map(([id]) => id);
  }

  verifyWebhook(headers: Headers) {
    return headers.get("x-mock-secret") === MOCK_WEBHOOK_SECRET;
  }

  normalizeEvent(rawBody: string): BillingEvent {
    const { id, type, subscriptionId } = JSON.parse(rawBody) as BillingEvent;
    return { id, type, subscriptionId: subscriptionId ?? null };
  }

  private save(state: SubscriptionState) {
    this.subscriptions.set(state.subscriptionId, state);
    this.changedAt.set(state.subscriptionId, this.now());
  }

  /** The person pays the checkout. */
  async pay(subscriptionId: string) {
    const s = await this.getSubscription(subscriptionId);
    const at = this.now();
    const paid = new Date(at).toISOString();
    this.save(
      s.kind === "recurring"
        ? { ...s, status: "active", currentPeriodStart: paid, currentPeriodEnd: new Date(at + MONTH_MS).toISOString() }
        : { ...s, status: "active", paidAt: paid },
    );
  }

  async setStatus(subscriptionId: string, status: SubscriptionStatus) {
    this.save({ ...(await this.getSubscription(subscriptionId)), status });
  }
}
