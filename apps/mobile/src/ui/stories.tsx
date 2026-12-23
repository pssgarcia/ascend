import React, { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n";
import { useOnce, useReduceMotion } from "./celebrate";
import { Icon } from "./graphics";
import { IconButton, Row } from "./kit";
import { space } from "./theme";

export interface Slide {
  key: string;
  bg: string;
  /** Text and icons on `bg`. */
  ink: string;
  /** How long it stays before moving on by itself. The last slide always stays. */
  ms: number;
  content: React.ReactNode;
  /** Drawn over the whole screen, without taking touches. */
  over?: React.ReactNode;
}

const REVEAL_MS = 550;
/** Share of the width, on the left, where a tap goes back. */
const BACK_ZONE = 0.3;

/** Slides do not move on by themselves with reduced motion or a screen reader. On the web a screen reader cannot be detected. */
function useAutoAdvance(): boolean {
  const reduce = useReduceMotion();
  const [reader, setReader] = useState<boolean>();
  useEffect(() => {
    let on = true;
    if (Platform.OS !== "web") AccessibilityInfo.isScreenReaderEnabled().then((v) => on && setReader(v), () => on && setReader(false));
    return () => {
      on = false;
    };
  }, []);
  return reduce === false && (Platform.OS === "web" || reader === false);
}

/** Full-screen slides: tap to go on, tap the left edge to go back, hold to pause. */
export function Stories({ slides, onClose }: { slides: Slide[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const auto = useAutoAdvance();
  const [{ index, from }, setAt] = useState({ index: 0, from: 0 });
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const body = useRef<View>(null);
  const last = slides.length - 1;
  const at = Math.min(index, last);
  const slide = slides[at]!;

  const go = useCallback((step: 1 | -1) => setAt((s) => (slides[s.index + step] ? { index: s.index + step, from: s.index } : s)), [slides]);
  const next = useCallback(() => go(1), [go]);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  const onTap = (pageX: number) => body.current?.measureInWindow((x, _y, width) => go(pageX - x < width * BACK_ZONE ? -1 : 1));

  return (
    <View style={{ flex: 1, backgroundColor: slides[Math.min(from, last)]!.bg, overflow: "hidden" }} testID={`slide-${slide.key}`}>
      <Reveal key={`bg-${at}`} color={slide.bg} side={at < from ? "left" : "right"} still={at === from} />
      <View style={{ flex: 1, width: "100%", maxWidth: 520, alignSelf: "center", paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.md }}>
        {last > 0 ? (
          <Row gap={4} style={{ paddingHorizontal: space.lg }}>
            {slides.map((s, i) => (
              <View key={s.key} style={{ flex: 1, height: 4, borderRadius: 2, overflow: "hidden" }}>
                <View style={{ position: "absolute", inset: 0, backgroundColor: slide.ink, opacity: 0.25 }} />
                {i < at || (i === at && (!auto || at === last)) ? <View style={{ flex: 1, backgroundColor: slide.ink }} /> : null}
                {i === at && auto && at < last ? <Timer key={at} ms={slide.ms} color={slide.ink} paused={paused || held} onEnd={next} /> : null}
              </View>
            ))}
          </Row>
        ) : null}
        <Row style={{ justifyContent: "flex-end", paddingHorizontal: space.sm }}>
          {auto && at < last ? <IconButton icon={<Icon name={paused ? "play" : "pause"} size={22} color={slide.ink} />} label={paused ? t("Resume") : t("Pause")} onPress={() => setPaused((p) => !p)} /> : null}
          <IconButton icon={<Icon name="x" size={24} color={slide.ink} />} label={t("Close")} onPress={onClose} testID="stories-close" />
        </Row>
        <Pressable
          ref={body}
          accessible={false}
          focusable={false}
          style={{ flex: 1 }}
          onPressIn={() => setHeld(true)}
          onPressOut={() => setHeld(false)}
          onLongPress={() => undefined}
          delayLongPress={300}
          onPress={(e) => onTap(e.nativeEvent.pageX)}
          testID="stories-body"
        >
          <ScrollView key={slide.key} contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: space.xl }} showsVerticalScrollIndicator={false}>
            {slide.content}
          </ScrollView>
        </Pressable>
        {last > 0 ? (
          <Row style={{ justifyContent: "space-between", minHeight: 48, paddingHorizontal: space.sm }}>
            {at > 0 ? <IconButton icon={<Icon name="arrowLeft" size={24} color={slide.ink} />} label={t("Previous")} onPress={() => go(-1)} /> : <View />}
            {at < last ? (
              <View style={{ transform: [{ scaleX: -1 }] }}>
                <IconButton icon={<Icon name="arrowLeft" size={24} color={slide.ink} />} label={t("Next")} onPress={next} testID="stories-next" />
              </View>
            ) : null}
          </Row>
        ) : null}
      </View>
      {slide.over ? <React.Fragment key={slide.key}>{slide.over}</React.Fragment> : null}
    </View>
  );
}

/** The new background grows as a circle from the side the person is moving to. */
function Reveal({ color, side, still }: { color: string; side: "left" | "right"; still: boolean }) {
  const [box, setBox] = useState<{ width: number; height: number }>();
  const v = useOnce(still ? 0 : REVEAL_MS, 0, Easing.out(Easing.cubic));
  const r = box ? Math.hypot(box.width, box.height) : 0;
  return (
    <View pointerEvents="none" style={{ position: "absolute", inset: 0 }} onLayout={(e) => setBox(e.nativeEvent.layout)}>
      {box ? <Animated.View style={{ position: "absolute", width: 2 * r, height: 2 * r, borderRadius: r, left: (side === "right" ? box.width : 0) - r, top: box.height - r, backgroundColor: color, transform: [{ scale: still ? 1 : v }] }} /> : null}
    </View>
  );
}

function Timer({ ms, color, paused, onEnd }: { ms: number; color: string; paused: boolean; onEnd: () => void }) {
  const value = useRef(new Animated.Value(0)).current;
  const done = useRef(0);
  useEffect(() => {
    if (paused) return;
    const run = Animated.timing(value, { toValue: 1, duration: ms * (1 - done.current), easing: Easing.linear, useNativeDriver: false });
    run.start(({ finished }) => finished && onEnd());
    return () => value.stopAnimation((v) => (done.current = v));
  }, [value, ms, paused, onEnd]);
  return <Animated.View style={{ height: 4, backgroundColor: color, width: value.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }} />;
}
