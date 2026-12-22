import { MockProvider } from "./mockProvider";
import type { PaymentProvider } from "./provider";

export interface BillingEnv {
  BILLING_PROVIDER?: string;
  /** JWT with the role `billing_server` (0020): it runs the billing functions and nothing else. */
  BILLING_DB_TOKEN?: string;
  /** Where the gateway sends the person back. Never taken from the request. */
  APP_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VERCEL_ENV?: string;
}

export interface BillingConfig {
  provider: PaymentProvider;
  dbToken: string;
  appUrl: string;
  supabaseUrl: string;
  anonKey: string;
}

/** null: billing is not configured here. The mock never runs on Vercel, previews included: they use the production database. */
export function billingConfig(env: BillingEnv): BillingConfig | null {
  const { BILLING_DB_TOKEN: dbToken, APP_URL: appUrl, SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: anonKey } = env;
  if (env.BILLING_PROVIDER !== "mock" || env.VERCEL_ENV) return null;
  if (!dbToken || !appUrl || !supabaseUrl || !anonKey) return null;
  return { provider: new MockProvider(), dbToken, appUrl, supabaseUrl, anonKey };
}
