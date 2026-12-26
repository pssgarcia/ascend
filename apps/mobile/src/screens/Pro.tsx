import { Redirect, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useCloud } from "../core/CloudProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { type BillingInterval, type Entitlement, isPaid } from "../core/entitlement";
import { LEGAL_PAGES } from "../core/legalPages";
import { useCheckout, useStartTrial } from "../core/useBilling";
import { useGoBack } from "../core/useGoBack";
import { fmtDate, t, tn } from "../i18n";
import { formatBrl } from "../lib/format";
import { Icon } from "../ui/graphics";
import { Button, Card, Divider, EmptyState, NavHeader, Row, Screen, Spinner, T } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

const day = (ms: number) => fmtDate(ms, { day: "numeric", month: "long" });

/** Ascend Pro: what it adds, the pricing card (D117) and the trial. Only while Pro exists for the person (D120). */
export default function Pro() {
  const router = useRouter();
  const goBack = useGoBack();
  const cloud = useCloud();
  const { entitlement: e, loading, error, refresh } = useEntitlement();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const back = <NavHeader title="Ascend Pro" onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} />;

  if ((cloud.ready && !cloud.userId) || (e && !e.proAvailable)) return <Redirect href="/" />;
  if (!e) {
    return (
      <Screen padded={false}>
        {back}
        {loading || !error ? (
          <Spinner />
        ) : (
          <EmptyState title={t("Could not load your plan")} body={t("Check your internet and try again.")} action={<Button label={t("Try again")} onPress={() => void refresh()} />} />
        )}
      </Screen>
    );
  }

  const { month, year } = e.billing.offers;
  const canTry = e.plan === "free" && !e.trialUsed && !e.billing.overdue;
  return (
    <Screen padded={false}>
      {back}
      <View style={{ padding: space.lg, gap: space.xl, paddingBottom: space.xxl }}>
        <View style={{ gap: space.sm }}>
          <T v="title">{isPaid(e) ? t("Your next year of Pro") : t("A coach that knows your training")}</T>
          <T color={colors.muted}>{t("Ask about your loads, your plateaus and your next workout. And create as many routines as you want.")}</T>
        </View>

        {canTry ? <TrialOffer /> : null}
        <TrialUse e={e} />
        {month !== null || year !== null ? (
          <Pricing month={month} year={year} founderUntil={e.billing.founderUntil} quiet={canTry} />
        ) : (
          <Card>
            <T v="h3">{e.billing.overdue ? t("There is an unpaid renewal") : t("You already have Ascend Pro.")}</T>
            <Button label={t("See my plan")} onPress={() => router.push("/plan")} />
          </Card>
        )}
        <Comparison />
      </View>
    </Screen>
  );
}

function TrialOffer() {
  const router = useRouter();
  const { busy, start } = useStartTrial();
  return (
    <View style={{ gap: space.sm }}>
      <Button label={t("Try Pro for 7 days")} kind="primary" disabled={busy} onPress={() => void start().then((ok) => ok && router.dismissTo("/plan"))} />
      <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Free, no card needed. When it ends you go back to Free and nothing is deleted.")}</T>
    </View>
  );
}

/** What the person did with the trial, while it runs and after it (D117). */
function TrialUse({ e }: { e: Entitlement }) {
  if (!e.trial || isPaid(e) || e.status === "granted") return null;
  const over = e.plan === "free";
  return (
    <Card style={{ backgroundColor: colors.accentSoft, borderColor: "transparent" }}>
      <T v="h3">{over ? t("Your trial ended on {date}", { date: day(e.trial.endsAt) }) : t("Your trial ends on {date}", { date: day(e.trial.endsAt) })}</T>
      {e.trial.coachQuestions > 0 ? <T>{tn(e.trial.coachQuestions, "You asked the coach {n} question.", "You asked the coach {n} questions.")}</T> : null}
      {e.trial.weeklySummaries > 0 ? <T>{tn(e.trial.weeklySummaries, "The coach wrote {n} weekly summary for you.", "The coach wrote {n} weekly summaries for you.")}</T> : null}
      <T v="small" color={colors.muted}>{t("Your routines, workouts and conversations stay with you on Free.")}</T>
    </Card>
  );
}

