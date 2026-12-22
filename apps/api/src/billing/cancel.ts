import { bearerToken, json, logFailure, refuse } from "./http";
import type { PaymentProvider } from "./provider";
import type { BillingStore, CancelRefusal } from "./store";

const REFUSED: Record<CancelRefusal, { status: number; message: string }> = {
  unauthorized: { status: 401, message: "Sign in to manage your plan" },
  nothing_to_cancel: { status: 409, message: "There is no renewal to cancel" },
  not_refundable: { status: 409, message: "The 7 days to ask for a refund are over" },
};

/**
 * `POST /api/billing/cancel` with `{ refund }`. False turns the renewal off, with access until the paid period ends; true
 * is the 7-day right of withdrawal: the money goes back and access ends now (docs/specs/pro.md 3.4).
 */
export async function handleCancel(
  request: Request,
  { provider, store, now = Date.now }: { provider: PaymentProvider; store: BillingStore; now?: () => number },
): Promise<Response> {
  const token = bearerToken(request);
  if (!token) return refuse(401, "unauthorized", REFUSED.unauthorized.message);
  const refund = ((await request.json().catch(() => null)) as { refund?: unknown } | null)?.refund;
  if (typeof refund !== "boolean") return refuse(400, "bad_request", "refund must be true or false");

  let subscriptionId: string;
  try {
    const target = await store.beginCancel(token, refund);
    if ("refused" in target) return refuse(REFUSED[target.refused].status, target.refused, REFUSED[target.refused].message);
    if (target.provider !== provider.name) throw new Error("The subscription belongs to another gateway");
    subscriptionId = target.subscriptionId;
    await (refund ? provider.refund(subscriptionId) : provider.cancelAtPeriodEnd(subscriptionId));
  } catch (e) {
    logFailure("billing_cancel_failed", provider.name, e);
    return refuse(502, "cancel_failed", "Could not cancel. Try again.");
  }

  // Done at the gateway. If storing it now fails, its notification or the daily job will: never tell the person to repeat it.
  try {
    const fetchedAt = new Date(now()).toISOString();
    await store.reconcile(provider.name, await provider.getSubscription(subscriptionId), fetchedAt);
  } catch (e) {
    logFailure("billing_cancel_not_stored", provider.name, e);
  }
  return json(200, { ok: true });
}
