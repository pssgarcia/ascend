import { useRouter } from "expo-router";
import { t } from "../i18n";
import { useConfirm } from "../ui/kit";
import { useApp } from "./AppProvider";
import { useEntitlement } from "./EntitlementProvider";

/** Routines kept on this device that count toward the plan's limit: every routine, archived ones included (D108). */
export async function keptRoutines(list: (opts: { includeArchived: boolean }) => Promise<unknown[]>): Promise<number> {
  return (await list({ includeArchived: true })).length;
}

/**
 * Checks the Free plan's routine limit before creating routines, and explains it when they would not fit. UX only: the
 * server refuses a routine over the limit anyway (migration 0016), and a plan not read yet (or signed out) lets the
 * creation through.
 */
export function useRoutineLimit() {
  const { rt } = useApp();
  const { entitlement } = useEntitlement();
  const { confirm, dialog } = useConfirm();
  const router = useRouter();

  /** True when `adding` more routines fit the plan; otherwise explains the limit, offers the plans and returns false. */
  const ensureRoom = async (adding = 1): Promise<boolean> => {
    // Before launch (the `pro` flag off) there are no plans and no limit (D120).
    if (!entitlement?.proAvailable) return true;
    const limit = entitlement.limits.routines;
    if (limit === null || limit === undefined || adding <= 0) return true;
    const kept = await keptRoutines((o) => rt.app.routines.list(o));
    if (kept + adding <= limit) return true;
    const see = await confirm({
      title: t("Free plan: up to {n} routines", { n: limit }),
      body: t("You have {kept} routines (archived ones count). Delete a routine to make room, or see Pro for unlimited routines.", { kept }),
      confirmLabel: t("See plans"),
      cancelLabel: t("Not now"),
    });
    if (see) router.push("/plan");
    return false;
  };

  return { ensureRoom, dialog };
}
