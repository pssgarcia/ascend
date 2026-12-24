import { setLabels, workoutVolume, type CompletedWorkout, type ExerciseDefinition } from "@ascend/domain";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";
import { useAction, useApp, useData } from "../core/AppProvider";
import { canTrainHere } from "../core/device";
import { useStartWorkout } from "../core/useStartWorkout";
import { fmtDate, fmtNum, t, tn } from "../i18n";
import { FIELDS_BY_KIND, fieldLabel, formatDuration, formatRest, targetText } from "../lib/format";
import { defName, exerciseName } from "../lib/names";
import { Icon, LineChart } from "../ui/graphics";
import { ActionSheet, Button, Chip, EmptyState, IconButton, NavHeader, Row, Screen, Spinner, T, setTypeColor } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { RirInfo } from "../ui/RirInfo";
import { useRoutineLimit } from "../core/useRoutineLimit";
import { confirmDeleteRoutine } from "../core/deleteRoutine";
import { useGoBack } from "../core/useGoBack";

const DAY = 86_400_000;
type Metric = "volume" | "reps" | "duration";

/** Read-only routine page: start button, progress of past workouts from this routine, and the planned sets. */
export default function RoutineDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/train");
  const { rt, profile } = useApp();
  const act = useAction();
  const { begin, confirm, dialog } = useStartWorkout();
  const limit = useRoutineLimit();
  const [metric, setMetric] = useState<Metric>("volume");
  const [menu, setMenu] = useState(false);

  const { data, loading } = useData(
    async (r) => {
      const routine = await r.app.routines.get(id);
      if (!routine) return { routine };
      const since = Date.now() - 92 * DAY;
      const workouts = (await r.app.history.list()).filter((w) => w.routineRef?.id === id && w.endedAt >= since).sort((a, b) => a.endedAt - b.endedAt);
      const defs: Record<string, ExerciseDefinition | undefined> = {};
      for (const e of routine.exercises) defs[e.exerciseId] = await r.app.exercises.get(e.exerciseId);
      return { routine, workouts, defs };
    },
    [id],
    { cacheKey: `routine-detail:${id}` },
  );

  const value = (w: CompletedWorkout): number => {
    if (metric === "duration") return Math.round(w.durationSeconds / 60);
    if (metric === "reps") return w.exercises.reduce((n, e) => n + e.sets.reduce((m, s) => m + (s.reps ?? 0), 0), 0);
    const kg = workoutVolume(w, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
    return Math.round(profile.weightUnit === "kg" ? kg : kg * 2.20462);
  };
  const fmt = (v: number) => (metric === "duration" ? formatDuration(v * 60) : metric === "reps" ? tn(v, "{n} rep", "{n} reps") : `${fmtNum(v)} ${profile.weightUnit}`);

  if (loading) return <Screen><Spinner /></Screen>;
  const routine = data?.routine;
  if (!routine || !data.workouts || !data.defs) {
    return (
      <Screen padded={false}>
        <NavHeader title={t("Routine")} onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} />
        <EmptyState title={t("Routine not found")} />
      </Screen>
    );
  }
  const { workouts, defs } = data;
  const points = workouts.map((w) => ({ x: w.endedAt, y: value(w) }));
  const last = workouts[workouts.length - 1];

  return (
    <Screen padded={false}>
      <NavHeader
        title={t("Routine")}
        onBack={goBack}
        backIcon={<Icon name="arrowLeft" size={26} />}
        right={<IconButton icon={<Icon name="more" size={24} strokeWidth={3} />} label={t("Options for {name}", { name: routine.name })} onPress={() => setMenu(true)} />}
      />
      <View style={{ padding: space.lg, gap: space.lg }}>
        <View style={{ gap: 4 }}>
          <T v="title" style={{ fontSize: 28 }}>{routine.name}</T>
          <T color={colors.muted}>{`${tn(routine.exercises.length, "{n} exercise", "{n} exercises")} · ${t("version {n}", { n: routine.version })}`}</T>
        </View>
        {canTrainHere() ? (
          <Button label={t("Start routine")} kind="primary" onPress={() => void begin({ kind: "routine", routineId: routine.id })} testID="routine-start" />
        ) : (
          // A computer's browser does not start workouts (D77).
          <Row gap={space.sm}>
            <Icon name="phone" size={18} color={colors.muted} />
            <T color={colors.muted}>{t("Start this routine in the app on your phone.")}</T>
          </Row>
        )}

        <View style={{ gap: space.sm }}>
          <Row style={{ justifyContent: "space-between" }}>
            <Row gap={6} style={{ flex: 1, flexWrap: "wrap" }}>
              <T v="h2">{last ? fmt(value(last)) : "—"}</T>
              {last ? <T v="h3" color={colors.accent} style={{ fontWeight: "400" }}>{fmtDate(last.endedAt, { day: "numeric", month: "short" })}</T> : null}
            </Row>
            <T color={colors.muted}>{t("Last 3 months")}</T>
          </Row>
          <LineChart points={points} formatY={(v) => (metric === "volume" ? fmtNum(Math.round(v)) : metric === "duration" ? `${Math.round(v)}m` : String(Math.round(v)))} emptyLabel={t("Finish this routine twice to see your progress")} />
          <Row>
            {(
              [
                { v: "volume", l: t("Volume") },
                { v: "reps", l: t("Reps") },
                { v: "duration", l: t("Duration") },
              ] as const
            ).map((x) => (
              <Chip key={x.v} label={x.l} selected={metric === x.v} onPress={() => setMetric(x.v)} />
            ))}
          </Row>
        </View>

        <Row style={{ justifyContent: "space-between", marginTop: space.sm }}>
          <T color={colors.muted} style={{ fontSize: 17 }}>{t("Exercises")}</T>
          <Pressable onPress={() => router.push(`/routine/${routine.id}`)} accessibilityRole="button" hitSlop={8}>
            <T color={colors.accent} style={{ fontSize: 17 }}>{t("Edit routine")}</T>
          </Pressable>
        </Row>

        {routine.exercises.map((ex) => {
          const def = defs[ex.exerciseId];
          const name = def ? defName(def) : exerciseName(ex.exerciseId, t("Exercise"));
          const kind = def?.kind ?? "weight_reps";
          const fields = FIELDS_BY_KIND[kind];
          const labels = setLabels(ex.sets);
          return (
            <View key={ex.id} style={{ gap: space.md }}>
              <Pressable onPress={() => router.push(`/exercise/${encodeURIComponent(ex.exerciseId)}`)} accessibilityRole="button" accessibilityLabel={t("{name} details", { name })} style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <ExerciseThumb exercise={{ exerciseId: ex.exerciseId, name, equipment: def?.equipment, primaryMuscle: def?.primaryMuscle, isCustom: def?.isCustom }} />
                <T v="h3" style={{ flex: 1, fontSize: 17, fontWeight: "700" }}>{name}</T>
              </Pressable>
              {ex.notes ? <T color={colors.muted}>{ex.notes}</T> : null}
              <RirInfo notes={ex.notes} />
              <Row gap={6}>
                <Icon name="timer" size={20} color={colors.rest} />
                <T color={colors.rest}>{ex.restSeconds ? t("Rest timer: {time}", { time: formatRest(ex.restSeconds) }) : t("Rest timer: off")}</T>
              </Row>
              <View>
                <Row gap={space.sm} style={{ paddingHorizontal: space.sm, paddingBottom: 6 }}>
                  <T v="tiny" color={colors.faint} style={{ width: 40 }} numberOfLines={1} adjustsFontSizeToFit>{t("SET")}</T>
                  {fields.map((f) => (
                    <T key={f} v="tiny" color={colors.faint} style={{ flex: 1 }}>{fieldLabel(f, kind, profile).toUpperCase()}</T>
                  ))}
                </Row>
                {ex.sets.map((s, j) => (
                  <Row key={j} gap={space.sm} style={{ paddingHorizontal: space.sm, minHeight: 40, borderRadius: radius.sm, backgroundColor: j % 2 === 1 ? colors.surface : "transparent" }}>
                    <T v="h3" color={setTypeColor(s.type)} style={{ width: 40 }}>{labels[j]}</T>
                    {fields.map((f) => (
                      <T key={f} style={{ flex: 1 }}>{targetText(f, kind, s.target, profile) || "–"}</T>
                    ))}
                  </Row>
                ))}
              </View>
            </View>
          );
        })}
        {routine.notes ? <T color={colors.muted}>{routine.notes}</T> : null}
        <T v="small" color={colors.faint} style={{ textAlign: "center" }}>
          {workouts.length > 0 ? tn(workouts.length, "{n} workout from this routine in the last 3 months", "{n} workouts from this routine in the last 3 months") : t("No workouts from this routine in the last 3 months")}
        </T>
      </View>

      <ActionSheet
        visible={menu}
        onClose={() => setMenu(false)}
        title={routine.name}
        actions={[
          { label: t("Duplicate routine"), icon: <Icon name="copy" size={24} />, onPress: async () => { if (await limit.ensureRoom()) void act(() => rt.app.routines.duplicate(routine.id)); } },
          { label: t("Edit routine"), icon: <Icon name="edit" size={24} />, onPress: () => router.push(`/routine/${routine.id}`) },
          {
            label: t("Archive routine"),
            icon: <Icon name="x" size={24} color={colors.danger} />,
            danger: true,
            onPress: async () => {
              if (await confirm({ title: t('Archive "{name}"?', { name: routine.name }), body: t("It disappears from the list. Past workouts are not affected."), confirmLabel: t("Archive"), danger: true })) {
                if (await act(() => rt.app.routines.archive(routine.id))) goBack();
              }
            },
          },
          {
            label: t("Delete routine"),
            icon: <Icon name="trash" size={24} color={colors.danger} />,
            danger: true,
            onPress: async () => {
              if (await confirmDeleteRoutine(routine, { rt, act, confirm })) goBack();
            },
          },
        ]}
      />
      {dialog}
      {limit.dialog}
    </Screen>
  );
}
