import {
  addDays,
  cookedWeight,
  dayAdherence,
  dietDate,
  macroMismatch,
  mealChoice,
  mealOutcome,
  nextDietMeal,
  rawWeightFor,
  supplementDose,
  swapAmount,
  weekday,
  type DietMeal,
  type DietProtocol,
  type MealLog,
  type MealOutcome,
} from "@ascend/domain";
import type { DietWeek } from "@ascend/app";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useAction, useApp, useData } from "../core/AppProvider";
import { queueCloudDeletions } from "../core/CloudProvider";
import type { Runtime } from "../core/runtime";
import { fmtNum, t, tn } from "../i18n";
import { foodAmount } from "../lib/diet";
import { Icon, type IconName } from "../ui/graphics";
import { Button, Card, Chip, EmptyState, IconButton, Row, Screen, Segmented, Sheet, Spinner, T, TextField, useConfirm } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";
import { TabTitle } from "../ui/TopBar";

const today = () => dietDate(Date.now(), -new Date().getTimezoneOffset());

/** The week around a day, cached per day (and prefetched for today at start-up), so the tab opens filled. */
export const dietWeekKey = (date: string, weekStartsOn: number) => `diet:${date}:${weekStartsOn}`;
export const dietTodayKey = (weekStartsOn: number) => dietWeekKey(today(), weekStartsOn);
export const loadDietWeek = (date: string, weekStartsOn: number) => (rt: Runtime) => rt.app.diet.week(date, weekStartsOn);
export const loadDietToday = (weekStartsOn: number) => loadDietWeek(today(), weekStartsOn);
const WEEKDAYS = () => [t("Sun"), t("Mon"), t("Tue"), t("Wed"), t("Thu"), t("Fri"), t("Sat")];
const PHASE = (p: DietProtocol["phase"]) => (p === "cut" ? t("Cutting") : p === "bulk" ? t("Bulking") : p === "maintenance" ? t("Maintenance") : undefined);

/**
 * Diet tab: follows the protocol imported from the nutritionist's PDF. It records adherence (meals, water,
 * supplements, the weekly free meal); it never suggests or changes the protocol's numbers.
 */
