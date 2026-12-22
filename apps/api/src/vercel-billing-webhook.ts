// Vercel handler of POST /api/billing/webhook/<provider>, deployed as api/billing/webhook.js behind a vercel.json rewrite
// (npm run bundle:vercel-tutor).
import { billingConfig } from "./billing/config";
import { notConfigured } from "./billing/http";
import { supabaseBillingStore } from "./billing/store";
import { handleWebhook } from "./billing/webhook";

export async function POST(request: Request): Promise<Response> {
  const config = billingConfig(process.env);
  if (!config) return notConfigured();
  return handleWebhook(request, { provider: config.provider, store: supabaseBillingStore(config) });
}
