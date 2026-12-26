import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { checkoutConfirmed, clearCheckout, loadCheckout } from "../core/billing";
import { cloudKv, useCloud } from "../core/CloudProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { type Entitlement, isPaid } from "../core/entitlement";
import { useCancelSubscription } from "../core/useBilling";
import { useGoBack } from "../core/useGoBack";
import { fmtDate, t, tn } from "../i18n";
import { Icon } from "../ui/graphics";
import { Button, Card, EmptyState, ListHeader, ListRow, NavHeader, Screen, Spinner, T, useConfirm } from "../ui/kit";
import { colors, space } from "../ui/theme";

const day = (ms: number) => fmtDate(ms, { day: "numeric", month: "long", year: "numeric" });

const POLL_MS = 5_000;
const POLL_FOR_MS = 5 * 60_000;

/** One line about the plan's state: renewal, end of a cancelled period, late payment, trial or grant. */
function statusLine(e: Entitlement): string | undefined {
  if (e.plan === "free") return t("Up to {n} routines. The AI coach is in Pro.", { n: e.limits.routines ?? 5 });
  if (e.status === "trialing" && e.source === "trial") return e.periodEnd ? t("Trial until {date}", { date: day(e.periodEnd) }) : t("Trial");
  if (e.status === "granted") return e.periodEnd ? t("Access granted until {date}", { date: day(e.periodEnd) }) : t("Access granted, no end date");
  const kind = e.interval === "year" ? t("Annual plan") : e.interval === "month" ? t("Monthly plan") : undefined;
  if (!e.periodEnd) return kind;
  const date = day(e.periodEnd);
  const when = e.status === "past_due" ? t("Payment overdue") : e.cancelAtPeriodEnd || e.status === "canceled" ? t("Ends on {date}", { date }) : t("Renews on {date}", { date });
  return kind ? `${kind} · ${when}` : when;
}

/**
 * A payment this person started: waiting until the server confirms it (a Pix takes a while), then confirmed. The plan is
 * read again every few seconds meanwhile.
 */
function usePayment(e: Entitlement | undefined) {
  const router = useRouter();
  const { userId } = useCloud();
  const { refresh } = useEntitlement();
  const { checkout: result } = useLocalSearchParams<{ checkout?: string }>();
  const [confirmed, setConfirmed] = useState(false);
  const [, redraw] = useState(0);

  const open = userId ? loadCheckout(cloudKv, userId) : undefined;
  const paid = !!open && !!e && checkoutConfirmed(open, e);
  // `success` without a checkout of this device: paid in another browser.
  const waiting = !!e && !paid && ((!!open && result !== "cancel") || e.billing.pending || (result === "success" && !isPaid(e)));

  const forget = useCallback(() => {
    if (userId) clearCheckout(cloudKv, userId);
    // The result belongs to that checkout: left here, it would answer for the next one.
    router.setParams({ checkout: undefined });
    redraw((n) => n + 1);
  }, [userId, router]);
  useEffect(() => {
    if (paid) setConfirmed(true);
    if (userId && (paid || result === "cancel")) forget();
  }, [userId, paid, result, forget]);

  useEffect(() => {
    if (!waiting) return;
    const poll = setInterval(() => void refresh(), POLL_MS);
    const stop = setTimeout(() => clearInterval(poll), POLL_FOR_MS);
    return () => {
      clearInterval(poll);
      clearTimeout(stop);
    };
  }, [waiting, refresh]);

  return { waiting, confirmed: confirmed && !waiting && !!e && isPaid(e), giveUp: waiting && !e.billing.pending ? forget : undefined };
}