export default function Diet() {
  const router = useRouter();
  const { profile, rt } = useApp();
  const act = useAction();
  const [date, setDate] = useState(today);
  const [mealId, setMealId] = useState<string | null>(null);
  const [tools, setTools] = useState<Tool | null>(null);
  const [info, setInfo] = useState(false);
  const { confirm, dialog } = useConfirm();
  const { data, loading } = useData(loadDietWeek(date, profile.weekStartsOn), [date, profile.weekStartsOn], { cacheKey: dietWeekKey(date, profile.weekStartsOn) });

  if (loading && !data) {
    return (
      <Screen>
        <TabTitle title={t("Diet")} />
        <Spinner />
      </Screen>
    );
  }
  if (!data) {
    return (
      <Screen>
        <TabTitle title={t("Diet")} />
        <EmptyState
          title={t("Bring your nutritionist's plan")}
          body={t("Import the protocol PDF or type it in, then follow meals, water, supplements and the free meal day by day.")}
          action={
            <View style={{ alignSelf: "stretch", gap: space.sm, marginTop: space.sm }}>
              <Button label={t("Import PDF")} kind="primary" onPress={() => router.push("/import-diet")} />
              <Button label={t("Create by hand")} onPress={() => router.push("/import-diet?mode=manual")} />
            </View>
          }
        />
        <T v="small" color={colors.faint} style={{ textAlign: "center" }}>{t("The PDF is read on this phone.")}</T>
      </Screen>
    );
  }

  const { protocol, day } = data;
  const isFuture = date > today();
  const meal = protocol.meals.find((m) => m.id === mealId);
  const hasTools = protocol.equivalences.length > 0 || protocol.cookingLoss.length > 0;
  const removeDiet = async () => {
    setInfo(false);
    const ok = await confirm({
      title: t("Delete this diet?"),
      body: t("The plan and every day logged with it are deleted from this phone and from your account. This cannot be undone."),
      confirmLabel: t("Delete"),
      danger: true,
    });
    if (!ok) return;
    await run(async (r) => {
      const { keys } = await r.app.diet.remove(protocol.id);
      queueCloudDeletions(keys);
    });
  };
  const run = (fn: (r: typeof rt) => Promise<unknown>) => act(() => fn(rt));

  return (
    <Screen>
      <TabTitle
        title={t("Diet")}
        actions={
          <>
            {hasTools ? <IconButton icon={<Icon name="swap" size={24} />} label={t("Calculators")} onPress={() => setTools(protocol.equivalences.length > 0 ? "swap" : "cook")} /> : null}
            <IconButton icon={<Icon name="clipboard" size={24} />} label={t("Diet plan")} onPress={() => setInfo(true)} />
          </>
        }
      />
      <Row style={{ flexWrap: "wrap", marginTop: -space.sm }}>
        {PHASE(protocol.phase) ? <Chip label={PHASE(protocol.phase)!} tone="accent" /> : null}
        <T v="small" color={colors.muted}>{protocol.name}</T>
      </Row>

      <WeekStrip data={data} date={date} onPick={setDate} />
      <TodayCard protocol={protocol} data={data} isFuture={isFuture} />
      {protocol.waterMl ? <WaterCard goal={protocol.waterMl} ml={day?.waterMl ?? 0} disabled={isFuture} onAdd={(ml) => run((rt) => rt.app.diet.addWater(date, ml))} /> : null}

      <Card style={{ gap: 0 }}>
        <Row style={{ justifyContent: "space-between", marginBottom: space.sm }}>
          <T v="tiny" color={colors.muted}>{t("MEALS")}</T>
          <Chip label={t("{n}% on plan", { n: Math.round(dayAdherence(protocol, day).ratio * 100) })} />
        </Row>
        {protocol.meals.map((m, i) => (
          <MealRow
            key={m.id}
            meal={m}
            first={i === 0}
            outcome={mealOutcome(protocol, day, m.id)}
            log={day?.meals[m.id]}
            next={!isFuture && date === today() && nextDietMeal(protocol, day)?.id === m.id}
            disabled={isFuture}
            onToggle={() => {
              const o = mealOutcome(protocol, day, m.id);
              if (o === "free") return;
              void run((rt) => rt.app.diet.logMeal(date, m.id, o === "pending" ? { status: "done", ...defaultChoice(m, day?.meals[m.id]) } : null));
            }}
            onOpen={() => setMealId(m.id)}
          />
        ))}
      </Card>

      {data.free ? (
        <FreeMealCard
          data={data}
          disabled={isFuture}
          onToggle={(on) => run((rt) => rt.app.diet.setFreeMeal(date, on, profile.weekStartsOn))}
        />
      ) : null}

      {protocol.supplements.length > 0 ? (
        <Card style={{ gap: 0 }}>
          <Row style={{ justifyContent: "space-between", marginBottom: space.sm }}>
            <T v="tiny" color={colors.muted}>{t("SUPPLEMENTS")}</T>
            <Chip label={`${Object.keys(day?.supplements ?? {}).filter((id) => protocol.supplements.some((s) => s.id === id)).length}/${protocol.supplements.length}`} />
          </Row>
          {protocol.supplements.map((s, i) => {
            const taken = !!day?.supplements[s.id];
            const perKg = supplementDose(s, profile.bodyweightKg);
            return (
              <Row key={s.id} gap={space.md} style={{ paddingVertical: space.sm, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                <CheckCircle state={taken ? "done" : "pending"} label={t("Took {name}", { name: s.name })} disabled={isFuture} onPress={() => run((rt) => rt.app.diet.setSupplement(date, s.id, !taken))} size={28} />
                <View style={{ flex: 1 }}>
                  <T style={{ fontWeight: "600" }}>{s.name}</T>
                  {s.timing ? <T v="small" color={colors.muted}>{s.timing}</T> : null}
                </View>
                <View style={{ alignItems: "flex-end", maxWidth: "40%" }}>
                  {perKg ? (
                    <>
                      <T style={{ fontWeight: "600", fontVariant: ["tabular-nums"] }}>{`${fmtNum(perKg.amount, 1)} ${perKg.unit}`}</T>
                      <T v="tiny" color={colors.faint}>{t("{kg} kg body weight", { kg: fmtNum(profile.bodyweightKg!, 1) })}</T>
                    </>
                  ) : (
                    <T v="small" color={colors.muted} style={{ textAlign: "right" }}>{s.perKg ? t("Set your weight in Settings") : s.dose}</T>
                  )}
                </View>
              </Row>
            );
          })}
        </Card>
      ) : null}

      {hasTools ? (
        <Row>
          {protocol.equivalences.length > 0 ? <ToolTile icon="swap" title={t("Swap a food")} body={t("Equivalences from your plan")} onPress={() => setTools("swap")} /> : null}
          {protocol.cookingLoss.length > 0 ? <ToolTile icon="flame" title={t("Raw to cooked")} body={t("How much to weigh once cooked")} onPress={() => setTools("cook")} /> : null}
        </Row>
      ) : null}

      <T v="small" color={colors.faint} style={{ textAlign: "center", paddingHorizontal: space.lg }}>
        {t("Ascend follows your nutritionist's protocol. It does not create or change diets.")}
      </T>
      {/* room for the coach button over the corner */}
      <View style={{ height: 56 }} />

      {meal ? <MealSheet meal={meal} log={day?.meals[meal.id]} outcome={mealOutcome(protocol, day, meal.id)} cooking={protocol.cookingLoss.length > 0} onCooked={() => { setMealId(null); setTools("cook"); }} onClose={() => setMealId(null)} onSave={(log) => { setMealId(null); void run((rt) => rt.app.diet.logMeal(date, meal.id, log)); }} /> : null}
      {tools ? <ToolsSheet tool={tools} protocol={protocol} onTool={setTools} onClose={() => setTools(null)} /> : null}
      <PlanSheet visible={info} protocol={protocol} onClose={() => setInfo(false)} onImport={() => { setInfo(false); router.push("/import-diet"); }} onEdit={() => { setInfo(false); router.push("/import-diet?mode=edit"); }} onRename={(name) => run((rt) => rt.app.diet.update({ ...protocol, name }))} onDelete={removeDiet} />
      {dialog}
    </Screen>
  );
}

/**
 * First option / first choices, or what was picked last time on that day. `mealChoice` keeps the indices in
 * range when the meal was edited after the log (D57).
 */
const defaultChoice = (m: DietMeal, log: MealLog | undefined): Pick<MealLog, "option" | "picks"> => mealChoice(m, log);

function mealSummary(m: DietMeal, log: MealLog | undefined, outcome: MealOutcome): string {
  if (outcome === "free") return t("Replaced by the free meal");
  if (outcome === "skipped") return t("Skipped");
  if (outcome === "off") return t("Off plan");
  const c = mealChoice(m, log);
  if (m.options.length > 0) {
    const o = m.options[c.option ?? 0] ?? m.options[0]!;
    return `${t("Option {x}", { x: o.label })}${o.title ? ` · ${o.title}` : ""} · ${o.items.join(", ")}`;
  }
  if (m.groups.length > 0) return m.groups.map((g, i) => g.choices[c.picks?.[i] ?? 0] ?? g.choices[0]).join(" + ");
  return m.fixed.join(", ");
}

function WeekStrip({ data, date, onPick }: { data: DietWeek; date: string; onPick: (d: string) => void }) {
  const names = WEEKDAYS();
  const now = today();
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      {Array.from({ length: 7 }, (_, i) => addDays(data.weekStart, i)).map((d) => {
        const sel = d === date;
        const logged = data.days.find((x) => x.date === d && x.protocolId === data.protocol.id);
        const a = logged ? dayAdherence(data.protocol, logged) : undefined;
        const dot = logged?.freeMeal ? colors.pr : !a || a.onPlan + a.skipped + a.off === 0 ? colors.surface3 : a.ratio === 1 ? colors.success : colors.warn;
        return (
          <Pressable key={d} onPress={() => onPick(d)} accessibilityRole="button" accessibilityState={{ selected: sel }} accessibilityLabel={d} style={{ flex: 1, alignItems: "center", gap: 3, paddingVertical: 6, borderRadius: radius.md, backgroundColor: sel ? colors.accent : "transparent" }}>
            <T v="tiny" color={sel ? colors.accentInk : colors.muted} style={{ fontWeight: "600" }}>{names[weekday(d)]}</T>
            <T style={{ fontWeight: "700", color: sel ? colors.accentInk : d === now ? colors.accent : colors.text, fontVariant: ["tabular-nums"] }}>{String(Number(d.slice(8)))}</T>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: sel ? colors.accentInk : dot }} />
          </Pressable>
        );
      })}
    </View>
  );
}

