import { STARTER_PLANS, starterRoutineInput, type StarterFocus, type StarterRoutine } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";
import { useAction, useApp } from "../core/AppProvider";
import { useRoutineLimit } from "../core/useRoutineLimit";
import { t, tn } from "../i18n";
import { defName } from "../lib/names";
import { ExerciseMotion } from "../ui/ExerciseMotion";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { Icon } from "../ui/graphics";
import { Button, Card, NavHeader, Screen, Segmented, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

const focusName = (f: StarterFocus): string =>
  ({
    full_body: t("Full body"),
    chest_shoulders_triceps: t("Chest, shoulders and triceps"),
    back_biceps: t("Back and biceps"),
    legs: t("Legs"),
    upper_body: t("Upper body"),
    lower_body: t("Lower body"),
  })[f];

const routineName = (r: StarterRoutine) => `${t("Workout {letter}", { letter: r.letter })}: ${focusName(r.focus)}`;

/** Ready-made plans (tracker F3): choose the days per week, look at the exercises, get the routines. */
export default function StarterPlans() {
  const router = useRouter();
  const { rt, exercises, toast } = useApp();
  const act = useAction();
  const limit = useRoutineLimit();
  const [days, setDays] = useState("3");
  const [open, setOpen] = useState("A0");
  const [busy, setBusy] = useState(false);
  const plan = STARTER_PLANS.find((p) => String(p.daysPerWeek) === days)!;
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

  const save = async () => {
    setBusy(true);
    try {
      if (!(await limit.ensureRoom(plan.routines.length))) return;
      const saved = await act(async () => {
        for (const r of plan.routines) await rt.app.routines.create(starterRoutineInput(r, routineName(r)));
        return true;
      });
      if (!saved) return;
      toast(t("Your routines are ready."));
      back();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      padded={false}
      footer={
        <View style={{ padding: space.lg }}>
          <Button label={t("Use this plan")} kind="primary" disabled={busy} onPress={() => void save()} testID="starter-save" />
        </View>
      }
    >
      <NavHeader title={t("Ready-made plans")} onBack={back} backIcon={<Icon name="arrowLeft" size={26} />} />
      <View style={{ padding: space.lg, gap: space.lg }}>
        <T v="h2">{t("How many days a week do you train?")}</T>
        <Segmented
          options={STARTER_PLANS.map((p) => ({ value: String(p.daysPerWeek), label: tn(p.daysPerWeek, "{n} day", "{n} days") }))}
          value={days}
          onChange={(v) => {
            setDays(v);
            setOpen("A0");
          }}
        />
        <T color={colors.muted}>{t("For a gym, with common machines and dumbbells. Start with a weight you control: from the second workout on, Ascend shows what to beat.")}</T>
        {plan.routines.map((r) => (
          <Card key={r.letter} style={{ gap: space.xs }}>
            <T v="h3">{routineName(r)}</T>
            {r.exercises.map((e, i) => {
              const def = byId.get(e.exerciseId);
              if (!def) return null;
              const key = `${r.letter}${i}`;
              const expanded = open === key;
              return (
                <View key={key} style={{ borderTopWidth: i === 0 ? 0 : 1, borderColor: colors.border }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={defName(def)}
                    accessibilityState={{ expanded }}
                    onPress={() => setOpen(expanded ? "" : key)}
                    style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, opacity: pressed ? 0.7 : 1 })}
                  >
                    <ExerciseThumb exercise={{ exerciseId: def.id, name: defName(def), equipment: def.equipment, primaryMuscle: def.primaryMuscle }} size={44} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <T style={{ fontWeight: "600" }}>{defName(def)}</T>
                      <T v="small" color={colors.muted}>{`${tn(e.sets, "{n} set", "{n} sets")} · ${t("{a}-{b} reps", { a: e.repRange.min, b: e.repRange.max })}`}</T>
                    </View>
                    <Icon name={expanded ? "caretDown" : "caretRight"} size={16} color={colors.faint} strokeWidth={2.5} />
                  </Pressable>
                  {expanded ? (
                    <View style={{ alignItems: "center", paddingBottom: space.md }}>
                      <ExerciseMotion def={def} size={200} />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </Card>
        ))}
      </View>
      {limit.dialog}
    </Screen>
  );
}