/** The signed-in person's plan, limits and usage, and everything to do about it: subscribe, cancel, ask for a refund. */
export default function Plan() {
  const router = useRouter();
  const goBack = useGoBack();
  const cloud = useCloud();
  const { entitlement: e, fetchedAt, loading, error, refresh } = useEntitlement();
  const payment = usePayment(e);
  const { busy, cancel } = useCancelSubscription();
  const { confirm, dialog } = useConfirm();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const back = <NavHeader title={t("Plan")} onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} />;

  if (!cloud.userId) {
    return (
      <Screen padded={false} style={{ backgroundColor: colors.groupBg }}>
        {back}
        <EmptyState
          title={t("Sign in to see your plan")}
          body={t("Your plan belongs to your account.")}
          action={cloud.configured ? <Button label={t("Sign in")} onPress={() => router.push("/login")} /> : undefined}
        />
      </Screen>
    );
  }

  if (!e) {
    return (
      <Screen padded={false} style={{ backgroundColor: colors.groupBg }}>
        {back}
        {loading || !error ? (
          <Spinner />
        ) : (
          <EmptyState title={t("Could not load your plan")} body={t("Check your internet and try again.")} action={<Button label={t("Try again")} onPress={() => void refresh()} />} />
        )}
      </Screen>
    );
  }

  const pro = e.plan === "pro";
  const { offers, overdue, renews, refundableUntil } = e.billing;
  const canBuy = e.proAvailable && (offers.month !== null || offers.year !== null) && !payment.waiting;
  const buyLabel = !pro ? t("See Ascend Pro") : isPaid(e) && e.interval === "year" ? t("Buy the next year") : t("See plans and prices");
  const canRefund = refundableUntil !== null && refundableUntil > Date.now();
  const routines = e.limits.routines === null
    ? tn(e.usage.routines, "{n} routine · no limit", "{n} routines · no limit")
    : t("{n} of {limit} routines", { n: e.usage.routines, limit: e.limits.routines });

  const cancelRenewal = async () => {
    const ok = await confirm({
      title: t("Cancel the renewal?"),
      body: pro && !overdue && e.periodEnd
        ? t("You keep Pro until {date} and are not charged again. Nothing of yours is deleted.", { date: day(e.periodEnd) })
        : t("You are not charged again. Nothing of yours is deleted."),
      confirmLabel: t("Do not renew"),
      cancelLabel: t("Keep it"),
      danger: true,
    });
    if (ok) await cancel(false);
  };
  const askRefund = async () => {
    const ok = await confirm({
      title: t("Cancel and get your money back?"),
      body: t("You get back everything you paid, and Pro ends now. Your workouts and routines stay."),
      confirmLabel: t("Get a refund"),
      cancelLabel: t("Keep Pro"),
      danger: true,
    });
    if (ok) await cancel(true);
  };

  return (
    <Screen padded={false} style={{ backgroundColor: colors.groupBg }}>
      {back}
      <View style={{ padding: space.lg, gap: space.md }}>
        {payment.waiting ? (
          <Card style={{ borderColor: colors.accent }}>
            <T v="h3">{t("Waiting for your payment")}</T>
            <T color={colors.muted}>{t("Pro turns on by itself as soon as the payment is confirmed. Pix can take a few minutes.")}</T>
            <Button label={t("Check now")} disabled={loading} onPress={() => void refresh()} />
            {payment.giveUp ? <Button label={t("I did not pay")} kind="ghost" onPress={payment.giveUp} /> : null}
          </Card>
        ) : null}
        {payment.confirmed ? (
          <Card style={{ backgroundColor: colors.accentSoft, borderColor: "transparent" }}>
            <T v="h3">{t("Payment confirmed")}</T>
            <T>{t("Pro is on. Good training!")}</T>
          </Card>
        ) : null}
        {overdue ? (
          <Card style={{ backgroundColor: colors.warnSoft, borderColor: "transparent" }}>
            <T v="h3">{t("Your renewal was not paid")}</T>
            <T>
              {pro && e.periodEnd
                ? t("Pro stays on until {date}. Check your card or your Pix authorization with your bank.", { date: day(e.periodEnd) })
                : t("Your account went back to Free. Cancel the renewal below to choose a plan again.")}
            </T>
          </Card>
        ) : null}

        <Card>
          <T v="title">{pro ? "Ascend Pro" : "Ascend Free"}</T>
          {statusLine(e) ? <T color={colors.muted}>{statusLine(e)}</T> : null}
          {e.founder ? <T color={colors.pr}>{t("Founding member")}</T> : null}
          {canBuy ? <Button label={buyLabel} kind={pro && e.status === "granted" ? "secondary" : "primary"} style={{ marginTop: space.sm }} onPress={() => router.push("/pro")} /> : null}
        </Card>
      </View>

      <ListHeader title={t("Usage")} />
      <ListRow icon={<Icon name="list" />} label={t("Routines")} hint={routines} last={!e.features.coach} />
      {e.features.coach ? (
        <ListRow
          icon={<Icon name="spark" />}
          label={t("AI coach")}
          hint={[
            t("{left} of {limit} questions left today", { left: e.usage.coachLeftToday, limit: e.limits.dailyCoach }),
            // The 30-day cap shows only when it is close (D114).
            e.usage.coachLeft30d <= 20 ? tn(e.usage.coachLeft30d, "{n} question left in the last 30 days", "{n} questions left in the last 30 days") : undefined,
            e.usage.coachBonusLeft > 0 ? tn(e.usage.coachBonusLeft, "Bonus: {n} question", "Bonus: {n} questions") : undefined,
          ].filter(Boolean).join("\n")}
          last
        />
      ) : null}

      {renews || canRefund ? (
        <>
          <ListHeader title={t("Subscription")} />
          {renews ? <ListRow icon={<Icon name="x" />} label={t("Cancel renewal")} onPress={busy ? undefined : () => void cancelRenewal()} last={!canRefund} /> : null}
          {canRefund ? (
            <ListRow
              icon={<Icon name="swap" />}
              label={t("Cancel and get a refund")}
              hint={t("Full refund until {date}", { date: day(refundableUntil) })}
              onPress={busy ? undefined : () => void askRefund()}
              last
            />
          ) : null}
        </>
      ) : null}

      <View style={{ padding: space.lg, gap: space.xs }}>
        {error ? <T v="small" color={colors.warn}>{t("Could not update. Showing the last plan saved on this device.")}</T> : null}
        {fetchedAt ? <T v="small" color={colors.faint}>{t("Updated on {date}", { date: day(fetchedAt) })}</T> : null}
      </View>
      {dialog}
    </Screen>
  );
}
