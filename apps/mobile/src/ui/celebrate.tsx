import * as Haptics from "expo-haptics";
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { colors } from "./theme";

/** The system's "reduce motion" setting; undefined until it is known, so nothing starts moving before that. */
export function useReduceMotion(): boolean | undefined {
  const [reduce, setReduce] = useState<boolean>();
  useEffect(() => {
    let on = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => on && setReduce(v), () => on && setReduce(false));
    return () => {
      on = false;
    };
  }, []);
  return reduce;
}

/** Whether the block around is on screen yet (`Reveal`); movements inside it wait for that. */
const Shown = createContext(true);

/** 0 to 1, once. With reduced motion it is 1 from the start. */
export function useOnce(duration: number, delay: number, easing: (v: number) => number, native = true): Animated.Value {
  const value = useRef(new Animated.Value(0)).current;
  const reduce = useReduceMotion();
  const shown = useContext(Shown);
  useEffect(() => {
    if (reduce === undefined) return;
    if (reduce) return value.setValue(1);
    if (!shown) return;
    const run = Animated.timing(value, { toValue: 1, duration, delay, easing, useNativeDriver: native });
    run.start();
    return () => run.stop();
  }, [value, reduce, shown, duration, delay, easing, native]);
  return value;
}

const EASE_OUT = Easing.out(Easing.cubic);
const OVERSHOOT = Easing.out(Easing.back(2));
const EASE_IN_OUT = Easing.inOut(Easing.quad);

/** Fades its content in with a short rise. */
export function Appear({ delay = 0, children }: { delay?: number; children: React.ReactNode }) {
  const v = useOnce(450, delay, EASE_OUT);
  return <Animated.View style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>{children}</Animated.View>;
}

interface RevealScroll {
  /** How far down the content has been on screen; it never goes back up. */
  reached: number;
  listeners: Set<() => void>;
}
const RevealContext = createContext<RevealScroll | undefined>(undefined);
/** How much of a block has to be on screen for it to come in. */
const REVEAL_PEEK = 30;

/** Lets the blocks of a scrolling screen come in as they are reached: give `scroll` to the list and wrap it in `Scope`. */
export function useReveal() {
  return useMemo(() => {
    const state: RevealScroll = { reached: 0, listeners: new Set() };
    let height = 0;
    let offset = 0;
    const update = () => {
      if (offset + height <= state.reached) return;
      state.reached = offset + height;
      state.listeners.forEach((l) => l());
    };
    return {
      Scope: ({ children }: { children: React.ReactNode }) => <RevealContext.Provider value={state}>{children}</RevealContext.Provider>,
      scroll: {
        onLayout: (e: LayoutChangeEvent) => {
          height = e.nativeEvent.layout.height;
          update();
        },
        onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
          offset = e.nativeEvent.contentOffset.y;
          update();
        },
      },
    };
  }, []);
}

/** A direct child of the list that rises in the first time it is on screen, once `ready`. */
export function Reveal({ ready = true, children, testID }: { ready?: boolean; children: React.ReactNode; testID?: string }) {
  const scroll = useContext(RevealContext);
  const [top, setTop] = useState<number>();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!scroll || !ready || top === undefined || shown) return;
    const check = () => {
      if (scroll.reached >= top + REVEAL_PEEK) setShown(true);
    };
    check();
    scroll.listeners.add(check);
    return () => void scroll.listeners.delete(check);
  }, [scroll, ready, top, shown]);
  return (
    <View testID={testID} onLayout={(e) => setTop(e.nativeEvent.layout.y)}>
      <Shown.Provider value={shown}>
        <Appear>{children}</Appear>
      </Shown.Provider>
    </View>
  );
}

/** Its content pops in, a little past its size and back. */
export function Pop({ delay = 0, children }: { delay?: number; children: React.ReactNode }) {
  const v = useOnce(420, delay, OVERSHOOT);
  return <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1], extrapolate: "clamp" }), transform: [{ scale: v }] }}>{children}</Animated.View>;
}

/** A bar that grows from its base. */
export function GrowBar({ height, color, delay = 0 }: { height: number; color: string; delay?: number }) {
  const v = useOnce(600, delay, EASE_OUT, false);
  return <Animated.View style={{ alignSelf: "stretch", borderRadius: 8, backgroundColor: color, height: v.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }} />;
}

