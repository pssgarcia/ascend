import type { FinishReport } from "@ascend/app";
import {
  compareWithPrevious,
  matchPrevious,
  previousOfRoutine,
  routineEvolution,
  toDisplayWeight,
  workoutSetRecords,
  workoutVolume,
  type CompletedExercise,
  type ExerciseComparison,
  type PRType,
  type RoutineEvolution,
} from "@ascend/domain";
import { useRouter } from "expo-router";
import React from "react";
import { View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { useStartTrial } from "../core/useBilling";
import { fmtDate, fmtNum, t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { formatDuration, formatWeightUnit, setsLine } from "../lib/format";
import { exerciseName } from "../lib/names";
import { nextWorkout, type NextExercise } from "../lib/nextWorkout";
import { isBetter, praiseFor } from "../lib/praise";
import { Appear, Confetti, Draw, TALLY_DELAY_MS, TALLY_STEP_MS, TallyBar, useTally } from "../ui/celebrate";
import { Icon, TrendCurve } from "../ui/graphics";
import { Button, Card, Divider, Row, Screen, Section, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

/** Records a person recognises as one. Best set volume and estimated 1RM move with almost every extra rep. */
const SHOWN_RECORDS: readonly PRType[] = ["best_weight", "best_reps", "best_duration", "best_distance"];

interface Line {
  exercise: CompletedExercise;
  before?: CompletedExercise;
  comparison?: ExerciseComparison;
  record?: PRType;
}

/** The end of a workout (docs/specs/pro.md 2.4). Everyone: did I beat last time? Pro: am I getting stronger, and what do I do next? */
export default function WorkoutSummary({ report, onDone, onView }: { report: FinishReport; onDone: () => void; onView: () => void }) {
  const { profile, exercises } = useApp();
  const { entitlement } = useEntitlement();
  const { workout } = report;
  const full = !!entitlement?.proAvailable && entitlement.features.fullPostWorkoutSummary;
  const locked = !!entitlement?.proAvailable && !full && !entitlement.billing.overdue;

  const { data } = useData(async (rt) => {
    const all = await rt.app.history.list();
    const previous = previousOfRoutine(all, workout);
    const before = matchPrevious(workout, previous);
    const comparisons = compareWithPrevious(workout, previous);
    const records = workoutSetRecords(all, workout.id, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg });
    const lines = workout.exercises.map((exercise, i): Line => {
      const set = [...records.entries()].filter(([at]) => at.startsWith(`${i}:`)).flatMap(([, types]) => types);
      return { exercise, before: before[i], comparison: comparisons[i], record: SHOWN_RECORDS.find((r) => set.includes(r)) };
    });
    const preview = workout.routineRef && (await rt.app.session.preview(workout.routineRef.id));
    const heaviest = lines.find((l) => l.record === "best_weight" && l.exercise.exercise.kind === "weight_reps")?.exercise;
    const topKg = heaviest && Math.max(...heaviest.sets.filter((s) => s.type !== "warmup" || profile.warmupSetsCount).map((s) => s.weightKg ?? 0));
    return {
      previous,
      lines,
      praise: praiseFor({
        workouts: all.filter((w) => !w.deleted).length,
        fromRoutine: !!workout.routineRef,
        previousAt: previous?.endedAt,
        comparisons: comparisons.filter((c) => c !== undefined),
        heaviest: heaviest && topKg ? { exercise: exerciseName(heaviest.exercise.exerciseId, heaviest.exercise.name), weight: formatWeightUnit(topKg, profile.weightUnit) } : undefined,
      }),
      evolution: routineEvolution(all, workout),
      next: preview ? nextWorkout(preview, { workouts: all, programs: await rt.app.routines.programs(), exercises, profile, now: workout.endedAt }) : [],
    };
  }, [workout.id]);

  const volume = workoutVolume(workout, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
  const sets = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  const facts = [formatDuration(workout.durationSeconds), tn(sets, "{n} set", "{n} sets")];
  if (volume > 0) facts.push(`${fmtNum(Math.round(toDisplayWeight(volume, profile.weightUnit)))} ${profile.weightUnit}`);
  const compared = data?.lines.filter((l) => l.comparison) ?? [];
  const program = report.programAdvanced;
  const better = compared.filter((l) => isBetter(l.comparison)).length;
  const tallied = TALLY_DELAY_MS + better * TALLY_STEP_MS;

  return (
    <View style={{ flex: 1 }}>
      <Screen
        footer={
          <View style={{ padding: space.lg }}>
            <Button label={t("Done")} kind="primary" onPress={onDone} testID="summary-done" />
          </View>
        }
      >
        <View style={{ gap: 4, paddingTop: space.md }}>
          <Row gap={6}>
            <Icon name="check" size={18} color={colors.accent} strokeWidth={3} />
            <T color={colors.accent} style={{ fontWeight: "700" }}>{report.alreadySaved ? t("Already saved") : t("Workout saved")}</T>
          </Row>
          {data ? (
            <Appear>
              <T style={{ fontSize: 32, lineHeight: 38, fontWeight: "800" }} accessibilityRole="header">{data.praise.title}</T>
              {data.praise.body ? <T style={{ marginTop: space.sm }}>{data.praise.body}</T> : null}
            </Appear>
          ) : null}
          <T v="small" color={colors.muted} style={{ marginTop: space.sm }}>{[workout.title, ...facts].join(" · ")}</T>
          {report.warnings.includes("too_short") ? <T v="small" color={colors.warn}>{t("This workout was very short.")}</T> : null}
        </View>

        {better > 0 ? <Score better={better} total={compared.length} /> : null}
        {full && data?.evolution ? <Evolution evolution={data.evolution} delay={tallied} /> : null}
        {full && data?.next.length ? <Next exercises={data.next} /> : null}
        {full && entitlement?.features.coach ? <AskCoach /> : null}
        {data?.previous && compared.length > 0 ? <Today lines={data.lines} previousAt={data.previous.endedAt} /> : null}
        {data && locked ? <LockedPart evolution={data.evolution} delay={tallied} /> : null}

        {program ? <T v="small" color={colors.muted}>{t('Next up in "{name}": {label}.', { name: program.name, label: program.slots[program.nextIndex]?.label ?? "" })}</T> : null}
        {report.routineUpdated ? <T v="small" color={colors.muted}>{t("The routine now uses today's weights.")}</T> : null}
        <Button label={t("View workout")} kind="ghost" onPress={onView} />
      </Screen>
      {data?.praise.big ? <Confetti delay={tallied} /> : null}
    </View>
  );
}

/** The answer in one glance: how many exercises went above last time. Left out when none did: the list below already says it. */
function Score({ better, total }: { better: number; total: number }) {
  const count = useTally(better);
  return (
    <View style={{ gap: space.md, paddingVertical: space.md }} testID="summary-score">
      <Row gap={space.md}>
        <T style={{ fontSize: 56, lineHeight: 60, fontWeight: "800" }} color={colors.accent} accessibilityLabel={String(better)}>{String(count)}</T>
        <T v="h2" style={{ flex: 1 }}>{tn(total, "of {n} exercise above your last workout", "of {n} exercises above your last workout")}</T>
      </Row>
      <Row gap={4}>
        {Array.from({ length: total }, (_, i) => (
          <TallyBar key={i} filled={i < count} />
        ))}
      </Row>
    </View>
  );
}

function Today({ lines, previousAt }: { lines: Line[]; previousAt: number }) {
  const { profile } = useApp();
  const sign = (n: number) => (n > 0 ? "+" : "-");
  const delta = (c: ExerciseComparison): string => {
    if (c.weightKg !== undefined) return `${sign(c.weightKg)}${formatWeightUnit(Math.abs(c.weightKg), profile.weightUnit)}`;
    if (c.reps !== undefined) return `${sign(c.reps)}${tn(Math.abs(c.reps), "{n} rep", "{n} reps")}`;
    if (c.seconds !== undefined) return `${sign(c.seconds)}${formatDuration(Math.abs(c.seconds))}`;
    if (c.sets !== undefined) return `${sign(c.sets)}${tn(Math.abs(c.sets), "{n} set", "{n} sets")}`;
    return t("Same");
  };
  const working = (e: CompletedExercise) => setsLine(e.exercise.kind, e.sets.filter((s) => s.type !== "warmup"), profile);
  const ordered = [...lines.filter((l) => isBetter(l.comparison)), ...lines.filter((l) => !isBetter(l.comparison))];
  return (
    <Section title={t("Today against {date}", { date: fmtDate(previousAt, { day: "numeric", month: "long" }) })}>
      <Card style={{ gap: space.md }}>
        {ordered.map(({ exercise: e, before, comparison: c, record }, k) => (
          <React.Fragment key={k}>
            {k > 0 ? <Divider /> : null}
            <Row gap={space.md} style={{ alignItems: "flex-start" }}>
              <View style={{ flex: 1, gap: 2 }}>
                <T style={{ fontWeight: "600" }}>{exerciseName(e.exercise.exerciseId, e.exercise.name)}</T>
                <T v="small">{working(e)}</T>
                {before && c && c.outcome !== "same" ? <T v="small" color={colors.muted}>{t("before: {sets}", { sets: working(before) })}</T> : null}
                {record ? (
                  <Row gap={4}>
                    <Icon name="medal" size={16} color={colors.pr} />
                    <T v="small" color={colors.pr} style={{ fontWeight: "600" }}>{t("Record: {what}", { what: L.pr(record).toLowerCase() })}</T>
                  </Row>
                ) : null}
              </View>
              {c ? <T color={isBetter(c) ? colors.accent : colors.muted} style={{ fontWeight: "700" }}>{delta(c)}</T> : null}
            </Row>
          </React.Fragment>
        ))}
      </Card>
    </Section>
  );
}

const percent = (gain: number) => `+${fmtNum(gain * 100, gain < 0.1 ? 1 : 0)}%`;

function Evolution({ evolution, delay }: { evolution: RoutineEvolution; delay: number }) {
  const { gain, weeks, top, points } = evolution;
  return (
    <Card style={{ gap: space.md, backgroundColor: colors.accentSoft, borderColor: "transparent" }}>
      {gain > 0 ? (
        <View>
          <T style={{ fontSize: 40, lineHeight: 46, fontWeight: "800" }} color={colors.accent}>{percent(gain)}</T>
          <T style={{ fontWeight: "600" }}>{tn(weeks, "stronger in this routine in {n} week", "stronger in this routine in {n} weeks")}</T>
        </View>
      ) : (
        <T v="h3">{tn(weeks, "Your best marks in this routine have not moved in {n} week", "Your best marks in this routine have not moved in {n} weeks")}</T>
      )}
      <Draw delay={delay}>
        <TrendCurve values={points.map((p) => p.value)} />
      </Draw>
      {top ? <T v="small">{t("Growing the most: {exercise}, {gain}", { exercise: exerciseName(top.exerciseId, top.name), gain: percent(top.gain) })}</T> : null}
      <T v="small" color={colors.muted}>{t("Average of the best estimated 1RM of each exercise, from the weights and reps you logged.")}</T>
    </Card>
  );
}

function Next({ exercises }: { exercises: NextExercise[] }) {
  const { profile } = useApp();
  const text = (n: NextExercise): { target: string; why?: string } => {
    if (!n.change) return { target: setsLine(n.exercise.kind, n.sets, profile) };
    const weight = formatWeightUnit(n.change.toKg, profile.weightUnit);
    if (n.change.kind === "up") return { target: t("Go up to {weight}", { weight }), why: t("You reached the top of the rep range in every set.") };
    return {
      target: t("Go back to {weight}", { weight }),
      why: n.change.kind === "stalled" ? t("No progress in the last workouts. Take a step back to go up again.") : t("The last workouts were below your best. Take a step back to go up again."),
    };
  };
  return (
    <Section title={t("Your next workout")}>
      <Card style={{ gap: space.md }}>
        {exercises.map((n, k) => {
          const { target, why } = text(n);
          const up = n.change?.kind === "up";
          const color = up ? colors.accent : n.change ? colors.warn : undefined;
          return (
            <React.Fragment key={k}>
              {k > 0 ? <Divider /> : null}
              <Row gap={space.md} style={{ alignItems: "flex-start" }}>
                <Icon name={up ? "arrowUp" : n.change ? "arrowDown" : "chevronRight"} size={20} color={color ?? colors.faint} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T v="small" color={colors.muted}>{exerciseName(n.exercise.exerciseId, n.exercise.name)}</T>
                  <T style={{ fontWeight: "700" }} color={color}>{target}</T>
                  {why ? <T v="small">{why}</T> : null}
                </View>
              </Row>
            </React.Fragment>
          );
        })}
      </Card>
    </Section>
  );
}

function AskCoach() {
  const router = useRouter();
  return (
    <Button
      label={t("Ask the coach about this workout")}
      icon={<Icon name="spark" size={18} color={colors.accent} />}
      onPress={() => router.push({ pathname: "/coach", params: { ask: t("How was my workout today, and what should I focus on in the next one?") } })}
    />
  );
}

/** The Pro part for Free people (docs/specs/pro.md 1.6): their own curve, without the numbers. Starting the trial opens it right here. */
function LockedPart({ evolution, delay }: { evolution?: RoutineEvolution; delay: number }) {
  const router = useRouter();
  const { entitlement } = useEntitlement();
  const trial = useStartTrial();
  const grew = !!evolution && evolution.gain > 0;
  return (
    <Card style={{ gap: space.md }}>
      <Row gap={6}>
        <Icon name="lock" size={16} color={colors.accent} />
        <T v="tiny" color={colors.accent}>ASCEND PRO</T>
      </Row>
      <T v="h2">{grew ? t("You got stronger in this routine. See how much.") : t("Know what to do in your next workout")}</T>
      {grew ? (
        <Draw delay={delay}>
          <TrendCurve values={evolution.points.map((p) => p.value)} height={72} />
        </Draw>
      ) : null}
      <T color={colors.muted}>{t("Pro shows how much you grew, when to go up, hold or step back in each exercise, and has a coach to ask about it.")}</T>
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
