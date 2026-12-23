import type { SupabaseClient } from "@supabase/supabase-js";
import type { KvStore } from "./kvStore";

// The signed-in person's plan as the server sees it (`my_entitlement()`, supabase/migrations/0015_billing.sql, D107).
// For display only: the app never unlocks anything from this. Every limit is checked again where it is spent
// (coach quota, routine trigger, weekly summary).

export type PlanCode = "free" | "pro";
export type EntitlementStatus = "none" | "trialing" | "active" | "past_due" | "canceled" | "granted";
export type BillingInterval = "month" | "year";

export interface Entitlement {
  /** Ascend Pro exists for this person (the `pro` flag, D120). False: the app shows nothing about plans or limits. */
  proAvailable: boolean;
  plan: PlanCode;
  status: EntitlementStatus;
  /** Gateway of the subscription (`web_<gateway>`), or the grant reason (owner, tester, comp, support, trial, org). */
  source: string | null;
  /** Epoch ms when the paid period, the trial or the grant ends; null when it has no end. */
  periodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  interval: BillingInterval | null;
  founder: boolean;
  trialUsed: boolean;
  /** The person's only trial, running or over. */
  trial: { endsAt: number; coachQuestions: number; weeklySummaries: number } | null;
  features: { coach: boolean; unlimitedRoutines: boolean; weeklySummary: boolean; fullPostWorkoutSummary: boolean };
  /** null routines: no limit. */
  limits: { routines: number | null; dailyCoach: number; rolling30dCoach: number };
  usage: { coachLeftToday: number; coachLeft30d: number; coachBonusLeft: number; routines: number };
  billing: {
    /** Cents the person would pay now; null when that interval cannot be bought now. */
    offers: Record<BillingInterval, number | null>;
    /** Annual purchases until then are founder ones; null outside the founder period. */
    founderUntil: number | null;
    /** The latest payment can be refunded until then. */
    refundableUntil: number | null;
    /** A subscription charges again by itself. */
    renews: boolean;
    /** Its last renewal was not paid. */
    overdue: boolean;
    /** A payment was started and is not confirmed. */
    pending: boolean;
  };
}

/** Whether Pro comes from a payment, not from a trial or a grant. */
export const isPaid = (e: Entitlement): boolean => e.plan === "pro" && e.interval !== null;

export interface CachedEntitlement {
  value: Entitlement;
  fetchedAt: number;
}

const STATUSES: readonly EntitlementStatus[] = ["none", "trialing", "active", "past_due", "canceled", "granted"];

const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const bool = (v: unknown): boolean => v === true;
const ms = (v: unknown): number | null => {
  const at = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(at) ? at : null;
};
const cents = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Reads `my_entitlement()`'s JSON. Anything unexpected reads as Free with no usage, never as more access. */
export function parseEntitlement(raw: unknown): Entitlement {
  const r = obj(raw);
  const plan: PlanCode = r.plan === "pro" ? "pro" : "free";
  const features = obj(r.features);
  const limits = obj(r.limits);
  const usage = obj(r.usage);
  const billing = obj(r.billing);
  const offers = obj(billing.offers);
  const trial = obj(r.trial);
  const trialEnd = ms(trial.ends_at);
  return {
    proAvailable: bool(r.pro_available),
    plan,
    status: STATUSES.includes(r.status as EntitlementStatus) ? (r.status as EntitlementStatus) : "none",
    source: typeof r.source === "string" ? r.source : null,
    periodEnd: ms(r.current_period_end),
    cancelAtPeriodEnd: bool(r.cancel_at_period_end),
    interval: r.interval === "month" || r.interval === "year" ? r.interval : null,
    founder: bool(r.founder),
    trialUsed: bool(r.trial_used),
    trial: trialEnd === null ? null : { endsAt: trialEnd, coachQuestions: num(trial.coach_questions), weeklySummaries: num(trial.weekly_summaries) },
    features: {
      coach: bool(features.coach),
      unlimitedRoutines: bool(features.unlimited_routines),
      weeklySummary: bool(features.weekly_summary),
      fullPostWorkoutSummary: bool(features.full_post_workout_summary),
    },
    limits: {
      routines: limits.routines === null ? null : num(limits.routines, 5),
      dailyCoach: num(limits.daily_coach),
      rolling30dCoach: num(limits.rolling_30d_coach),
    },
    usage: {
      coachLeftToday: num(usage.coach_left_today),
      coachLeft30d: num(usage.coach_left_30d),
      coachBonusLeft: num(usage.coach_bonus_left),
      routines: num(usage.routines),
    },
    billing: {
      offers: { month: cents(offers.month), year: cents(offers.year) },
      founderUntil: ms(billing.founder_until),
      refundableUntil: ms(billing.refundable_until),
      renews: bool(billing.renews),
      overdue: bool(billing.overdue),
      pending: bool(billing.pending),
    },
  };
}

/** Asks the server for the signed-in person's plan. Throws when offline or when the server refuses. */
export async function fetchEntitlement(db: Pick<SupabaseClient, "rpc">): Promise<Entitlement> {
  const { data, error } = await db.rpc("my_entitlement");
  if (error) throw new Error(error.message);
  return parseEntitlement(data);
}

const cacheKey = (userId: string) => `entitlement:${userId}`;

/** The last plan read for this account on this device, shown while offline or before the next read finishes. */
export function loadCachedEntitlement(kv: KvStore, userId: string): CachedEntitlement | undefined {
  try {
    const raw = kv.get(cacheKey(userId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { value?: unknown; fetchedAt?: unknown };
    if (typeof parsed.fetchedAt !== "number") return undefined;
    // Re-read through the parser: a stored value is as untrusted as a server one.
    return { value: parseEntitlement(parsed.value), fetchedAt: parsed.fetchedAt };
  } catch {
    return undefined;
  }
}

export function saveCachedEntitlement(kv: KvStore, userId: string, cached: CachedEntitlement): void {
  try {
    kv.set(cacheKey(userId), JSON.stringify({ value: fromEntitlement(cached.value), fetchedAt: cached.fetchedAt }));
  } catch {
    // A cache that cannot be written only costs a read on the next start.
  }
}

/** The cache stores the server's own shape, so one parser covers both. */
function fromEntitlement(e: Entitlement): Record<string, unknown> {
  return {
    pro_available: e.proAvailable,
    plan: e.plan,
    status: e.status,
    source: e.source,
    current_period_end: iso(e.periodEnd),
    cancel_at_period_end: e.cancelAtPeriodEnd,
    interval: e.interval,
    founder: e.founder,
    trial_used: e.trialUsed,
    trial: e.trial && { ends_at: iso(e.trial.endsAt), coach_questions: e.trial.coachQuestions, weekly_summaries: e.trial.weeklySummaries },
    features: {
      coach: e.features.coach,
      unlimited_routines: e.features.unlimitedRoutines,
      weekly_summary: e.features.weeklySummary,
      full_post_workout_summary: e.features.fullPostWorkoutSummary,
    },
    limits: { routines: e.limits.routines, daily_coach: e.limits.dailyCoach, rolling_30d_coach: e.limits.rolling30dCoach },
    usage: {
      coach_left_today: e.usage.coachLeftToday,
      coach_left_30d: e.usage.coachLeft30d,
      coach_bonus_left: e.usage.coachBonusLeft,
      routines: e.usage.routines,
    },
    billing: {
      offers: e.billing.offers,
      founder_until: iso(e.billing.founderUntil),
      refundable_until: iso(e.billing.refundableUntil),
      renews: e.billing.renews,
      overdue: e.billing.overdue,
      pending: e.billing.pending,
    },
  };
}
