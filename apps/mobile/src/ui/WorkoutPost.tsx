import { workoutVolume, type CompletedWorkout, type UserProfile } from "@ascend/domain";
import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { fmtAgo, fmtDate, t, tn } from "../i18n";
import { formatDuration, formatWeightUnit } from "../lib/format";
import { exerciseName, workoutTitle } from "../lib/names";
import { Icon } from "./graphics";
import { Row, T } from "./kit";
import { colors, radius, space } from "./theme";
import { ExerciseThumb } from "./ExerciseThumb";

const PREVIEW_EXERCISES = 3;

function Stat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <View style={{ gap: 2 }}>
      <T v="small" color={colors.muted}>{label}</T>
      <Row gap={6}>
        {icon}
        <T style={{ fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{value}</T>
      </Row>
    </View>
  );
}

/** One finished workout as a card in the feed: title, date, Time/Volume/Records, first exercises. */
function WorkoutPostView({ workout: w, records, profile, onOpen, separated }: { workout: CompletedWorkout; records: number; profile: UserProfile; onOpen: (id: string) => void; separated?: boolean }) {
  const volume = workoutVolume(w, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
  const more = w.exercises.length - PREVIEW_EXERCISES;
  return (
    <View style={{ paddingHorizontal: space.md, paddingTop: separated ? space.md : space.sm }}>
      <Pressable
        onPress={() => onOpen(w.id)}
        accessibilityRole="button"
        accessibilityLabel={t("Workout {name}", { name: workoutTitle(w) })}
        style={({ pressed }) => ({ padding: space.lg, gap: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.cardBorder, backgroundColor: pressed ? colors.surface : colors.card })}
      >
        <View style={{ gap: 2 }}>
          <T v="h2" numberOfLines={2}>{workoutTitle(w)}</T>
          <T v="small" color={colors.muted}>{`${fmtAgo(w.endedAt)} · ${fmtDate(w.endedAt, { weekday: "long" })}`}</T>
        </View>
        <Row gap={space.xl}>
          <Stat label={t("Time")} value={formatDuration(w.durationSeconds)} />
          <Stat label={t("Volume")} value={volume > 0 ? formatWeightUnit(volume, profile.weightUnit) : "—"} />
          {records > 0 ? <Stat label={t("Records")} value={String(records)} icon={<Icon name="medal" size={18} color={colors.pr} />} /> : null}
        </Row>
        <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
        <View style={{ gap: space.md }}>
          {w.exercises.slice(0, PREVIEW_EXERCISES).map((e, i) => {
            const name = exerciseName(e.exercise.exerciseId, e.exercise.name);
            return (
              <Row key={i} gap={space.md}>
                <ExerciseThumb exercise={{ ...e.exercise, name }} />
                <T style={{ flex: 1 }} numberOfLines={2}>{`${tn(e.sets.length, "{n} set", "{n} sets")} ${name}`}</T>
              </Row>
            );
          })}
          {more > 0 ? <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("See {n} more exercises", { n: more })}</T> : null}
        </View>
      </Pressable>
    </View>
  );
}

/** Re-renders only when its own workout, record count, units or spacing change. */
export const WorkoutPost = React.memo(WorkoutPostView);
