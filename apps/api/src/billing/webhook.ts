import { json, logFailure, refuse } from "./http";
import type { BillingEvent, PaymentProvider } from "./provider";
import type { BillingStore } from "./store";

const MAX_BODY_CHARS = 300_000;

/**
 * `POST /api/billing/webhook/<provider>`. The notification only says what to look at: the state stored is the one read
 * from the gateway now, so repeated and out-of-order notifications converge (docs/specs/pro.md 3.5).
 */
export async function handleWebhook(
  request: Request,
  { provider, store, now = Date.now }: { provider: PaymentProvider; store: BillingStore; now?: () => number },
): Promise<Response> {
  const url = new URL(request.url);
  // vercel.json rewrites the public path to ?provider=; which of the two the function sees is up to the platform.
  const target = url.searchParams.get("provider") ?? url.pathname.split("/").pop();
  if (target !== provider.name) return refuse(404, "not_found", "Not found");

  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return refuse(413, "too_large", "Request is too large");
  if (!provider.verifyWebhook(request.headers, raw)) return refuse(401, "unauthorized", "Invalid webhook credentials");
  let event: BillingEvent;
  try {
    event = provider.normalizeEvent(raw);
  } catch {
    return refuse(400, "bad_request", "Unreadable event");
  }

  try {
    const fetchedAt = new Date(now()).toISOString();
    const state = event.subscriptionId === null ? null : await provider.getSubscription(event.subscriptionId);
    const outcome = await store.applyEvent(provider.name, event, state, fetchedAt);
    // `failed` is recorded and left to the daily job: an error answer would make the gateway repeat it and could pause its queue.
    if (outcome === "failed") logFailure("billing_event_not_stored", provider.name, new Error("unknown customer or mismatch"));
    return json(200, { outcome });
  } catch (e) {
    logFailure("billing_webhook_failed", provider.name, e);
    return refuse(500, "webhook_failed", "Could not process the event");
  }
}
