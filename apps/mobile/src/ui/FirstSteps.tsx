import { useRouter } from "expo-router";
import React from "react";
import { Pressable, View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { canTrainHere } from "../core/device";
import { useRoutineLimit } from "../core/useRoutineLimit";
import { useSession } from "../core/SessionProvider";
import { useStartWorkout } from "../core/useStartWorkout";
import { exercisePoses } from "../illustrations/exerciseMedia";
import { t } from "../i18n";
import { exerciseName } from "../lib/names";
import { loadTrainData, TRAIN_DATA_KEY } from "../screens/Train";
import { ExerciseMotion } from "./ExerciseMotion";
import { Icon, type IconName } from "./graphics";
import { Button, Card, Row, Spinner, T } from "./kit";
import { colors, radius, space } from "./theme";

const COVER_EXERCISE = "lib:dumbbell-bench-press";

/** What Home shows until the first workout is logged (tracker F1, F2): ways to get a routine, then that routine ready to start. */
export function FirstSteps() {
  const router = useRouter();
  const { exercises } = useApp();
  const { data } = useData(loadTrainData, [], { cacheKey: TRAIN_DATA_KEY });
  const { status, lastSyncAt } = useCloud();
  const { session } = useSession();
  const { begin, dialog } = useStartWorkout();
  const limit = useRoutineLimit();
  const canTrain = canTrainHere();

  if (!data) return <Spinner />;
  const routine = data.routines.find((r) => r.exercises.length > 0) ?? data.routines[0];
  // Someone who already trains and signs in on a new device: their routines and workouts are still on the way.
  if (!routine && status === "syncing" && !lastSyncAt) return <Spinner />;

  const byId = new Map(exercises.map((e) => [e.id, e]));

  if (session) {
    return (
      <View style={{ paddingHorizontal: space.lg }}>
        <Card style={{ gap: space.md }}>
          <T v="h2">{t("Your first workout is in progress")}</T>
          <Button label={t("Resume workout")} kind="primary" onPress={() => router.push("/workout")} testID="first-resume" />
        </Card>
      </View>
    );
  }

  if (routine) {
    const known = routine.exercises.flatMap((e) => byId.get(e.exerciseId) ?? []);
    const cover = known.find((e) => exercisePoses(e.id)) ?? known[0];
    return (
      <View style={{ paddingHorizontal: space.lg }}>
        <Card style={{ gap: space.lg }}>
          <Row gap={space.lg}>
            {cover ? <ExerciseMotion def={cover} size={112} /> : null}
            <View style={{ flex: 1, gap: 4 }}>
              <T v="tiny" color={colors.accent}>{t("YOUR FIRST WORKOUT")}</T>
              <T v="h2">{routine.name}</T>
              <T v="small" color={colors.muted} numberOfLines={3}>
                {routine.exercises.map((e) => exerciseName(e.exerciseId, byId.get(e.exerciseId)?.name ?? t("Exercise"))).join(", ")}
              </T>
            </View>
          </Row>
          {canTrain ? (
            <Button label={t("Start workout")} kind="primary" onPress={() => void begin({ kind: "routine", routineId: routine.id })} testID="first-start" />
          ) : (
            <Row gap={space.md}>
              <Icon name="phone" size={24} color={colors.accent} />
              <T style={{ flex: 1 }} testID="first-on-phone">{t("Ready. At the gym, open Ascend on your phone and sign in with this same account to start.")}</T>
            </Row>
          )}
          <Button label={t("See the workout")} kind="ghost" onPress={() => router.push(`/routine-detail/${routine.id}`)} />
        </Card>
        {dialog}
      </View>
    );
  }

  const cover = byId.get(COVER_EXERCISE);
  return (
    <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
      <T v="h2">{t("How do you want to start?")}</T>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("Use a ready-made plan")}
        onPress={() => router.push("/starter-plans")}
        testID="first-starter"
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.accentSoft, opacity: pressed ? 0.7 : 1 })}
      >
        {cover ? <ExerciseMotion def={cover} size={112} /> : null}
        <View style={{ flex: 1, gap: 4 }}>
          <T v="h3">{t("Use a ready-made plan")}</T>
          <T v="small" color={colors.muted}>{t("Choose how many days you train and start today. You can change everything later.")}</T>
        </View>
        <Icon name="chevronRight" size={20} color={colors.accent} />
      </Pressable>
      <Option icon="download" title={t("Import my plan (PDF)")} body={t("The one your coach sent you becomes your routines.")} onPress={() => router.push("/import-plan")} testID="first-import" />
      <Option
        icon="clipboard"
        title={t("Build my own")}
        body={t("Choose the exercises, sets and rest yourself.")}
        onPress={() => void limit.ensureRoom().then((ok) => ok && router.push("/routine/new"))}
        testID="first-build"
      />
      {canTrain ? <Option icon="play" title={t("Train now, without a routine")} body={t("Add the exercises as you go.")} onPress={() => void begin({ kind: "empty" })} testID="first-empty" /> : null}
      {dialog}
      {limit.dialog}
    </View>
  );
}

function Option({ icon, title, body, onPress, testID }: { icon: IconName; title: string; body: string; onPress: () => void; testID: string }) {
  return (
    <Card accessibilityLabel={title} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
      <Icon name={icon} size={24} color={colors.accent} />
      <View style={{ flex: 1, gap: 2 }} testID={testID}>
        <T v="h3">{title}</T>
        <T v="small" color={colors.muted}>{body}</T>
      </View>
      <Icon name="chevronRight" size={20} color={colors.faint} />
    </Card>
  );
}