function Ring({ ratio, label, sub }: { ratio: number; label: string; sub: string }) {
  const r = 40;
  const c = 2 * Math.PI * r;
  return (
    <View style={{ width: 96, height: 96, alignItems: "center", justifyContent: "center" }}>
      <Svg width={96} height={96} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
        <Circle cx={48} cy={48} r={r} stroke={colors.surface2} strokeWidth={9} fill="none" />
        <Circle cx={48} cy={48} r={r} stroke={colors.success} strokeWidth={9} fill="none" strokeLinecap="round" strokeDasharray={`${c}`} strokeDashoffset={c * (1 - ratio)} />
      </Svg>
      <T style={{ fontSize: 22, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{label}</T>
      <T v="tiny" color={colors.muted}>{sub}</T>
    </View>
  );
}

function TodayCard({ protocol, data, isFuture }: { protocol: DietProtocol; data: DietWeek; isFuture: boolean }) {
  const a = dayAdherence(protocol, data.day);
  const next = nextDietMeal(protocol, data.day);
  const tg = protocol.targets;
  const macros: Array<[string, number | undefined]> = [[t("Carbs"), tg.carbsG], [t("Protein"), tg.proteinG], [t("Fat"), tg.fatG], [t("Fiber"), tg.fiberG]];
  return (
    <Card style={{ gap: space.sm }}>
      <Row gap={space.lg}>
        <Ring ratio={a.ratio} label={`${a.onPlan}/${a.total}`} sub={t("meals")} />
        <View style={{ flex: 1, gap: 6 }}>
          {tg.kcal ? (
            <T v="small" color={colors.muted}>
              {t("Plan target")} <T style={{ fontSize: 20, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{fmtNum(tg.kcal, 0)}</T> kcal
            </T>
          ) : null}
          <Row gap={6}>
            {macros
              .filter(([, v]) => v !== undefined)
              .map(([label, v]) => (
                <View key={label} style={{ flex: 1, backgroundColor: colors.surface, borderRadius: radius.sm + 2, paddingVertical: 6, alignItems: "center" }}>
                  <T style={{ fontWeight: "700", fontVariant: ["tabular-nums"] }}>{`${fmtNum(v!, 0)} g`}</T>
                  <T v="tiny" color={colors.muted} numberOfLines={1}>{label}</T>
                </View>
              ))}
          </Row>
        </View>
      </Row>
      <T v="small" color={colors.faint}>
        {isFuture
          ? t("Future day: the plan is shown, nothing to log yet.")
          : a.total === a.onPlan
            ? t("Whole day on plan.")
            : next
              ? t("Next: {meal}{time}. Following the plan, you hit the targets.", { meal: next.name, time: next.time ? ` ${t("at")} ${next.time}` : "" })
              : tn(a.total - a.onPlan, "{n} meal off the plan today.", "{n} meals off the plan today.")}
      </T>
    </Card>
  );
}

function WaterCard({ goal, ml, disabled, onAdd }: { goal: number; ml: number; disabled: boolean; onAdd: (ml: number) => void }) {
  const cups = Math.ceil(goal / 250);
  return (
    <Card style={{ gap: space.sm }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Row gap={6}>
          <Icon name="droplet" size={18} color={colors.info} />
          <T v="tiny" color={colors.muted}>{t("WATER")}</T>
        </Row>
        <T v="small" color={colors.muted} style={{ fontVariant: ["tabular-nums"] }}>
          <T style={{ fontWeight: "700", fontSize: 17 }}>{fmtNum(ml / 1000, 2)}</T> / {fmtNum(goal / 1000, 2)} L
        </T>
      </Row>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        {Array.from({ length: cups }, (_, i) => (
          <View key={i} style={{ width: 16, height: 22, borderRadius: 4, borderWidth: 2, borderColor: i < ml / 250 ? colors.info : colors.surface3, backgroundColor: i < Math.floor(ml / 250) ? colors.info : "transparent" }} />
        ))}
      </View>
      <Row>
        <Button label="−" kind="surface" small disabled={disabled || ml <= 0} onPress={() => onAdd(-250)} accessibilityLabel={t("Remove 250 ml")} />
        <Button label="+ 250 ml" kind="surface" small disabled={disabled} onPress={() => onAdd(250)} style={{ flex: 1 }} />
        <Button label="+ 500 ml" kind="primary" small disabled={disabled} onPress={() => onAdd(500)} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}

function CheckCircle({ state, label, onPress, disabled, size = 30 }: { state: MealOutcome; label: string; onPress: () => void; disabled?: boolean; size?: number }) {
  const look: Record<MealOutcome, { bg: string; border: string; icon?: IconName; fg: string }> = {
    done: { bg: colors.success, border: colors.success, icon: "check", fg: colors.successInk },
    free: { bg: colors.pr, border: colors.pr, icon: "star", fg: colors.bg },
    skipped: { bg: colors.dangerSoft, border: colors.danger, icon: "x", fg: colors.danger },
    off: { bg: colors.warnSoft, border: colors.warn, icon: "x", fg: colors.warn },
    pending: { bg: "transparent", border: colors.surface3, fg: colors.faint },
  };
  const l = look[state];
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked: state === "done" || state === "free", disabled: !!disabled }} accessibilityLabel={label} hitSlop={6} style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: l.border, backgroundColor: l.bg, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.5 : 1 }}>
      {l.icon ? <Icon name={l.icon} size={size * 0.55} color={l.fg} strokeWidth={3} /> : null}
    </Pressable>
  );
}

function MealRow({ meal, first, outcome, log, next, disabled, onToggle, onOpen }: { meal: DietMeal; first: boolean; outcome: MealOutcome; log?: MealLog; next: boolean; disabled: boolean; onToggle: () => void; onOpen: () => void }) {
  return (
    <Row gap={space.md} style={{ paddingVertical: space.md, borderTopWidth: first ? 0 : 1, borderColor: colors.border }}>
      <CheckCircle state={outcome} label={t("Mark {meal}", { meal: meal.name })} onPress={onToggle} disabled={disabled} />
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={meal.name} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Row gap={6}>
            <T style={{ fontWeight: "600", flexShrink: 1 }} numberOfLines={1}>{meal.name}</T>
            {meal.time ? <T v="small" color={colors.faint}>{meal.time}</T> : null}
            {outcome === "free" ? <Chip label={t("Free")} tone="warn" /> : next ? <Chip label={t("Next")} tone="accent" /> : null}
          </Row>
          <T v="small" color={colors.muted} numberOfLines={1}>{mealSummary(meal, log, outcome)}</T>
        </View>
        <Icon name="chevronRight" size={16} color={colors.faint} />
      </Pressable>
    </Row>
  );
}

function Radio({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.sm, borderRadius: radius.md, backgroundColor: on ? colors.accentSoft : "transparent" }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: on ? 6 : 2, borderColor: on ? colors.accent : colors.surface3 }} />
      <T style={{ flex: 1 }}>{label}</T>
    </Pressable>
  );
}

