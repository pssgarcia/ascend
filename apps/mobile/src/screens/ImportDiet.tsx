import {
  dietDate,
  macroMismatch,
  parseDietPlan,
  parseEquivalenceTables,
  parseFoodAmount,
  type DietMealDraft,
  type DietOption,
  type DietPhase,
  type DietProtocol,
  type DietSupplementDraft,
  type EquivalenceGroup,
  type MacroTargets,
  type ParsedDiet,
} from "@ascend/domain";
import { PDF_LIMITS, PdfError } from "@ascend/pdf";
import * as DocumentPicker from "expo-document-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, Switch, View } from "react-native";
import { errorMessage, useApp } from "../core/AppProvider";
import { readPickedPdf } from "../core/pdfImport";
import { foodLine } from "../lib/diet";
import { fmtNum, t, tn } from "../i18n";
import { Icon } from "../ui/graphics";
import { Button, Card, Chip, IconButton, NavHeader, Row, Screen, Spinner, T, TextField, useConfirm } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

/** A meal or supplement in the editor; `id` is set when it came from the saved protocol (edit mode). */
type Meal = DietMealDraft;
type Supplement = DietSupplementDraft;

interface Review extends ParsedDiet {
  name: string;
  equivalences: EquivalenceGroup[];
  meals: Meal[];
  supplements: Supplement[];
}

/** The saved protocol as an editor draft: meals and supplements carry their ids so they are kept on save. */
const reviewOf = (p: DietProtocol): Review =>
  structuredClone({
    name: p.name,
    phase: p.phase,
    targets: p.targets,
    waterMl: p.waterMl,
    meals: p.meals,
    supplements: p.supplements,
    freeMeal: p.freeMeal,
    cookingLoss: p.cookingLoss,
    equivalences: p.equivalences,
    equivalencesMentioned: false,
    unread: [],
  });

const snapshot = (r: Review | null) => JSON.stringify(r);

