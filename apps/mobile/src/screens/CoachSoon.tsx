import { useRouter } from "expo-router";
import React, { useEffect, useRef } from "react";
import { Animated, Easing, View } from "react-native";
import { useEntitlement } from "../core/EntitlementProvider";
import { useStartTrial } from "../core/useBilling";
import { useGoBack } from "../core/useGoBack";
import { t } from "../i18n";
import { Icon, type IconName } from "../ui/graphics";
import { Button, IconButton, Row, Screen, T, TitleBar } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

// Same promise as the landing's Coach section (docs/specs/landing.md L10): the method decides the load, not the AI (D95).
const FEATURES: Array<{ icon: IconName; title: string; body: string }> = [
  { icon: "chart", title: "Reads your real history", body: "Every workout you logged: weights, reps and records for each exercise." },
  { icon: "help", title: "Explains your next load", body: "Tells you, in plain words, why your next weight is that one." },
  { icon: "swap", title: "Suggests a swap when you need one", body: "If you ask, or something hurts, or your gym lacks the equipment, it can suggest swapping one exercise. You confirm it." },
  { icon: "check", title: "The method decides the load", body: "Weights, sets and reps come from Ascend's progression rules, the same ones you train with today. The AI explains them, it does not change them." },
];

/**
 * The Coach screen for accounts without the coach (#146). It names no plan, price or date, unless Pro exists for the
 * person (`offer`, D120): then it presents the coach and offers the trial (docs/specs/pro.md 1.6).
 */
export default function CoachSoon({ offer = false }: { offer?: boolean }) {
  const router = useRouter();
  const goBack = useGoBack();
  const { entitlement } = useEntitlement();
  const trial = useStartTrial();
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
      <TitleBar title={t("Coach")} right={<IconButton icon={<Icon name="x" size={26} />} label={t("Close")} onPress={goBack} />} />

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
          <T v="tiny" color={colors.accent} style={{ fontWeight: "800", letterSpacing: 1.2 }}>{offer ? "ASCEND PRO" : t("COMING SOON")}</T>
        </View>
        <T v="title" style={{ textAlign: "center", fontSize: 26 }}>{t("Your AI training coach")}</T>
        <T color={colors.muted} style={{ textAlign: "center", fontSize: 16, paddingHorizontal: space.md }}>
          {offer ? t("A coach that reads your history and explains your progress.") : t("A coach that reads your history and explains your progress is on the way.")}
        </T>
      </View>

      {offer ? (
        <View style={{ gap: space.sm, paddingBottom: space.sm }}>
          {entitlement?.plan === "free" && !entitlement.trialUsed ? (
            <>
              <Button label={t("Try Pro for 7 days")} kind="primary" disabled={trial.busy} onPress={() => void trial.start()} />
              <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Free, no card needed.")}</T>
            </>
          ) : null}
          <Button label={t("See Ascend Pro")} kind={entitlement?.trialUsed ? "primary" : "secondary"} onPress={() => router.push("/pro")} />
        </View>
      ) : null}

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

      {offer ? null : (
        <T v="small" color={colors.faint} style={{ textAlign: "center", paddingHorizontal: space.lg, paddingTop: space.md }}>
          {t("Meanwhile, keep logging your workouts: the coach will read every one of them.")}
        </T>
      )}
    </Screen>
  );
}
