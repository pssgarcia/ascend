import { addDays, toDisplayWeight, type WeekRecord } from "@ascend/domain";
import type { WeeklyFacts, WeekSignal } from "@ascend/tutor";
import React from "react";
import { View } from "react-native";
import { useApp } from "../core/AppProvider";
import { fmtDate, fmtNum, getLang, t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { formatDuration } from "../lib/format";
import { exerciseName } from "../lib/names";
import { Appear, TallyBar, useTally } from "../ui/celebrate";
import { Icon } from "../ui/graphics";
import { Button, Card, Divider, Row, Screen, Section, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

/** What the AI wrote about the week. It explains the facts; it never sets a load, sets or reps (coach.md, Contract A). */
export interface WeekReading {
  headline: string;
  /** What the numbers below mean together, in two sentences at most. */
  text: string;
  focus: string;
}

export type WeekState =
  | { kind: "ready"; reading: WeekReading }
  | { kind: "numbers"; canRetry: boolean }
  | { kind: "locked"; trialUsed: boolean }
  | { kind: "in_progress" };

interface Actions {
  onAsk: () => void;
  onRetry: () => void;
  onPro: () => void;
}

/** Noon, so the date is the same day in any time zone the phone is in. */
const dayMs = (date: string) => new Date(`${date}T12:00:00`).getTime();

/** The weekly summary (docs/specs/pro.md 2.3): how was my week, what do I focus on now, and what proves it. */
export function WeekView({ facts, state, onAsk, onRetry, onPro }: { facts: WeeklyFacts; state: WeekState } & Actions) {
  const end = addDays(facts.start, 6);
  const sameMonth = facts.start.slice(0, 7) === end.slice(0, 7);
  const long = { day: "numeric", month: "long" } as const;
  const range = t("{from} to {to}", { from: fmtDate(dayMs(facts.start), sameMonth && getLang() === "pt" ? { day: "numeric" } : long), to: fmtDate(dayMs(end), long) });
  const open = state.kind === "ready" || state.kind === "numbers";
  return (
    <Screen>
      <View style={{ gap: space.sm }}>
        <T v="small" color={colors.muted}>{range}</T>
        <Appear>
          <T style={{ fontSize: 30, lineHeight: 37, fontWeight: "800" }} accessibilityRole="header">
            {state.kind === "ready" ? state.reading.headline : state.kind === "in_progress" ? t("Your summary is ready on Monday") : plainHeadline(facts)}
          </T>
        </Appear>
      </View>
      <Days facts={facts} />
      {state.kind === "ready" ? <Reading reading={state.reading} /> : null}
      {state.kind === "numbers" ? <NoReading canRetry={state.canRetry} onRetry={onRetry} /> : null}
      {state.kind === "in_progress" ? <T color={colors.muted}>{t("It covers Monday to Sunday: what went well, what got stuck and what to focus on next. Every workout you log until Sunday counts.")}</T> : null}
      {state.kind === "locked" ? <Locked facts={facts} trialUsed={state.trialUsed} onPro={onPro} /> : null}
      {open && facts.signals.length > 0 ? <Exercises signals={facts.signals} /> : null}
      {open && facts.records.length > 0 ? <Records records={facts.records} /> : null}
      {open && facts.usual ? <Pace facts={facts} /> : null}
      {state.kind === "ready" ? <Button label={t("Ask the coach")} icon={<Icon name="spark" size={18} color={colors.accent} />} onPress={onAsk} /> : null}
    </Screen>
  );
}

function plainHeadline({ trainedDays, goalDays }: WeeklyFacts): string {
  const n = trainedDays.length;
  if (n === 0) return t("No workouts last week. This one is a new start.");
  if (goalDays !== undefined && n >= goalDays) return t("You trained everything you planned!");
  return tn(n, "You trained on {n} day last week", "You trained on {n} days last week");
}

/** The week at a glance, one circle a day. */
function Days({ facts }: { facts: WeeklyFacts }) {
  const { trainedDays, goalDays, streakWeeks, start } = facts;
  const n = trainedDays.length;
  return (
    <View style={{ gap: space.md, paddingVertical: space.md }}>
      <Row gap={0} style={{ justifyContent: "space-between" }}>
        {Array.from({ length: 7 }, (_, i) => {
          const date = addDays(start, i);
          const trained = trainedDays.includes(date);
          return (
            <View key={date} style={{ alignItems: "center", gap: 6 }} accessible accessibilityLabel={`${fmtDate(dayMs(date), { weekday: "long" })}: ${trained ? t("trained") : t("no workout")}`}>
              <T v="tiny" color={trained ? colors.text : colors.muted}>{fmtDate(dayMs(date), { weekday: "narrow" })}</T>
              <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: trained ? colors.accent : colors.surface2 }}>
                {trained ? <Icon name="check" size={20} color={colors.bg} strokeWidth={3} /> : null}
              </View>
            </View>
          );
        })}
      </Row>
      <T style={{ fontWeight: "600" }}>
        {[
          goalDays !== undefined ? t("{n} of {goal} days", { n, goal: goalDays }) : tn(n, "{n} day of training", "{n} days of training"),
          streakWeeks > 1 ? t("{n} weeks in a row", { n: streakWeeks }) : undefined,
        ].filter(Boolean).join(" · ")}
      </T>
    </View>
  );
}

