import { SIMPLIFIED_GROUPS, clusterBlocksOf, muscleDistribution, retimeWorkout, setLabels, workoutSetRecords, workoutVolume, type CompletedSet, type CompletedWorkout, type PRType, type SetValues, type WorkoutRevision } from "@ascend/domain";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { errorMessage, useApp, useAction } from "../core/AppProvider";
import { fmtDate, fmtTime, t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { exerciseName, workoutTitle } from "../lib/names";
import { FIELDS_BY_KIND, FIELD_TO_VALUE_KEY, fieldLabel, formatDuration, formatWeightUnit, fromFieldText, setSummary, toFieldText, type FieldKey } from "../lib/format";
import { Icon } from "../ui/graphics";
import { ActionSheet, Button, CellInput, Card, IconButton, NavHeader, Row, Screen, Section, Sheet, Spinner, T, TextField, setTypeColor, useConfirm } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { DurationPicker } from "../ui/DurationPicker";
import { ShareWorkout } from "../ui/ShareWorkout";
import { useRoutineLimit } from "../core/useRoutineLimit";
import { useGoBack } from "../core/useGoBack";

/** Width of the set column: fits "SÉRIE" in the header and the set labels below it. */
const SET_COL = 48;

export default function WorkoutDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack();
  const { rt, profile, toast, rev, bump } = useApp();
  const act = useAction();
  const { confirm, dialog } = useConfirm();
  const limit = useRoutineLimit();
  const [workout, setWorkout] = useState<CompletedWorkout | null | undefined>(undefined);
  const [revisions, setRevisions] = useState<WorkoutRevision[]>([]);
  const [editing, setEditing] = useState<CompletedWorkout | null>(null);
  const [reason, setReason] = useState("");
  const [saveRoutine, setSaveRoutine] = useState(false);
  const [routineName, setRoutineName] = useState("");
  const [menu, setMenu] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [durationOpen, setDurationOpen] = useState(false);
  const [records, setRecords] = useState<Map<string, PRType[]>>(new Map());

  useEffect(() => {
    let alive = true;
    (async () => {
      const w = await rt.app.history.get(id);
      if (!alive) return;
      setWorkout(w && !w.deleted ? w : null);
      if (w) setRevisions(await rt.storage.history.listRevisions(id));
      if (w) setRoutineName(workoutTitle(w));
      if (w) {
        const all = await rt.app.history.list();
        if (alive) setRecords(workoutSetRecords(all, id, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [rt, id, rev, profile.warmupSetsCount, profile.bodyweightKg]);

  if (workout === undefined) return <Screen><Spinner /></Screen>;
  if (workout === null) {
    return (
      <Screen padded={false}>
        <NavHeader title={t("Workout detail")} onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} />
        <T color={colors.muted} style={{ padding: space.lg }}>{t("This workout no longer exists.")}</T>
      </Screen>
    );
  }

  const view = editing ?? workout;
  const sets = view.exercises.reduce((n, e) => n + e.sets.length, 0);
  const volume = workoutVolume(view, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });

  const patchSet = (ei: number, si: number, patch: Partial<SetValues>) =>
    setEditing((cur) => {
      const next = structuredClone(cur!);
      Object.assign(next.exercises[ei]!.sets[si]!, patch);
      return next;
    });

  const saveEdit = async () => {
    if (!editing) return;
    const result = await act(() =>
      rt.app.history.revise(
        id,
        (d) => {
          d.title = editing.title;
          d.notes = editing.notes;
          d.exercises = editing.exercises;
          d.durationSeconds = editing.durationSeconds;
          d.endedAt = editing.endedAt;
        },
        reason.trim() || undefined,
      ),
    );
    if (result) {
      setEditing(null);
      setReason("");
      toast(t("Workout updated. The previous version is kept in its edit history."));
    }
  };

  const split = muscleDistribution([view], { includeWarmups: profile.warmupSetsCount });
  const splitTotal = SIMPLIFIED_GROUPS.reduce((n, g) => n + split[g], 0);
  const splitRows = SIMPLIFIED_GROUPS.filter((g) => split[g] > 0)
    .map((g) => ({ g, pct: splitTotal ? Math.round((split[g] / splitTotal) * 100) : 0 }))
    .sort((x, y) => y.pct - x.pct);
  const splitMax = Math.max(1, ...splitRows.map((r) => r.pct));
  const recordCount = editing ? 0 : [...records.values()].reduce((n, v) => n + v.length, 0);

  return (
    <Screen padded={false}>
      <NavHeader
        title={t("Workout detail")}
        onBack={goBack}
        backIcon={<Icon name="arrowLeft" size={26} />}
        right={
          editing ? undefined : (
            <Row gap={0}>
              <IconButton icon={<Icon name="share" size={22} />} label={t("Share workout")} onPress={() => setSharing(true)} />
              <IconButton icon={<Icon name="more" size={24} strokeWidth={3} />} label={t("More options")} onPress={() => setMenu(true)} />
            </Row>
          )
        }
      />
      <View style={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxl }}>
      <View style={{ gap: 4 }}>
        <T color={colors.muted}>{`${fmtDate(view.endedAt, { weekday: "long", day: "numeric", month: "short", year: "numeric" })} - ${fmtTime(view.startedAt)}`}</T>
        {editing ? null : <T v="h2" style={{ fontSize: 22 }}>{workoutTitle(view)}</T>}
      </View>

      {editing ? (
        <>
          <TextField label={t("Title")} value={workoutTitle(editing)} onChangeText={(v) => setEditing({ ...editing, title: v })} />
          <TextField label={t("Notes")} value={editing.notes} onChangeText={(v) => setEditing({ ...editing, notes: v })} multiline />
        </>
      ) : null}

      <Row gap={space.xl} style={{ flexWrap: "wrap" }}>
        <Stat label={t("Time")} value={formatDuration(view.durationSeconds)} onPress={editing ? () => setDurationOpen(true) : undefined} accessibilityLabel={t("Change workout duration")} />
        <Stat label={t("Volume")} value={volume > 0 ? formatWeightUnit(volume, profile.weightUnit) : "–"} />
        <Stat label={t("Sets")} value={String(sets)} />
        {recordCount > 0 ? <Stat label={t("Records")} value={String(recordCount)} icon={<Icon name="medal" size={18} color={colors.pr} />} /> : null}
      </Row>
      {!editing && view.notes ? <T color={colors.muted}>{view.notes}</T> : null}
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />

      {splitRows.length > 0 ? (
        <View style={{ gap: space.md }}>
          <T color={colors.muted} style={{ fontSize: 17 }}>{t("Muscle split")}</T>
          {splitRows.map((r) => (
            <View key={r.g} style={{ gap: 6 }}>
              <T style={{ fontSize: 16 }}>{L.group(r.g)}</T>
              <Row gap={space.md}>
                <View style={{ flex: 1, flexDirection: "row" }}>
                  <View style={{ width: `${Math.max(4, (r.pct / splitMax) * 100)}%`, height: 22, borderRadius: radius.sm - 2, backgroundColor: colors.accent }} />
                </View>
                <T color={colors.muted} style={{ width: 44 }}>{`${r.pct}%`}</T>
              </Row>
            </View>
          ))}
        </View>
      ) : null}

      <Row style={{ justifyContent: "space-between", marginTop: space.sm }}>
        <T color={colors.muted} style={{ fontSize: 17 }}>{t("Workout")}</T>
        {editing ? null : (
          <Pressable onPress={() => setEditing(structuredClone(workout))} accessibilityRole="button" hitSlop={8}>
            <T color={colors.accent} style={{ fontSize: 17 }}>{t("Edit workout")}</T>
          </Pressable>
        )}
      </Row>
      {view.routineRef ? <T v="small" color={colors.faint}>{t('Started from routine "{name}" (v{version}). Editing that routine never changes this workout.', { name: view.routineRef.nameAtTime, version: view.routineRef.version })}</T> : null}
      {revisions.length > 0 ? <T v="small" color={colors.warn}>{tn(revisions.length, "Edited {n} time by you; every earlier version is kept.", "Edited {n} times by you; every earlier version is kept.")}</T> : null}

      {view.exercises.map((e, ei) => {
        const labels = setLabels(e.sets);
        const fields = FIELDS_BY_KIND[e.exercise.kind];
        const name = exerciseName(e.exercise.exerciseId, e.exercise.name);
        return (
          <View key={ei} style={{ gap: space.sm }}>
            <Row gap={space.md}>
              <Pressable onPress={() => router.push(`/exercise/${encodeURIComponent(e.exercise.exerciseId)}`)} accessibilityRole="button" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.md }}>
                <ExerciseThumb exercise={{ ...e.exercise, name }} />
                <T v="h3" style={{ flex: 1, fontSize: 17, fontWeight: "700" }}>{name}</T>
              </Pressable>
              {editing ? (
                <Pressable
                  accessibilityLabel={t("Remove {name}", { name })}
                  onPress={() => setEditing((cur) => { const n = structuredClone(cur!); n.exercises.splice(ei, 1); return n; })}
                  hitSlop={8}
                >
                  <Icon name="trash" size={18} color={colors.faint} />
                </Pressable>
              ) : null}
            </Row>
            {e.notes ? <T color={colors.muted}>{e.notes}</T> : null}
            <Row gap={space.lg} style={{ paddingHorizontal: space.sm, paddingVertical: 6 }}>
              <T v="tiny" color={colors.faint} style={{ width: SET_COL }} numberOfLines={1} adjustsFontSizeToFit>{t("SET")}</T>
              <T v="tiny" color={colors.faint}>{fields.map((fk) => fieldLabel(fk, e.exercise.kind, profile)).join(" & ").toUpperCase()}</T>
            </Row>
            {e.sets.map((st, si) =>
              editing ? (
                <EditableSetRow key={si} label={labels[si]!} kind={e.exercise.kind} set={st} fields={fields} onPatch={(p) => patchSet(ei, si, p)} onRemove={() => setEditing((cur) => { const n = structuredClone(cur!); n.exercises[ei]!.sets.splice(si, 1); return n; })} name={name} />
              ) : (
                <Row key={si} gap={space.lg} style={{ marginHorizontal: -space.lg, paddingHorizontal: space.lg + space.sm, paddingVertical: space.md, backgroundColor: si % 2 === 1 ? colors.surface : "transparent" }}>
                  <T v="h3" style={{ width: SET_COL }} color={setTypeColor(st.type)}>{labels[si]}</T>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T style={{ fontSize: 16 }}>{setSummary(e.exercise.kind, st, profile)}</T>
                    {clusterBlocksOf(st) ? <T v="small" color={colors.muted} testID={`set-blocks-${ei}-${si}`}>{clusterBlocksOf(st)!.join(" + ")}</T> : null}
                    {(records.get(`${ei}:${si}`) ?? []).length > 0 ? (
                      <Row gap={6} style={{ flexWrap: "wrap" }}>
                        <Icon name="medal" size={16} color={colors.pr} />
                        <T v="small">{(records.get(`${ei}:${si}`) ?? []).map((p) => L.pr(p)).join(" · ")}</T>
                      </Row>
                    ) : null}
                  </View>
                  {st.rpe ? <T v="small" color={colors.muted}>RPE {st.rpe}</T> : null}
                </Row>
              ),
            )}
          </View>
        );
      })}

      {editing ? (
        <>
          <TextField label={t("Reason for the edit (optional)")} value={reason} onChangeText={setReason} placeholder={t("e.g. fixed a typo")} />
          <Row>
            <Button label={t("Cancel")} onPress={() => setEditing(null)} style={{ flex: 1 }} />
            <Button label={t("Save changes")} kind="primary" onPress={saveEdit} style={{ flex: 1 }} />
          </Row>
        </>
      ) : (
        <>
          {revisions.length > 0 ? (
            <Section title={t("Edit history")}>
              {revisions.slice().reverse().map((r) => (
                <Card key={r.id}>
                  <T v="small">{fmtDate(r.at, { day: "numeric", month: "short", year: "numeric" })} {fmtTime(r.at)} · {r.kind === "delete" ? t("deleted") : t("edited")}</T>
                  {r.reason ? <T v="small" color={colors.muted}>{r.reason}</T> : null}
                </Card>
              ))}
            </Section>
          ) : null}
        </>
      )}

      </View>

      <ShareWorkout workout={workout} visible={sharing} onClose={() => setSharing(false)} />
      <ActionSheet
        visible={menu}
        onClose={() => setMenu(false)}
        title={workoutTitle(workout)}
        actions={[
          { label: t("Edit workout"), icon: <Icon name="edit" size={22} />, onPress: () => setEditing(structuredClone(workout)) },
          { label: t("Share workout"), icon: <Icon name="share" size={22} />, onPress: () => setSharing(true) },
          { label: t("Save as routine"), icon: <Icon name="clipboard" size={22} />, onPress: () => setSaveRoutine(true) },
          {
            label: t("Delete workout"),
            icon: <Icon name="trash" size={22} color={colors.danger} />,
            danger: true,
            onPress: async () => {
              if (await confirm({ title: t("Delete this workout?"), body: t("It is removed from your history and stats. This is recorded in the edit log."), confirmLabel: t("Delete"), danger: true })) {
                try {
                  await rt.app.history.remove(id, "deleted by user");
                  bump();
                  goBack();
                } catch (e) {
                  toast(errorMessage(e), "error");
                }
              }
            },
          },
        ]}
      />

      <Sheet
        visible={saveRoutine}
        onClose={() => setSaveRoutine(false)}
        title={t("Save as routine")}
        footer={
          <Button
            label={t("Create routine")}
            kind="primary"
            disabled={!routineName.trim()}
            onPress={async () => {
              if (!(await limit.ensureRoom())) return;
              try {
                await rt.app.routines.createFromWorkout(workout, routineName);
                setSaveRoutine(false);
                toast(t("Routine created from this workout"));
              } catch (e) {
                toast(errorMessage(e), "error");
              }
            }}
          />
        }
      >
        <T color={colors.muted}>{t("Builds a routine from the exercises, set types and numbers you did.")}</T>
        <TextField label={t("Name")} value={routineName} onChangeText={setRoutineName} />
      </Sheet>
      <DurationPicker
        visible={durationOpen}
        seconds={editing?.durationSeconds ?? 0}
        onClose={() => setDurationOpen(false)}
        onDone={(sec) => setEditing((cur) => (cur ? { ...cur, ...retimeWorkout(cur, sec) } : cur))}
      />
      {dialog}
      {limit.dialog}
    </Screen>
  );
}

function Stat({ label, value, icon, onPress, accessibilityLabel }: { label: string; value: string; icon?: React.ReactNode; onPress?: () => void; accessibilityLabel?: string }) {
  const body = (
    <>
      <Row gap={4}>
        <T v="small" color={colors.muted}>{label}</T>
        {onPress ? <Icon name="edit" size={12} color={colors.accent} /> : null}
      </Row>
      <Row gap={6}>
        {icon}
        <T style={{ fontSize: 17 }} color={onPress ? colors.accent : undefined}>{value}</T>
      </Row>
    </>
  );
  if (!onPress) return <View style={{ gap: 2 }}>{body}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} hitSlop={8} style={({ pressed }) => ({ gap: 2, opacity: pressed ? 0.6 : 1 })}>
      {body}
    </Pressable>
  );
}

