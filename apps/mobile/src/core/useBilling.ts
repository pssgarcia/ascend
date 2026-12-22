import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Platform } from "react-native";
import { t } from "../i18n";
import { useApp } from "./AppProvider";
import { billingErrorText, cancelSubscription, createCheckout, saveCheckout, startTrial } from "./billing";
import { cloudKv, useCloud } from "./CloudProvider";
import type { BillingInterval } from "./entitlement";
import { useEntitlement } from "./EntitlementProvider";

/** Runs one billing action at a time, showing its error; true when it worked. */
function useBillingAction() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e) {
      toast(billingErrorText(e), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

export function useStartTrial() {
  const { toast } = useApp();
  const { refresh } = useEntitlement();
  const { busy, run } = useBillingAction();
  const start = async (): Promise<boolean> => {
    const ok = await run(startTrial);
    if (ok) toast(t("Your 7 days of Pro have started"));
    // Also after a refusal: another device may have started it.
    await refresh();
    return ok;
  };
  return { busy, start };
}

/** Opens the gateway's page; the Plan screen waits for the payment. */
export function useCheckout() {
  const router = useRouter();
  const { userId } = useCloud();
  const { entitlement, refresh } = useEntitlement();
  const { busy, run } = useBillingAction();
  const buy = (interval: BillingInterval) =>
    run(async () => {
      const url = await createCheckout(interval);
      if (userId) saveCheckout(cloudKv, userId, entitlement);
      // On the web the gateway's page replaces the app and comes back to /plan by itself. Navigating here first would
      // undo it: going back in the history is asynchronous and lands after the assign.
      if (Platform.OS === "web") return globalThis.location.assign(url);
      router.dismissTo("/plan");
      await Linking.openURL(url);
    }).then((ok) => {
      if (!ok) void refresh();
    });
  return { busy, buy };
}

export function useCancelSubscription() {
  const { toast } = useApp();
  const { refresh } = useEntitlement();
  const { busy, run } = useBillingAction();
  const cancel = async (refund: boolean) => {
    if (await run(() => cancelSubscription(refund))) toast(refund ? t("Refund requested. Pro has ended.") : t("Renewal cancelled"));
    await refresh();
  };
  return { busy, cancel };
}
