import type { CoachAnalysis } from "@ascend/tutor";
import React from "react";
import { StyleSheet, View } from "react-native";
import { t } from "../../i18n";
import { Chip, Row, T } from "../../ui/kit";
import { colors, radius, space } from "../../ui/theme";

type Evidenced = { text: string; evidenceIds: string[] };

/**
 * The coach's reading of the data (Contract A): what it sees in the history, volume and frequency per muscle, points
 * of attention, and plain-language explanations of what the progression engine suggests. It is display only: it
 * carries no load and changes nothing. Evidence ids that name an exercise become links to that exercise.
 */
export function AnalysisView({ analysis, names, onOpenExercise }: { analysis: CoachAnalysis; names: Record<string, string>; onOpenExercise: (id: string) => void }) {
  const volume = analysis.volumeFrequency;
  const empty = !analysis.summary.trim() && !analysis.insights.length && !volume && !analysis.potentialIssues.length && !analysis.recommendations.length;
  if (empty) return null;
  return (
    <View style={styles.box} testID="coach-analysis">
      {analysis.summary.trim() ? <T v="small">{analysis.summary}</T> : null}
      <Section title={t("WHAT THE DATA SHOWS")} items={analysis.insights} names={names} onOpenExercise={onOpenExercise} />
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
      <Section title={t("POINTS OF ATTENTION")} items={analysis.potentialIssues} names={names} onOpenExercise={onOpenExercise} warn />
      <Section title={t("ABOUT THE APP'S SUGGESTIONS")} items={analysis.recommendations} names={names} onOpenExercise={onOpenExercise} />
    </View>
  );
}

function Section({ title, items, names, onOpenExercise, warn }: { title: string; items: Evidenced[]; names: Record<string, string>; onOpenExercise: (id: string) => void; warn?: boolean }) {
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

function Line({ item, names, onOpenExercise, color }: { item: Evidenced; names: Record<string, string>; onOpenExercise: (id: string) => void; color?: string }) {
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
  get box() {
    return { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.surface3, borderRadius: radius.lg, padding: space.md, gap: space.md, backgroundColor: colors.card };
  },
};