function MealSheet({ meal, log, outcome, cooking, onCooked, onClose, onSave }: { meal: DietMeal; log?: MealLog; outcome: MealOutcome; cooking: boolean; onCooked: () => void; onClose: () => void; onSave: (log: Omit<MealLog, "at"> | null) => void }) {
  const [choice, setChoice] = useState(defaultChoice(meal, log));
  const raw = meal.groups.some((g) => g.choices.some((c) => /\bcru/i.test(c)));
  return (
    <Sheet
      visible
      onClose={onClose}
      title={meal.time ? `${meal.name} · ${meal.time}` : meal.name}
      footer={
        outcome === "free" ? (
          <T v="small" color={colors.muted}>{t("This meal is replaced by today's free meal.")}</T>
        ) : (
          <View style={{ gap: space.sm }}>
            <Button label={outcome === "done" ? t("Eaten ✓") : t("Mark as eaten")} kind="primary" onPress={() => onSave({ status: "done", ...choice })} />
            <Row>
              <Button label={t("Skipped")} kind="surface" small style={{ flex: 1 }} onPress={() => onSave({ status: "skipped" })} />
              <Button label={t("Off plan")} kind="surfaceDanger" small style={{ flex: 1 }} onPress={() => onSave({ status: "off" })} />
            </Row>
            {outcome !== "pending" ? <Button label={t("Back to pending")} kind="ghost" small onPress={() => onSave(null)} /> : null}
          </View>
        )
      }
    >
      {meal.options.map((o, i) => {
        const on = (choice.option ?? 0) === i;
        return (
          <Pressable key={i} onPress={() => setChoice({ option: i })} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={t("Option {x}", { x: o.label })} style={{ borderWidth: 2, borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accentSoft : "transparent", borderRadius: radius.md, padding: space.md, gap: 4 }}>
            <T style={{ fontWeight: "700" }}>{t("Option {x}", { x: o.label })}{o.title ? ` · ${o.title}` : ""}</T>
            {o.items.map((it, k) => (
              <T key={k} v="small" color={colors.muted}>• {it}</T>
            ))}
          </Pressable>
        );
      })}
      {meal.groups.map((g, gi) => (
        <View key={gi} style={{ gap: 2 }}>
          <T v="tiny" color={colors.muted}>{t("{group} (choose 1)", { group: g.label }).toUpperCase()}</T>
          {g.choices.map((c, ci) => (
            <Radio key={ci} on={(choice.picks?.[gi] ?? 0) === ci} label={c} onPress={() => setChoice({ picks: meal.groups.map((_, k) => (k === gi ? ci : (choice.picks?.[k] ?? 0))) })} />
          ))}
        </View>
      ))}
      {meal.fixed.length > 0 ? (
        <View style={{ gap: 2 }}>
          <T v="tiny" color={colors.muted}>{t("ALWAYS")}</T>
          {meal.fixed.map((f, k) => (
            <T key={k} v="small" color={colors.muted}>• {f}</T>
          ))}
        </View>
      ) : null}
      {raw && cooking ? <Button label={t("How much is it cooked?")} kind="ghost" small onPress={onCooked} /> : null}
    </Sheet>
  );
}

