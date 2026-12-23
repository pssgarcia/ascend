import { addDays, toDisplayWeight, type WeekRecord } from "@ascend/domain";
import type { WeeklyFacts, WeekSignal } from "@ascend/tutor";
import { Redirect, useRouter } from "expo-router";
import React, { useEffect } from "react";
import { Pressable, View } from "react-native";
import { useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { useStartTrial } from "../core/useBilling";
import { useNewWeek, useWeek, type WeekView } from "../core/weeklySummary";
import { fmtDate, fmtNum, getLang, t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { formatDuration } from "../lib/format";
import { exerciseName } from "../lib/names";
import { Appear, Confetti, GrowBar, Pop, TALLY_DELAY_MS, TALLY_STEP_MS, TallyBar, useRoll, useTally } from "../ui/celebrate";
import { Icon, type IconName } from "../ui/graphics";
import { Button, Row, Screen, Spinner, T } from "../ui/kit";
import { Stories, type Slide } from "../ui/stories";
import { colors, MIN_TOUCH, palettes, radius, space } from "../ui/theme";

export type WeekState = Exclude<WeekView["state"], { kind: "locked" }> | { kind: "locked"; trialUsed: boolean };

interface Actions {
  onClose: () => void;
  onAsk: () => void;
  onRetry: () => void;
  onPro: () => void;
}

/** Records are amber in both themes: the light theme's own amber is a brown, made for text. */
const AMBER = { bg: palettes.dark.pr, ink: palettes.dark.bg };
/** Rows of a list that fit a slide without scrolling. */
const MAX_ROWS = 4;
const HEADLINE = { fontSize: 40, lineHeight: 46, fontWeight: "800" } as const;

/** Noon, so the date is the same day in any time zone the phone is in. */
const dayMs = (date: string) => new Date(`${date}T12:00:00`).getTime();

/** Opened from Home and from the end of a workout. Only while Pro exists for the person (D120). */
export default function WeeklySummary() {
  const router = useRouter();
  const cloud = useCloud();
  const { entitlement: e, error } = useEntitlement();
  const { busy, start } = useStartTrial();
  const week = useWeek();
  const { markOpened } = useNewWeek(undefined);
  const seen = !!week && week.state.kind !== "in_progress";
  useEffect(() => {
    if (seen) markOpened();
  }, [seen, markOpened]);

  if ((cloud.ready && !cloud.userId) || (e ? !e.proAvailable : error)) return <Redirect href="/" />;
  if (!e || !week) return <Screen><Spinner /></Screen>;
  const { facts, state, retry } = week;
  const noTrial = e.trialUsed || e.billing.overdue;
  return (
    <WeekStories
      facts={facts}
      state={state.kind === "locked" ? { ...state, trialUsed: noTrial } : state}
      onClose={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      onAsk={() => router.push({ pathname: "/coach", params: { ask: t("About my weekly summary (\"{focus}\"): where do I start?", { focus: state.kind === "ready" ? state.reading.focus : "" }) } })}
      onRetry={retry}
      onPro={() => {
        if (noTrial) router.push("/pro");
        else if (!busy) void start();
      }}
    />
  );
}

/** The weekly summary (docs/specs/pro.md 2.3), one question per slide. The numbers come first, so the coach has time to write. */
export function WeekStories({ facts, state, onClose, onAsk, onRetry, onPro }: { facts: WeeklyFacts; state: WeekState } & Actions) {
  const bold = { bg: colors.accent, ink: colors.accentInk };
  const quiet = { bg: colors.bg, ink: colors.text };
  const slides: Slide[] = [{ key: "days", ...bold, ms: 6000, content: <Days facts={facts} inProgress={state.kind === "in_progress"} /> }];
  if (state.kind === "locked") {
    slides.push({ key: "pro", ...quiet, ms: 0, content: <Locked records={facts.records.length} trialUsed={state.trialUsed} onPro={onPro} /> });
  } else if (state.kind !== "in_progress" && facts.workouts > 0) {
    const { signals, records } = facts;
    if (signals.length > 0) slides.push({ key: "exercises", ...quiet, ms: 5500 + signals.length * TALLY_STEP_MS, content: <Exercises signals={signals} /> });
    if (records.length > 0) slides.push({ key: "records", ...AMBER, ms: 5000 + Math.min(records.length, MAX_ROWS) * 1000, content: <Records records={records} />, over: <Confetti delay={400} palette={[AMBER.ink, palettes.light.accent, palettes.light.bg]} /> });
    if (facts.usual) slides.push({ key: "pace", ...quiet, ms: 6000, content: <Pace facts={facts} /> });
    slides.push({ key: "focus", ...bold, ms: 0, content: <Focus state={state} onAsk={onAsk} onRetry={onRetry} onClose={onClose} /> });
  }
  return <Stories slides={slides} onClose={onClose} />;
}

function headline({ trainedDays, goalDays }: WeeklyFacts): string {
  const n = trainedDays.length;
  if (n === 0) return t("No workouts last week. This one is a new start.");
  if (goalDays !== undefined && n >= goalDays) return t("You trained everything you planned!");
  return tn(n, "You trained on {n} day last week", "You trained on {n} days last week");
}

function weekRange(start: string): string {
  const end = addDays(start, 6);
  const long = { day: "numeric", month: "long" } as const;
  const short = getLang() === "pt" && start.slice(0, 7) === end.slice(0, 7);
  return t("{from} to {to}", { from: fmtDate(dayMs(start), short ? { day: "numeric" } : long), to: fmtDate(dayMs(end), long) });
}

/** Did I show up? One circle a day. */
function Days({ facts, inProgress }: { facts: WeeklyFacts; inProgress: boolean }) {
  const { trainedDays, goalDays, streakWeeks, start } = facts;
  const n = trainedDays.length;
  const ink = colors.accentInk;
  return (
    <View style={{ gap: space.xxl }}>
      <View style={{ gap: space.md }}>
        <Appear delay={100}><T color={ink} style={{ fontWeight: "600" }}>{`${t("Your week")} · ${weekRange(start)}`}</T></Appear>
        <Appear delay={250}><T color={ink} style={HEADLINE} accessibilityRole="header">{inProgress ? t("Your summary is ready on Monday") : headline(facts)}</T></Appear>
      </View>
      <Row gap={0} style={{ justifyContent: "space-between" }}>
        {Array.from({ length: 7 }, (_, i) => {
          const date = addDays(start, i);
          const k = trainedDays.indexOf(date);
          return (
            <View key={date} style={{ alignItems: "center", gap: space.sm }} accessible accessibilityLabel={`${fmtDate(dayMs(date), { weekday: "long" })}: ${k >= 0 ? t("trained") : t("no workout")}`}>
              <T v="small" color={ink} style={{ fontWeight: "700" }}>{fmtDate(dayMs(date), { weekday: "narrow" })}</T>
              <View style={{ width: 40, height: 40 }}>
                <View style={{ position: "absolute", inset: 0, borderRadius: 20, borderWidth: 2, borderColor: ink, opacity: 0.3 }} />
                {k >= 0 ? (
                  <Pop delay={700 + k * 220}>
                    <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: ink }}>
                      <Icon name="check" size={22} color={colors.accent} strokeWidth={3.5} />
                    </View>
                  </Pop>
                ) : null}
              </View>
            </View>
          );
        })}
      </Row>
      {n > 0 ? (
        <Appear delay={900 + n * 220}>
          <T color={ink} style={{ fontSize: 20, lineHeight: 28, fontWeight: "700" }}>
            {[
              goalDays !== undefined ? t("{n} of {goal} days", { n, goal: goalDays }) : tn(n, "{n} day of training", "{n} days of training"),
              streakWeeks > 1 ? t("{n} weeks in a row", { n: streakWeeks }) : undefined,
            ].filter(Boolean).join(" · ")}
          </T>
        </Appear>
      ) : null}
      {inProgress ? <T color={ink}>{t("Every workout you log until Sunday counts.")}</T> : null}
    </View>
  );
}

/** Am I getting stronger? The count first; only the exercises that need attention are named. */
function Exercises({ signals }: { signals: WeekSignal[] }) {
  const up = signals.filter((s) => s.kind === "progressing").length;
  const count = useTally(up);
  const others = signals.filter((s) => s.kind !== "progressing");
  const after = TALLY_DELAY_MS + up * TALLY_STEP_MS + 200;
  return (
    <View style={{ gap: space.xl }}>
      <Appear delay={250}>
        <T style={{ fontSize: 128, lineHeight: 136, fontWeight: "800", letterSpacing: -6 }} color={up > 0 ? colors.accent : colors.muted} accessibilityLabel={String(up)}>{String(count)}</T>
        <T style={{ fontSize: 26, lineHeight: 32, fontWeight: "800" }}>{tn(signals.length, "of {n} exercise moving up", "of {n} exercises moving up")}</T>
      </Appear>
      <Row gap={4}>{signals.map((s, i) => <TallyBar key={s.exerciseId} filled={i < count} />)}</Row>
      {others.slice(0, MAX_ROWS).map((s, i) => (
        <Appear key={s.exerciseId} delay={after + i * 150}>
          <Row gap={space.md} style={{ alignItems: "flex-start" }}>
            <Icon name={s.kind === "stalled" ? "minus" : "arrowDown"} size={20} color={colors.warn} />
            <View style={{ flex: 1 }}>
              <T style={{ fontWeight: "600" }}>{exerciseName(s.exerciseId, s.name)}</T>
              <T v="small" color={colors.muted}>{s.kind === "stalled" ? t("No progress in the last 3 workouts") : t("Below your best in the last 2 workouts")}</T>
            </View>
          </Row>
        </Appear>
      ))}
      {others.length > MAX_ROWS ? <T color={colors.muted}>{t("and {n} more", { n: others.length - MAX_ROWS })}</T> : null}
    </View>
  );
}

function Records({ records }: { records: WeekRecord[] }) {
  const { ink } = AMBER;
  return (
    <View style={{ gap: space.xl }}>
      <Pop delay={200}><View style={{ alignSelf: "flex-start" }}><Icon name="medal" size={72} color={ink} strokeWidth={2.2} /></View></Pop>
      <Appear delay={350}><T color={ink} style={HEADLINE} accessibilityRole="header">{tn(records.length, "{n} new record", "{n} new records")}</T></Appear>
      <View style={{ gap: space.lg }}>
        {records.slice(0, MAX_ROWS).map((r, i) => <RecordRow key={r.exerciseId} record={r} delay={700 + i * 500} />)}
        {records.length > MAX_ROWS ? <T color={ink} style={{ fontWeight: "600" }}>{t("and {n} more", { n: records.length - MAX_ROWS })}</T> : null}
      </View>
    </View>
  );
}

function RecordRow({ record: r, delay }: { record: WeekRecord; delay: number }) {
  const { profile } = useApp();
  const { ink } = AMBER;
  const value = (v: number): string => {
    if (r.type === "best_weight") return `${fmtNum(toDisplayWeight(v, profile.weightUnit))} ${profile.weightUnit}`;
    if (r.type === "best_reps") return tn(Math.round(v), "{n} rep", "{n} reps");
    if (r.type === "best_duration") return formatDuration(Math.round(v));
    return fmtNum(v);
  };
  const now = useRoll(r.from, r.to, delay + 200);
  return (
    <Appear delay={delay}>
      <Row gap={space.md}>
        <View style={{ flex: 1 }}>
          <T color={ink} style={{ fontSize: 17, lineHeight: 23, fontWeight: "700" }}>{exerciseName(r.exerciseId, r.name)}</T>
          <T color={ink}>{`${L.pr(r.type)} · ${t("before: {sets}", { sets: value(r.from) })}`}</T>
        </View>
        <T color={ink} style={{ fontSize: 28, lineHeight: 34, fontWeight: "800" }} accessibilityLabel={value(r.to)}>{value(now)}</T>
      </Row>
    </Appear>
  );
}

/** Did I do more or less than usual? One bar a week, this one highlighted. */
function Pace({ facts }: { facts: WeeklyFacts }) {
  const weeks = [...facts.previous, facts];
  const max = Math.max(1, ...weeks.map((w) => w.sets));
  const diff = Math.round(facts.sets - facts.usual!.sets);
  const against = diff === 0 ? t("the same as your usual week") : diff > 0 ? t("{n} more than your usual week", { n: diff }) : t("{n} fewer than your usual week", { n: -diff });
  return (
    <View style={{ gap: space.xxl }}>
      <View style={{ gap: space.sm }}>
        <Appear delay={150}><T style={{ ...HEADLINE, fontSize: 56, lineHeight: 62 }} accessibilityRole="header">{tn(facts.sets, "{n} set", "{n} sets")}</T></Appear>
        <Appear delay={300}><T style={{ fontSize: 20, lineHeight: 28, fontWeight: "600" }} color={diff > 0 ? colors.accent : colors.muted}>{against}</T></Appear>
      </View>
      <Row gap={space.sm} style={{ alignItems: "flex-end", height: 240 }}>
        {weeks.map((w, i) => {
          const now = w === facts;
          const delay = 500 + i * 160;
          return (
            <View key={w.start} style={{ flex: 1, alignItems: "center", gap: 6 }}>
              <Appear delay={delay + 300}><T color={now ? colors.text : colors.muted} style={{ fontWeight: now ? "800" : "500" }}>{String(w.sets)}</T></Appear>
              <GrowBar height={Math.max(4, (w.sets / max) * 180)} color={now ? colors.accent : colors.surface3} delay={delay} />
              <T v="tiny" color={colors.muted}>{fmtDate(dayMs(w.start), { day: "numeric", month: "numeric" })}</T>
            </View>
          );
        })}
      </Row>
    </View>
  );
}

/** A button on the brand colour: the usual ones disappear there. */
function InkButton({ label, icon, outline, onPress, testID }: { label: string; icon?: IconName; outline?: boolean; onPress: () => void; testID?: string }) {
  const fg = outline ? colors.accentInk : colors.accent;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ minHeight: MIN_TOUCH + 6, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.accentInk, backgroundColor: outline ? "transparent" : colors.accentInk, flexDirection: "row", gap: space.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg, opacity: pressed ? 0.8 : 1 })}
    >
      {icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <T v="h3" color={fg} style={{ fontWeight: "700" }}>{label}</T>
    </Pressable>
  );
}

