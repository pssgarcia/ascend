import type { SupabaseClient } from "@supabase/supabase-js";
import type { KvStore } from "./kvStore";

// The signed-in person's plan as the server sees it (`my_entitlement()`, supabase/migrations/0015_billing.sql, D107).
// For display only: the app never unlocks anything from this. Every limit is checked again where it is spent
// (coach quota, routine trigger, weekly summary).

export type PlanCode = "free" | "pro";
export type EntitlementStatus = "none" | "trialing" | "active" | "canceled" | "granted";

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
  interval: "month" | "year" | null;
  founder: boolean;
  trialUsed: boolean;
  features: { coach: boolean; unlimitedRoutines: boolean; weeklySummary: boolean; fullPostWorkoutSummary: boolean };
  /** null routines: no limit. */
  limits: { routines: number | null; dailyCoach: number; rolling30dCoach: number };
  usage: { coachLeftToday: number; coachLeft30d: number; coachBonusLeft: number; routines: number };
}

export interface CachedEntitlement {
  value: Entitlement;
  fetchedAt: number;
}

const STATUSES: readonly EntitlementStatus[] = ["none", "trialing", "active", "canceled", "granted"];

const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const bool = (v: unknown): boolean => v === true;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Reads `my_entitlement()`'s JSON. Anything unexpected reads as Free with no usage, never as more access. */
export function parseEntitlement(raw: unknown): Entitlement {
  const r = obj(raw);
  const plan: PlanCode = r.plan === "pro" ? "pro" : "free";
  const features = obj(r.features);
  const limits = obj(r.limits);
  const usage = obj(r.usage);
  const end = typeof r.current_period_end === "string" ? Date.parse(r.current_period_end) : NaN;
  return {
    proAvailable: bool(r.pro_available),
    plan,
    status: STATUSES.includes(r.status as EntitlementStatus) ? (r.status as EntitlementStatus) : "none",
    source: typeof r.source === "string" ? r.source : null,
    periodEnd: Number.isFinite(end) ? end : null,
    cancelAtPeriodEnd: bool(r.cancel_at_period_end),
    interval: r.interval === "month" || r.interval === "year" ? r.interval : null,
    founder: bool(r.founder),
    trialUsed: bool(r.trial_used),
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
    current_period_end: e.periodEnd === null ? null : new Date(e.periodEnd).toISOString(),
    cancel_at_period_end: e.cancelAtPeriodEnd,
    interval: e.interval,
    founder: e.founder,
    trial_used: e.trialUsed,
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
  };
}