/** The week's free meal: its name and one button (use today, undo, or why it cannot be used). */
function FreeMealCard({ data, disabled, onToggle }: { data: DietWeek; disabled: boolean; onToggle: (on: boolean) => void }) {
  const f = data.free!;
  return (
    <Card>
      <Row gap={space.md}>
        <View style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.warnSoft, alignItems: "center", justifyContent: "center" }}>
          <Icon name="star" size={24} color={colors.pr} />
        </View>
        <T style={{ fontWeight: "600", flex: 1 }}>{t("Free meal")}</T>
        {f.usedToday ? (
          <Button label={t("Undo")} kind="surface" small disabled={disabled} onPress={() => onToggle(false)} />
        ) : (
          <Button label={f.available ? t("Use today") : f.lost ? t("Lost this week") : t("Used this week")} kind="primary" small disabled={disabled || !f.available} onPress={() => onToggle(true)} />
        )}
      </Row>
    </Card>
  );
}

type Tool = "swap" | "cook";

function ToolTile({ icon, title, body, onPress }: { icon: IconName; title: string; body: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={({ pressed }) => ({ flex: 1, gap: 4, padding: space.md, borderRadius: radius.md, backgroundColor: pressed ? colors.surface2 : colors.surface })}>
      <Icon name={icon} size={22} color={colors.accent} />
      <T style={{ fontWeight: "600" }}>{title}</T>
      <T v="small" color={colors.muted}>{body}</T>
    </Pressable>
  );
}