function Reading({ reading }: { reading: WeekReading }) {
  return (
    <View style={{ gap: space.lg }}>
      <T style={{ fontSize: 16, lineHeight: 24 }}>{reading.text}</T>
      <Card style={{ gap: space.sm, backgroundColor: colors.accentSoft, borderColor: "transparent" }}>
        <T v="small" color={colors.accent} style={{ fontWeight: "700" }}>{t("Your focus this week")}</T>
        <T style={{ fontSize: 18, lineHeight: 26, fontWeight: "600" }}>{reading.focus}</T>
      </Card>
    </View>
  );
}

function NoReading({ canRetry, onRetry }: { canRetry: boolean; onRetry: () => void }) {
  return (
    <Card style={{ gap: space.md }}>
      <T>{canRetry ? t("The coach could not write about your week right now. Your numbers are all here.") : t("The coach could not write about this week. Your numbers are all here.")}</T>
      {canRetry ? <Button label={t("Try again")} onPress={onRetry} /> : null}
    </Card>
  );
}

/** Am I getting stronger? The count first; only the exercises that need attention are named. */
function Exercises({ signals }: { signals: WeekSignal[] }) {
  const up = signals.filter((s) => s.kind === "progressing").length;
  const count = useTally(up);
  const others = signals.filter((s) => s.kind !== "progressing");
  return (
    <View style={{ gap: space.md, paddingVertical: space.md }}>
      <Row gap={space.md}>
        <T style={{ fontSize: 56, lineHeight: 60, fontWeight: "800" }} color={up > 0 ? colors.accent : colors.muted} accessibilityLabel={String(up)}>{String(count)}</T>
        <T v="h2" style={{ flex: 1 }}>{tn(signals.length, "of {n} exercise moving up", "of {n} exercises moving up")}</T>
      </Row>
      <Row gap={4}>{signals.map((s, i) => <TallyBar key={s.exerciseId} filled={i < count} />)}</Row>
      {others.map((s) => (
        <Row key={s.exerciseId} gap={space.md} style={{ alignItems: "flex-start" }}>
          <Icon name={s.kind === "stalled" ? "minus" : "arrowDown"} size={20} color={colors.warn} />
          <View style={{ flex: 1 }}>
            <T style={{ fontWeight: "600" }}>{exerciseName(s.exerciseId, s.name)}</T>
            <T v="small" color={colors.muted}>{s.kind === "stalled" ? t("No progress in the last 3 workouts") : t("Below your best in the last 2 workouts")}</T>
          </View>
        </Row>
      ))}
    </View>
  );
}

