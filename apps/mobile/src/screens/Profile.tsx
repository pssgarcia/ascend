import { workoutRecordCounts, workoutVolume, type CompletedWorkout, type UserProfile } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import type { Runtime } from "../core/runtime";
import { useGoBack } from "../core/useGoBack";
import { fmtDate, fmtNum, t, tn } from "../i18n";
import { formatDuration } from "../lib/format";
import { weeklyTotals } from "../lib/weekly";
import { BarChart, Icon } from "../ui/graphics";
import { Card, Chip, EmptyState, IconButton, NavHeader, Row, Screen, Spinner, SurfaceButton, T } from "../ui/kit";
import { colors, space } from "../ui/theme";
import { WorkoutPost } from "../ui/WorkoutPost";

const WEEKS = 13;
const FEED_LIMIT = 10;
type Metric = "duration" | "volume" | "reps";

/** Cached and prefetched at start-up (tabs layout), so the page opens filled. */
export const PROFILE_DATA_KEY = "profile";
export const loadProfileData = (profile: UserProfile) => async (rt: Runtime) => {
  const [stats, list] = await Promise.all([rt.app.history.stats(-new Date().getTimezoneOffset(), WEEKS), rt.app.history.list()]);
  return { stats, list, records: workoutRecordCounts(list, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg }) };
};

/** Profile: totals, weekly chart, shortcuts to statistics and the exercise library, and recent workouts. */
export default function Profile() {
  const router = useRouter();
  const goBack = useGoBack();
  const { profile } = useApp();
  const [metric, setMetric] = useState<Metric>("duration");
  const { data, loading } = useData(loadProfileData(profile), [], { cacheKey: PROFILE_DATA_KEY });

  const value = (w: CompletedWorkout): number => {
    if (metric === "duration") return w.durationSeconds / 3600;
    if (metric === "reps") return w.exercises.reduce((n, e) => n + e.sets.reduce((m, s) => m + (s.reps ?? 0), 0), 0);
    const kg = workoutVolume(w, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
    return profile.weightUnit === "kg" ? kg : kg * 2.20462;
  };
  const headline = (v: number) =>
    metric === "duration" ? formatDuration(Math.round(v * 3600)) : metric === "reps" ? tn(Math.round(v), "{n} rep", "{n} reps") : `${fmtNum(Math.round(v))} ${profile.weightUnit}`;

  const weeks = data ? weeklyTotals(data.list, WEEKS, profile.weekStartsOn, value) : [];
  const thisWeek = weeks[weeks.length - 1]?.value ?? 0;
  const totalSeconds = data?.list.reduce((n, w) => n + w.durationSeconds, 0) ?? 0;

  return (
    <Screen padded={false}>
      <NavHeader title={t("Profile")} onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} right={<IconButton icon={<Icon name="gear" size={26} />} label={t("Settings")} onPress={() => router.push("/settings")} />} />
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.lg }}>

        <Pressable onPress={() => router.push("/your-name")} accessibilityRole="button" accessibilityLabel={profile.displayName ? t("Change your name") : t("Add your name")} testID="profile-name">
          <T v="h2" color={profile.displayName ? colors.text : colors.accent}>{profile.displayName ?? t("Add your name")}</T>
        </Pressable>

        <PlanCard />

        {loading || !data ? <Spinner /> : null}

        {data ? (
          <Row gap={space.xl}>
            <HeaderStat label={t("Workouts")} value={String(data.stats.totalWorkouts)} />
            <HeaderStat label={t("Week streak")} value={String(data.stats.streakWeeks)} />
            <HeaderStat label={t("Total time")} value={formatDuration(totalSeconds)} />
          </Row>
        ) : null}

        {data && data.list.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <Row gap={6}>
                <T v="h2">{headline(thisWeek)}</T>
                <T v="h3" color={colors.muted} style={{ fontWeight: "400" }}>{t("this week")}</T>
              </Row>
              <T color={colors.muted}>{t("Last 3 months")}</T>
            </Row>
            <BarChart values={weeks.map((w) => Math.round(w.value * 10) / 10)} labels={weeks.map((w, i) => (i % 3 === 0 ? fmtDate(w.start, { day: "numeric", month: "short" }) : ""))} height={160} highlightLast={false} showValues={false} />
            <Row>
              {(
                [
                  { v: "duration", l: t("Duration") },
                  { v: "volume", l: t("Volume") },
                  { v: "reps", l: t("Reps") },
                ] as const
              ).map((x) => (
                <Chip key={x.v} label={x.l} selected={metric === x.v} onPress={() => setMetric(x.v)} />
              ))}
            </Row>
          </View>
        ) : null}

        <View style={{ gap: space.md }}>
          <T color={colors.muted} style={{ fontSize: 17 }}>{t("Dashboard")}</T>
          <Row gap={space.md}>
            <SurfaceButton label={t("Statistics")} icon={<Icon name="chart" size={22} />} style={{ flex: 1 }} onPress={() => router.push("/statistics")} />
            <SurfaceButton label={t("Exercises")} icon={<Icon name="dumbbell" size={22} />} style={{ flex: 1 }} onPress={() => router.push("/exercises")} />
          </Row>
          <SurfaceButton label={t("Send feedback")} icon={<Icon name="compose" size={22} />} onPress={() => router.push("/feedback")} />
        </View>

        <T color={colors.muted} style={{ fontSize: 17 }}>{t("Workouts")}</T>
      </View>

      {data && data.list.length === 0 ? <EmptyState title={t("Nothing to show yet")} body={t("Log a few workouts and your streak, weekly consistency, muscle balance and personal records will appear here.")} /> : null}
      {data?.list.slice(0, FEED_LIMIT).map((w, idx) => (
        <WorkoutPost key={w.id} workout={w} records={data.records.get(w.id) ?? 0} profile={profile} separated={idx > 0} onOpen={(id) => router.push(`/history/${id}`)} />
      ))}
      {data && data.list.length > FEED_LIMIT ? (
        <View style={{ padding: space.lg }}>
          <T v="small" color={colors.faint} style={{ textAlign: "center" }}>{t("Older workouts are on the Home tab.")}</T>
        </View>
      ) : null}
    </Screen>
  );
}

/** The plan, or the invitation to Pro for Free people; nothing while Pro does not exist for the person (D120). */
function PlanCard() {
  const router = useRouter();
  const { entitlement: e } = useEntitlement();
  if (!e?.proAvailable) return null;
  const pro = e.plan === "pro";
  const title = pro ? t("Your plan: Pro") : "Ascend Pro";
  const body = pro ? undefined : e.trialUsed ? t("AI coach and unlimited routines.") : t("AI coach and unlimited routines. Try it for 7 days, no card needed.");
  return (
    <Card accessibilityLabel={title} onPress={() => router.push(pro ? "/plan" : "/pro")} style={{ flexDirection: "row", alignItems: "center", gap: space.md, ...(pro ? null : { backgroundColor: colors.accentSoft, borderColor: "transparent" }) }}>
      <Icon name="star" size={22} color={colors.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <T v="h3">{title}</T>
        {body ? <T v="small" color={colors.muted}>{body}</T> : null}
        {e.founder ? <T v="small" color={colors.pr}>{t("Founding member")}</T> : null}
      </View>
      <Icon name="chevronRight" size={18} color={colors.muted} />
    </Card>
  );
}

function HeaderStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2 }}>
      <T color={colors.muted}>{label}</T>
      <T style={{ fontSize: 18 }}>{value}</T>
    </View>
  );
}
