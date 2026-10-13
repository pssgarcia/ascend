import React, { useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n";
import { formatRest, REST_OPTIONS } from "../lib/format";
import { Button, T, getStyles } from "./kit";
import { colors, radius, space } from "./theme";

const ITEM = 56;
const VISIBLE = 3;

/**
 * Bottom sheet with a scroll wheel of rest lengths (Off, 5s ... 5min) and a Done button.
 * The value under the centre band is applied on Done; tapping a row also selects it.
 */
export function RestPicker({
  visible,
  value,
  onClose,
  onDone,
  subtitle,
  allowOff = true,
}: {
  visible: boolean;
  value: number;
  onClose: () => void;
  onDone: (seconds: number) => void;
  subtitle?: string;
  allowOff?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const options = allowOff ? REST_OPTIONS : REST_OPTIONS.filter((s) => s > 0);
  const startIndex = Math.max(0, options.indexOf(nearest(options, value)));
  const [index, setIndex] = useState(startIndex);
  const scroll = useRef<ScrollView>(null);

  useEffect(() => {
    if (!visible) return;
    setIndex(startIndex);
    // Wait for the sheet to lay out before positioning the wheel.
    const id = setTimeout(() => scroll.current?.scrollTo({ y: startIndex * ITEM, animated: false }), 0);
    return () => clearTimeout(id);
  }, [visible, startIndex]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.y / ITEM);
    const clamped = Math.min(options.length - 1, Math.max(0, i));
    if (clamped !== index) setIndex(clamped);
  };

  const select = (i: number) => {
    setIndex(i);
    scroll.current?.scrollTo({ y: i * ITEM, animated: true });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={getStyles().backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel={t("Close")} />
        <View style={{ backgroundColor: colors.groupBg, borderTopLeftRadius: radius.lg + 8, borderTopRightRadius: radius.lg + 8, paddingTop: space.sm, paddingBottom: Math.max(insets.bottom, space.lg) }}>
          <View style={getStyles().grab} />
          <View style={{ alignItems: "center", gap: 4, paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
            <T v="h3" style={{ fontWeight: "500", fontSize: 18 }}>{t("Rest timer")}</T>
            {subtitle ? <T color={colors.muted} numberOfLines={1} style={{ paddingHorizontal: space.lg }}>{subtitle}</T> : null}
          </View>

          <View style={{ height: ITEM * VISIBLE, marginVertical: space.md, marginHorizontal: space.lg }}>
            <View pointerEvents="none" style={{ position: "absolute", top: ITEM, left: 0, right: 0, height: ITEM, borderRadius: radius.md, backgroundColor: colors.surface2 }} />
            <ScrollView
              ref={scroll}
              showsVerticalScrollIndicator={false}
              snapToInterval={ITEM}
              decelerationRate="fast"
              onScroll={onScroll}
              scrollEventThrottle={16}
              contentContainerStyle={{ paddingVertical: ITEM }}
              accessibilityRole="adjustable"
              accessibilityLabel={t("Rest timer")}
              accessibilityValue={{ text: formatRest(options[index] ?? 0) }}
              accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
              onAccessibilityAction={(e) => select(Math.min(options.length - 1, Math.max(0, index + (e.nativeEvent.actionName === "increment" ? 1 : -1))))}
            >
              {options.map((s, i) => {
                const d = Math.abs(i - index);
                return (
                  <Pressable key={s} onPress={() => select(i)} accessibilityRole="button" accessibilityLabel={formatRest(s)} style={{ height: ITEM, alignItems: "center", justifyContent: "center" }}>
                    <T style={{ fontSize: d === 0 ? 24 : 22, fontWeight: d === 0 ? "500" : "400" }} color={d === 0 ? colors.text : colors.faint}>
                      {formatRest(s)}
                    </T>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <View style={{ paddingHorizontal: space.lg }}>
            <Button
              label={t("Done")}
              kind="primary"
              testID="rest-done"
              onPress={() => {
                onDone(options[index] ?? 0);
                onClose();
              }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function nearest(options: number[], v: number): number {
  return options.reduce((best, o) => (Math.abs(o - v) < Math.abs(best - v) ? o : best), options[0] ?? 0);
}
