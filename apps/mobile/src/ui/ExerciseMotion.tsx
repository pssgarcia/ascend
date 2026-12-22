import type { ExerciseDefinition } from "@ascend/domain";
import React from "react";
import { View } from "react-native";
import { ExerciseFigure } from "../illustrations/ExerciseFigure";
import { ExerciseLoop } from "../illustrations/ExercisePhoto";
import { FIGURES } from "../illustrations/figures";
import { t } from "../i18n";
import { defName } from "../lib/names";
import { ExerciseThumb } from "./ExerciseThumb";
import { thumbRadius } from "./theme";

/**
 * The movement of an exercise, animated: its own drawn figure, else its picture crossfading. Never a relative's
 * figure while its own picture exists (C6).
 */
export function ExerciseMotion({ def, size }: { def: ExerciseDefinition; size: number }) {
  const own = def.isCustom ? undefined : FIGURES[def.id.replace(/^lib:/, "")];
  const still = <ExerciseThumb exercise={{ exerciseId: def.id, name: defName(def), equipment: def.equipment, primaryMuscle: def.primaryMuscle, isCustom: def.isCustom }} size={size} />;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={t("How to do {name}", { name: defName(def) })} testID={`motion-${def.id}`} style={{ borderRadius: thumbRadius(size), overflow: "hidden" }}>
      {own ? (
        <ExerciseFigure spec={own} muscle={def.primaryMuscle} secondary={def.secondaryMuscles} size={size} />
      ) : (
        <ExerciseLoop exerciseId={def.id} size={size} radius={thumbRadius(size)} fallback={still} />
      )}
    </View>
  );
}
