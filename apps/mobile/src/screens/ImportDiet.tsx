import { dietDate, macroMismatch, parseDietPlan, parseEquivalenceTables, type DietPhase, type EquivalenceGroup, type MacroTargets, type ParsedDiet } from "@ascend/domain";
import { extractPdfLayout, PdfError } from "@ascend/pdf";
import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";
import { errorMessage, useApp } from "../core/AppProvider";
import { readPickedBytes } from "../core/files";
import { foodLine } from "../lib/diet";
import { fmtNum, t, tn } from "../i18n";
import { Icon } from "../ui/graphics";
import { Button, Card, Chip, IconButton, NavHeader, Row, Screen, Spinner, T, TextField } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

interface Review extends ParsedDiet {
  name: string;
  equivalences: EquivalenceGroup[];
}

/** "Protocolo Nutricional - 08.10.2026.pdf" -> "Protocolo Nutricional - 08.10.2026" */
const nameFromFile = (file: string | undefined) => (file ?? "").replace(/\.pdf$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

function pdfErrorMessage(e: unknown): string {
  if (e instanceof PdfError) {
    if (e.code === "not_pdf") return t("This file is not a PDF.");
    if (e.code === "encrypted") return t("This PDF is password-protected. Save a copy without a password and try again.");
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

const parseNum = (s: string): number | undefined => {
  const v = Number(s.replace(/\./g, "").replace(",", "."));
  return s.trim() && Number.isFinite(v) && v >= 0 ? v : undefined;
};

/**
 * Imports the diet protocol from the nutritionist's PDF. The file is read on the phone; everything found is shown
 * for review (and can be corrected) before it is saved. Equivalence tables are not read from the file.
 */
export default function ImportDiet() {
  const router = useRouter();
  const { rt, toast, bump } = useApp();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [openTable, setOpenTable] = useState<number | null>(null);

  const choose = async () => {
    if (busy) return;
    setProblem(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "*/*"], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      setBusy(true);
      const layout = extractPdfLayout(await readPickedBytes(res.assets[0].uri));
      const parsed = parseDietPlan(layout.map((p) => p.lines));
      if (parsed.meals.length === 0) {
        setProblem(t('No meals found in this PDF. The reader looks for headings like "Refeição 1" or "Almoço" followed by the foods.'));
        return;
      }
      setReview({ ...parsed, name: nameFromFile(res.assets[0].name) || t("Diet plan"), equivalences: parseEquivalenceTables(layout) });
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

  const save = async () => {
    if (!review) return;
    try {
      await rt.app.diet.start({
        name: review.name.trim() || t("Diet plan"),
        phase: review.phase,
        targets: review.targets,
        waterMl: review.waterMl,
        meals: review.meals,
        supplements: review.supplements,
        freeMeal: review.freeMeal,
        cookingLoss: review.cookingLoss,
        equivalences: review.equivalences,
        startsOn: dietDate(Date.now(), -new Date().getTimezoneOffset()),
        source: "pdf",
      });
      bump();
      toast(t("Diet saved."));
      router.back();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const header = <NavHeader title={t("Import diet")} onBack={() => router.back()} backIcon={<Icon name="arrowLeft" size={26} />} />;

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
  return (
    <Screen padded={false} footer={<View style={{ padding: space.lg, borderTopWidth: 1, borderColor: colors.border }}><Button label={t("Save diet")} kind="primary" onPress={save} /></View>}>
      {header}
      <View style={{ padding: space.lg, gap: space.lg }}>
        <TextField label={t("Name")} value={review.name} onChangeText={(v) => update((r) => void (r.name = v))} />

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
                  onEndEditing={(e) => update((r) => void (r.targets[f.key] = parseNum(e.nativeEvent.text)))}
                />
              </View>
            ))}
            <View style={{ width: "31%", minWidth: 96 }}>
              <TextField
                label={t("Water (L)")}
                keyboardType="decimal-pad"
                defaultValue={review.waterMl ? fmtNum(review.waterMl / 1000, 2, false) : ""}
                onEndEditing={(e) => update((r) => {
                  const l = parseNum(e.nativeEvent.text);
                  r.waterMl = l ? Math.round(l * 1000) : undefined;
                })}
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

        <View style={{ gap: space.sm }}>
          <T v="tiny" color={colors.muted}>{tn(review.meals.length, "{n} MEAL", "{n} MEALS")}</T>
          {review.meals.map((m, i) => {
            const count = m.options.length ? tn(m.options.length, "{n} option", "{n} options") : m.groups.length ? tn(m.groups.length, "{n} choice group", "{n} choice groups") : tn(m.fixed.length, "{n} item", "{n} items");
            return (
              <Card key={i} style={{ gap: space.sm }}>
                <Row>
                  <View style={{ flex: 1 }}>
                    <TextField value={m.name} accessibilityLabel={t("Meal name")} onChangeText={(v) => update((r) => void (r.meals[i]!.name = v))} />
                  </View>
                  <IconButton icon={<Icon name="trash" size={20} color={colors.danger} />} label={t("Remove meal")} onPress={() => update((r) => void r.meals.splice(i, 1))} />
                </Row>
                <Pressable onPress={() => setOpen(open === i ? null : i)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{open === i ? t("Hide foods") : t("Show foods")}</T>
                  <T v="small" color={colors.muted}>· {count}</T>
                </Pressable>
                {open === i ? (
                  <View style={{ gap: 4 }}>
                    {m.options.map((o, k) => (
                      <View key={k}>
                        <T v="small" style={{ fontWeight: "700" }}>{t("Option {x}", { x: o.label })}{o.title ? ` · ${o.title}` : ""}</T>
                        {o.items.map((it, j) => <T key={j} v="small" color={colors.muted}>• {it}</T>)}
                      </View>
                    ))}
                    {m.groups.map((g, k) => (
                      <View key={k}>
                        <T v="small" style={{ fontWeight: "700" }}>{t("{group} (choose 1)", { group: g.label })}</T>
                        {g.choices.map((c, j) => <T key={j} v="small" color={colors.muted}>• {c}</T>)}
                      </View>
                    ))}
                    {m.fixed.map((f, j) => <T key={j} v="small" color={colors.muted}>• {f}</T>)}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>

        {review.supplements.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <T v="tiny" color={colors.muted}>{tn(review.supplements.length, "{n} SUPPLEMENT", "{n} SUPPLEMENTS")}</T>
            <Card style={{ gap: 0 }}>
              {review.supplements.map((s, i) => (
                <Row key={i} style={{ paddingVertical: space.sm, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                  <View style={{ flex: 1 }}>
                    <T style={{ fontWeight: "600" }}>{s.name}</T>
                    <T v="small" color={colors.muted}>{[s.dose, s.timing].filter(Boolean).join(" · ")}</T>
                  </View>
                  <IconButton icon={<Icon name="trash" size={20} color={colors.danger} />} label={t("Remove supplement")} onPress={() => update((r) => void r.supplements.splice(i, 1))} />
                </Row>
              ))}
            </Card>
          </View>
        ) : null}

        {review.equivalences.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <T v="tiny" color={colors.muted}>{tn(review.equivalences.length, "{n} EQUIVALENCE TABLE", "{n} EQUIVALENCE TABLES")}</T>
            {review.equivalences.map((g, i) => (
              <Card key={i} style={{ gap: space.sm }}>
                <Row>
                  <Pressable onPress={() => setOpenTable(openTable === i ? null : i)} accessibilityRole="button" accessibilityLabel={g.label} style={{ flex: 1 }}>
                    <T style={{ fontWeight: "600" }}>{g.label}</T>
                    <T v="small" color={colors.accent}>{openTable === i ? t("Hide foods") : t("Show foods")} <T v="small" color={colors.muted}>· {tn(g.items.length, "{n} item", "{n} items")}</T></T>
                  </Pressable>
                  <IconButton icon={<Icon name="trash" size={20} color={colors.danger} />} label={t("Remove table")} onPress={() => update((r) => void r.equivalences.splice(i, 1))} />
                </Row>
                {openTable === i ? (
                  <View style={{ gap: 2 }}>
                    {g.items.map((it, j) => (
                      <T key={j} v="small" color={colors.muted}>• {foodLine(it)}</T>
                    ))}
                  </View>
                ) : null}
              </Card>
            ))}
          </View>
        ) : null}

        <Card style={{ gap: space.sm }}>
          <Found ok={!!review.freeMeal} text={review.freeMeal ? `${t("Free meal")}: ${tn(review.freeMeal.perWeek, "{n} per week", "{n} per week")}, ${tn(review.freeMeal.replacesLastMeals, "replaces the last meal of the day", "replaces the last {n} meals of the day")}` : t("No free meal rule found")} />
          <Found ok={review.cookingLoss.length > 0} text={review.cookingLoss.length ? `${t("Cooking losses")}: ${review.cookingLoss.map((c) => `${c.method} ${fmtNum(c.lossPct, 1)}%`).join(", ")}` : t("No cooking losses found")} />
          {review.equivalencesMentioned && review.equivalences.length === 0 ? <Found ok={false} text={t("The equivalence tables in this PDF could not be read. Keep using the PDF for swaps.")} /> : null}
        </Card>
      </View>
    </Screen>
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