/** "Protocolo Nutricional - 08.10.2026.pdf" -> "Protocolo Nutricional - 08.10.2026" */
const nameFromFile = (file: string | undefined) => (file ?? "").replace(/\.pdf$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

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

const PHASES: Array<{ value: DietPhase; label: () => string }> = [
  { value: "cut", label: () => t("Cutting") },
  { value: "maintenance", label: () => t("Maintenance") },
  { value: "bulk", label: () => t("Bulking") },
];

const TARGETS: Array<{ key: keyof MacroTargets; label: () => string }> = [
  { key: "kcal", label: () => "kcal" },
  { key: "carbsG", label: () => t("Carbs (g)") },
  { key: "proteinG", label: () => t("Protein (g)") },
  { key: "fatG", label: () => t("Fat (g)") },
  { key: "fiberG", label: () => t("Fiber (g)") },
];

/** "2.100" -> 2100 (thousands), "2,5" / "2.5" -> 2.5. Empty or invalid -> undefined. */
export const parseNum = (s: string): number | undefined => {
  const raw = s.trim();
  const v = Number(/^\d{1,3}(\.\d{3})+$/.test(raw) ? raw.replace(/\./g, "") : raw.replace(",", "."));
  return raw && Number.isFinite(v) && v >= 0 ? v : undefined;
};

/** "7" / "7:30" / "07h30" -> "07:00" / "07:30"; anything else -> undefined. */
const parseTime = (s: string): string | undefined => {
  const m = /^([01]?\d|2[0-3])(?:\s*[:h]\s*([0-5]\d)?)?$/i.exec(s.trim());
  return m ? `${m[1]!.padStart(2, "0")}:${m[2] ?? "00"}` : undefined;
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const lettered = (options: DietOption[]) => options.every((o) => /^[A-Z]$/.test(o.label));
/** Options labelled A, B, C... keep that sequence after an edit; numbered or other labels are left as read. */
const relabel = (options: DietOption[]) => (lettered(options) ? options.forEach((o, i) => void (o.label = LETTERS[i] ?? String(i + 1))) : undefined);
const nextLabel = (options: DietOption[]) => (lettered(options) ? LETTERS[options.length] ?? String(options.length + 1) : String(options.length + 1));

const hasFood = (m: Meal) => m.fixed.length > 0 || m.options.some((o) => o.items.length > 0) || m.groups.some((g) => g.choices.length > 0);

const emptyReview = (): Review => ({ name: "", targets: {}, meals: [], supplements: [], cookingLoss: [], equivalences: [], equivalencesMentioned: false, unread: [] });

/**
 * Creates the diet protocol: from the nutritionist's PDF (read on the phone, then reviewed) or typed in by hand
 * (`?mode=manual`, same editor starting empty). Everything can be corrected before saving. Nothing is suggested:
 * fields the user does not fill stay empty. `?mode=edit` opens the same editor on the diet in use and saves the
 * changes into that protocol (D57).
 */
export default function ImportDiet() {
  const router = useRouter();
  const mode = useLocalSearchParams<{ mode?: string }>().mode;
  const manual = mode === "manual";
  const editing = mode === "edit";
  const { rt, toast, bump } = useApp();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(editing);
  const [problem, setProblem] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(() => (manual ? emptyReview() : null));
  /** The draft as it was opened, to tell whether leaving would lose changes. */
  const [initial, setInitial] = useState<string>(() => snapshot(manual ? emptyReview() : null));
  const [editId, setEditId] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [openTable, setOpenTable] = useState<number | null>(null);
  const [addingSupplement, setAddingSupplement] = useState(false);

  useEffect(() => {
    if (!editing) return;
    let live = true;
    void rt.app.diet
      .active()
      .then((p) => {
        if (!live) return;
        if (!p) {
          setProblem(t("There is no diet to edit."));
          return;
        }
        const r = reviewOf(p);
        setEditId(p.id);
        setReview(r);
        setInitial(snapshot(r));
      })
      .catch((e: unknown) => live && setProblem(errorMessage(e)))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [editing, rt]);

  const dirty = review !== null && snapshot(review) !== initial;
  const leave = async () => {
    if (dirty) {
      const ok = await confirm({
        title: t("Discard changes?"),
        body: t("What you changed here has not been saved."),
        confirmLabel: t("Discard"),
        danger: true,
      });
      if (!ok) return;
    }
    router.back();
  };

  const choose = async () => {
    if (busy) return;
    setProblem(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "*/*"], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      setBusy(true);
      const layout = await readPickedPdf(res.assets[0]);
      const parsed = parseDietPlan(layout.map((p) => p.lines));
      if (parsed.meals.length === 0) {
        setProblem(t('No meals found in this PDF. The reader looks for headings like "Refeição 1" or "Almoço" followed by the foods.'));
        return;
      }
      const r: Review = { ...parsed, name: nameFromFile(res.assets[0].name) || t("Diet plan"), equivalences: parseEquivalenceTables(layout) };
      setReview(r);
      setInitial(snapshot(r));
    } catch (e) {
      setProblem(pdfErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const update = (fn: (r: Review) => void) =>
    setReview((cur) => {
      if (!cur) return cur;
      const next: Review = structuredClone(cur);
      fn(next);
      return next;
    });
  const updateMeal = (i: number, fn: (m: Meal) => void) => update((r) => void (r.meals[i] && fn(r.meals[i]!)));

  const canSave = !!review && !!review.name.trim() && review.meals.some(hasFood) && review.meals.every((m) => m.name.trim());

  const save = async () => {
    if (!review || !canSave) return;
    const meals = review.meals.map((m) => {
      const options = m.options.filter((o) => o.items.length > 0);
      relabel(options);
      return { ...m, name: m.name.trim(), options, groups: m.groups.filter((g) => g.choices.length > 0) };
    });
    const draft = {
      name: review.name.trim(),
      phase: review.phase,
      targets: review.targets,
      waterMl: review.waterMl,
      meals,
      supplements: review.supplements,
      freeMeal: review.freeMeal,
      cookingLoss: review.cookingLoss,
      equivalences: review.equivalences.filter((g) => g.items.length > 0),
    };
    try {
      if (editing) {
        if (!editId) return;
        await rt.app.diet.revise(editId, draft);
      } else {
        await rt.app.diet.start({ ...draft, startsOn: dietDate(Date.now(), -new Date().getTimezoneOffset()), source: manual ? "manual" : "pdf" });
      }
      bump();
      toast(editing ? t("Changes saved.") : t("Diet saved."));
      router.back();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const header = <NavHeader title={editing ? t("Edit diet") : manual ? t("New diet") : t("Import diet")} onBack={() => void leave()} backIcon={<Icon name="arrowLeft" size={26} />} />;

  if (!review && editing) {
    return (
      <Screen padded={false}>
        {header}
        <View style={{ padding: space.lg, gap: space.lg }}>
          {busy ? <Spinner /> : null}
          {problem ? <T color={colors.muted} style={{ textAlign: "center" }}>{problem}</T> : null}
        </View>
      </Screen>
    );
  }

  if (!review) {
    return (
      <Screen padded={false}>
        {header}
        <View style={{ padding: space.lg, gap: space.lg }}>
          <View style={{ alignItems: "center", gap: space.md, paddingTop: space.xl }}>
            <View style={{ width: 72, height: 72, borderRadius: 20, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }}>
              <Icon name="clipboard" size={36} color={colors.accent} />
            </View>
            <T v="h2" style={{ textAlign: "center" }}>{t("Your nutritionist's PDF")}</T>
            <T color={colors.muted} style={{ textAlign: "center" }}>
              {t("Ascend reads the targets, meals, supplements and the free meal rule. You review everything before saving.")}
            </T>
          </View>
          {busy ? <Spinner /> : <Button label={t("Choose PDF")} kind="primary" onPress={choose} />}
          {problem ? (
            <Card style={{ backgroundColor: colors.dangerSoft }}>
              <T color={colors.danger}>{problem}</T>
            </Card>
          ) : null}
          <T v="small" color={colors.faint} style={{ textAlign: "center" }}>{t("The PDF is read on this phone and is not sent anywhere.")}</T>
        </View>
      </Screen>
    );
  }

  const mismatch = macroMismatch(review.targets);
  const free = review.freeMeal;
  return (
    <Screen
      padded={false}
      footer={
        <View style={{ padding: space.lg, gap: space.sm, borderTopWidth: 1, borderColor: colors.border }}>
          {!canSave ? <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Add a name and at least one meal with food to save.")}</T> : null}
          <Button label={editing ? t("Save changes") : t("Save diet")} kind="primary" onPress={save} disabled={!canSave} />
        </View>
      }
    >
      {header}
      {dialog}
      <View style={{ padding: space.lg, gap: space.lg }}>
        {manual ? <T v="small" color={colors.muted}>{t("Copy the plan your nutritionist wrote. Leave blank what the plan does not say.")}</T> : null}
        {editing ? <T v="small" color={colors.muted}>{t("Change only what your nutritionist changed. Days already logged keep what was marked.")}</T> : null}
        <TextField label={t("Name")} value={review.name} placeholder={manual ? t("e.g. Plan from October") : undefined} onChangeText={(v) => update((r) => void (r.name = v))} />

        <View style={{ gap: space.sm }}>
          <T v="tiny" color={colors.muted}>{t("PHASE")}</T>
          <Row style={{ flexWrap: "wrap" }}>
            {PHASES.map((p) => (
              <Chip key={p.value} label={p.label()} selected={review.phase === p.value} onPress={() => update((r) => void (r.phase = r.phase === p.value ? undefined : p.value))} />
            ))}
          </Row>
        </View>

        <View style={{ gap: space.sm }}>
          <T v="tiny" color={colors.muted}>{t("DAILY TARGETS")}</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            {TARGETS.map((f) => (
              <View key={f.key} style={{ width: "31%", minWidth: 96 }}>
                <TextField
                  label={f.label()}
                  keyboardType="decimal-pad"
                  defaultValue={review.targets[f.key] !== undefined ? String(review.targets[f.key]) : ""}
                  onEndEditing={(e) => {
                    const v = parseNum(e.nativeEvent.text);
                    update((r) => void (r.targets[f.key] = v));
                  }}
                />
              </View>
            ))}
            <View style={{ width: "31%", minWidth: 96 }}>
              <TextField
                label={t("Water (L)")}
                keyboardType="decimal-pad"
                defaultValue={review.waterMl ? fmtNum(review.waterMl / 1000, 2, false) : ""}
                onEndEditing={(e) => {
                  const l = parseNum(e.nativeEvent.text);
                  update((r) => void (r.waterMl = l ? Math.round(l * 1000) : undefined));
                }}
              />
            </View>
          </View>
          {mismatch ? (
            <View style={{ flexDirection: "row", gap: space.sm, backgroundColor: colors.warnSoft, borderRadius: radius.md, padding: space.md }}>
              <Icon name="info" size={18} color={colors.warn} />
              <T v="small" style={{ flex: 1 }}>
                {t("The macros add up to {a} kcal and the plan says {b}. It may be rounding; if in doubt, ask your nutritionist.", { a: fmtNum(mismatch.fromMacros, 0), b: fmtNum(mismatch.stated, 0) })}
              </T>
            </View>
          ) : null}
        </View>

        {/* Meals */}
        <View style={{ gap: space.sm }}>
          <T v="tiny" color={colors.muted}>{tn(review.meals.length, "{n} MEAL", "{n} MEALS")}</T>
          {review.meals.map((m, i) => (
            <MealCard
              key={i}
              meal={m}
              open={open === i}
              onToggle={() => setOpen(open === i ? null : i)}
              onChange={(fn) => updateMeal(i, fn)}
              onRemove={() => {
                setOpen(null);
                update((r) => void r.meals.splice(i, 1));
              }}
            />
          ))}
          <AddLine
            label={t("Add meal")}
            placeholder={t("Meal name, e.g. Breakfast")}
            onAdd={(name) => {
              update((r) => void r.meals.push({ name, options: [], groups: [], fixed: [] }));
              setOpen(review.meals.length);
            }}
          />
        </View>

        {/* Supplements */}
        <View style={{ gap: space.sm }}>
          <T v="tiny" color={colors.muted}>{tn(review.supplements.length, "{n} SUPPLEMENT", "{n} SUPPLEMENTS")}</T>
          {review.supplements.length > 0 ? (
            <Card style={{ gap: 0 }}>
              {review.supplements.map((s, i) => (
                <Row key={i} style={{ paddingVertical: space.sm, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                  <View style={{ flex: 1 }}>
                    <T style={{ fontWeight: "600" }}>{s.name}</T>
                    <T v="small" color={colors.muted}>
                      {[s.perKg ? t("{amount} {unit} per {kg} kg", { amount: fmtNum(s.perKg.amount, 2), unit: s.perKg.unit, kg: fmtNum(s.perKg.perKg, 1) }) : s.dose, s.timing].filter(Boolean).join(" · ")}
                    </T>
                  </View>
                  <IconButton icon={<Icon name="trash" size={20} color={colors.danger} />} label={t("Remove supplement")} onPress={() => update((r) => void r.supplements.splice(i, 1))} />
                </Row>
              ))}
            </Card>
          ) : null}
          {addingSupplement ? (
            <SupplementForm
              onCancel={() => setAddingSupplement(false)}
              onAdd={(s) => {
                update((r) => void r.supplements.push(s));
                setAddingSupplement(false);
              }}
            />
          ) : (
            <Button label={t("Add supplement")} onPress={() => setAddingSupplement(true)} />
          )}
        </View>

        {/* Free meal */}
        <Card style={{ gap: space.md }}>
          <SwitchRow
            label={t("Free meal")}
            value={!!free}
            onChange={(on) => update((r) => void (r.freeMeal = on ? { perWeek: 1, replacesLastMeals: 2, lostIfOffPlan: false } : undefined))}
          />
          {free ? (
            <>
              <Row gap={space.sm}>
                <View style={{ flex: 1 }}>
                  <TextField
                    label={t("Per week")}
                    keyboardType="number-pad"
                    defaultValue={String(free.perWeek)}
                    onEndEditing={(e) => {
                      const v = parseNum(e.nativeEvent.text);
                      update((r) => void (r.freeMeal && v !== undefined && (r.freeMeal.perWeek = Math.round(v))));
                    }}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <TextField
                    label={t("Last meals it replaces")}
                    keyboardType="number-pad"
                    defaultValue={String(free.replacesLastMeals)}
                    onEndEditing={(e) => {
                      const v = parseNum(e.nativeEvent.text);
                      update((r) => void (r.freeMeal && v !== undefined && v >= 1 && (r.freeMeal.replacesLastMeals = Math.round(v))));
                    }}
                  />
                </View>
              </Row>
              <T v="small" color={colors.muted}>
                {`${tn(free.perWeek, "{n} per week", "{n} per week")}, ${tn(free.replacesLastMeals, "replaces the last meal of the day", "replaces the last {n} meals of the day")}`}
              </T>
              <SwitchRow label={t("Lost if a meal is off plan that week")} value={free.lostIfOffPlan} onChange={(on) => update((r) => void (r.freeMeal && (r.freeMeal.lostIfOffPlan = on)))} />
            </>
          ) : null}
        </Card>

        {/* Equivalence tables */}
        <View style={{ gap: space.sm }}>
          <T v="tiny" color={colors.muted}>{tn(review.equivalences.length, "{n} EQUIVALENCE TABLE", "{n} EQUIVALENCE TABLES")}</T>
          {review.equivalencesMentioned && review.equivalences.length === 0 ? <Found ok={false} text={t("The equivalence tables in this PDF could not be read. Keep using the PDF for swaps.")} /> : null}
          {review.equivalences.map((g, i) => (
            <Card key={i} style={{ gap: space.sm }}>
              <Row>
                <Pressable onPress={() => setOpenTable(openTable === i ? null : i)} accessibilityRole="button" accessibilityLabel={g.label} style={{ flex: 1 }}>
                  <T style={{ fontWeight: "600" }}>{g.label}</T>
                  <T v="small" color={colors.accent}>{openTable === i ? t("Hide foods") : t("Show foods")} <T v="small" color={colors.muted}>· {tn(g.items.length, "{n} item", "{n} items")}</T></T>
                </Pressable>
                <IconButton
                  icon={<Icon name="trash" size={20} color={colors.danger} />}
                  label={t("Remove table")}
                  onPress={() => {
                    setOpenTable(null);
                    update((r) => void r.equivalences.splice(i, 1));
                  }}
                />
              </Row>
              {openTable === i ? (
                <View style={{ gap: space.xs }}>
                  {g.items.map((it, j) => (
                    <ItemRow key={j} text={foodLine(it)} onRemove={() => update((r) => void r.equivalences[i]!.items.splice(j, 1))} />
                  ))}
                  <AddLine
                    label={t("Add food")}
                    placeholder={t('Amount and food, e.g. "100 g de arroz"')}
                    onAdd={(line) => {
                      const food = parseFoodAmount(line);
                      if (!food) {
                        toast(t('Start with the amount, e.g. "100 g de arroz".'), "error");
                        return false;
                      }
                      update((r) => void r.equivalences[i]!.items.push(food));
                    }}
                  />
                </View>
              ) : null}
            </Card>
          ))}
          <AddLine
            label={t("Add table")}
            placeholder={t("Table name, e.g. Carbs")}
            onAdd={(label) => {
              update((r) => void r.equivalences.push({ label, items: [] }));
              setOpenTable(review.equivalences.length);
            }}
          />
        </View>

        {/* Cooking losses */}
        <View style={{ gap: space.sm }}>
          <T v="tiny" color={colors.muted}>{t("WEIGHT LOST IN COOKING")}</T>
          {review.cookingLoss.length > 0 ? (
            <Card style={{ gap: 0 }}>
              {review.cookingLoss.map((c, i) => (
                <ItemRow key={i} text={`${c.method} · ${fmtNum(c.lossPct, 1)}%`} onRemove={() => update((r) => void r.cookingLoss.splice(i, 1))} />
              ))}
            </Card>
          ) : null}
          <CookingLossForm onAdd={(c) => update((r) => void r.cookingLoss.push(c))} />
        </View>
      </View>
    </Screen>
  );
}

/** One meal: name, time and, when open, its options, "choose 1" groups and fixed items. */
function MealCard({ meal: m, open, onToggle, onChange, onRemove }: { meal: Meal; open: boolean; onToggle: () => void; onChange: (fn: (m: Meal) => void) => void; onRemove: () => void }) {
  const count = m.options.length ? tn(m.options.length, "{n} option", "{n} options") : m.groups.length ? tn(m.groups.length, "{n} choice group", "{n} choice groups") : tn(m.fixed.length, "{n} item", "{n} items");
  return (
    <Card style={{ gap: space.sm }}>
      <Row>
        <View style={{ flex: 1 }}>
          <TextField value={m.name} accessibilityLabel={t("Meal name")} onChangeText={(v) => onChange((x) => void (x.name = v))} />
        </View>
        <View style={{ width: 84 }}>
          <TextField
            key={m.time ?? ""}
            defaultValue={m.time ?? ""}
            placeholder={t("Time")}
            accessibilityLabel={t("Time of {meal}", { meal: m.name })}
            keyboardType="numbers-and-punctuation"
            onEndEditing={(e) => {
              const time = parseTime(e.nativeEvent.text);
              onChange((x) => void (x.time = time));
            }}
          />
        </View>
        <IconButton icon={<Icon name="trash" size={20} color={colors.danger} />} label={t("Remove meal")} onPress={onRemove} />
      </Row>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityLabel={t("Foods of {meal}", { meal: m.name })} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{open ? t("Hide foods") : t("Edit foods")}</T>
        <T v="small" color={colors.muted}>· {count}</T>
      </Pressable>
      {open ? (
        <View style={{ gap: space.md }}>
          {m.options.map((o, k) => (
            <Block
              key={`o${k}`}
              title={`${t("Option {x}", { x: o.label })}${o.title ? ` · ${o.title}` : ""}`}
              removeLabel={t("Remove option {x}", { x: o.label })}
              onRemove={() => onChange((x) => {
                x.options.splice(k, 1);
                relabel(x.options);
              })}
            >
              {o.items.map((it, j) => <ItemRow key={j} text={it} onRemove={() => onChange((x) => void x.options[k]!.items.splice(j, 1))} />)}
              <AddLine label={t("Add to option {x}", { x: o.label })} placeholder={t("Food as written in the plan")} onAdd={(v) => onChange((x) => void x.options[k]!.items.push(v))} />
            </Block>
          ))}
          {m.groups.map((g, k) => (
            <Block key={`g${k}`} title={t("{group} (choose 1)", { group: g.label })} removeLabel={t("Remove group {group}", { group: g.label })} onRemove={() => onChange((x) => void x.groups.splice(k, 1))}>
              {g.choices.map((c, j) => <ItemRow key={j} text={c} onRemove={() => onChange((x) => void x.groups[k]!.choices.splice(j, 1))} />)}
              <AddLine label={t("Add to {group}", { group: g.label })} placeholder={t("Food as written in the plan")} onAdd={(v) => onChange((x) => void x.groups[k]!.choices.push(v))} />
            </Block>
          ))}
          <Block title={t("Always eaten")}>
            {m.fixed.map((f, j) => <ItemRow key={j} text={f} onRemove={() => onChange((x) => void x.fixed.splice(j, 1))} />)}
            <AddLine label={t("Add fixed item")} placeholder={t("Food as written in the plan")} onAdd={(v) => onChange((x) => void x.fixed.push(v))} />
          </Block>
          <Row style={{ flexWrap: "wrap" }}>
            <Button small label={t("Add option")} onPress={() => onChange((x) => void x.options.push({ label: nextLabel(x.options), items: [] }))} />
          </Row>
          <AddLine label={t("Add choice group")} placeholder={t('Choice group, e.g. "Carbs"')} onAdd={(label) => onChange((x) => void x.groups.push({ label, choices: [] }))} />
        </View>
      ) : null}
    </Card>
  );
}

function Block({ title, removeLabel, onRemove, children }: { title: string; removeLabel?: string; onRemove?: () => void; children: React.ReactNode }) {
  return (
    <View style={{ gap: space.xs, borderLeftWidth: 2, borderColor: colors.border, paddingLeft: space.sm }}>
      <Row>
        <T v="small" style={{ fontWeight: "700", flex: 1 }}>{title}</T>
        {onRemove && removeLabel ? <IconButton size={18} icon={<Icon name="trash" size={16} color={colors.danger} />} label={removeLabel} onPress={onRemove} /> : null}
      </Row>
      {children}
    </View>
  );
}

function ItemRow({ text, onRemove }: { text: string; onRemove: () => void }) {
  return (
    <Row style={{ alignItems: "center" }}>
      <T v="small" color={colors.muted} style={{ flex: 1 }}>• {text}</T>
      <IconButton size={18} icon={<Icon name="trash" size={16} color={colors.faint} />} label={t("Remove {item}", { item: text })} onPress={onRemove} />
    </Row>
  );
}

/** A text field with a "+" button; submitting on enter also adds. `onAdd` returns false to keep the text. */
function AddLine({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (text: string) => boolean | void }) {
  const [text, setText] = useState("");
  const add = () => {
    const v = text.replace(/\s+/g, " ").trim();
    if (!v) return;
    if (onAdd(v) !== false) setText("");
  };
  return (
    <Row style={{ alignItems: "center" }}>
      <View style={{ flex: 1 }}>
        <TextField value={text} onChangeText={setText} placeholder={placeholder} accessibilityLabel={label} onSubmitEditing={add} returnKeyType="done" submitBehavior="submit" />
      </View>
      <IconButton icon={<Icon name="plus" size={22} color={text.trim() ? colors.accent : colors.faint} />} label={t("Add")} onPress={add} />
    </Row>
  );
}

function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row style={{ alignItems: "center" }}>
      <T style={{ flex: 1, fontWeight: "600" }}>{label}</T>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.accent, false: colors.surface3 }} />
    </Row>
  );
}

function SupplementForm({ onAdd, onCancel }: { onAdd: (s: Review["supplements"][number]) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [dose, setDose] = useState("");
  const [timing, setTiming] = useState("");
  const [byKg, setByKg] = useState(false);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("");
  const [perKg, setPerKg] = useState("");
  const a = parseNum(amount);
  const k = parseNum(perKg);
  const rule = byKg && a && k && unit.trim() ? { amount: a, perKg: k, unit: unit.trim() } : undefined;
  const ok = !!name.trim() && (byKg ? !!rule : !!dose.trim());
  return (
    <Card style={{ gap: space.sm }}>
      <TextField label={t("Supplement")} value={name} onChangeText={setName} />
      <Row style={{ flexWrap: "wrap" }}>
        <Chip label={t("Fixed dose")} selected={!byKg} onPress={() => setByKg(false)} />
        <Chip label={t("Dose per kg of bodyweight")} selected={byKg} onPress={() => setByKg(true)} />
      </Row>
      {byKg ? (
        <Row gap={space.sm}>
          <View style={{ flex: 1 }}><TextField label={t("Amount")} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} /></View>
          <View style={{ flex: 1 }}><TextField label={t("Unit")} value={unit} onChangeText={setUnit} autoCapitalize="none" /></View>
          <View style={{ flex: 1 }}><TextField label={t("Per (kg)")} keyboardType="decimal-pad" value={perKg} onChangeText={setPerKg} /></View>
        </Row>
      ) : (
        <TextField label={t("Dose")} value={dose} onChangeText={setDose} placeholder={t("As written in the plan")} />
      )}
      <TextField label={t("When to take (optional)")} value={timing} onChangeText={setTiming} />
      <Row gap={space.sm}>
        <Button label={t("Cancel")} kind="ghost" onPress={onCancel} style={{ flex: 1 }} />
        <Button
          label={t("Save supplement")}
          kind="primary"
          disabled={!ok}
          style={{ flex: 1 }}
          onPress={() => ok && onAdd({ name: name.trim(), dose: byKg ? "" : dose.trim(), ...(timing.trim() ? { timing: timing.trim() } : {}), ...(rule ? { perKg: rule } : {}) })}
        />
      </Row>
    </Card>
  );
}

function CookingLossForm({ onAdd }: { onAdd: (c: { method: string; lossPct: number }) => void }) {
  const [method, setMethod] = useState("");
  const [pct, setPct] = useState("");
  const v = parseNum(pct);
  const ok = !!method.trim() && v !== undefined && v < 100;
  return (
    <Row gap={space.sm} style={{ alignItems: "flex-end" }}>
      <View style={{ flex: 2 }}><TextField label={t("Method")} value={method} onChangeText={setMethod} placeholder={t("e.g. Air fryer")} /></View>
      <View style={{ flex: 1 }}><TextField label={t("Loss (%)")} keyboardType="decimal-pad" value={pct} onChangeText={setPct} /></View>
      <IconButton
        icon={<Icon name="plus" size={22} color={ok ? colors.accent : colors.faint} />}
        label={t("Add cooking loss")}
        onPress={() => {
          if (!ok) return;
          onAdd({ method: method.trim(), lossPct: v! });
          setMethod("");
          setPct("");
        }}
      />
    </Row>
  );
}

function Found({ ok, text }: { ok: boolean; text: string }) {
  return (
    <Row gap={space.sm} style={{ alignItems: "flex-start" }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: ok ? colors.successSoft : colors.warnSoft, alignItems: "center", justifyContent: "center" }}>
        <Icon name={ok ? "check" : "info"} size={13} color={ok ? colors.success : colors.warn} strokeWidth={3} />
      </View>
      <T v="small" style={{ flex: 1 }}>{text}</T>
    </Row>
  );
}
