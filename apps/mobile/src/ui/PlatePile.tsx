import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Path, Text as SvgText, TSpan } from "react-native-svg";
import type { Plate } from "../lib/pile";
import { useReduceMotion } from "./celebrate";
import { PILE_WIDTH, pileGeometry, pinShapes, plateShapes, shadowShape, shapeFont, UNIT_GAP, type Shape } from "./pileShapes";
import { currentScheme, space } from "./theme";

/** Shapes inside an <Svg>. */
export function Shapes({ shapes }: { shapes: Shape[] }) {
  return shapes.map((s, i) =>
    s.kind === "path" ? (
      <Path key={i} d={s.d} fill={s.fill ?? "none"} stroke={s.stroke} strokeWidth={s.strokeWidth} strokeLinecap="round" strokeLinejoin="round" opacity={s.opacity} />
    ) : (
      <SvgText key={i} x={s.x} y={s.y} fontSize={s.size} fontFamily={shapeFont(s.weight)} fill={s.fill} textAnchor={s.anchor ?? "start"} letterSpacing={s.spacing}>
        {s.unit ? (
          <>
            <TSpan>{s.text}</TSpan>
            <TSpan dx={UNIT_GAP} fontSize={s.unit.size} letterSpacing={0}>{s.unit.text}</TSpan>
          </>
        ) : (
          s.text
        )}
      </SvgText>
    ),
  );
}

const FALL_MS = 420;
const START_MS = 500;
/** A record keeps the person waiting a little longer. */
const RECORD_PAUSE_MS = 260;
const MAX_WIDTH = 440;

/** When each plate starts to fall. A long workout falls faster, so the whole pile never takes much over three seconds. */
function starts(plates: Plate[]): number[] {
  const step = Math.min(330, 2600 / plates.length);
  let pause = 0;
  return plates.map((p, i) => {
    if (p.tone === "record" && i > 0) pause += pause ? 0 : RECORD_PAUSE_MS;
    return START_MS + i * step + pause;
  });
}

/** The workout as a pile of plates that land one by one (docs/specs/pro.md 2.4). `onDone` runs when the last one lands. */
export function PlatePile({ plates: given, onDone, onPress, label }: { plates: Plate[]; onDone: () => void; onPress: () => void; label: string }) {
  // Kept from the first render: a sync that reloads the same workout must not drop the plates again.
  const [plates] = useState(given);
  const window = useWindowDimensions();
  const [width, setWidth] = useState(Math.min(MAX_WIDTH, window.width - 2 * space.lg));
  const reduce = useReduceMotion();
  const geometry = useMemo(() => pileGeometry(plates.length), [plates.length]);
  const s = width / PILE_WIDTH;
  const cx = PILE_WIDTH / 2;
  // 1 is above the drawing, 0 is in place.
  const falls = useRef(plates.map(() => new Animated.Value(1))).current;
  const shake = useRef(new Animated.Value(0)).current;
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    if (reduce === undefined) return;
    if (reduce) {
      falls.forEach((f) => f.setValue(0));
      done.current();
      return;
    }
    const at = starts(plates);
    const last = plates.length - 1;
    const move = (toValue: number, duration: number, easing: (v: number) => number, value: Animated.Value) => Animated.timing(value, { toValue, duration, easing, useNativeDriver: true });
    const run = Animated.parallel([
      ...falls.map((f, i) => Animated.sequence([Animated.delay(at[i]!), move(0, FALL_MS, Easing.in(Easing.quad), f), move(0.02, 90, Easing.out(Easing.quad), f), move(0, 110, Easing.in(Easing.quad), f)])),
      ...(plates[last]!.tone === "record" ? [Animated.sequence([Animated.delay(at[last]! + FALL_MS), ...[4, -3, 2, 0].map((v) => move(v, 45, Easing.linear, shake))])] : []),
    ]);
    run.start();
    const taps = plates.map((_, i) =>
      setTimeout(() => {
        const tap = i === last ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success) : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        tap.catch(() => undefined);
        if (i === last) done.current();
      }, at[i]! + FALL_MS),
    );
    return () => {
      run.stop();
      taps.forEach(clearTimeout);
    };
  }, [reduce, plates, falls, shake]);

  const height = geometry.height * s;
  const strip = (from: number, to: number, shapes: Shape[]) => (
    <Svg width={width} height={(to - from) * s} viewBox={`0 ${from} ${PILE_WIDTH} ${to - from}`}>
      <Shapes shapes={shapes} />
    </Svg>
  );
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID="plate-pile" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center", height, overflow: "hidden" }}>
      <Animated.View style={{ height, transform: [{ translateY: shake }] }} pointerEvents="none">
        <View style={StyleSheet.absoluteFill}>
          {strip(0, geometry.height, [shadowShape(cx, geometry, currentScheme), ...pinShapes(cx, geometry.y(0) + geometry.plate)])}
        </View>
        {plates.map((plate, i) => {
          const y = geometry.y(i);
          const drop = (y + geometry.plate + geometry.rim) * s;
          const fall = falls[i]!.interpolate({ inputRange: [0, 1], outputRange: [0, -drop] });
          const stay = falls[i]!.interpolate({ inputRange: [0, 1], outputRange: [0, drop] });
          return (
            <Animated.View key={i} style={{ position: "absolute", left: 0, top: 0, width, transform: [{ translateY: fall }] }}>
              <View style={{ position: "absolute", top: (y - geometry.rim) * s }}>{strip(y - geometry.rim, y + geometry.plate + geometry.rim, plateShapes(plate, cx, y, geometry, currentScheme))}</View>
              {/* The pin in front of the plate: a window that ends at the plate's hole and falls with it, over a pin that stays. */}
              <View style={{ position: "absolute", left: 0, width, top: -drop, height: drop + (y + 8) * s, overflow: "hidden" }}>
                <Animated.View style={{ position: "absolute", top: drop, transform: [{ translateY: stay }] }}>{strip(0, y + 8, pinShapes(cx, y))}</Animated.View>
              </View>
            </Animated.View>
          );
        })}
      </Animated.View>
    </Pressable>
  );
}
