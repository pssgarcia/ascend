// Vercel handler of POST /api/billing/checkout, deployed as api/billing/checkout.js (npm run bundle:vercel-tutor).
import { createRateLimiter } from "@ascend/tutor/rate-limit";
import { handleCheckout, notConfigured } from "./billing/checkout";
import { billingConfig } from "./billing/config";
import { supabaseBillingStore } from "./billing/store";

const allow = createRateLimiter(5, 60_000);

export async function POST(request: Request): Promise<Response> {
  const config = billingConfig(process.env);
  if (!config) return notConfigured();
  return handleCheckout(request, { provider: config.provider, appUrl: config.appUrl, store: supabaseBillingStore(config), allow });
}
