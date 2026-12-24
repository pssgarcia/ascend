import type { AnswerBody } from "@ascend/tutor";
import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ChatMessage } from "../../core/coachChats";
import { questionForMessage, stripRepeatedQuestion } from "../../core/coachConversation";
import { t } from "../../i18n";
import { Appear } from "../../ui/celebrate";
import { T } from "../../ui/kit";
import { colors, radius, space } from "../../ui/theme";

// A coach answer, most important first (coach.md AI8): a warning when there is pain, the sentence that answers the
// question, the list and the next step. The server writes the texts and the numbers; the visual order is decided here.

/** The blocks of a new answer come in one after the other, all of them within a second (`Appear` takes 450 ms). */
const LAST_BLOCK_MS = 450;
const STEP_MS = 90;

type Item = AnswerBody["items"][number];

export function CoachAnswer({ message, reveal, onOpenExercise }: { message: ChatMessage; reveal: boolean; onOpenExercise: (id: string) => void }) {
  const a = message.answer;
  // Answers from before the structured format, and the app's own replies, are plain text.
  if (!a) return <T style={{ lineHeight: 22 }}>{stripRepeatedQuestion(message.text, questionForMessage(message))}</T>;
  const periods = new Set(a.items.map((i) => i.period));
  // The same dates for the whole list are said once, above it.
  const shared = periods.size === 1 ? a.items[0]?.period : undefined;
  const blocks = [
    ...(a.caution ? [<Caution key="caution" text={a.caution} />] : []),
    <T key="conclusion" v="h3" style={{ lineHeight: 25 }} testID="coach-conclusion">{a.conclusion}</T>,
    ...(shared ? [<T key="period" v="small" color={colors.muted} testID="coach-period">{shared}</T>] : []),
    ...a.items.map((item, i) => <AnswerItem key={`item-${i}`} item={shared ? { ...item, period: undefined } : item} first={i === 0} onOpenExercise={onOpenExercise} />),
    ...(a.nextStep ? [<NextStep key="next" text={a.nextStep} />] : []),
  ];
  const step = Math.min(STEP_MS, LAST_BLOCK_MS / blocks.length);
  return (
    <View style={{ gap: space.md }} testID="coach-answer">
      {reveal ? blocks.map((block, i) => <Appear key={block.key} delay={i * step}>{block}</Appear>) : blocks}
    </View>
  );
}

function Caution({ text }: { text: string }) {
  return (
    <View style={styles.caution} accessibilityRole="alert" testID="coach-caution">
      <T v="small" style={{ fontWeight: "700" }}>{t("Take care")}</T>
      <T v="small" style={{ lineHeight: 20 }}>{text}</T>
    </View>
  );
}

function AnswerItem({ item, first, onOpenExercise }: { item: Item; first: boolean; onOpenExercise: (id: string) => void }) {
  const { exerciseId, title, value, reason, period } = item;
  const [before, after] = value.split(" → ");
  const body = (
    <>
      <T v="small" color={colors.muted}>{title}</T>
      <T style={{ fontVariant: ["tabular-nums"], lineHeight: 22 }}>
        {after === undefined ? <T style={{ fontWeight: "600" }}>{value}</T> : (
          <>
            <T color={colors.muted}>{`${before} → `}</T>
            <T style={{ fontWeight: "700" }}>{after}</T>
          </>
        )}
      </T>
      {reason ? <T v="small" color={colors.muted}>{reason}</T> : null}
      {period ? <T v="small" color={colors.muted}>{period}</T> : null}
    </>
  );
  const style = [styles.item, !first && styles.divider];
  return exerciseId ? (
    <Pressable onPress={() => onOpenExercise(exerciseId)} accessibilityRole="button" accessibilityLabel={[title, value, reason, period].filter(Boolean).join(". ")} testID="coach-item" style={({ pressed }) => [style, pressed && { opacity: 0.6 }]}>{body}</Pressable>
  ) : (
    <View style={style} testID="coach-item">{body}</View>
  );
}

function NextStep({ text }: { text: string }) {
  return (
    <View style={{ gap: 2 }} testID="coach-next-step">
      <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{t("Next step")}</T>
      <T style={{ lineHeight: 22 }}>{text}</T>
    </View>
  );
}

const styles = {
  get caution() {
    return { gap: 2, backgroundColor: colors.surface2, borderRadius: radius.md, padding: space.md };
  },
  get item() {
    return { gap: 2, minHeight: 44 };
  },
  get divider() {
    return { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.surface3, paddingTop: space.md };
  },
};
