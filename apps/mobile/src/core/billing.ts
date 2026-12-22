import { Platform } from "react-native";
import { t } from "../i18n";
import { supabase } from "./cloud";
import { type BillingInterval, type Entitlement, isPaid } from "./entitlement";
import type { KvStore } from "./kvStore";
import { ASCEND_PUBLIC_BASE_URL } from "./publicBaseUrl";

// The app's side of buying and cancelling (docs/specs/pro.md 3.4). It only says what the person asked for: the server
// decides who may buy, the price and what can be refunded.

export class BillingError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function post(path: "checkout" | "cancel", body: unknown): Promise<Record<string, unknown>> {
  const { data } = await supabase().auth.getSession();
  if (!data.session) throw new BillingError("unauthorized");
  let res: Response;
  try {
    res = await fetch(`${Platform.OS === "web" ? "" : ASCEND_PUBLIC_BASE_URL}/api/billing/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new BillingError("offline");
  }
  const answer = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new BillingError(typeof answer.error === "string" ? answer.error : "failed");
  return answer;
}

/** The gateway page where the person pays. */
export async function createCheckout(interval: BillingInterval): Promise<string> {
  const { url } = await post("checkout", { interval });
  if (typeof url !== "string") throw new BillingError("failed");
  return url;
}

/** Turns the renewal off, or (`refund`) gives the money back and ends access now. */
export async function cancelSubscription(refund: boolean): Promise<void> {
  await post("cancel", { refund });
}

export async function startTrial(): Promise<void> {
  const { error } = await supabase().rpc("start_trial");
  if (error) throw new BillingError(error.message);
}

export function billingErrorText(e: unknown): string {
  switch (e instanceof BillingError ? e.code : "failed") {
    case "offline":
      return t("No connection. Check your internet and try again.");
    case "not_configured":
      return t("Payments are not open yet.");
    case "unauthorized":
      return t("Sign in again to continue.");
    case "already_subscribed":
    case "already_pro":
      return t("You already have Ascend Pro.");
    case "trial_used":
      return t("You have already used your trial.");
    case "rate_limited":
      return t("Too many tries. Wait a minute and try again.");
    case "nothing_to_cancel":
      return t("There is no renewal to cancel.");
    case "not_refundable":
      return t("The 7 days to ask for a refund are over.");
    default:
      return t("Something went wrong. Try again.");
  }
}

// A checkout opened on this device. The payment page is another site (another app, on the phone) and Pix takes a while, so
// the Plan screen has to remember it is waiting.

export interface OpenCheckout {
  startedAt: number;
  /** End of the paid period before this purchase: the purchase is confirmed when the period goes past it. */
  paidUntil: number;
}

const CHECKOUT_TTL_MS = 24 * 3_600_000;
const checkoutKey = (userId: string) => `billing-checkout:${userId}`;
const paidUntil = (e: Entitlement | undefined): number => (e && isPaid(e) ? (e.periodEnd ?? 0) : 0);

export function saveCheckout(kv: KvStore, userId: string, before: Entitlement | undefined, now = Date.now()): void {
  kv.set(checkoutKey(userId), JSON.stringify({ startedAt: now, paidUntil: paidUntil(before) } satisfies OpenCheckout));
}

export function clearCheckout(kv: KvStore, userId: string): void {
  kv.set(checkoutKey(userId), "");
}

export function loadCheckout(kv: KvStore, userId: string, now = Date.now()): OpenCheckout | undefined {
  try {
    const c = JSON.parse(kv.get(checkoutKey(userId)) || "null") as OpenCheckout | null;
    return c && now - c.startedAt < CHECKOUT_TTL_MS ? c : undefined;
  } catch {
    return undefined;
  }
}

export const checkoutConfirmed = (c: OpenCheckout, e: Entitlement): boolean => isPaid(e) && paidUntil(e) > c.paidUntil;
