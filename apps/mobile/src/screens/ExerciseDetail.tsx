import { celebratedPRTypes, formatClock, roundTo, toDisplayDistance, toDisplayWeight, type CompletedWorkout, type ExerciseDefinition, type ExerciseRecords, type ProgressMetric, type ProgressPoint } from "@ascend/domain";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useAction, useApp } from "../core/AppProvider";
import { useGoBack } from "../core/useGoBack";
import { fmtNum, t } from "../i18n";
import { L } from "../i18n/labels";
import { defName, workoutTitle } from "../lib/names";
import { formatDate, formatDateShort, setSummary } from "../lib/format";
import { Icon, LineChart } from "../ui/graphics";
import { Button, Card, Chip, EmptyState, Header, Row, Screen, Section, Sheet, Spinner, T, TextField, useConfirm } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";
import { ExerciseFigure } from "../illustrations/ExerciseFigure";
import { ExerciseLoop } from "../illustrations/ExercisePhoto";
import { figureFor } from "../illustrations/figures";

const metricLabel = (m: ProgressMetric): string => ({ weight: t("Heaviest"), one_rm: t("Est. 1RM"), volume: t("Volume"), reps: t("Best reps"), duration: t("Longest time"), distance: t("Distance") })[m];
const DAY = 86_400_000;

const METRICS_BY_KIND: Record<string, ProgressMetric[]> = {
  weight_reps: ["one_rm", "weight", "volume"],
  bodyweight_reps: ["reps", "weight", "volume"],
  bodyweight_assisted_reps: ["reps", "weight"],
  reps_only: ["reps"],
  duration: ["duration"],
  weight_duration: ["duration", "weight"],
  distance_duration: ["distance", "duration"],
  short_distance_weight: ["weight", "distance"],
  floors_duration: ["duration"],
  steps_duration: ["duration"],
};