const parseAmount = (s: string) => Number(s.replace(",", ".")) || 0;

/** Calculators that only use numbers from the protocol: food swaps (equivalence tables) and raw/cooked weights. */
function ToolsSheet({ tool, protocol, onTool, onClose }: { tool: Tool; protocol: DietProtocol; onTool: (t: Tool) => void; onClose: () => void }) {
  const both = protocol.equivalences.length > 0 && protocol.cookingLoss.length > 0;
  return (
    <Sheet visible onClose={onClose} title={tool === "swap" ? t("Swap a food") : t("Raw to cooked")} tall>
      {both ? (
        <Segmented
          options={[
            { value: "swap" as Tool, label: t("Swap a food") },
            { value: "cook" as Tool, label: t("Raw to cooked") },
          ]}
          value={tool}
          onChange={onTool}
        />
      ) : null}
      {tool === "swap" ? <SwapCalculator protocol={protocol} /> : <CookCalculator protocol={protocol} />}
    </Sheet>
  );
}

function SwapCalculator({ protocol }: { protocol: DietProtocol }) {
  const [group, setGroup] = useState(0);
  const [from, setFrom] = useState(0);
  const g = protocol.equivalences[group] ?? protocol.equivalences[0]!;
  const source = g.items[from] ?? g.items[0]!;
  const [amount, setAmount] = useState(String(source.amount));
  const pickGroup = (i: number) => {
    setGroup(i);
    setFrom(0);
    setAmount(String(protocol.equivalences[i]!.items[0]!.amount));
  };
  const pickFood = (i: number) => {
    setFrom(i);
    setAmount(String(g.items[i]!.amount));
  };
  const unitLabel = source.unit === "un" ? t("units") : source.unit;
  return (
    <>
      <T v="small" color={colors.muted}>{t("Uses the equivalence tables from your protocol.")}</T>
      {protocol.equivalences.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          {protocol.equivalences.map((e, i) => (
            <Chip key={i} label={e.label} selected={i === group} onPress={() => pickGroup(i)} />
          ))}
        </View>
      ) : null}
      <T v="tiny" color={colors.muted}>{t("IN MY PLAN")}</T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        {g.items.map((it, i) => (
          <Chip key={i} label={it.food} selected={i === from} onPress={() => pickFood(i)} />
        ))}
      </View>
      <TextField label={t("Amount ({unit})", { unit: unitLabel })} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, paddingHorizontal: space.md }}>
        {g.items.map((it, i) => ({ it, i })).filter(({ i }) => i !== from).map(({ it, i }, k) => {
          const v = swapAmount(g, from, parseAmount(amount), i);
          return (
            <Row key={i} style={{ justifyContent: "space-between", paddingVertical: space.sm, borderTopWidth: k ? 1 : 0, borderColor: colors.border }}>
              <View style={{ flex: 1 }}>
                <T>{it.food}</T>
                {it.note ? <T v="tiny" color={colors.faint}>{it.note}</T> : null}
              </View>
              <T style={{ fontWeight: "700", fontVariant: ["tabular-nums"] }}>{v === undefined ? "—" : foodAmount(v, it.unit)}</T>
            </Row>
          );
        })}
      </View>
    </>
  );
}

