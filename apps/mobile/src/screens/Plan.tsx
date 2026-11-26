import { useRouter } from "expo-router";
import React, { useEffect } from "react";
import { View } from "react-native";
import { useCloud } from "../core/CloudProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import type { Entitlement } from "../core/entitlement";
import { fmtDate, t, tn } from "../i18n";
import { Icon } from "../ui/graphics";
import { Button, Card, EmptyState, ListHeader, ListRow, NavHeader, Screen, Spinner, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

const day = (ms: number) => fmtDate(ms, { day: "numeric", month: "long", year: "numeric" });

/** One line about the plan's state: renewal, end of a cancelled period, trial or grant. */
function statusLine(e: Entitlement): string | undefined {
  if (e.plan === "free") return t("Up to {n} routines. The AI coach and the summaries are in Pro.", { n: e.limits.routines ?? 5 });
  if (e.status === "trialing" && e.source === "trial") return e.periodEnd ? t("Trial until {date}", { date: day(e.periodEnd) }) : t("Trial");
  if (e.status === "granted") return e.periodEnd ? t("Access granted until {date}", { date: day(e.periodEnd) }) : t("Access granted, no end date");
  const kind = e.interval === "year" ? t("Annual plan") : e.interval === "month" ? t("Monthly plan") : undefined;
  if (!e.periodEnd) return kind;
  const when = e.cancelAtPeriodEnd || e.status === "canceled" ? t("Ends on {date}", { date: day(e.periodEnd) }) : t("Renews on {date}", { date: day(e.periodEnd) });
  return kind ? `${kind} · ${when}` : when;
}

/** The signed-in person's plan, limits and usage (PR-03). Read-only: subscribing comes with the checkout. */
export default function Plan() {
  const router = useRouter();
  const cloud = useCloud();
  const { entitlement: e, fetchedAt, loading, error, refresh } = useEntitlement();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const back = <NavHeader title={t("Plan")} onBack={() => router.back()} backIcon={<Icon name="arrowLeft" size={26} />} />;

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
  const routines = e.limits.routines === null
    ? tn(e.usage.routines, "{n} routine · no limit", "{n} routines · no limit")
    : t("{n} of {limit} routines", { n: e.usage.routines, limit: e.limits.routines });

  return (
    <Screen padded={false} style={{ backgroundColor: colors.groupBg }}>
      {back}
      <View style={{ padding: space.lg }}>
        <Card>
          <T v="title">{pro ? "Ascend Pro" : "Ascend Free"}</T>
          {statusLine(e) ? <T color={colors.muted}>{statusLine(e)}</T> : null}
          {e.founder ? <T color={colors.pr}>{t("Founding member")}</T> : null}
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

      <View style={{ padding: space.lg, gap: space.xs }}>
        {error ? <T v="small" color={colors.warn}>{t("Could not update. Showing the last plan saved on this device.")}</T> : null}
        {fetchedAt ? <T v="small" color={colors.faint}>{t("Updated on {date}", { date: day(fetchedAt) })}</T> : null}
      </View>
    </Screen>
  );
}