export default function ExerciseDetail() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = decodeURIComponent(params.id ?? "");
  const router = useRouter();
  const { rt, profile, rev } = useApp();
  const { width } = useWindowDimensions();
  const act = useAction();
  const { confirm, dialog } = useConfirm();
  const [def, setDef] = useState<ExerciseDefinition | null | undefined>(undefined);
  const [sessions, setSessions] = useState<Array<{ w: CompletedWorkout; sets: CompletedWorkout["exercises"][number]["sets"]; kind: ExerciseDefinition["kind"] }>>([]);
  const [records, setRecords] = useState<ExerciseRecords>({});
  const [metric, setMetric] = useState<ProgressMetric | undefined>();
  const [range, setRange] = useState<"3m" | "1y" | "all">("1y");
  const [points, setPoints] = useState<ProgressPoint[]>([]);
  const [activeMetric, setActiveMetric] = useState<ProgressMetric>("weight");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const d = await rt.app.exercises.get(id);
      const all = await rt.app.history.list();
      const mine = all.filter((w) => w.exercises.some((e) => e.exercise.exerciseId === id));
      const recs = await rt.app.history.records(id);
      const since = range === "3m" ? Date.now() - 90 * DAY : range === "1y" ? Date.now() - 365 * DAY : undefined;
      const prog = await rt.app.history.progress(id, metric, since);
      if (!alive) return;
      setDef(d ?? null);
      if (d) setName(defName(d));
      setSessions(mine.flatMap((w) => w.exercises.filter((e) => e.exercise.exerciseId === id).map((e) => ({ w, sets: e.sets, kind: e.exercise.kind }))));
      setRecords(recs);
      setPoints(prog.points);
      setActiveMetric(prog.metric);
    })();
    return () => {
      alive = false;
    };
  }, [rt, id, rev, metric, range]);

  if (def === undefined) return <Screen><Spinner /></Screen>;
  if (def === null) {
    return (
      <Screen>
        <Header title={t("Exercise")} left={<Back />} />
        <EmptyState title={t("Exercise not found")} body={t("It may have been removed.")} />
      </Screen>
    );
  }

  const fmtY = (v: number): string => {
    if (activeMetric === "duration") return formatClock(v);
    if (activeMetric === "reps") return String(Math.round(v));
    if (activeMetric === "distance") return fmtNum(roundTo(toDisplayDistance(v, profile.distanceUnit), 2));
    return fmtNum(roundTo(toDisplayWeight(v, profile.weightUnit), 1), 1);
  };
  const fmtRecord = (type: string, v: number): string => {
    if (type === "best_duration") return formatClock(v);
    if (type === "best_reps" || type === "most_floors" || type === "most_steps") return String(Math.round(v));
    if (type === "best_distance") return `${fmtNum(roundTo(toDisplayDistance(v, profile.distanceUnit), 2))} ${profile.distanceUnit}`;
    return `${fmtNum(roundTo(toDisplayWeight(v, profile.weightUnit), 1), 1)} ${profile.weightUnit}`;
  };
  const metrics = METRICS_BY_KIND[def.kind] ?? ["weight"];
  const shownRecords = celebratedPRTypes(def.kind).flatMap((type) => records[type] ?? []);

  return (
    <Screen>
      <Header title={defName(def)} subtitle={`${L.muscle(def.primaryMuscle)}${def.secondaryMuscles.length ? ` · ${def.secondaryMuscles.map(L.muscle).join(", ")}` : ""}`} left={<Back />} />
      {figureFor(def.id) ? (
        <View style={{ alignSelf: "center", borderRadius: radius.lg, overflow: "hidden" }} accessible accessibilityLabel={t("How to do {name}", { name: defName(def) })}>
          <ExerciseLoop
            exerciseId={def.id}
            size={Math.min(360, width - 2 * space.lg)}
            radius={radius.lg}
            fallback={
              <View testID="exercise-figure">
                <ExerciseFigure spec={figureFor(def.id)!} muscle={def.primaryMuscle} secondary={def.secondaryMuscles} size={Math.min(360, width - 2 * space.lg)} />
              </View>
            }
          />
        </View>
      ) : null}
      <Row style={{ flexWrap: "wrap" }}>
        <Chip label={L.equipment(def.equipment)} />
        <Chip label={L.kind(def.kind)} />
        {def.isCustom ? <Chip label={t("custom")} tone="info" /> : null}
        {def.archived ? <Chip label={t("archived")} tone="warn" /> : null}
      </Row>

      <Section title={t("Progress")}>
        <Card>
          <Row style={{ flexWrap: "wrap" }}>
            {metrics.map((m) => <Chip key={m} label={metricLabel(m)} selected={activeMetric === m} onPress={() => setMetric(m)} />)}
          </Row>
          <LineChart points={points.map((p) => ({ x: p.at, y: p.value }))} formatY={fmtY} />
          <Row>
            {(["3m", "1y", "all"] as const).map((r) => <Chip key={r} label={r === "all" ? t("All time") : r === "3m" ? t("3 months") : t("1 year")} selected={range === r} onPress={() => setRange(r)} />)}
          </Row>
        </Card>
      </Section>

      <Section title={t("Personal records")}>
        {shownRecords.length === 0 ? (
          <T color={colors.muted}>{t("No records yet. They appear after you log this exercise.")}</T>
        ) : (
          <Card>
            {shownRecords.map((r) => (
              <Row key={r.type} style={{ justifyContent: "space-between" }}>
                <Row>
                  <Icon name="trophy" size={16} color={colors.pr} />
                  <T>{L.pr(r.type)}</T>
                </Row>
                <View style={{ alignItems: "flex-end" }}>
                  <T style={{ fontWeight: "700" }}>{fmtRecord(r.type, r.value)}</T>
                  <T v="small" color={colors.faint}>{formatDateShort(r.achievedAt)}</T>
                </View>
              </Row>
            ))}
          </Card>
        )}
      </Section>

      <Section title={t("History ({n})", { n: sessions.length })}>
        {sessions.length === 0 ? <T color={colors.muted}>{t("Not logged yet.")}</T> : null}
        {sessions.map(({ w, sets, kind }, i) => (
          <Card key={`${w.id}-${i}`} onPress={() => router.push(`/history/${w.id}`)}>
            <Row style={{ justifyContent: "space-between" }}>
              <T v="h3">{workoutTitle(w)}</T>
              <T v="small" color={colors.muted}>{formatDate(w.endedAt)}</T>
            </Row>
            {sets.map((s, j) => (
              <T key={j} v="small" color={colors.muted}>{{ warmup: "W ", dropset: "D ", failure: "F ", backoff: "B ", cluster: "C ", normal: "" }[s.type]}{setSummary(kind, s, profile)}</T>
            ))}
          </Card>
        ))}
      </Section>

      {def.isCustom ? (
        <Row>
          <Button label={t("Rename")} onPress={() => setEditing(true)} style={{ flex: 1 }} />
          <Button
            label={def.archived ? t("Restore") : t("Archive")}
            kind={def.archived ? "secondary" : "danger"}
            onPress={async () => {
              if (def.archived || (await confirm({ title: t('Archive "{name}"?', { name: defName(def) }), body: t("It is hidden from pickers. Past workouts keep it."), confirmLabel: t("Archive"), danger: true }))) await act(() => rt.app.exercises.archive(def.id, !def.archived));
            }}
            style={{ flex: 1 }}
          />
        </Row>
      ) : null}

      <Sheet visible={editing} onClose={() => setEditing(false)} title={t("Rename exercise")} footer={<Button label={t("Save")} kind="primary" onPress={async () => { if (await act(() => rt.app.exercises.updateCustom(def.id, { name }))) setEditing(false); }} />}>
        <TextField label={t("Name")} value={name} onChangeText={setName} />
      </Sheet>
      {dialog}
    </Screen>
  );
}

function Back() {
  const goBack = useGoBack();
  return (
    <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel={t("Back")} hitSlop={10} style={{ padding: 6 }}>
      <Icon name="chevronDown" size={26} />
    </Pressable>
  );
}