function Records({ records }: { records: WeekRecord[] }) {
  const { profile } = useApp();
  const value = ({ type }: WeekRecord, v: number): string => {
    if (type === "best_weight") return `${fmtNum(toDisplayWeight(v, profile.weightUnit))} ${profile.weightUnit}`;
    if (type === "best_reps") return tn(v, "{n} rep", "{n} reps");
    if (type === "best_duration") return formatDuration(v);
    return fmtNum(v);
  };
  return (
    <Section title={tn(records.length, "{n} record broken", "{n} records broken")}>
      <Card style={{ gap: space.md }}>
        {records.map((r, k) => (
          <React.Fragment key={r.exerciseId}>
            {k > 0 ? <Divider /> : null}
            <Row gap={space.md}>
              <Icon name="medal" size={20} color={colors.pr} />
              <View style={{ flex: 1 }}>
                <T style={{ fontWeight: "600" }}>{exerciseName(r.exerciseId, r.name)}</T>
                <T v="small" color={colors.muted}>{L.pr(r.type)}</T>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <T color={colors.pr} style={{ fontWeight: "800", fontSize: 18 }}>{value(r, r.to)}</T>
                <T v="small" color={colors.muted}>{t("before: {sets}", { sets: value(r, r.from) })}</T>
              </View>
            </Row>
          </React.Fragment>
        ))}
      </Card>
    </Section>
  );
}

/** Did I do more or less than usual? One bar a week, this one highlighted. */
function Pace({ facts }: { facts: WeeklyFacts }) {
  const weeks = [...facts.previous, facts];
  const max = Math.max(1, ...weeks.map((w) => w.sets));
  const diff = Math.round(facts.sets - facts.usual!.sets);
  const against = diff === 0 ? t("the same as your usual week") : diff > 0 ? t("{n} more than your usual week", { n: diff }) : t("{n} fewer than your usual week", { n: -diff });
  return (
    <View style={{ paddingVertical: space.md }}>
    <Section title={tn(facts.sets, "{n} set", "{n} sets")}>
      <T color={colors.muted}>{against}</T>
      <Row gap={space.sm} style={{ alignItems: "flex-end", paddingTop: space.sm }}>
        {weeks.map((w) => {
          const now = w === facts;
          return (
            <View key={w.start} style={{ flex: 1, alignItems: "center", gap: 4 }}>
              <T v="small" color={now ? colors.text : colors.muted} style={{ fontWeight: now ? "700" : "400" }}>{String(w.sets)}</T>
              <View style={{ alignSelf: "stretch", height: Math.max(3, (w.sets / max) * 84), borderRadius: 6, backgroundColor: now ? colors.accent : colors.surface3 }} />
              <T v="tiny" color={colors.muted}>{fmtDate(dayMs(w.start), { day: "numeric", month: "numeric" })}</T>
            </View>
          );
        })}
      </Row>
    </Section>
    </View>
  );
}

/** For Free people (docs/specs/pro.md 1.6): their own days are open; what the week means is Pro. */
function Locked({ facts, trialUsed, onPro }: { facts: WeeklyFacts; trialUsed: boolean; onPro: () => void }) {
  const records = facts.records.length;
  return (
    <Card style={{ gap: space.md }}>
      <Row gap={6}>
        <Icon name="lock" size={16} color={colors.accent} />
        <T v="tiny" color={colors.accent}>ASCEND PRO</T>
      </Row>
      <T v="h2">{records > 0 ? tn(records, "You broke {n} record this week. What should you focus on now?", "You broke {n} records this week. What should you focus on now?") : t("See what your week says about your progress")}</T>
      <T color={colors.muted}>{t("Every Monday, Pro reads your week: what went well, which exercises got stuck and what to focus on next.")}</T>
      <Button label={trialUsed ? t("See Ascend Pro") : t("Try Pro for 7 days")} onPress={onPro} />
      {trialUsed ? null : <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Free, no card needed.")}</T>}
    </Card>
  );
}
