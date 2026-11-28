import React, { useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, Platform, StyleSheet, View } from "react-native";
import { colors } from "../ui/theme";
import { useExercisePoses, type Pose } from "./exerciseMedia";

const START: readonly Pose[] = ["start"];
const BOTH: readonly Pose[] = ["start", "peak"];
const HOLD_MS = 900;
const FADE_MS = 450;

/**
 * Start pose of a built-in exercise's image, or `fallback` while it is not on the device (or failed to load).
 * Used by list thumbnails.
 */
export function ExerciseStill({ exerciseId, size, radius, fallback }: { exerciseId: string; size: number; radius: number; fallback: React.ReactElement }) {
  const uris = useExercisePoses(exerciseId, START);
  const [broken, setBroken] = useState(false);
  if (!uris?.start || broken) return fallback;
  return (
    <View style={[frame(), { width: size, height: size, borderRadius: radius }]}>
      <Image testID="exercise-photo" source={{ uri: uris.start }} style={{ width: size, height: size }} resizeMode="cover" onError={() => setBroken(true)} accessibilityIgnoresInvertColors />
    </View>
  );
}

/**
 * The exercise page picture: start and peak poses crossfading in a loop, holding at each end. Shows `fallback`
 * (the drawn figure) until both poses are on the device.
 */
export function ExerciseLoop({ exerciseId, size, radius, fallback }: { exerciseId: string; size: number; radius: number; fallback: React.ReactElement }) {
  const uris = useExercisePoses(exerciseId, BOTH);
  const [broken, setBroken] = useState(false);
  const peak = useRef(new Animated.Value(0)).current;
  const ready = !!uris?.start && !!uris.peak && !broken;

  useEffect(() => {
    if (!ready) return;
    const fade = (toValue: number) => Animated.timing(peak, { toValue, duration: FADE_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== "web" });
    const loop = Animated.loop(Animated.sequence([Animated.delay(HOLD_MS), fade(1), Animated.delay(HOLD_MS), fade(0)]));
    loop.start();
    return () => loop.stop();
  }, [ready, peak]);

  if (!ready) return fallback;
  const image = { width: size, height: size };
  return (
    <View testID="exercise-loop" style={[frame(), { width: size, height: size, borderRadius: radius }]}>
      <Image testID="exercise-loop-start" source={{ uri: uris.start }} style={image} resizeMode="cover" onError={() => setBroken(true)} accessibilityIgnoresInvertColors />
      <Animated.Image testID="exercise-loop-peak" source={{ uri: uris.peak }} style={[image, StyleSheet.absoluteFill, { opacity: peak }]} resizeMode="cover" onError={() => setBroken(true)} accessibilityIgnoresInvertColors />
    </View>
  );
}

// The images carry their own light background; a hairline keeps the edge clean on the dark theme too.
// `colors` is swapped in place on a theme change, so the frame style is built at render time.
const frame = () => ({ overflow: "hidden" as const, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border });