function CookCalculator({ protocol }: { protocol: DietProtocol }) {
  const [method, setMethod] = useState(0);
  const [raw, setRaw] = useState("160");
  const [cooked, setCooked] = useState("120");
  const loss = protocol.cookingLoss[method] ?? protocol.cookingLoss[0];
  if (!loss) return null;
  return (
    <>
      <T v="small" color={colors.muted}>{t("Uses the cooking losses from your protocol.")}</T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        {protocol.cookingLoss.map((c, i) => (
          <Chip key={c.method} label={`${c.method} · ${fmtNum(c.lossPct, 1)}%`} selected={i === method} onPress={() => setMethod(i)} />
        ))}
      </View>
      <TextField label={t("Raw weight (g)")} keyboardType="decimal-pad" value={raw} onChangeText={setRaw} />
      <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, padding: space.md }}>
        <T v="small" color={colors.muted}>{t("Weigh after cooking")}</T>
        <T style={{ fontSize: 26, fontWeight: "700", fontVariant: ["tabular-nums"] }}>≈ {fmtNum(cookedWeight(parseAmount(raw), loss.lossPct), 0)} g</T>
      </View>
      <TextField label={t("I want to eat cooked (g)")} keyboardType="decimal-pad" value={cooked} onChangeText={setCooked} />
      <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, padding: space.md }}>
        <T v="small" color={colors.muted}>{t("Weigh raw")}</T>
        <T style={{ fontSize: 26, fontWeight: "700", fontVariant: ["tabular-nums"] }}>≈ {fmtNum(rawWeightFor(parseAmount(cooked), loss.lossPct), 0)} g</T>
      </View>
    </>
  );
}

