import { SET_TYPES, rangeAround, setLabels, withRepRanges, type ExerciseDefinition, type ExerciseKind, type Routine, type RoutineExercise, type SetTarget, type SetType } from "@ascend/domain";
import { useLocalSearchParams } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { errorMessage, useApp } from "../core/AppProvider";
import { usePicker } from "../core/PickerProvider";
import { useGoBack } from "../core/useGoBack";
import { fmtDate, t } from "../i18n";
import { L } from "../i18n/labels";
import { defName } from "../lib/names";
import { FIELDS_BY_KIND, fieldLabel, formatRest, parseLocalNumber, repsText, targetText, type FieldKey } from "../lib/format";
import { fromDisplayDistance, fromDisplayWeight, parseClock } from "@ascend/domain";
import { Icon } from "../ui/graphics";
import { RestPicker } from "../ui/RestPicker";
import { ActionSheet, Button, CellInput, Card, IconButton, Row, Screen, Sheet, Spinner, T, setTypeColor, useConfirm, type SheetAction } from "../ui/kit";
import { colors, radius, space, typeface } from "../ui/theme";
import { ExerciseThumb } from "../ui/ExerciseThumb";

interface Draft {
  name: string;
  notes: string;
  folderId?: string;
  exercises: RoutineExercise[];
}

const DEFAULT_REP_RANGE = { min: 8, max: 12 };

function parseReps(text: string): Pick<SetTarget, "reps" | "repRange"> | undefined {
  const v = text.trim();
  if (!v) return {};
  const range = /^(\d{1,2})\s*[-–]\s*(\d{1,2})$/.exec(v);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    return min >= 1 && min <= max ? { repRange: { min, max } } : undefined;
  }
  return /^\d{1,3}$/.test(v) && Number(v) >= 1 ? { reps: Number(v) } : undefined;
}

