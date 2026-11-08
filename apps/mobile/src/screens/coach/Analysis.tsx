import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { CoachView, Evidenced } from "../../core/coachAnalysis";
import { t } from "../../i18n";
import { Icon } from "../../ui/graphics";
import { Chip, Row, T } from "../../ui/kit";
import { colors, radius, space } from "../../ui/theme";

// The coach's reading of the data (Contract A), drawn so the first screen answers in seconds: the message (drawn by the
// chat), at most ONE recommendation line and the points of attention, always visible; everything else (what the data
// shows, volume and frequency, further recommendations and the exercises they cite) behind "See analysis". It is display
// only: it carries no load and changes nothing. Evidence ids that name an exercise become links to that exercise.

type Names = Record<string, string>;
type OpenExercise = (id: string) => void;

/** What always shows under the message: the recommendation that explains the app's suggestion, and the points of attention. */
export function AnalysisHighlights({ view }: { view: CoachView }) {
  if (!view.primary && !view.alerts.length) return null;
  return (
    <View style={{ gap: space.xs }} testID="coach-analysis">
      {view.primary ? <T v="small" style={{ lineHeight: 20 }}>{view.primary.text}</T> : null}
      {view.alerts.map((a, i) => (
        <T key={i} v="small" color={colors.warn} style={{ lineHeight: 20 }}>{a.text}</T>
      ))}
    </View>
  );
}

/** "See analysis": the supporting detail, collapsed by default and hidden entirely when there is none. */
export function AnalysisDetails({ view, names, onOpenExercise }: { view: CoachView; names: Names; onOpenExercise: OpenExercise }) {
  const [open, setOpen] = useState(false);
  if (!view.hasDetails) return null;
  const { insights, volume, extraIssues, otherRecs } = view.details;
  return (
    <View style={{ gap: space.sm }}>
      <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={6} testID="coach-analysis-toggle" style={styles.toggle}>
        <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{open ? t("Hide analysis") : t("See analysis")}</T>
        <Icon name={open ? "chevronUp" : "chevronDown"} size={14} color={colors.accent} />
      </Pressable>
      {open ? (
        <View style={styles.box} testID="coach-analysis-details">
          <Section title={t("WHAT THE DATA SHOWS")} items={insights} names={names} onOpenExercise={onOpenExercise} />
          {volume ? (
            <View style={{ gap: space.xs }}>
              <T v="tiny" color={colors.muted}>{t("VOLUME AND FREQUENCY")}</T>
              {volume.observations.map((o, i) => (
                <Line key={i} item={o} names={names} onOpenExercise={onOpenExercise} />
              ))}
              {volume.imbalances.map((x, i) => (
                <T key={`b${i}`} v="small" color={colors.warn}>• {x}</T>
              ))}
            </View>
          ) : null}
          <Section title={t("POINTS OF ATTENTION")} items={extraIssues} names={names} onOpenExercise={onOpenExercise} warn />
          <Section title={t("ABOUT THE APP'S SUGGESTIONS")} items={otherRecs} names={names} onOpenExercise={onOpenExercise} />
        </View>
      ) : null}
    </View>
  );
}

function Section({ title, items, names, onOpenExercise, warn }: { title: string; items: Evidenced[]; names: Names; onOpenExercise: OpenExercise; warn?: boolean }) {
  if (!items.length) return null;
  return (
    <View style={{ gap: space.xs }}>
      <T v="tiny" color={colors.muted}>{title}</T>
      {items.map((it, i) => (
        <Line key={i} item={it} names={names} onOpenExercise={onOpenExercise} color={warn ? colors.warn : undefined} />
      ))}
    </View>
  );
}

function Line({ item, names, onOpenExercise, color }: { item: Evidenced; names: Names; onOpenExercise: OpenExercise; color?: string }) {
  const exercises = [...new Set(item.evidenceIds)].filter((id) => names[id]);
  return (
    <View style={{ gap: 4 }}>
      <T v="small" color={color}>• {item.text}</T>
      {exercises.length ? (
        <Row style={{ flexWrap: "wrap" }}>
          {exercises.map((id) => (
            <Chip key={id} label={names[id]!} onPress={() => onOpenExercise(id)} />
          ))}
        </Row>
      ) : null}
    </View>
  );
}

const styles = {
  get toggle() {
    // 44 points tall: the last thing under a reply has to be easy to hit, with or without the keyboard open.
    return { flexDirection: "row" as const, alignItems: "center" as const, gap: 4, alignSelf: "flex-start" as const, minHeight: 44 };
  },
  get box() {
    return { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.surface3, borderRadius: radius.lg, padding: space.md, gap: space.md, backgroundColor: colors.card };
  },
};