function PlanSheet({ visible, protocol, onClose, onImport, onEdit, onRename, onDelete }: { visible: boolean; protocol: DietProtocol; onClose: () => void; onImport: () => void; onEdit: () => void; onRename: (name: string) => void; onDelete: () => void }) {
  const tg = protocol.targets;
  const mismatch = macroMismatch(tg);
  const parts = [
    tg.carbsG !== undefined ? `${t("Carbs")} ${fmtNum(tg.carbsG, 0)} g` : undefined,
    tg.proteinG !== undefined ? `${t("Protein")} ${fmtNum(tg.proteinG, 0)} g` : undefined,
    tg.fatG !== undefined ? `${t("Fat")} ${fmtNum(tg.fatG, 0)} g` : undefined,
    tg.fiberG !== undefined ? `${t("Fiber")} ${fmtNum(tg.fiberG, 0)} g` : undefined,
  ].filter(Boolean);
  return (
    <Sheet visible={visible} onClose={onClose} title={t("Diet plan")} footer={
        <View style={{ gap: space.sm }}>
          <Button label={t("Edit diet")} kind="primary" onPress={onEdit} />
          <Button label={t("Import a new PDF")} onPress={onImport} />
          <Button label={t("Delete diet")} kind="surfaceDanger" onPress={onDelete} />
        </View>
      }>
      <TextField
        label={t("Name")}
        defaultValue={protocol.name}
        returnKeyType="done"
        onEndEditing={(e) => {
          const name = e.nativeEvent.text.trim();
          if (name && name !== protocol.name) onRename(name);
        }}
      />
      <T v="small" color={colors.muted}>{t("Since {date}", { date: protocol.startsOn.split("-").reverse().join("/") })}</T>
      {tg.kcal ? <T style={{ fontWeight: "600" }}>{`${fmtNum(tg.kcal, 0)} kcal`}</T> : null}
      {parts.length ? <T v="small" color={colors.muted}>{parts.join(" · ")}</T> : null}
      {protocol.waterMl ? <T v="small" color={colors.muted}>{t("Water: at least {l} L a day", { l: fmtNum(protocol.waterMl / 1000, 2) })}</T> : null}
      {mismatch ? (
        <View style={{ flexDirection: "row", gap: space.sm, backgroundColor: colors.warnSoft, borderRadius: radius.md, padding: space.md }}>
          <Icon name="info" size={18} color={colors.warn} />
          <T v="small" style={{ flex: 1 }}>
            {t("The macros add up to {a} kcal and the plan says {b}. It may be rounding; if in doubt, ask your nutritionist.", { a: fmtNum(mismatch.fromMacros, 0), b: fmtNum(mismatch.stated, 0) })}
          </T>
        </View>
      ) : null}
      <T v="small" color={colors.faint}>{t("Edit to fix or update this plan; when your nutritionist sends a new plan, import its PDF. Days already logged are kept.")}</T>
    </Sheet>
  );
}
