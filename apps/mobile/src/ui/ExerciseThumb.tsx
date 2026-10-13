import { simplifiedGroup, type Equipment, type Muscle, type SimplifiedGroup } from "@ascend/domain";
import React from "react";
import { Image, View, type ImageSourcePropType } from "react-native";
import Svg, { Path } from "react-native-svg";
import { EXERCISE_IMAGES } from "../assets/exerciseImages";
import { ExerciseFigure } from "../illustrations/ExerciseFigure";
import { figureFor } from "../illustrations/figures";
import { Initials } from "./kit";
import { colors, currentScheme } from "./theme";

/** One hue per simplified muscle group, so lists can be scanned by colour. */
export const GROUP_COLOR: Record<SimplifiedGroup | "other", string> = {
  chest: "#FF6B5E",
  back: "#3D9BFF",
  legs: "#2FBF71",
  shoulders: "#F5A524",
  arms: "#A274F2",
  core: "#F05FA6",
  other: "#8E959C",
};

// Own line drawings of the equipment (24x24, stroke only). Not derived from any other app's artwork.
const EQUIPMENT_GLYPH: Record<Equipment, string> = {
  barbell: "M2 12h20M5 7v10M8 5v14M16 5v14M19 7v10",
  dumbbell: "M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11",
  kettlebell: "M9 9a3 3 0 116 0M7 11.5a5.5 5.5 0 1010 0 5.5 5.5 0 00-10 0zM9.5 9.5h5",
  machine: "M4 21V3h3v18M7 6h10v4H7M17 3v18M12 10v5h3v6",
  plate: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 9a3 3 0 100 6 3 3 0 000-6z",
  resistance_band: "M5 5c4 3 10 3 14 0M5 19c4-3 10-3 14 0M5 5v14M19 5v14",
  suspension: "M12 2v4M12 6l-5 9M12 6l5 9M5 15h4v4H5zM15 15h4v4h-4z",
  none: "M12 5.5a2 2 0 100-4 2 2 0 000 4zM12 7v7M12 14l-3 7M12 14l3 7M7 10l5-2 5 2",
  other: "M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z",
};

export interface ThumbExercise {
  exerciseId: string;
  name: string;
  equipment?: Equipment;
  primaryMuscle?: Muscle;
  isCustom?: boolean;
}

/**
 * Round exercise thumbnail. Uses a bundled photo when the exercise has one; otherwise a drawing of its
 * equipment on its muscle-group colour; custom exercises without data fall back to initials.
 */
function ExerciseThumbView({ exercise, size = 44 }: { exercise: ThumbExercise; size?: number }) {
  const photo: ImageSourcePropType | undefined = EXERCISE_IMAGES[exercise.exerciseId];
  if (photo) {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: "#FFFFFF" }}>
        <Image source={photo} style={{ width: size, height: size }} resizeMode="contain" accessibilityIgnoresInvertColors />
      </View>
    );
  }
  const figure = figureFor(exercise.exerciseId);
  if (figure && exercise.primaryMuscle) {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}>
        <ExerciseFigure spec={figure} muscle={exercise.primaryMuscle} highlight={muscleColor(exercise.primaryMuscle)} size={size} animate={false} crop={6} />
      </View>
    );
  }
  const custom = exercise.isCustom ?? !exercise.exerciseId.startsWith("lib:");
  if (custom || !exercise.equipment || !exercise.primaryMuscle) return <Initials text={exercise.name} size={size} />;
  const hue = GROUP_COLOR[simplifiedGroup(exercise.primaryMuscle) ?? "other"];
  const tint = `${hue}${currentScheme === "dark" ? "33" : "22"}`;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tint, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke={hue} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <Path d={EQUIPMENT_GLYPH[exercise.equipment]} />
      </Svg>
    </View>
  );
}

/** Highlight colour of a muscle: the hue of its simplified group. */
export function muscleColor(muscle: Muscle): string {
  return GROUP_COLOR[simplifiedGroup(muscle) ?? "other"];
}

/** Memoised on the fields that change the picture, so long lists do not redraw every thumbnail. */
export const ExerciseThumb = React.memo(
  ExerciseThumbView,
  (a, b) => a.size === b.size && a.exercise.exerciseId === b.exercise.exerciseId && a.exercise.name === b.exercise.name && a.exercise.primaryMuscle === b.exercise.primaryMuscle && a.exercise.equipment === b.exercise.equipment,
);