function Pricing({ month, year, founderUntil, quiet }: { month: number | null; year: number | null; founderUntil: number | null; quiet: boolean }) {
  const [picked, setPicked] = useState<BillingInterval>("year");
  const { busy, buy } = useCheckout();
  const interval: BillingInterval = year === null ? "month" : month === null ? "year" : picked;
  const saving = month !== null && year !== null ? Math.round((1 - year / (month * 12)) * 100) : 0;
  const legal = LEGAL_PAGES as { terms: string } | undefined;

  const details =
    interval === "year"
      ? [
          t("12 months, paid once: Pix, or card in up to 12 interest-free installments"),
          t("Does not renew by itself"),
          t("100 extra coach questions"),
          founderUntil === null ? undefined : t("Bought by {date}: founding member badge, and the same price in the next years", { date: day(founderUntil) }),
        ]
      : [t("Charged every month"), t("Cancel whenever you want: Pro stays until the end of the paid month")];

  return (
    <View style={{ gap: space.md }} accessibilityRole="radiogroup">
      {year !== null ? (
        <PriceOption
          name={t("Annual")}
          tag={month !== null ? t("Best value") : undefined}
          price={t("{price}/month", { price: formatBrl(Math.round(year / 12)) })}
          note={t("{price} per year", { price: formatBrl(year) })}
          saving={saving > 0 ? t("Save {n}%", { n: saving }) : undefined}
          selected={interval === "year"}
          onPress={() => setPicked("year")}
        />
      ) : null}
      {month !== null ? <PriceOption name={t("Monthly")} price={t("{price}/month", { price: formatBrl(month) })} selected={interval === "month"} onPress={() => setPicked("month")} /> : null}

      <View style={{ gap: space.sm }}>
        {details.map((d) => (d ? (
          <Row key={d} style={{ alignItems: "flex-start" }}>
            <Icon name="check" size={18} color={colors.accent} />
            <T style={{ flex: 1 }}>{d}</T>
          </Row>
        ) : null))}
      </View>

      <Button label={interval === "year" ? t("Subscribe to the annual plan") : t("Subscribe to the monthly plan")} kind={quiet ? "secondary" : "primary"} disabled={busy} onPress={() => void buy(interval)} />
      <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Changed your mind within 7 days? You get all your money back.")}</T>
      {legal ? (
        <T v="small" color={colors.accent} accessibilityRole="link" style={{ textAlign: "center" }} onPress={() => void Linking.openURL(legal.terms)}>
          {t("Terms of use")}
        </T>
      ) : null}
    </View>
  );
}

function PriceOption({ name, tag, price, note, saving, selected, onPress }: { name: string; tag?: string; price: string; note?: string; saving?: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={[name, price, note, saving].filter(Boolean).join(", ")}
      accessibilityState={{ checked: selected }}
      style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 2, borderColor: selected ? colors.accent : colors.cardBorder, backgroundColor: colors.card }}
    >
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? colors.accent : colors.faint, alignItems: "center", justifyContent: "center" }}>
        {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Row style={{ flexWrap: "wrap" }}>
          <T v="h3">{name}</T>
          {tag ? (
            <View style={{ backgroundColor: colors.accentSoft, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 2 }}>
              <T v="tiny" color={colors.accent}>{tag}</T>
            </View>
          ) : null}
        </Row>
        <T v="h2" style={{ fontSize: 22 }}>{price}</T>
        {note ? (
          <Row style={{ flexWrap: "wrap" }}>
            <T>{note}</T>
            {saving ? <T color={colors.accent} style={{ fontWeight: "700" }}>{saving}</T> : null}
          </Row>
        ) : null}
      </View>
    </Pressable>
  );
}

function Comparison() {
  const yes = <Icon name="check" size={18} color={colors.accent} />;
  const rows: Array<{ label: string; free: React.ReactNode; pro: React.ReactNode }> = [
    { label: t("Workouts, history and statistics"), free: yes, pro: yes },
    { label: t("When to go up in weight"), free: yes, pro: yes },
    { label: t("Diet"), free: yes, pro: yes },
    { label: t("Routines"), free: t("Up to {n}", { n: 5 }), pro: t("No limit") },
    { label: t("AI coach"), free: "—", pro: t("{n} questions a day", { n: 10 }) },
    { label: t("Workout summary"), free: t("Basic"), pro: t("Full") },
    { label: t("Weekly summary"), free: "—", pro: yes },
  ];
  const cell = (v: React.ReactNode, strong?: boolean) => (
    <View style={{ width: 84, alignItems: "center" }}>
      {typeof v === "string" ? <T v="small" color={strong ? colors.text : colors.muted} style={{ textAlign: "center", fontWeight: strong ? "700" : "400" }}>{v}</T> : v}
    </View>
  );
  return (
    <View style={{ gap: space.sm }}>
      <Row>
        <T v="h2" style={{ flex: 1 }}>{t("What changes")}</T>
        {cell("Free")}
        {cell("Pro", true)}
      </Row>
      {rows.map((r) => (
        <View key={r.label} style={{ gap: space.sm }}>
          <Divider />
          <Row style={{ minHeight: 36 }}>
            <T style={{ flex: 1 }}>{r.label}</T>
            {cell(r.free)}
            {cell(r.pro, true)}
          </Row>
        </View>
      ))}
    </View>
  );
}