export default function RoutineEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const goBack = useGoBack("/train");
  const { rt, profile, toast, bump, exercises } = useApp();
  const pick = usePicker();
  const { confirm, dialog } = useConfirm();
  const isNew = id === "new";
  const [draft, setDraft] = useState<Draft | null>(isNew ? { name: "", notes: "", exercises: [] } : null);
  const [original, setOriginal] = useState<Routine | null>(null);
  // The catalog is in memory (AppProvider), and includes an exercise just created from the picker.
  const defs = useMemo<Record<string, ExerciseDefinition>>(() => Object.fromEntries(exercises.map((e) => [e.id, e])), [exercises]);
  const [versions, setVersions] = useState<Routine[]>([]);
  const [typeFor, setTypeFor] = useState<{ e: number; s: number } | null>(null);
  const [restFor, setRestFor] = useState<number | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!isNew) {
        const r = await rt.app.routines.get(id);
        if (!alive || !r) return;
        setOriginal(r);
        setDraft({ name: r.name, notes: r.notes, folderId: r.folderId, exercises: structuredClone(r.exercises) });
        setVersions(await rt.app.routines.versions(id));
      }
    })();
    return () => {
      alive = false;
    };
  }, [rt, id, isNew]);

  if (!draft) return <Screen><Spinner /></Screen>;

  const update = (fn: (d: Draft) => void) =>
    setDraft((d) => {
      const next = structuredClone(d!);
      fn(next);
      for (const e of next.exercises) e.sets = withRepRanges(e.sets);
      return next;
    });

  const addExercises = async () => {
    const ids = await pick({ multi: true });
    if (!ids) return;
    update((d) => {
      for (const exId of ids) {
        const def = defs[exId];
        const target = FIELDS_BY_KIND[def?.kind ?? "weight_reps"].includes("reps") ? { repRange: DEFAULT_REP_RANGE } : {};
        const cardio = def && ["duration", "distance_duration", "floors_duration", "steps_duration"].includes(def.kind);
        d.exercises.push({
          id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          exerciseId: exId,
          restSeconds: cardio ? 0 : profile.defaultRestSeconds,
          notes: "",
          sets: Array.from({ length: cardio ? 1 : 3 }, () => ({ type: "normal" as const, target: structuredClone(target) })),
        });
      }
    });
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const clean = draft.exercises.map((e) => ({ ...e, id: e.id.startsWith("new-") ? undefined : e.id }));
      if (isNew) {
        const r = await rt.app.routines.create({ name: draft.name, notes: draft.notes, folderId: draft.folderId, exercises: clean as never });
        toast(t('Saved "{name}"', { name: r.name }));
      } else {
        const r = await rt.app.routines.revise(id, (d) => {
          d.name = draft.name;
          d.notes = draft.notes;
          d.exercises = draft.exercises.map((e) => ({ ...e, id: e.id.startsWith("new-") ? `${d.id}-${Math.random().toString(36).slice(2, 10)}` : e.id }));
        });
        toast(t('Saved "{name}" as version {version}', { name: r.name, version: r.version }));
      }
      bump();
      goBack();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const menuActions = (): SheetAction[] => {
    if (menuFor === null) return [];
    const ei = menuFor;
    const n = draft.exercises.length;
    const def = defs[draft.exercises[ei]?.exerciseId ?? ""];
    const out: SheetAction[] = [{ label: t("Rest timer"), icon: <Icon name="timer" size={22} />, onPress: () => setRestFor(ei) }];
    if (ei > 0) out.push({ label: t("Move up"), icon: <Icon name="arrowUp" size={22} />, onPress: () => update((d) => void d.exercises.splice(ei - 1, 0, d.exercises.splice(ei, 1)[0]!)) });
    if (ei < n - 1) out.push({ label: t("Move down"), icon: <Icon name="arrowDown" size={22} />, onPress: () => update((d) => void d.exercises.splice(ei + 1, 0, d.exercises.splice(ei, 1)[0]!)) });
    out.push({
      label: t("Replace exercise"),
      icon: <Icon name="copy" size={22} />,
      onPress: async () => {
        const ids = await pick({ title: t("Replace with") });
        const next = ids?.[0];
        if (!next) return;
        const sameKind = (defs[next]?.kind ?? "weight_reps") === (def?.kind ?? "weight_reps");
        // Targets only carry over when the new exercise is measured the same way (kg × reps stays, cardio resets).
        update((d) => {
          const ex = d.exercises[ei]!;
          ex.exerciseId = next;
          if (!sameKind) ex.sets = ex.sets.map((s) => ({ ...s, target: {} }));
        });
      },
    });
    out.push({
      label: t("Remove exercise"),
      icon: <Icon name="x" size={22} color={colors.danger} />,
      danger: true,
      onPress: async () => {
        if (await confirm({ title: t("Remove exercise?"), confirmLabel: t("Remove"), danger: true })) update((d) => void d.exercises.splice(ei, 1));
      },
    });
    return out;
  };

  return (
    <Screen padded={false}>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 60, paddingHorizontal: space.lg, gap: space.sm, backgroundColor: colors.header, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel={t("Cancel")} hitSlop={10} style={{ minWidth: 72 }}>
          <T color={colors.accent} style={{ fontSize: 17 }}>{t("Cancel")}</T>
        </Pressable>
        <T v="h3" numberOfLines={1} style={{ flex: 1, textAlign: "center", fontSize: 18, fontWeight: "500" }}>{isNew ? t("New routine") : t("Edit routine")}</T>
        <Button label={saving ? t("Saving…") : isNew ? t("Save") : t("Update")} kind="primary" onPress={save} disabled={saving || !draft.name.trim()} testID="save-routine" style={{ minHeight: 40, minWidth: 72 }} />
      </View>

      <View style={{ padding: space.lg, gap: space.xl, paddingBottom: space.xxl }}>
        <View style={{ gap: space.sm }}>
          <Row style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingBottom: space.md }}>
            <TextInput
              testID="routine-name"
              value={draft.name}
              onChangeText={(v) => update((d) => void (d.name = v))}
              placeholder={t("Routine title")}
              placeholderTextColor={colors.faint}
              accessibilityLabel={t("Name")}
              style={{ flex: 1, color: colors.text, fontSize: 26, padding: 0, ...typeface("800") }}
            />
            {draft.name ? (
              <Pressable onPress={() => update((d) => void (d.name = ""))} accessibilityRole="button" accessibilityLabel={t("Clear name")} hitSlop={10} style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}>
                <Icon name="x" size={16} strokeWidth={2.5} />
              </Pressable>
            ) : null}
          </Row>
          <TextInput
            value={draft.notes}
            onChangeText={(v) => update((d) => void (d.notes = v))}
            placeholder={t("Routine notes (optional)")}
            placeholderTextColor={colors.faint}
            multiline
            accessibilityLabel={t("Notes")}
            style={{ color: colors.text, fontSize: 16, padding: 0, ...typeface() }}
          />
          {!isNew && original ? <T v="small" color={colors.muted}>{t("Saving creates version {n}. Past workouts keep the numbers they were done with.", { n: original.version + 1 })}</T> : null}
        </View>

      {draft.exercises.map((e, ei) => {
        const def = defs[e.exerciseId];
        const kind: ExerciseKind = def?.kind ?? "weight_reps";
        const labels = setLabels(e.sets);
        const fields = FIELDS_BY_KIND[kind];
        const name = def ? defName(def) : t("Unknown exercise");
        return (
          <View key={e.id} style={{ gap: space.md }}>
            <Row gap={space.md}>
              <ExerciseThumb exercise={{ exerciseId: e.exerciseId, name, equipment: def?.equipment, primaryMuscle: def?.primaryMuscle, isCustom: def?.isCustom }} />
              <T v="h3" style={{ flex: 1, fontSize: 17, fontWeight: "700" }}>{name}</T>
              <IconButton icon={<Icon name="moreVertical" size={24} strokeWidth={3} />} label={t("Options for {name}", { name })} onPress={() => setMenuFor(ei)} />
            </Row>
            <TextInput
              value={e.notes}
              onChangeText={(v) => update((d) => void (d.exercises[ei]!.notes = v))}
              placeholder={t("Add notes here…")}
              placeholderTextColor={colors.faint}
              multiline
              accessibilityLabel={t("Notes for {name}", { name })}
              style={{ color: colors.text, fontSize: 16, padding: 0, ...typeface() }}
            />
            <Pressable onPress={() => setRestFor(ei)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 32 }}>
              <Icon name="timer" size={20} color={colors.rest} />
              <T color={colors.rest}>{e.restSeconds ? t("Rest timer: {time}", { time: formatRest(e.restSeconds) }) : t("Rest timer: off")}</T>
            </Pressable>
            <Row gap={space.sm}>
              <T v="tiny" color={colors.faint} style={{ width: 40, textAlign: "center" }} numberOfLines={1} adjustsFontSizeToFit>{t("SET")}</T>
              {fields.map((f) => (
                <T key={f} v="tiny" color={colors.faint} style={{ flex: 1, textAlign: "center" }}>{(f === "reps" ? t("rep range") : fieldLabel(f, kind, profile)).toUpperCase()}</T>
              ))}
            </Row>
            {e.sets.map((st, si) => (
              <Row key={si} gap={space.sm}>
                <Pressable onPress={() => setTypeFor({ e: ei, s: si })} accessibilityRole="button" accessibilityLabel={t("Set {label} type", { label: labels[si]! })} style={{ width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}>
                  <T v="h3" color={setTypeColor(st.type)}>{labels[si]}</T>
                </Pressable>
                {fields.map((f) => (
                  <View key={f} style={{ flex: 1 }}>
                    <TargetCell field={f} kind={kind} type={st.type} target={st.target} accessibilityLabel={`${def ? defName(def) : t("exercise")} ${t("set")} ${labels[si]} ${f}`} onChange={(tg) => update((d) => void (d.exercises[ei]!.sets[si]!.target = tg))} />
                  </View>
                ))}
              </Row>
            ))}
            <Button label={t("+ Add set")} kind="surface" onPress={() => update((d) => void d.exercises[ei]!.sets.push({ type: "normal", target: structuredClone(d.exercises[ei]!.sets.at(-1)?.target ?? {}) }))} />
          </View>
        );
      })}

      <Button label={t("+ Add exercise")} kind="primary" onPress={addExercises} testID="routine-add-exercise" />

      {!isNew && versions.length > 1 ? (
        <Card>
          <T v="h3">{t("Version history")}</T>
          {versions.slice().reverse().map((v) => (
            <View key={v.version} style={{ gap: 2, paddingVertical: 4 }}>
              <T color={colors.muted}>v{v.version} · {fmtDate(v.updatedAt, { day: "numeric", month: "short", year: "numeric" })}</T>
              <T v="small" color={colors.faint} style={{ flexShrink: 1 }}>{v.lastVersionSource === "tutor_approved" ? t("accepted coach suggestion") : v.lastVersionSource === "auto_update" ? t("updated from a workout") : t("edited by you")}</T>
            </View>
          ))}
        </Card>
      ) : null}

      </View>

      <ActionSheet visible={menuFor !== null} onClose={() => setMenuFor(null)} title={menuFor !== null ? (defs[draft.exercises[menuFor]?.exerciseId ?? ""] ? defName(defs[draft.exercises[menuFor]!.exerciseId]!) : undefined) : undefined} actions={menuActions()} />
      <Sheet visible={!!typeFor} onClose={() => setTypeFor(null)} title={t("Set type")}>
        {typeFor ? SET_TYPES.map((st) => <Button key={st} label={L.setType(st)} kind={draft.exercises[typeFor.e]?.sets[typeFor.s]?.type === st ? "primary" : "secondary"} onPress={() => { const { e, s } = typeFor; setTypeFor(null); update((d) => void (d.exercises[e]!.sets[s]!.type = st)); }} />) : null}
        {typeFor ? <Button label={t("Delete set")} kind="danger" onPress={() => { const { e, s } = typeFor; setTypeFor(null); update((d) => void d.exercises[e]!.sets.splice(s, 1)); }} /> : null}
      </Sheet>
      <RestPicker
        visible={restFor !== null}
        value={restFor !== null ? (draft.exercises[restFor]?.restSeconds ?? profile.defaultRestSeconds) : 0}
        subtitle={restFor !== null && draft.exercises[restFor] && defs[draft.exercises[restFor]!.exerciseId] ? t("Rest timer - {name}", { name: defName(defs[draft.exercises[restFor]!.exerciseId]!) }) : undefined}
        onClose={() => setRestFor(null)}
        onDone={(sec) => {
          const i = restFor;
          if (i !== null) update((d) => void (d.exercises[i]!.restSeconds = sec));
        }}
      />
      {dialog}
    </Screen>
  );
}

