import { timingSafeEqual } from "node:crypto";
import { json, logFailure, refuse } from "./http";
import type { PaymentProvider } from "./provider";
import type { BillingStore } from "./store";

const LOOKBACK_MS = 3 * 86_400_000;
const MAX_DUE = 200;
/** Stops before the function's own limit; what is left is the oldest read tomorrow. */
const BUDGET_MS = 45_000;

export interface ReconcileDeps {
  provider: PaymentProvider;
  store: BillingStore;
  cronSecret: string | undefined;
  now?: () => number;
}

function authorized(request: Request, secret: string | undefined) {
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Daily job (`GET /api/billing/reconcile`, called by Vercel Cron): covers lost notifications. It asks the gateway what
 * changed, because a purchase whose first notification was lost is not in the database, and rereads what is due there.
 */
export async function handleReconcile(request: Request, { provider, store, cronSecret, now = Date.now }: ReconcileDeps): Promise<Response> {
  if (!authorized(request, cronSecret)) return refuse(401, "unauthorized", "Unauthorized");
  const startedAt = now();
  const counts = { read: 0, failed: 0, left: 0 };
  try {
    const changed = await provider.changedSince(new Date(startedAt - LOOKBACK_MS));
    const ids = [...new Set([...changed, ...(await store.due(provider.name, MAX_DUE))])];
    for (const [i, id] of ids.entries()) {
      if (now() - startedAt > BUDGET_MS) {
        counts.left = ids.length - i;
        break;
      }
      try {
        const fetchedAt = new Date(now()).toISOString();
        const outcome = await store.reconcile(provider.name, await provider.getSubscription(id), fetchedAt);
        counts.read += 1;
        if (outcome === "failed") counts.failed += 1;
      } catch (e) {
        counts.failed += 1;
        logFailure("billing_reconcile_item_failed", provider.name, e);
      }
    }
  } catch (e) {
    logFailure("billing_reconcile_failed", provider.name, e);
    return refuse(500, "reconcile_failed", "Could not reconcile");
  }
  console.log(JSON.stringify({ event: "billing_reconcile", provider: provider.name, ...counts }));
  return json(200, counts);
}
