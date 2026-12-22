import { useCallback, useState } from "react";
import { cloudKv, useCloud } from "./CloudProvider";
import { type Entitlement, isPaid } from "./entitlement";
import { useEntitlement } from "./EntitlementProvider";

const DAY = 86_400_000;

export interface ProNotice {
  kind: "trial-soon" | "trial-last" | "trial-ended" | "annual-ending";
  /** A card on Home, or the pricing card opened by itself (D117). */
  where: "home" | "pricing";
  endsAt: number;
}

/** What to say about the end of the trial or of the annual plan now (docs/specs/pro.md 1.3, 3.4). */
export function proNotice(e: Entitlement | undefined, now: number): ProNotice | undefined {
  if (!e?.proAvailable) return undefined;
  if (isPaid(e)) {
    // The next year is on offer in the last 30 days only.
    return e.interval === "year" && e.billing.offers.year !== null && e.periodEnd !== null && e.periodEnd > now
      ? { kind: "annual-ending", where: "home", endsAt: e.periodEnd }
      : undefined;
  }
  if (!e.trial) return undefined;
  const { endsAt } = e.trial;
  const left = endsAt - now;
  if (e.status === "trialing" && left > 0) {
    if (left <= DAY) return { kind: "trial-last", where: "pricing", endsAt };
    return left <= 2 * DAY ? { kind: "trial-soon", where: "home", endsAt } : undefined;
  }
  return e.plan === "free" && left <= 0 && left > -7 * DAY ? { kind: "trial-ended", where: "pricing", endsAt } : undefined;
}

/** The current notice, until the person dismisses it: each one is shown once per account on this device. */
export function useProNotice(): { notice?: ProNotice; dismiss: () => void } {
  const { userId } = useCloud();
  const { entitlement } = useEntitlement();
  const [, redraw] = useState(0);
  const notice = userId ? proNotice(entitlement, Date.now()) : undefined;
  const key = notice && `pro-notice:${userId}:${notice.kind}:${notice.endsAt}`;
  const dismiss = useCallback(() => {
    if (key) cloudKv.set(key, "1");
    redraw((n) => n + 1);
  }, [key]);
  return { notice: key && cloudKv.get(key) !== "1" ? notice : undefined, dismiss };
}