function TargetCell({ field, kind, type, target, onChange, accessibilityLabel }: { field: FieldKey; kind: ExerciseKind; type: SetType; target: SetTarget; onChange: (tg: SetTarget) => void; accessibilityLabel: string }) {
  const { profile } = useApp();
  const value = targetText(field, kind, target, profile);

  const commit = (text: string) => {
    const raw = text.trim().replace(",", ".");
    const next: SetTarget = { ...target };
    if (field === "reps") {
      const parsed = parseReps(raw);
      if (parsed === undefined) return;
      delete next.reps;
      delete next.repRange;
      Object.assign(next, parsed);
    } else if (field === "duration") {
      if (raw === "") delete next.durationSeconds;
      else {
        const s = parseClock(raw);
        if (s === undefined) return;
        next.durationSeconds = s;
      }
    } else {
      const key = field === "weight" ? "weightKg" : field === "distance" ? "distanceMeters" : "customMetric";
      if (raw === "") delete next[key];
      else {
        const n = parseLocalNumber(text) ?? NaN;
        if (!Number.isFinite(n) || n < 0) return;
        next[key] = field === "weight" ? fromDisplayWeight(n, profile.weightUnit) : field === "distance" ? (kind === "short_distance_weight" ? n : fromDisplayDistance(n, profile.distanceUnit)) : n;
      }
    }
    onChange(next);
  };
  const display = (text: string) => {
    const parsed = parseReps(text);
    if (!parsed) return value;
    return repsText(parsed.reps !== undefined && type !== "warmup" ? { repRange: rangeAround(parsed.reps) } : parsed);
  };
  return <CellInput value={value} onCommit={commit} display={field === "reps" ? display : undefined} placeholder="–" keyboardType={field === "reps" || field === "duration" ? "numbers-and-punctuation" : "decimal-pad"} accessibilityLabel={accessibilityLabel} />;
}