/** Rolls from one number to another; the last value is exact. */
export function useRoll(from: number, to: number, delay: number): number {
  const v = useOnce(900, delay, EASE_OUT, false);
  const [value, setValue] = useState(from);
  useEffect(() => {
    const id = v.addListener(({ value: p }) => setValue(p >= 1 ? to : Math.round((from + (to - from) * p) * 2) / 2));
    return () => v.removeListener(id);
  }, [v, from, to]);
  return value;
}

/** Uncovers its content from left to right, so a curve looks drawn. */
export function Draw({ delay = 0, children }: { delay?: number; children: React.ReactNode }) {
  const [width, setWidth] = useState<number>();
  const v = useOnce(1100, delay, EASE_IN_OUT, false);
  return (
    <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
      <Animated.View style={{ overflow: "hidden", width: v.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }}>
        <View style={{ width: width ?? "100%" }}>{children}</View>
      </Animated.View>
    </View>
  );
}

export const TALLY_DELAY_MS = 500;
export const TALLY_STEP_MS = 240;

/** Counts from 0 to `total`, one tap of the phone per step and a stronger one at the end. */
export function useTally(total: number): number {
  const reduce = useReduceMotion();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (reduce !== false) return;
    const steps = Array.from({ length: total }, (_, i) =>
      setTimeout(() => {
        setCount(i + 1);
        const tap = i + 1 === total ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success) : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        tap.catch(() => undefined);
      }, TALLY_DELAY_MS + i * TALLY_STEP_MS),
    );
    return () => steps.forEach(clearTimeout);
  }, [reduce, total]);
  return reduce ? total : Math.min(count, total);
}

/** One segment of a tally, filled when its turn comes. */
export function TallyBar({ filled, color = colors.accent }: { filled: boolean; color?: string }) {
  const v = useRef(new Animated.Value(filled ? 1 : 0)).current;
  useEffect(() => {
    const run = Animated.timing(v, { toValue: filled ? 1 : 0, duration: 260, easing: EASE_OUT, useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [v, filled]);
  return (
    <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.surface3, overflow: "hidden" }}>
      <Animated.View style={{ height: 8, borderRadius: 4, backgroundColor: color, width: v.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }} />
    </View>
  );
}

const PIECES = 44;
/** A fixed scatter in 0..1: the same burst every time, without calling Math.random while rendering. */
const scatter = (i: number, salt: number) => (Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453) % 1;
const unit = (i: number, salt: number) => Math.abs(scatter(i, salt));

/** One burst of confetti over the screen. It never takes touches, and does not exist with reduced motion. */
export function Confetti({ delay = 0, palette = [colors.accent, colors.pr, colors.text] }: { delay?: number; palette?: string[] }) {
  const { width, height } = useWindowDimensions();
  const reduce = useReduceMotion();
  const v = useOnce(2600, delay, Easing.linear);
  if (reduce !== false) return null;
  return (
    <View testID="confetti" pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: PIECES }, (_, i) => {
        const drift = (unit(i, 1) - 0.5) * width * 1.3;
        const up = -height * (0.08 + unit(i, 2) * 0.22);
        const down = height * (0.55 + unit(i, 3) * 0.5);
        const size = 6 + unit(i, 4) * 6;
        return (
          <Animated.View
            key={i}
            style={{
              position: "absolute",
              left: width / 2,
              top: height * 0.32,
              width: size,
              height: size * (i % 3 === 0 ? 1 : 1.8),
              borderRadius: i % 3 === 0 ? size : 2,
              backgroundColor: palette[i % palette.length],
              opacity: v.interpolate({ inputRange: [0, 0.01, 0.75, 1], outputRange: [0, 1, 1, 0] }),
              transform: [
                { translateX: v.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, drift * 0.7, drift] }) },
                { translateY: v.interpolate({ inputRange: [0, 0.12, 0.25, 0.5, 1], outputRange: [0, up * 0.8, up, down * 0.25, down] }) },
                { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ["0deg", `${Math.round((unit(i, 5) - 0.5) * 1440)}deg`] }) },
              ],
            }}
          />
        );
      })}
    </View>
  );
}
