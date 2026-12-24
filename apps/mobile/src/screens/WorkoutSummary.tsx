import type { FinishReport } from "@ascend/app";
import { routineEvolution, toDisplayWeight, workoutVolume, type RoutineEvolution } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { useStartTrial } from "../core/useBilling";
import { fmtNum, t, tn } from "../i18n";
import { formatDuration, formatWeightUnit, setsLine } from "../lib/format";
import { exerciseName, workoutTitle } from "../lib/names";
import { nextWorkout, type NextExercise } from "../lib/nextWorkout";
import { heaviestRecord, platesOf, workoutLines, type Plate } from "../lib/pile";
import { isBetter, praiseFor } from "../lib/praise";
import { AppIcon } from "../ui/appIcons";
import { Appear, Confetti, Draw, Pop, Reveal, useReveal } from "../ui/celebrate";
import { Icon, TrendCurve } from "../ui/graphics";
import { Button, Card, Divider, Row, Screen, Section, T } from "../ui/kit";
import { PlatePile } from "../ui/PlatePile";
import { ShareWorkout } from "../ui/ShareWorkout";
import { colors, MIN_TOUCH, space } from "../ui/theme";

/** The blocks below the pile wait this long after the share icons. */
const BLOCKS_AFTER_MS = 350;
/** A curve starts once its card has risen. */
const CURVE_DELAY_MS = 250;
const ROW_STEP_MS = 130;

