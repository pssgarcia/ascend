import { setLabels, type CompletedExercise } from "@ascend/domain";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useAction, useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { fetchSharedWorkout, setPendingShared, type SharedWorkout as Shared } from "../core/sharedWorkout";
import { useRoutineLimit } from "../core/useRoutineLimit";
import { fmtDate, t } from "../i18n";
import { formatDuration, formatWeightUnit, setSummary } from "../lib/format";
import { exerciseName, workoutTitle } from "../lib/names";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { BrandMark, Icon } from "../ui/graphics";
import { Button, IconButton, Row, Screen, Spinner, T } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

/** What the link of a shared workout opens (docs/specs/pro.md 2.6), with or without an account. */
export default function SharedWorkout() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const { rt, profile } = useApp();
  const cloud = useCloud();
  const act = useAction();
  const [busy, setBusy] = useState(false);
  const { ensureRoom, dialog } = useRoutineLimit();
  const [shared, setShared] = useState<Shared | null>();
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    setShared(undefined);
    fetchSharedWorkout(token).then(setShared, () => setFailed(true));
  }, [token]);
  useEffect(load, [load]);

  const signUp = () => router.push("/signup?from=workout");
  const save = async (s: Shared) => {
    if (!cloud.email) {
      setPendingShared(token);
      signUp();
      return;
    }
    if (!(await ensureRoom())) return;
    setBusy(true);
    const routine = await act(() => rt.app.routines.createFromShared(s.workout, workoutTitle(s.workout)));
    setBusy(false);
    if (routine) router.replace(`/routine-detail/${routine.id}`);
  };

  return (
    <Screen
      padded={false}
      footer={shared ? (
        <View style={{ gap: space.sm, padding: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
          <Button label={t("Save this workout to my routines")} kind="primary" disabled={busy || !cloud.ready} onPress={() => void save(shared)} />
          {cloud.ready && !cloud.email ? <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Free. No account? You create one in a moment.")}</T> : null}
        </View>
      ) : undefined}
    >
      <Row gap={space.sm} style={{ minHeight: 56, paddingHorizontal: space.lg, backgroundColor: colors.header, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
        <BrandMark size={26} />
        <T v="h3" style={{ flex: 1 }}>Ascend</T>
        {!cloud.ready ? null : cloud.email ? (
          <IconButton icon={<Icon name="x" size={24} />} label={t("Close")} onPress={() => router.replace("/")} />
        ) : (
          <Button small label={t("Create account")} onPress={signUp} />
        )}
      </Row>
      <View style={{ padding: space.lg, gap: space.lg }}>
        {failed ? (
          <>
            <T color={colors.muted}>{t("The workout could not be opened. Check your connection.")}</T>
            <Button label={t("Try again")} onPress={load} />
          </>
        ) : shared === undefined ? (
          <Spinner />
        ) : shared === null ? (
          <>
            <T v="h2">{t("This workout is not available")}</T>
            <T color={colors.muted}>{t("It may have been deleted, or it is still being saved. Try again in a moment.")}</T>
            <Button label={t("Try again")} onPress={load} />
          </>
        ) : (
          <Workout shared={shared} profile={{ ...profile, weightUnit: shared.unit }} />
        )}
      </View>
      {dialog}
    </Screen>
  );
}

function Workout({ shared: { name, workout, volumeKg, records, unit }, profile }: { shared: Shared; profile: Parameters<typeof setSummary>[2] }) {
  const date = fmtDate(workout.endedAt, { day: "numeric", month: "short" });
  const sets = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  return (
    <>
      <View style={{ gap: 2 }}>
        <T color={colors.muted}>{name ? t("{name} trained on {date}", { name, date }) : date}</T>
        <T v="title">{workoutTitle(workout)}</T>
      </View>
      <Row gap={space.xl} style={{ flexWrap: "wrap" }}>
        <Stat label={t("Time")} value={formatDuration(workout.durationSeconds)} />
        {volumeKg > 0 ? <Stat label={t("Volume")} value={formatWeightUnit(Math.round(volumeKg), unit)} /> : null}
        <Stat label={t("Sets")} value={String(sets)} />
      </Row>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
      {workout.exercises.map((e, i) => <Exercise key={i} exercise={e} record={records.includes(e.exercise.exerciseId)} profile={profile} />)}
    </>
  );
}

function Exercise({ exercise: e, record, profile }: { exercise: CompletedExercise; record: boolean; profile: Parameters<typeof setSummary>[2] }) {
  const name = exerciseName(e.exercise.exerciseId, e.exercise.name);
  const labels = setLabels(e.sets);
  const weights = e.sets.map((s) => (s.type === "warmup" ? 0 : (s.weightKg ?? 0)));
  const best = record ? weights.indexOf(Math.max(...weights)) : -1;
  return (
    <View style={{ gap: space.sm }}>
      <Row gap={space.md}>
        <ExerciseThumb exercise={{ ...e.exercise, name }} />
        <T v="h3" style={{ flex: 1 }}>{name}</T>
      </Row>
      {e.sets.map((s, i) => (
        <Row key={i} gap={space.lg} style={{ paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.sm, backgroundColor: i % 2 === 1 ? colors.surface : "transparent" }}>
          <T color={colors.muted} style={{ width: 24 }}>{labels[i]}</T>
          <T style={{ flex: 1, fontWeight: "600" }}>{setSummary(e.exercise.kind, s, profile)}</T>
          {i === best ? <T v="small" color={colors.prInk} style={{ fontWeight: "700" }}>{t("Weight record")}</T> : null}
        </Row>
      ))}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2 }}>
      <T v="small" color={colors.muted}>{label}</T>
      <T style={{ fontSize: 19, fontWeight: "700" }}>{value}</T>
    </View>
  );
}
