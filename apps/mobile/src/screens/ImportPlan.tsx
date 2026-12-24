import { inferPlanExercise, LIMITS, planNotes, rangeAround, type ExerciseDefinition } from "@ascend/domain";
import type { PlanDraft, PlanDraftExercise } from "@ascend/app";
import { PDF_LIMITS, PdfError } from "@ascend/pdf";
import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";
import { errorMessage, useApp } from "../core/AppProvider";
import { readPickedPdf } from "../core/pdfImport";
import { usePicker } from "../core/PickerProvider";
import { getLang, t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { formatRest } from "../lib/format";
import { defName } from "../lib/names";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { Icon } from "../ui/graphics";
import { Button, Card, Chip, NavHeader, Row, Screen, Sheet, Spinner, T, TextField } from "../ui/kit";
import { RestPicker } from "../ui/RestPicker";
import { colors, radius, space } from "../ui/theme";
import { useRoutineLimit } from "../core/useRoutineLimit";

interface RoutineRow {
  name: string;
  exists: boolean;
  include: boolean;
  exercises: PlanDraftExercise[];
}

interface Review {
  routines: RoutineRow[];
  rest: number;
  restFromFile: boolean;
  folder: string;
}

/** "treino-ganhos_brutais.pdf" -> "Treino ganhos brutais" */
function folderFromFile(fileName: string | undefined): string {
  const base = (fileName ?? "").replace(/\.pdf$/i, "").replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "";
}

function pdfErrorMessage(e: unknown): string {
  if (e instanceof PdfError) {
    if (e.code === "not_pdf") return t("This file is not a PDF.");
    if (e.code === "encrypted") return t("This PDF is password-protected. Save a copy without a password and try again.");
    if (e.code === "too_large") return t("This PDF is too large to import (the limit is {mb} MB).", { mb: Math.round(PDF_LIMITS.maxFileBytes / 2 ** 20) });
    if (e.code === "unreadable") return t("This PDF could not be read. It may be damaged; try saving or exporting it again.");
    return t("This PDF has no text to read (it looks like a scanned image).");
  }
  return errorMessage(e);
}

/** Name of a proposed new exercise in the app's language. */
const newName = (ne: PlanDraftExercise["newExercise"]) => (getLang() === "pt" ? (ne.namePt ?? ne.name) : ne.name);

const span = (r: { min: number; max: number }) => (r.min === r.max ? `${r.min}` : `${r.min}-${r.max}`);

/** The rep range the routine will be saved with (D143). */
const repSpan = (min: number, max = min) => span(min === max ? rangeAround(min) : { min, max });

const repsLabel = (e: PlanDraftExercise) => {
  if (e.duration) return t("{time} s", { time: span(e.duration) });
  if (e.setReps) return t("{list} reps", { list: e.setReps.map((r) => repSpan(r.min, r.max)).join("/") });
  return e.repMin === undefined ? (e.technique ?? "") : t("{list} reps", { list: repSpan(e.repMin, e.repMax) });
};

/**
 * Imports a training plan from a PDF (for example the one a personal trainer sends). The file is read on the
 * device; each "TREINO A"-style section becomes a routine. Every exercise is matched to the library and shown
 * for review before anything is saved.
 */
/** Effort guidance written after each rep target in the imported notes (the same text the review shows). */
const EFFORT = () => t("first sets: 1-2 RIR, last set: to failure");

export default function ImportPlan() {
  const router = useRouter();
  const { rt, profile, toast, bump } = useApp();
  const pick = usePicker();
  const limit = useRoutineLimit();
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [defs, setDefs] = useState<Map<string, ExerciseDefinition>>(new Map());
  const [editing, setEditing] = useState<{ r: number; e: number } | null>(null);
  const [restOpen, setRestOpen] = useState(false);
  const [conflicts, setConflicts] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const loadDefs = async () => setDefs(new Map((await rt.app.exercises.all()).map((d) => [d.id, d])));

  const choose = async () => {
    if (busy) return;
    setProblem(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "*/*"], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      setBusy(true);
      const asset = res.assets[0];
      const pages = await readPickedPdf(asset);
      const draft: PlanDraft = await rt.app.routines.draftPlan(pages);
      if (draft.routines.length === 0) {
        setProblem(t('No workouts found in this PDF. The reader looks for exercises with their sets and reps, in a table or written as "Supino reto 3x 10-12", under titles like "Treino A" or "Segunda".'));
        return;
      }
      await loadDefs();
      setReview({
        routines: draft.routines.map((r) => ({ ...r, include: true })),
        rest: draft.restSeconds ?? profile.defaultRestSeconds,
        restFromFile: draft.restSeconds !== undefined,
        folder: folderFromFile(asset.name),
      });
    } catch (e) {
      setProblem(pdfErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const update = (fn: (r: Review) => void) =>
    setReview((cur) => {
      if (!cur) return cur;
      const next: Review = { ...cur, routines: cur.routines.map((r) => ({ ...r, exercises: r.exercises.map((e) => ({ ...e, newExercise: { ...e.newExercise } })) })) };
      fn(next);
      return next;
    });

  const setChoice = (r: number, e: number, exerciseId: string | undefined) =>
    update((d) => {
      const ex = d.routines[r]!.exercises[e]!;
      ex.exerciseId = exerciseId;
      if (exerciseId && !ex.candidates.includes(exerciseId)) ex.candidates = [exerciseId, ...ex.candidates];
    });

  const searchLibrary = async (r: number, e: number) => {
    setEditing(null);
    const ids = await pick({ title: t("Choose exercise") });
    if (!ids?.[0]) return;
    await loadDefs();
    setChoice(r, e, ids[0]);
  };

  /** An exercise the reader missed, picked from the library: three sets, no rep target (the routine editor sets them). */
  const addExercises = async (r: number) => {
    const ids = await pick({ title: t("Add exercises"), multi: true });
    if (!ids?.length) return;
    const all = await rt.app.exercises.all();
    setDefs(new Map(all.map((d) => [d.id, d])));
    update((d) => {
      const list = d.routines[r]!.exercises;
      for (const id of ids) {
        const def = all.find((x) => x.id === id);
        if (!def || list.length >= LIMITS.maxExercises) continue;
        list.push({ source: "", name: defName(def), alternatives: [], notes: "", sets: 3, candidates: [def.id], exerciseId: def.id, newExercise: inferPlanExercise(defName(def)) });
      }
    });
  };

  const chosen = review?.routines.filter((r) => r.include && r.name.trim()) ?? [];

  const save = async (replace?: readonly string[]) => {
    if (!review || chosen.length === 0) return;
    const clashing = chosen.filter((r) => r.exists).map((r) => r.name);
    if (replace === undefined && clashing.length > 0) {
      setConflicts(clashing);
      return;
    }
    setConflicts(null);
    // Clashing routines are replaced or kept; only the others are new (D108).
    if (!(await limit.ensureRoom(chosen.filter((r) => !r.exists).length))) return;
    setBusy(true);
    try {
      const res = await rt.app.routines.importPlan({ routines: chosen, restSeconds: review.rest, effort: EFFORT(), folderName: review.folder, replace: replace ?? [] });
      bump();
      const names = [...res.created, ...res.replaced];
      toast(names.length > 0 ? t("Routines saved: {names}", { names: names.join(", ") }) : t("Nothing was changed."));
      router.back();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const header = <NavHeader title={t("Import training plan")} onBack={() => router.back()} backIcon={<Icon name="arrowLeft" size={26} />} />;

  if (!review) {
    return (
      <Screen padded={false}>
        {header}
        <View style={{ padding: space.lg, gap: space.lg }}>
          <T v="title" style={{ fontSize: 26 }}>{t("Routines from a PDF")}</T>
          <T color={colors.muted}>{t('Choose the PDF with your training plan, such as the one your coach sends. Each workout ("Treino A", "Treino B"...) becomes a routine with its exercises, sets, rep ranges and notes.')}</T>
          <T color={colors.muted}>{t("The file is read on this phone. You check every exercise before anything is saved; weights come from your own workouts.")}</T>
          {problem ? (
            <Card style={{ backgroundColor: colors.warnSoft, borderColor: "transparent" }}>
              <T testID="plan-problem">{problem}</T>
            </Card>
          ) : null}
          {busy ? <Spinner /> : <Button label={t("Choose PDF file")} kind="primary" onPress={() => void choose()} testID="plan-choose" />}
        </View>
      </Screen>
    );
  }

  const editingEx = editing ? review.routines[editing.r]?.exercises[editing.e] : undefined;

  return (
    <Screen
      padded={false}
      footer={
        <View style={{ padding: space.lg }}>
          <Button
            label={busy ? t("Creating…") : tn(chosen.length, "Create {n} routine", "Create {n} routines")}
            kind="primary"
            disabled={busy || chosen.length === 0}
            onPress={() => void save()}
            testID="plan-save"
          />
        </View>
      }
    >
      {header}
      <View style={{ padding: space.lg, gap: space.lg }}>
        <T color={colors.muted}>{t("Check the exercise chosen for each line of the PDF. Tap one to change it.")}</T>

        <Card style={{ gap: space.md }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("Rest between sets")} onPress={() => setRestOpen(true)}>
            <Row style={{ justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>
                <T>{t("Rest between sets")}</T>
                {review.restFromFile ? <T v="small" color={colors.muted}>{t("From the PDF")}</T> : null}
              </View>
              <T color={colors.accent} style={{ fontWeight: "600" }}>{formatRest(review.rest)}</T>
            </Row>
          </Pressable>
          <TextField label={t("Folder (optional)")} value={review.folder} onChangeText={(v) => update((d) => void (d.folder = v))} placeholder={t("No folder")} />
        </Card>

        {review.routines.map((r, ri) => (
          <Card key={ri} style={{ gap: space.sm, opacity: r.include ? 1 : 0.55 }}>
            <Row gap={space.md}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: r.include }}
                accessibilityLabel={t("Import {name}", { name: r.name })}
                onPress={() => update((d) => void (d.routines[ri]!.include = !r.include))}
                style={{ width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: r.include ? colors.accent : colors.surface3, backgroundColor: r.include ? colors.accent : "transparent", alignItems: "center", justifyContent: "center" }}
              >
                {r.include ? <Icon name="check" size={16} color={colors.accentInk} strokeWidth={3} /> : null}
              </Pressable>
              <View style={{ flex: 1 }}>
                <TextField value={r.name} onChangeText={(v) => update((d) => void (d.routines[ri]!.name = v))} accessibilityLabel={t("Routine name")} />
              </View>
            </Row>
            {r.exists ? <Chip label={t("already exists")} tone="warn" /> : null}
            {r.include
              ? r.exercises.map((e, ei) => {
                  const def = e.exerciseId ? defs.get(e.exerciseId) : undefined;
                  const name = def ? defName(def) : newName(e.newExercise);
                  return (
                    <Pressable
                      key={ei}
                      accessibilityRole="button"
                      accessibilityLabel={t("Change exercise for {source}", { source: e.source || name })}
                      onPress={() => setEditing({ r: ri, e: ei })}
                      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, borderTopWidth: 1, borderColor: colors.border, opacity: pressed ? 0.7 : 1 })}
                    >
                      <ExerciseThumb
                        exercise={def ? { exerciseId: def.id, name: defName(def), equipment: def.equipment, primaryMuscle: def.primaryMuscle, isCustom: def.isCustom } : { exerciseId: `new:${name}`, name, isCustom: true }}
                        size={40}
                      />
                      <View style={{ flex: 1, gap: 2 }}>
                        <T style={{ fontWeight: "600" }}>{name}</T>
                        <Row gap={6} style={{ flexWrap: "wrap" }}>
                          <T v="small" color={colors.muted}>{[tn(e.sets, "{n} set", "{n} sets"), repsLabel(e), e.restSeconds === undefined ? "" : t("rest {time}", { time: formatRest(e.restSeconds) })].filter(Boolean).join(" · ")}</T>
                          {def ? null : <Chip label={t("new exercise")} tone="info" />}
                        </Row>
                        {e.source ? <T v="small" color={colors.faint} numberOfLines={2}>{t("In the PDF: {text}", { text: e.source })}</T> : null}
                      </View>
                      <Icon name="chevronRight" size={20} color={colors.faint} />
                    </Pressable>
                  );
                })
              : null}
            {r.include ? <Button label={t("Add exercises")} kind="ghost" onPress={() => void addExercises(ri)} testID={`plan-add-${ri}`} /> : null}
          </Card>
        ))}
      </View>

      <Sheet visible={!!editingEx} onClose={() => setEditing(null)} title={t("Which exercise is this?")} tall>
        {editing && editingEx ? (
          <>
            {editingEx.source ? <T color={colors.muted}>{editingEx.source}</T> : null}
            {/* The note as it will be saved: rep target and effort first, then the PDF's remarks. */}
            {planNotes(editingEx, EFFORT()) ? <T v="small" color={colors.muted}>{t("Notes: {notes}", { notes: planNotes(editingEx, EFFORT()).replace(/\n/g, " · ") })}</T> : null}
            {editingEx.candidates.map((id) => {
              const def = defs.get(id);
              if (!def) return null;
              const on = editingEx.exerciseId === id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={defName(def)}
                  onPress={() => {
                    setChoice(editing.r, editing.e, id);
                    setEditing(null);
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.sm, borderRadius: radius.md, backgroundColor: on ? colors.accentSoft : "transparent" }}
                >
                  <ExerciseThumb exercise={{ exerciseId: def.id, name: defName(def), equipment: def.equipment, primaryMuscle: def.primaryMuscle, isCustom: def.isCustom }} size={40} />
                  <View style={{ flex: 1 }}>
                    <T style={{ fontWeight: "600" }}>{defName(def)}</T>
                    <T v="small" color={colors.muted}>{`${L.muscle(def.primaryMuscle)} · ${L.equipment(def.equipment)}${def.isCustom ? ` · ${t("custom")}` : ""}`}</T>
                  </View>
                  {on ? <Icon name="check" size={20} color={colors.accent} strokeWidth={3} /> : null}
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: !editingEx.exerciseId }}
              accessibilityLabel={t("Create a new exercise")}
              onPress={() => setChoice(editing.r, editing.e, undefined)}
              style={{ gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: !editingEx.exerciseId ? colors.accentSoft : "transparent" }}
            >
              <Row style={{ justifyContent: "space-between" }}>
                <T style={{ fontWeight: "600" }}>{t("Create a new exercise")}</T>
                {!editingEx.exerciseId ? <Icon name="check" size={20} color={colors.accent} strokeWidth={3} /> : null}
              </Row>
              {!editingEx.exerciseId ? (
                <TextField
                  label={t("Name")}
                  value={newName(editingEx.newExercise)}
                  onChangeText={(v) =>
                    update((d) => {
                      const ne = d.routines[editing.r]!.exercises[editing.e]!.newExercise;
                      // edit the name shown; the other language follows while it was the same text
                      const same = ne.name === (ne.namePt ?? ne.name);
                      if (getLang() === "pt" || same) ne.namePt = v;
                      if (getLang() !== "pt" || same) ne.name = v;
                    })
                  }
                />
              ) : (
                <T v="small" color={colors.muted}>{newName(editingEx.newExercise)}</T>
              )}
            </Pressable>
            <Button label={t("Search the library")} onPress={() => void searchLibrary(editing.r, editing.e)} />
          </>
        ) : null}
      </Sheet>

      <RestPicker
        visible={restOpen}
        value={review.rest}
        onClose={() => setRestOpen(false)}
        onDone={(s) => {
          setRestOpen(false);
          update((d) => {
            d.rest = s;
            d.restFromFile = false;
          });
        }}
        subtitle={t("Used for the exercises whose rest is not in the PDF.")}
      />

      <Sheet visible={!!conflicts} onClose={() => setConflicts(null)} title={t("These routines already exist")}>
        {conflicts ? (
          <View style={{ gap: space.md }}>
            <T style={{ fontSize: 17 }}>{conflicts.join(", ")}</T>
            <T color={colors.muted}>{t("Replace them with the version from the file, or keep the ones you have? Replacing saves a new version; the current one stays in the routine's version history.")}</T>
            <Button label={tn(conflicts.length, "Replace {n} with the file's version", "Replace {n} with the file's version")} kind="primary" onPress={() => void save(conflicts)} testID="plan-replace" />
            <Button label={t("Keep the ones I have")} onPress={() => void save([])} testID="plan-keep" />
            <Button label={t("Cancel")} kind="ghost" onPress={() => setConflicts(null)} />
          </View>
        ) : null}
      </Sheet>
      {limit.dialog}
    </Screen>
  );
}
