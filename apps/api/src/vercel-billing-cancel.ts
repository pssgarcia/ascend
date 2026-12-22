// Vercel handler of POST /api/billing/cancel, deployed as api/billing/cancel.js (npm run bundle:vercel-tutor).
import { handleCancel } from "./billing/cancel";
import { billingConfig } from "./billing/config";
import { notConfigured } from "./billing/http";
import { supabaseBillingStore } from "./billing/store";

export async function POST(request: Request): Promise<Response> {
  const config = billingConfig(process.env);
  if (!config) return notConfigured();
  return handleCancel(request, { provider: config.provider, store: supabaseBillingStore(config) });
}