/** The end of a workout (docs/specs/pro.md 2.4). Everyone: did I beat last time? Pro: am I getting stronger, and what do I do next? */
export default function WorkoutSummary({ report, onDone, onView }: { report: FinishReport; onDone: () => void; onView: () => void }) {
  const { profile, exercises } = useApp();
  const { entitlement } = useEntitlement();
  const { workout } = report;
  const full = !!entitlement?.proAvailable && entitlement.features.fullPostWorkoutSummary;
  const locked = !!entitlement?.proAvailable && !full && !entitlement.billing.overdue;
  const { Scope, scroll } = useReveal();
  const [landed, setLanded] = useState(false);
  const [settled, setSettled] = useState(false);
  const [sharing, setSharing] = useState(false);
  useEffect(() => {
    if (!landed) return;
    const timer = setTimeout(() => setSettled(true), BLOCKS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [landed]);

  const { data } = useData(async (rt) => {
    const all = await rt.app.history.list();
    const { previous, lines } = workoutLines(all, workout, profile);
    const comparisons = lines.flatMap((l) => l.comparison ?? []);
    const heaviest = heaviestRecord(lines, profile);
    const preview = workout.routineRef && (await rt.app.session.preview(workout.routineRef.id));
    return {
      plates: platesOf(lines, profile),
      better: comparisons.filter(isBetter).length,
      compared: comparisons.length,
      praise: praiseFor({
        workouts: all.filter((w) => !w.deleted).length,
        fromRoutine: !!workout.routineRef,
        previousAt: previous?.endedAt,
        comparisons,
        heaviest: heaviest && { exercise: exerciseName(heaviest.exercise.exercise.exerciseId, heaviest.exercise.exercise.name), weight: formatWeightUnit(heaviest.weightKg, profile.weightUnit) },
      }),
      evolution: routineEvolution(all, workout),
      next: preview ? nextWorkout(preview, { workouts: all, programs: await rt.app.routines.programs(), exercises, profile, now: workout.endedAt }) : [],
    };
  }, [workout.id]);

  const volume = workoutVolume(workout, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
  const sets = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  const facts = [formatDuration(workout.durationSeconds), tn(sets, "{n} set", "{n} sets")];
  if (volume > 0) facts.push(`${fmtNum(Math.round(toDisplayWeight(volume, profile.weightUnit)))} ${profile.weightUnit}`);
  const program = report.programAdvanced;

  return (
    <Scope>
      <Screen
        scrollProps={scroll}
        footer={
          <View style={{ padding: space.lg }}>
            <Button label={t("Done")} onPress={onDone} testID="summary-done" />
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
          <T v="small" color={colors.muted} style={{ marginTop: space.sm }}>{[workoutTitle(workout), ...facts].join(" · ")}</T>
          {report.warnings.includes("too_short") ? <T v="small" color={colors.warn}>{t("This workout was very short.")}</T> : null}
        </View>

        {data ? <PlatePile plates={data.plates} onDone={() => setLanded(true)} onPress={onView} label={pileLabel(data)} /> : null}
        {data ? (
          <Reveal ready={landed}>
            <View style={{ alignItems: "center", gap: space.sm }}>
              <T style={{ fontWeight: "700" }}>{t("Share it:")}</T>
              <Row gap={space.xl}>
                <Pop><AppIcon app="Instagram" onPress={() => setSharing(true)} /></Pop>
                <Pop delay={150}><AppIcon app="WhatsApp" onPress={() => setSharing(true)} /></Pop>
                <Pop delay={300}><AppIcon app="X" onPress={() => setSharing(true)} /></Pop>
              </Row>
            </View>
          </Reveal>
        ) : null}
        {full && data?.evolution ? <Reveal ready={settled}><Evolution evolution={data.evolution} /></Reveal> : null}
        {full && (data?.next.length || entitlement?.features.coach) ? <Reveal ready={settled}><Next exercises={data?.next ?? []} coach={!!entitlement?.features.coach} /></Reveal> : null}
        {data && locked ? <Reveal ready={settled}><LockedPart evolution={data.evolution} /></Reveal> : null}
        {program || report.routineUpdated ? (
          <Reveal ready={settled}>
            {program ? <T v="small" color={colors.muted}>{t('Next up in "{name}": {label}.', { name: program.name, label: program.slots[program.nextIndex]?.label ?? "" })}</T> : null}
            {report.routineUpdated ? <T v="small" color={colors.muted}>{t("The routine now uses today's weights.")}</T> : null}
          </Reveal>
        ) : null}
      </Screen>
      {data?.praise.big && landed ? <Confetti /> : null}
      <ShareWorkout workout={workout} visible={sharing} onClose={() => setSharing(false)} />
    </Scope>
  );
}

/** The pile is a drawing, so a screen reader hears it as one sentence. Pressing it opens the workout. */
function pileLabel({ plates, better, compared }: { plates: Plate[]; better: number; compared: number }): string {
  const summary = better > 0 ? [tn(compared, "{better} of {n} exercise above your last workout", "{better} of {n} exercises above your last workout", { better })] : [];
  return [...summary, ...[...plates].reverse().map((p) => [p.name, p.value].filter(Boolean).join(": ")), t("View workout")].join(". ");
}

const percent = (gain: number) => `+${fmtNum(gain * 100, gain < 0.1 ? 1 : 0)}%`;

function Evolution({ evolution }: { evolution: RoutineEvolution }) {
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
      <Draw delay={CURVE_DELAY_MS}>
        <TrendCurve values={points.map((p) => p.value)} />
      </Draw>
      {top ? <T v="small">{t("Growing the most: {exercise}, {gain}", { exercise: exerciseName(top.exerciseId, top.name), gain: percent(top.gain) })}</T> : null}
      <T v="small" color={colors.muted}>{t("Average of the best estimated 1RM of each exercise, from the weights and reps you logged. A lighter load does not count.")}</T>
    </Card>
  );
}

function Next({ exercises, coach }: { exercises: NextExercise[]; coach: boolean }) {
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
  const rows = exercises.map((n) => {
    const { target, why } = text(n);
    const up = n.change?.kind === "up";
    const color = up ? colors.accent : n.change ? colors.warn : undefined;
    return (
      <Row gap={space.md} style={{ alignItems: "flex-start" }}>
        <Icon name={up ? "arrowUp" : n.change ? "arrowDown" : "chevronRight"} size={20} color={color ?? colors.faint} />
        <View style={{ flex: 1, gap: 2 }}>
          <T v="small" color={colors.muted}>{exerciseName(n.exercise.exerciseId, n.exercise.name)}</T>
          <T style={{ fontWeight: "700" }} color={color}>{target}</T>
          {why ? <T v="small">{why}</T> : null}
        </View>
      </Row>
    );
  });
  if (coach) rows.push(<AskCoach />);
  const card = (
    <Card style={{ gap: space.md }}>
      {rows.map((row, k) => (
        <Appear key={k} delay={(k + 1) * ROW_STEP_MS}>
          <View style={{ gap: space.md }}>
            {k > 0 ? <Divider /> : null}
            {row}
          </View>
        </Appear>
      ))}
    </Card>
  );
  return exercises.length ? <Section title={t("Your next workout")}>{card}</Section> : card;
}

function AskCoach() {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("Ask the coach")}
      onPress={() => router.push({ pathname: "/coach", params: { ask: t("How was my workout today, and what should I focus on in the next one?") } })}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: MIN_TOUCH, marginVertical: -space.sm, opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="spark" size={20} color={colors.accent} />
      <T color={colors.accent} style={{ flex: 1, fontWeight: "700" }}>{t("Ask the coach")}</T>
      <Icon name="chevronRight" size={20} color={colors.accent} />
    </Pressable>
  );
}

/** The Pro part for Free people (docs/specs/pro.md 1.6): their own curve, without the numbers. Starting the trial opens it right here. */
function LockedPart({ evolution }: { evolution?: RoutineEvolution }) {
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
        <Draw delay={CURVE_DELAY_MS}>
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
