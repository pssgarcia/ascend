import type { ExerciseDefinition } from "@ascend/domain";
import React from "react";
import { View } from "react-native";
import { ExerciseFigure } from "../illustrations/ExerciseFigure";
import { ExerciseLoop } from "../illustrations/ExercisePhoto";
import { figureFor } from "../illustrations/figures";
import { t } from "../i18n";
import { defName } from "../lib/names";
import { ExerciseThumb } from "./ExerciseThumb";
import { radius } from "./theme";

/** The movement of an exercise: its picture crossfading between the two poses, else its drawn figure (C6). */
export function ExerciseMotion({ def, size }: { def: ExerciseDefinition; size: number }) {
  const figure = figureFor(def.id);
  const fallback = figure ? (
    <ExerciseFigure spec={figure} muscle={def.primaryMuscle} secondary={def.secondaryMuscles} size={size} />
  ) : (
    <ExerciseThumb exercise={{ exerciseId: def.id, name: defName(def), equipment: def.equipment, primaryMuscle: def.primaryMuscle, isCustom: def.isCustom }} size={size} />
  );
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={t("How to do {name}", { name: defName(def) })} testID={`motion-${def.id}`} style={{ borderRadius: radius.lg, overflow: "hidden" }}>
      <ExerciseLoop exerciseId={def.id} size={size} radius={radius.lg} fallback={fallback} />
    </View>
  );
}
