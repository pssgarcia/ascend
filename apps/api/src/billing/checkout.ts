import type { PaymentProvider, Purchase } from "./provider";
import type { BillingStore, CheckoutRefusal } from "./store";

const MAX_INSTALLMENTS = 12;
const REFUSED: Record<CheckoutRefusal, { status: number; message: string }> = {
  unauthorized: { status: 401, message: "Sign in to subscribe" },
  pro_unavailable: { status: 403, message: "Ascend Pro is not available yet" },
  already_subscribed: { status: 409, message: "You already have Ascend Pro" },
};

export interface CheckoutDeps {
  provider: PaymentProvider;
  store: BillingStore;
  appUrl: string;
  /** Per person: every accepted request creates a checkout at the gateway. */
  allow: (userId: string) => boolean;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const refuse = (status: number, error: string, message: string) => json(status, { error, message });

export const notConfigured = () => refuse(503, "not_configured", "Payments are not available on this server");

/** `POST /api/billing/checkout` with `{ interval }`: answers `{ url }`, the gateway page where the person pays. */
export async function handleCheckout(request: Request, { provider, store, appUrl, allow }: CheckoutDeps): Promise<Response> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return refuse(401, "unauthorized", REFUSED.unauthorized.message);
  const body = (await request.json().catch(() => null)) as { interval?: unknown } | null;
  const interval = body?.interval;
  if (interval !== "month" && interval !== "year") return refuse(400, "bad_request", "interval must be month or year");

  try {
    const offer = await store.beginCheckout(token, interval);
    if ("refused" in offer) return refuse(REFUSED[offer.refused].status, offer.refused, REFUSED[offer.refused].message);
    if (!allow(offer.userId)) return refuse(429, "rate_limited", "Too many requests; try again in a minute");

    const customerId =
      (await store.customer(offer.userId, provider.name)) ??
      (await store.linkCustomer(offer.userId, provider.name, await provider.ensureCustomer({ userId: offer.userId, email: offer.email })));
    const purchase: Purchase =
      interval === "month"
        ? { kind: "recurring", plan: offer.plan, interval, priceCents: offer.priceCents }
        : { kind: "one_time", plan: offer.plan, interval, priceCents: offer.priceCents, maxInstallments: MAX_INSTALLMENTS };
    const { url } = await provider.createCheckout({
      customerId,
      purchase,
      successUrl: new URL("/plan?checkout=success", appUrl).href,
      cancelUrl: new URL("/plan?checkout=cancel", appUrl).href,
    });
    return json(200, { url });
  } catch (e) {
    console.error(JSON.stringify({ event: "billing_checkout_failed", provider: provider.name, reason: e instanceof Error ? e.message : "unknown" }));
    return refuse(502, "checkout_failed", "Could not open the payment page. Try again.");
  }
}
