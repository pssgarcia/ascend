import type { EvidenceRef, Recommendation, Routine, UserProfile } from "@ascend/domain";
import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { canTrainHere } from "../../core/device";
import { t } from "../../i18n";
import { proposalBlocks, type ProposalBlock } from "../../lib/describe";
import { Icon } from "../../ui/graphics";
import { Button, Chip, Row, T } from "../../ui/kit";
import { colors, radius, space } from "../../ui/theme";

const kindLabel = (k: Recommendation["kind"]): string =>
  ({ new_routine: t("New routine"), modify_routine: t("Routine change"), progression: t("Progression"), deload: t("Deload"), swap_exercise: t("Exercise swap"), note: t("Note") })[k];

/** A coach proposal inside the chat: what changes, why (on demand), and apply / dismiss. */
export function ProposalCard({
  rec,
  routines,
  names,
  profile,
  inWorkout,
  onApply,
  onApplyToWorkout,
  onDismiss,
  onOpenWorkout,
  onOpenExercise,
}: {
  rec: Recommendation;
  routines: Routine[];
  names: Record<string, string>;
  profile: UserProfile;
  /** Whether a swap can go to the workout in progress: "logged" when the exercise already has completed sets there. */
  inWorkout: "free" | "logged" | undefined;
  onApply: () => void;
  onApplyToWorkout: () => void;
  onDismiss: () => void;
  onOpenWorkout: (id: string) => void;
  onOpenExercise: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const blocks = proposalBlocks(rec.changes, { routines, names, profile });
  const stale = Object.entries(rec.basedOn).some(([id, v]) => {
    const r = routines.find((x) => x.id === id);
    return !r || r.version !== v;
  });
  const handled = rec.status !== "proposed";
  const swap = rec.kind === "swap_exercise";
  return (
    <View style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: colors.surface3, borderRadius: radius.lg, padding: space.md + 2, gap: space.sm, backgroundColor: colors.card }}>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="tiny" color={colors.accent}>{kindLabel(rec.kind).toUpperCase()}</T>
        <T v="tiny" color={colors.faint}>{rec.model?.provider === "rules" ? t("Rule-based") : t("AI")}</T>
      </Row>
      <T v="h3">{rec.title}</T>
      {rec.summary ? <T v="small" color={colors.muted}>{rec.summary}</T> : null}
      {/* The title already says the whole swap: only the routine it belongs to is missing. */}
      {swap ? <T v="small" color={colors.muted}>{t("Routine: {name}", { name: blocks[0]?.routine ?? "" })}</T> : blocks.map((b, i) => <RoutinePreview key={i} block={b} />)}
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityLabel={open ? t("Hide the reasoning") : t("Show the reasoning")} hitSlop={6}>
        <Row gap={4}>
          <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{open ? t("Hide reasoning") : t("Why?")}</T>
          <Icon name={open ? "chevronUp" : "chevronDown"} size={14} color={colors.accent} />
        </Row>
      </Pressable>
      {open ? (
        <View style={{ gap: space.sm }}>
          <T v="small">{rec.rationale}</T>
          {rec.assumptions.length ? (
            <View style={{ gap: 2 }}>
              <T v="tiny" color={colors.muted}>{t("ASSUMPTIONS")}</T>
              {rec.assumptions.map((a, i) => (
                <T key={i} v="small" color={colors.muted}>• {a}</T>
              ))}
            </View>
          ) : null}
          <T v="tiny" color={colors.muted}>{t("BASED ON (RECORDED DATA)")}</T>
          <Row style={{ flexWrap: "wrap" }}>
            {rec.evidence.map((e, i) => (
              <EvidenceChip key={i} e={e} names={names} onWorkout={onOpenWorkout} onExercise={onOpenExercise} />
            ))}
          </Row>
        </View>
      ) : null}
      {handled ? (
        <Row gap={6}>
          <Icon name={rec.status === "applied" ? "check" : "x"} size={16} color={rec.status === "applied" ? colors.success : colors.faint} />
          <T v="small" color={rec.status === "applied" ? colors.success : colors.faint}>
            {rec.status === "applied" ? (rec.appliedTo === "workout" ? t("Swapped only in this workout") : swap ? t("Swapped in the routine") : t("Applied")) : rec.status === "rejected" ? t("Dismissed") : t("Replaced by a newer suggestion")}
          </T>
        </Row>
      ) : (
        <>
          {stale ? <T v="small" color={colors.warn}>{t("Your routine changed after this was suggested; refresh suggestions to get an up-to-date one.")}</T> : null}
          {swap && (inWorkout === "logged" || (!inWorkout && canTrainHere())) ? (
            <T v="small" color={colors.muted}>
              {inWorkout === "logged" ? t("You already logged sets of this exercise in this workout, so it stays there.") : t("To swap for one workout only, start it and come back here.")}
            </T>
          ) : null}
          {swap ? (
            <View style={{ gap: space.sm, marginTop: 2 }}>
              {inWorkout === "free" ? <Button label={t("Swap only in this workout")} kind="primary" small onPress={onApplyToWorkout} testID={`apply-workout-${rec.id}`} /> : null}
              <Button label={t("Swap in the routine")} kind={inWorkout === "free" ? "secondary" : "primary"} small onPress={onApply} disabled={stale} testID={`apply-${rec.id}`} />
              <Button label={t("Dismiss")} kind="surface" small onPress={onDismiss} />
            </View>
          ) : (
            <Row style={{ marginTop: 2 }}>
              <Button label={t("Dismiss")} kind="surface" small onPress={onDismiss} style={{ flex: 1 }} />
              {rec.changes.length > 0 ? <Button label={t("Apply")} kind="primary" small onPress={onApply} disabled={stale} style={{ flex: 1 }} testID={`apply-${rec.id}`} /> : null}
            </Row>
          )}
        </>
      )}
    </View>
  );
}

