// The payment gateway behind one interface (D110). Nothing outside an implementation knows which gateway is in use.

/** Monthly renews by itself; annual is 12 months paid once, by Pix or card installments (D134). */
export type Purchase =
  | { kind: "recurring"; plan: "pro"; interval: "month"; priceCents: number }
  | { kind: "one_time"; plan: "pro"; interval: "year"; priceCents: number; maxInstallments: number };

export type SubscriptionStatus = "pending" | "trialing" | "active" | "past_due" | "canceled" | "expired" | "refunded";

interface SubscriptionBase {
  subscriptionId: string;
  customerId: string;
  plan: "pro";
  priceCents: number;
  status: SubscriptionStatus;
}

/** The gateway's current state, in our terms. The period of a one-time purchase is decided by the database (0020). */
export type SubscriptionState =
  | (SubscriptionBase & { kind: "recurring"; interval: "month"; currentPeriodStart: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean })
  | (SubscriptionBase & { kind: "one_time"; interval: "year"; paidAt: string | null });

export interface BillingEvent {
  id: string;
  type: string;
  /** null: the event is not about a subscription or purchase. */
  subscriptionId: string | null;
}

export interface CheckoutRequest {
  customerId: string;
  purchase: Purchase;
  successUrl: string;
  cancelUrl: string;
}

export interface PaymentProvider {
  /** Stored as `provider` in the billing tables: `web_<gateway>`. */
  readonly name: string;
  /** Creates the gateway customer; called only when the person has none linked. */
  ensureCustomer(person: { userId: string; email: string }): Promise<string>;
  createCheckout(request: CheckoutRequest): Promise<{ id: string; url: string }>;
  /** Stops the renewal. Access until the end of the paid period is kept by the database, also when the gateway only cancels at once. */
  cancelAtPeriodEnd(subscriptionId: string): Promise<void>;
  /** Gives the whole last payment back and ends the subscription or purchase now. */
  refund(subscriptionId: string): Promise<void>;
  getSubscription(subscriptionId: string): Promise<SubscriptionState>;
  /** Subscriptions and purchases created or changed at the gateway since then, also ones we never heard of. */
  changedSince(since: Date): Promise<string[]>;
  /** True only when the raw request provably comes from the gateway. */
  verifyWebhook(headers: Headers, rawBody: string): boolean;
  normalizeEvent(rawBody: string): BillingEvent;
}
