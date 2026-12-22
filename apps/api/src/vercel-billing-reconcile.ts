// Vercel handler of the daily GET /api/billing/reconcile (vercel.json `crons`), deployed as api/billing/reconcile.js
// (npm run bundle:vercel-tutor). Vercel sends CRON_SECRET as a bearer token.
import { billingConfig } from "./billing/config";
import { notConfigured } from "./billing/http";
import { handleReconcile } from "./billing/reconcile";
import { supabaseBillingStore } from "./billing/store";

export async function GET(request: Request): Promise<Response> {
  const config = billingConfig(process.env);
  if (!config) return notConfigured();
  return handleReconcile(request, { provider: config.provider, store: supabaseBillingStore(config), cronSecret: process.env.CRON_SECRET });
}