/** A routine inside a proposal: one row per exercise, sets on the right, details and changes underneath. */
function RoutinePreview({ block }: { block: ProposalBlock }) {
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, overflow: "hidden" }}>
      <Row style={{ paddingHorizontal: space.md, paddingVertical: space.sm + 2 }}>
        <Icon name={block.kind === "new" ? "plus" : "edit"} size={16} color={colors.accent} />
        <View style={{ flex: 1 }}>
          {block.folder ? <T v="tiny" color={colors.faint} numberOfLines={1}>{block.folder.toUpperCase()}</T> : null}
          <T style={{ fontWeight: "600" }} numberOfLines={1}>{block.routine}</T>
        </View>
        <T v="tiny" color={colors.faint}>{block.kind === "new" ? t("NEW ROUTINE") : t("CHANGES")}</T>
      </Row>
      {block.exercises.map((e, i) => (
        <View key={i} style={{ paddingHorizontal: space.md, paddingVertical: space.sm + 2, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.surface3, gap: 2 }}>
          <Row style={{ alignItems: "flex-start" }}>
            {block.kind === "new" ? <T v="small" color={colors.faint} style={{ width: 18 }}>{i + 1}</T> : null}
            <T style={{ flex: 1 }}>{e.name}</T>
            {e.sets ? <T style={{ fontWeight: "600", fontVariant: ["tabular-nums"] }}>{e.sets}</T> : null}
          </Row>
          {e.detail ? <T v="small" color={colors.muted} style={block.kind === "new" ? { marginLeft: 26 } : undefined}>{e.detail}</T> : null}
          {e.changes.map((c, k) => (
            <T key={k} v="small" color={colors.muted}>{c}</T>
          ))}
        </View>
      ))}
    </View>
  );
}

function EvidenceChip({ e, names, onWorkout, onExercise }: { e: EvidenceRef; names: Record<string, string>; onWorkout: (id: string) => void; onExercise: (id: string) => void }) {
  if (e.type === "workout") return <Chip label={t("Workout")} onPress={() => onWorkout(e.workoutId)} />;
  if (e.type === "exercise_trend") return <Chip label={t("{name} trend", { name: names[e.exerciseId] ?? t("Exercise") })} onPress={() => onExercise(e.exerciseId)} />;
  if (e.type === "record") return <Chip label={t("{name} record", { name: names[e.exerciseId] ?? t("Exercise") })} onPress={() => onExercise(e.exerciseId)} />;
  return <Chip label={t("Your {field}", { field: t(e.field) })} />;
}