/** What do I do now? The only slide written by the AI. */
function Focus({ state, onAsk, onRetry, onClose }: { state: WeekState } & Omit<Actions, "onPro">) {
  const ink = colors.accentInk;
  if (state.kind === "writing") {
    return (
      <View style={{ gap: space.xl }} accessibilityLiveRegion="polite">
        <Row gap={space.sm}>{[0, 1, 2].map((i) => <Pop key={i} delay={200 + i * 200}><View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: ink }} /></Pop>)}</Row>
        <T color={ink} style={{ fontSize: 28, lineHeight: 35, fontWeight: "800" }}>{t("The coach is writing about your week")}</T>
      </View>
    );
  }
  if (state.kind !== "ready") {
    const canRetry = state.kind === "failed" && state.canRetry;
    const message =
      state.kind === "failed" && state.unreachable
        ? t("The coach needs your workouts in your account to write. Check your internet and try again.")
        : canRetry
          ? t("The coach could not write about your week. You can try once more.")
          : t("The coach could not write about your week.");
    return (
      <View style={{ gap: space.xl }}>
        <T color={ink} style={{ fontSize: 28, lineHeight: 35, fontWeight: "800" }}>{message}</T>
        {canRetry ? <InkButton label={t("Try again")} onPress={onRetry} testID="week-retry" /> : null}
        <InkButton label={t("Done")} outline={canRetry} onPress={onClose} />
      </View>
    );
  }
  return (
    <View style={{ gap: space.xl }}>
      <View style={{ gap: space.md }}>
        <Appear delay={100}><T color={ink} style={{ fontWeight: "700" }}>{t("Your focus this week")}</T></Appear>
        <Appear delay={300}><T color={ink} style={{ fontSize: 32, lineHeight: 40, fontWeight: "800" }} accessibilityRole="header">{state.reading.focus}</T></Appear>
      </View>
      <Appear delay={900}><T color={ink} style={{ fontSize: 17, lineHeight: 26 }}>{state.reading.text}</T></Appear>
      <Appear delay={1300}>
        <View style={{ gap: space.md }}>
          <InkButton label={t("Done")} onPress={onClose} testID="week-done" />
          <InkButton label={t("Ask the coach")} icon="spark" outline onPress={onAsk} />
        </View>
      </Appear>
    </View>
  );
}

/** For Free people (docs/specs/pro.md 1.6): their own days are open; what the week means is Pro. */
function Locked({ records, trialUsed, onPro }: { records: number; trialUsed: boolean; onPro: () => void }) {
  return (
    <View style={{ gap: space.xl }}>
      <Pop delay={200}><View style={{ alignSelf: "flex-start" }}><Icon name="lock" size={56} color={colors.accent} /></View></Pop>
      <Appear delay={350}><T style={HEADLINE} accessibilityRole="header">{records > 0 ? tn(records, "You broke {n} record. What now?", "You broke {n} records. What now?") : t("See what your week says about your progress")}</T></Appear>
      <Appear delay={550}><T style={{ fontSize: 17, lineHeight: 26 }} color={colors.muted}>{t("See which exercises are moving up, which ones got stuck and the coach's focus for your next week.")}</T></Appear>
      <Appear delay={800}>
        <View style={{ gap: space.md }}>
          <Button kind="primary" label={trialUsed ? t("See Ascend Pro") : t("Try Pro for 7 days")} onPress={onPro} />
          {trialUsed ? null : <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Free, no card needed.")}</T>}
        </View>
      </Appear>
    </View>
  );
}
