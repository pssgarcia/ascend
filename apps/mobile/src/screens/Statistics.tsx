import { SIMPLIFIED_GROUPS, roundTo, toDisplayWeight, type ExerciseRecords } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useWide } from "../core/device";
import { useGoBack } from "../core/useGoBack";
import { fmtNum, t } from "../i18n";
import { L } from "../i18n/labels";
import { formatDateShort, formatDuration } from "../lib/format";
import { exerciseName } from "../lib/names";
import { BarChart, Icon, ProgressBar } from "../ui/graphics";
import { Card, EmptyState, Header, NavHeader, Row, Screen, Section, Segmented, Spinner, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

const DAY = 86_400_000;

type Range = "4" | "8" | "12";

/** Statistics: totals, weekly consistency, muscle balance and main lifts. */
export default function Statistics() {
  const router = useRouter();
  const goBack = useGoBack();
  // Desktop: the side navigation already leads here and away, so no back button, and the title sits on the left as
  // on the other pages of the side navigation.
  const wide = useWide();
  const { profile } = useApp();
  const [range, setRange] = useState<Range>("8");
  const weeks = Number(range);
  const { data, loading } = useData(
    async (rt) => {
      const stats = await rt.app.history.stats(-new Date().getTimezoneOffset(), weeks);
      const workouts = await rt.app.history.list();
      const recent = workouts.filter((w) => w.endedAt >= Date.now() - 120 * DAY);
      const counts = new Map<string, { name: string; n: number }>();
      for (const w of recent) for (const e of w.exercises) counts.set(e.exercise.exerciseId, { name: exerciseName(e.exercise.exerciseId, e.exercise.name), n: (counts.get(e.exercise.exerciseId)?.n ?? 0) + 1 });
      const top = [...counts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6);
      const lifts: Array<{ id: string; name: string; records: ExerciseRecords }> = [];
      for (const [id, v] of top) lifts.push({ id, name: v.name, records: await rt.app.history.records(id) });
      const totalSeconds = workouts.reduce((n, w) => n + w.durationSeconds, 0);
      return { stats, lifts, totalSeconds };
    },
    [weeks],
    { cacheKey: `statistics:${weeks}` },
  );

  const w = (kg: number) => `${fmtNum(roundTo(toDisplayWeight(kg, profile.weightUnit), 1), 1)} ${profile.weightUnit}`;

  const stats = data?.stats;
  const groupTotal = stats ? Math.max(1, ...SIMPLIFIED_GROUPS.map((g) => stats.muscleDistribution[g])) : 1;
  const weekLabels = stats ? stats.workoutsPerWeek.map((_, i) => (i === stats.workoutsPerWeek.length - 1 ? t("now") : `-${stats.workoutsPerWeek.length - 1 - i}${t("w")}`)) : [];

  return (
    <Screen padded={false}>
      {wide ? null : <NavHeader title={t("Statistics")} onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} />}
      <View style={{ padding: space.lg, gap: space.md, paddingBottom: space.xxl }}>
      {wide ? <Header title={t("Statistics")} /> : null}

      {loading || !data || !stats ? (
        <Spinner />
      ) : stats.totalWorkouts === 0 ? (
        <EmptyState title={t("Nothing to show yet")} body={t("Log a few workouts and your streak, weekly consistency, muscle balance and personal records will appear here.")} />
      ) : (
        <>
          <Row style={{ alignItems: "stretch" }}>
            <StatTile value={String(stats.totalWorkouts)} label={t("WORKOUTS")} />
            <StatTile value={String(stats.streakWeeks)} label={t("WEEK STREAK")} color={colors.accent} />
            <StatTile value={formatTotalTime(data.totalSeconds)} label={t("TOTAL TIME")} />
          </Row>

          <Segmented<Range>
            options={[
              { value: "4", label: t("4 weeks") },
              { value: "8", label: t("8 weeks") },
              { value: "12", label: t("12 weeks") },
            ]}
            value={range}
            onChange={setRange}
          />

          <Section title={t("Workouts per week")}>
            <Card>
              <BarChart values={stats.workoutsPerWeek} labels={weekLabels} />
            </Card>
          </Section>

          <Section title={t("Sets by muscle group")}>
            <Card>
              {SIMPLIFIED_GROUPS.map((g) => (
                <View key={g} style={{ gap: 4 }}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <T>{L.group(g)}</T>
                    <T color={colors.muted}>{fmtNum(roundTo(stats.muscleDistribution[g], 1), 1)}</T>
                  </Row>
                  <ProgressBar value={stats.muscleDistribution[g] / groupTotal} />
                </View>
              ))}
            </Card>
          </Section>

          <Section title={t("Your main lifts")}>
            {data.lifts.map((l) => {
              const best = l.records.best_1rm ?? l.records.best_weight ?? Object.values(l.records)[0];
              return (
                <Card key={l.id} onPress={() => router.push(`/exercise/${encodeURIComponent(l.id)}`)} accessibilityLabel={l.name}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <View style={{ flex: 1 }}>
                      <T v="h3">{l.name}</T>
                      {best ? <T v="small" color={colors.muted}>{best.type === "best_1rm" ? t("Est. 1RM {value}", { value: w(best.value) }) : best.type === "best_weight" ? t("Heaviest {value}", { value: w(best.value) }) : t("Best {value}", { value: fmtNum(Math.round(best.value)) })} · {formatDateShort(best.achievedAt)}</T> : null}
                    </View>
                    <Icon name="chevronRight" size={18} color={colors.faint} />
                  </Row>
                </Card>
              );
            })}
          </Section>
        </>
      )}

      </View>
    </Screen>
  );
}

/** Whole hours once past an hour ("12h"), minutes below ("45min"): short enough for a third of the screen. */
function formatTotalTime(seconds: number): string {
  return seconds >= 3600 ? `${Math.floor(seconds / 3600)}h` : formatDuration(seconds);
}

function StatTile({ value, label, color }: { value: string; label: string; color?: string }) {
  return (
    <Card style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: space.sm }}>
      <T v="title" color={color} numberOfLines={1} adjustsFontSizeToFit>{value}</T>
      <T v="tiny" color={colors.muted} style={{ textAlign: "center" }}>{label}</T>
    </Card>
  );
}
