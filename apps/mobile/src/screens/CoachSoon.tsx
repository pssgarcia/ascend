import { useRouter } from "expo-router";
import React, { useEffect, useRef } from "react";
import { Animated, Easing, View } from "react-native";
import { t } from "../i18n";
import { Icon, type IconName } from "../ui/graphics";
import { IconButton, Row, Screen, T, TitleBar } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

const FEATURES: Array<{ icon: IconName; title: string; body: string }> = [
  { icon: "chart", title: "Reads your training", body: "Volume, weights and records for every exercise, week by week." },
  { icon: "arrowUp", title: "Suggests your next weight", body: "Adds load when you reach the top of your rep range, and spots plateaus." },
  { icon: "check", title: "You decide", body: "Nothing changes without your OK, and your logged workouts are never edited." },
];

/** Placeholder for the AI coach tab while the coach server is not available in the installed app. */
export default function CoachSoon() {
  const router = useRouter();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Screen>
      <TitleBar title={t("Coach")} right={<IconButton icon={<Icon name="x" size={26} />} label={t("Close")} onPress={() => router.back()} />} />

      <View style={{ alignItems: "center", gap: space.md, paddingTop: space.xl, paddingBottom: space.md }}>
        <View style={{ width: 120, height: 120, alignItems: "center", justifyContent: "center" }}>
          <Animated.View
            style={{
              position: "absolute",
              width: 120,
              height: 120,
              borderRadius: 60,
              backgroundColor: colors.accentSoft,
              opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }),
              transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) }],
            }}
          />
          <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" }}>
            <Icon name="spark" size={42} color={colors.accentInk} strokeWidth={1.8} />
          </View>
        </View>
        <View style={{ backgroundColor: colors.accentSoft, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 4 }}>
          <T v="tiny" color={colors.accent} style={{ fontWeight: "800", letterSpacing: 1.2 }}>{t("COMING SOON")}</T>
        </View>
        <T v="title" style={{ textAlign: "center", fontSize: 26 }}>{t("Your AI training coach")}</T>
        <T color={colors.muted} style={{ textAlign: "center", fontSize: 16, paddingHorizontal: space.md }}>
          {t("A coach that understands your history and helps you progress safely is on the way.")}
        </T>
      </View>

      <View style={{ gap: space.sm }}>
        {FEATURES.map((f) => (
          <Row key={f.title} gap={space.md} style={{ backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.lg, padding: space.lg, alignItems: "flex-start" }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }}>
              <Icon name={f.icon} size={20} color={colors.accent} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T style={{ fontWeight: "600", fontSize: 16 }}>{t(f.title)}</T>
              <T v="small" color={colors.muted}>{t(f.body)}</T>
            </View>
          </Row>
        ))}
      </View>

      <T v="small" color={colors.faint} style={{ textAlign: "center", paddingHorizontal: space.lg, paddingTop: space.md }}>
        {t("Meanwhile, keep logging your workouts: the more history, the better the suggestions.")}
      </T>
    </Screen>
  );
}