function EditableSetRow({ label, kind, set, fields, onPatch, onRemove, name }: { label: string; kind: CompletedWorkout["exercises"][number]["exercise"]["kind"]; set: CompletedSet; fields: FieldKey[]; onPatch: (p: Partial<SetValues>) => void; onRemove: () => void; name: string }) {
  const { profile } = useApp();
  return (
    <Row gap={6}>
      <T v="h3" style={{ width: 30 }}>{label}</T>
      <View style={{ flex: 1 }} />
      {fields.map((f) => (
        <View key={f} style={{ width: 68 }}>
          <CellInput
            accessibilityLabel={`${name} ${t("set")} ${label} ${fieldLabel(f, kind, profile)}`}
            value={toFieldText(f, kind, set, profile)}
            keyboardType={f === "duration" ? "numbers-and-punctuation" : f === "reps" ? "number-pad" : "decimal-pad"}
            onCommit={(text) => {
              const parsed = fromFieldText(f, kind, text, profile);
              if (parsed === undefined) return;
              onPatch(parsed === null ? { [FIELD_TO_VALUE_KEY[f]]: undefined } : parsed);
            }}
          />
        </View>
      ))}
      <Pressable accessibilityLabel={t("Delete set {label}", { label })} onPress={onRemove} hitSlop={8} style={{ width: 32, alignItems: "center" }}>
        <Icon name="x" size={18} color={colors.faint} />
      </Pressable>
    </Row>
  );
}
