import type { FinishReport } from "@ascend/app";
import { SIMPLIFIED_GROUPS, compareWithPrevious, muscleDistribution, previousOfRoutine, toDisplayWeight, workoutSetRecords, workoutVolume, type CompletedWorkout, type ExerciseComparison, type ExerciseKind, type PRType } from "@ascend/domain";
import { exerciseSignal, type ProgressSignalKind } from "@ascend/tutor";
import { useRouter } from "expo-router";
import React from "react";
import { View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { useStartTrial } from "../core/useBilling";
import { fmtDate, fmtNum, t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { formatDuration, formatWeightUnit } from "../lib/format";
import { exerciseName } from "../lib/names";
import { weekStart } from "../lib/weekly";
import { Icon, ProgressBar, type IconName } from "../ui/graphics";
import { Button, Card, Divider, Row, Screen, Section, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

/** The engine reads more load, reps or time as better: not true of help on assisted exercises, nor of runs. */
const TREND_KINDS: readonly ExerciseKind[] = ["weight_reps", "reps_only", "bodyweight_reps", "duration", "weight_duration"];

const setCount = (w: CompletedWorkout) => w.exercises.reduce((n, e) => n + e.sets.length, 0);

/** The end of a workout (docs/specs/pro.md 2.4): the day's numbers, what beat the last time and, with Pro, trend, muscles and week. */
export default function WorkoutSummary({ report, onDone, onView }: { report: FinishReport; onDone: () => void; onView: () => void }) {
  const { profile } = useApp();
  const { entitlement } = useEntitlement();
  const { workout } = report;
  const full = !!entitlement?.proAvailable && entitlement.features.fullPostWorkoutSummary;
  const locked = !!entitlement?.proAvailable && !full && !entitlement.billing.overdue;
  const volumeOf = (w: CompletedWorkout) => workoutVolume(w, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
  const volumeText = (kg: number) => `${fmtNum(Math.round(toDisplayWeight(kg, profile.weightUnit)))} ${profile.weightUnit}`;

  const { data } = useData(async (rt) => {
    const all = await rt.app.history.list();
    const previous = previousOfRoutine(all, workout);
    const records = workout.exercises.map(() => [] as PRType[]);
    for (const [at, types] of workoutSetRecords(all, workout.id, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg })) records[Number(at.split(":")[0])]!.push(...types);
    const week = weekStart(workout.endedAt, profile.weekStartsOn);
    return {
      previous,
      comparisons: compareWithPrevious(workout, previous),
      records,
      trends: workout.exercises.map((e): ProgressSignalKind => (TREND_KINDS.includes(e.exercise.kind) ? exerciseSignal(all, e.exercise.exerciseId, workout.endedAt).kind : "insufficient_data")),
      week: all.filter((w) => w.endedAt <= workout.endedAt && weekStart(w.endedAt, profile.weekStartsOn) === week),
    };
  }, [workout.id]);

  const recordCount = data?.records.flat().length ?? 0;
  return (
    <Screen
      footer={
        <View style={{ padding: space.lg }}>
          <Button label={t("Done")} kind="primary" onPress={onDone} testID="summary-done" />
        </View>
      }
    >
      <View style={{ alignItems: "center", paddingVertical: space.lg, gap: space.sm }}>
        <Icon name="check" size={48} color={colors.accent} strokeWidth={3} />
        <T v="title">{report.alreadySaved ? t("Already saved") : t("Workout saved")}</T>
        <T color={colors.muted}>{workout.title}</T>
      </View>
      <Card>
        <Row style={{ justifyContent: "space-around" }}>
          <Stat label={t("Duration")} value={formatDuration(workout.durationSeconds)} />
          <Stat label={t("Sets")} value={String(setCount(workout))} />
          <Stat label={t("Volume")} value={volumeText(volumeOf(workout))} />
          {recordCount > 0 ? <Stat label={t("Records")} value={String(recordCount)} color={colors.pr} /> : null}
        </Row>
      </Card>
      {report.warnings.includes("too_short") ? <T v="small" color={colors.warn}>{t("This workout was very short.")}</T> : null}

      {data ? <Exercises workout={workout} previous={data.previous} comparisons={data.comparisons} records={data.records} trends={full ? data.trends : undefined} /> : null}
      {data && full ? <Muscles workout={workout} week={data.week} /> : null}
      {data && full ? <Week workout={workout} week={data.week} volumeOf={volumeOf} volumeText={volumeText} /> : null}
      {locked ? <LockedPart /> : null}

      {report.routineUpdated ? (
        <Card style={{ backgroundColor: colors.infoSoft, borderColor: colors.info }}>
          <T v="h3">{t("Routine updated")}</T>
          <T v="small" color={colors.muted}>{t('"{name}" now uses the weights from this workout (version {version}). Earlier versions are kept, and this workout is unchanged by future edits.', { name: report.routineUpdated.name, version: report.routineUpdated.version })}</T>
        </Card>
      ) : null}
      {report.programAdvanced ? (
        <Card>
          <T v="h3">{t("Program advanced")}</T>
          <T v="small" color={colors.muted}>{t('Next up in "{name}": {label}.', { name: report.programAdvanced.name, label: report.programAdvanced.slots[report.programAdvanced.nextIndex]?.label ?? "" })}</T>
        </Card>
      ) : null}
      <Button label={t("View workout")} onPress={onView} />
    </Screen>
  );
}

const beat = (c: ExerciseComparison | undefined) => c?.outcome === "more_load" || c?.outcome === "more_reps";

function Exercises({ workout, previous, comparisons, records, trends }: { workout: CompletedWorkout; previous?: CompletedWorkout; comparisons: Array<ExerciseComparison | undefined>; records: PRType[][]; trends?: ProgressSignalKind[] }) {
  const { profile } = useApp();
  const compared = comparisons.filter(Boolean).length;
  const better = comparisons.filter(beat).length;
  const trendOf = (i: number) => (trends ? TREND[trends[i]!] : undefined);
  const rows = workout.exercises.flatMap((e, i) => (comparisons[i] || records[i]!.length || trendOf(i) ? [{ e, i }] : []));

  const deltaText = (c: ExerciseComparison): string => {
    const sign = (n: number) => (n > 0 ? "+" : "-");
    if (c.weightKg !== undefined) return `${sign(c.weightKg)}${formatWeightUnit(Math.abs(c.weightKg), profile.weightUnit)}`;
    if (c.reps !== undefined) return `${sign(c.reps)}${tn(Math.abs(c.reps), "{n} rep", "{n} reps")}`;
    if (c.seconds !== undefined) return `${sign(c.seconds)}${formatDuration(Math.abs(c.seconds))}`;
    if (c.sets !== undefined) return `${sign(c.sets)}${tn(Math.abs(c.sets), "{n} set", "{n} sets")}`;
    return t("Same");
  };

  return (
    <>
      {rows.length > 0 ? (
        <Section title={compared > 0 ? t("Compared with last time") : t("Exercises")}>
          {compared > 0 ? (
            <T color={better > 0 ? colors.accent : colors.muted} style={{ fontWeight: "600" }} testID="summary-better">
              {better > 0
                ? tn(compared, "You beat your last workout in {better} of {n} exercise.", "You beat your last workout in {better} of {n} exercises.", { better })
                : t("No exercise went above last time today.")}
            </T>
          ) : null}
          {previous && compared > 0 ? <T v="small" color={colors.muted}>{t("Last time: {date}", { date: fmtDate(previous.endedAt, { day: "numeric", month: "long" }) })}</T> : null}
          <Card style={{ gap: space.sm }}>
            {rows.map(({ e, i }, k) => {
              const c = comparisons[i];
              const trend = trendOf(i);
              return (
                <View key={i} style={{ gap: space.sm }}>
                  {k > 0 ? <Divider /> : null}
                  <Row gap={space.md} style={{ alignItems: "flex-start" }}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <T style={{ fontWeight: "600" }}>{exerciseName(e.exercise.exerciseId, e.exercise.name)}</T>
                      {records[i]!.length ? <Note icon="medal" color={colors.pr} text={records[i]!.map(L.pr).join(", ")} /> : null}
                      {trend ? <Note icon={trend.icon} color={colors.muted} text={t(trend.label)} /> : null}
                    </View>
                    {c ? <T color={beat(c) ? colors.accent : colors.muted} style={{ fontWeight: "700" }}>{deltaText(c)}</T> : null}
                  </Row>
                </View>
              );
            })}
          </Card>
        </Section>
      ) : null}
      {trends && !trends.some((k) => TREND[k]) ? <T v="small" color={colors.muted}>{t("The trend of an exercise shows up after 3 workouts with it.")}</T> : null}
      {workout.routineRef && !previous ? <T v="small" color={colors.muted}>{t("Next time you do this routine, you will see here what you beat.")}</T> : null}
    </>
  );
}

const TREND: Partial<Record<ProgressSignalKind, { icon: IconName; label: string }>> = {
  progressing: { icon: "arrowUp", label: "Trend: going up" },
  stalled: { icon: "minus", label: "Trend: flat" },
  regressing: { icon: "arrowDown", label: "Trend: going down" },
};

function Note({ icon, color, text }: { icon: IconName; color: string; text: string }) {
  return (
    <Row gap={6}>
      <Icon name={icon} size={16} color={color} />
      <T v="small" color={color} style={{ flex: 1 }}>{text}</T>
    </Row>
  );
}

function Muscles({ workout, week }: { workout: CompletedWorkout; week: CompletedWorkout[] }) {
  const { profile } = useApp();
  const opts = { includeWarmups: profile.warmupSetsCount };
  const today = muscleDistribution([workout], opts);
  const total = muscleDistribution(week, opts);
  const groups = SIMPLIFIED_GROUPS.filter((g) => today[g] > 0).sort((a, b) => today[b] - today[a]);
  if (groups.length === 0) return null;
  const top = Math.max(...groups.map((g) => today[g]));
  return (
    <Section title={t("Muscles today")}>
      <Card style={{ gap: space.md }}>
        {groups.map((g) => (
          <View key={g} style={{ gap: 6 }}>
            <Row style={{ justifyContent: "space-between" }}>
              <T style={{ fontWeight: "600" }}>{L.group(g)}</T>
              <T v="small" color={colors.muted}>{tn(today[g], "{sets} set · {week} this week", "{sets} sets · {week} this week", { sets: fmtNum(today[g], 1), week: fmtNum(total[g], 1) })}</T>
            </Row>
            <ProgressBar value={today[g] / top} />
          </View>
        ))}
        <T v="small" color={colors.muted}>{t("A set counts half for the secondary muscles.")}</T>
      </Card>
    </Section>
  );
}

function Week({ workout, week, volumeOf, volumeText }: { workout: CompletedWorkout; week: CompletedWorkout[]; volumeOf: (w: CompletedWorkout) => number; volumeText: (kg: number) => string }) {
  const sum = (of: (w: CompletedWorkout) => number) => week.reduce((n, w) => n + of(w), 0);
  const sets = sum(setCount);
  const volume = sum(volumeOf);
  return (
    <Section title={t("Your week so far")}>
      <Card style={{ gap: space.md }}>
        <Row style={{ justifyContent: "space-around" }}>
          <Stat label={t("Workouts")} value={String(week.length)} />
          <Stat label={t("Sets")} value={String(sets)} />
          <Stat label={t("Volume")} value={volumeText(volume)} />
        </Row>
        {week.length > 1 ? (
          <T v="small" color={colors.muted} style={{ textAlign: "center" }}>
            {volume > 0
              ? t("Today: {sets}% of the sets and {volume}% of the volume.", { sets: Math.round((setCount(workout) / sets) * 100), volume: Math.round((volumeOf(workout) / volume) * 100) })
              : t("Today: {sets}% of the sets.", { sets: Math.round((setCount(workout) / sets) * 100) })}
          </T>
        ) : null}
      </Card>
    </Section>
  );
}

/** The Pro part for Free people (docs/specs/pro.md 1.6). Starting the trial opens it right here. */
function LockedPart() {
  const router = useRouter();
  const { entitlement } = useEntitlement();
  const trial = useStartTrial();
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ gap: 2 }}>
        <T v="tiny" color={colors.accent}>ASCEND PRO</T>
        <T v="h3">{t("See the full summary")}</T>
      </View>
      {[t("The trend of each exercise: up, flat or down"), t("Sets per muscle, today and this week"), t("How much today added to your week")].map((text) => (
        <Row key={text} gap={space.md}>
          <Icon name="lock" size={18} color={colors.muted} />
          <T style={{ flex: 1 }}>{text}</T>
        </Row>
      ))}
      {entitlement?.trialUsed ? (
        <Button label={t("See Ascend Pro")} onPress={() => router.push("/pro")} />
      ) : (
        <>
          <Button label={t("Try Pro for 7 days")} disabled={trial.busy} onPress={() => void trial.start()} />
          <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Free, no card needed.")}</T>
        </>
      )}
    </Card>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ alignItems: "center" }}>
      <T v="h2" color={color}>{value}</T>
      <T v="tiny" color={colors.muted}>{label.toUpperCase()}</T>
    </View>
  );
}
