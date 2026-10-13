import { formatClock } from "@ascend/domain";
import { useRouter } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import React from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSession } from "../../src/core/SessionProvider";
import { loginPromptDismissed, useCloud } from "../../src/core/CloudProvider";
import { t } from "../../src/i18n";
import { Icon, type IconName } from "../../src/ui/graphics";
import { Row, T, useConfirm } from "../../src/ui/kit";
import { exerciseName } from "../../src/lib/names";
import { colors, radius, space } from "../../src/ui/theme";

const TABS: Array<{ name: string; href: string; label: () => string; icon: IconName }> = [
  { name: "index", href: "/", label: () => t("Home"), icon: "home" },
  { name: "train", href: "/train", label: () => t("Workout"), icon: "dumbbell" },
  { name: "coach", href: "/coach", label: () => t("Coach"), icon: "spark" },
  { name: "profile", href: "/profile", label: () => t("Profile"), icon: "user" },
];

const PILL_W = 56;
const PILL_H = 30;

/** Tab with a soft capsule behind the active icon; the capsule grows in from the centre when the tab is selected. */
const TabButton = React.forwardRef<View, { label: string; icon: IconName; isFocused?: boolean; onPress?: () => void }>(function TabButton({ label, icon, isFocused, onPress }, ref) {
  const progress = React.useRef(new Animated.Value(isFocused ? 1 : 0)).current;
  React.useEffect(() => {
    Animated.spring(progress, { toValue: isFocused ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: 6 }).start();
  }, [isFocused, progress]);
  const color = isFocused ? colors.accent : colors.muted;
  return (
    <Pressable ref={ref} onPress={onPress} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: !!isFocused }} style={{ flex: 1, alignItems: "center", paddingTop: 8, paddingBottom: 6, gap: 4, minHeight: 60 }}>
      <View style={{ width: PILL_W, height: PILL_H, alignItems: "center", justifyContent: "center" }}>
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: PILL_W,
            height: PILL_H,
            borderRadius: PILL_H / 2,
            backgroundColor: colors.tabPill,
            opacity: progress,
            transform: [{ scaleX: progress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }],
          }}
        />
        <Icon name={icon} color={color} size={23} strokeWidth={isFocused ? 2.2 : 1.8} />
      </View>
      <T v="tiny" color={color} style={{ fontWeight: isFocused ? "700" : "500", fontSize: 12, letterSpacing: 0 }}>{label}</T>
    </Pressable>
  );
});

/** Floating card above the tab bar while a workout is in progress: expand, status, discard. */
function ActiveWorkoutBar() {
  const router = useRouter();
  const { session, elapsedSeconds, restTimer, restRemaining, restExpired, discard } = useSession();
  const { confirm, dialog } = useConfirm();
  if (!session) return null;
  const current = session.exercises.find((e) => e.sets.some((x) => !x.completed)) ?? session.exercises[session.exercises.length - 1];
  const status = restTimer
    ? restExpired
      ? t("Rest over - tap to continue")
      : t("Rest {time}", { time: formatClock(restRemaining) })
    : current
      ? exerciseName(current.exercise.exerciseId, current.exercise.name)
      : t("Tap to resume");
  const round = { width: 48, height: 48, borderRadius: radius.pill, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: colors.surface };
  return (
    <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm, backgroundColor: "transparent" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, backgroundColor: colors.card, borderRadius: radius.lg + 8, padding: space.sm, borderWidth: 1, borderColor: colors.cardBorder, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
        <Pressable onPress={() => router.push("/workout")} accessibilityRole="button" accessibilityLabel={t("Open workout")} style={round}>
          <Icon name="chevronUp" size={24} />
        </Pressable>
        <Pressable onPress={() => router.push("/workout")} accessibilityRole="button" accessibilityLabel={t("Resume workout")} style={{ flex: 1 }}>
          <Row gap={8}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.success }} />
            <T v="h3" numberOfLines={1} style={{ flexShrink: 1 }}>{session.title || session.routineRef?.nameAtTime || t("Workout")}</T>
            <T v="h3" style={{ fontWeight: "400", fontVariant: ["tabular-nums"] }}>{formatClock(elapsedSeconds)}</T>
          </Row>
          <T v="small" color={restTimer && !restExpired ? colors.accent : colors.muted} numberOfLines={1} style={{ marginLeft: 18 }}>{status}</T>
        </Pressable>
        <Pressable
          onPress={async () => {
            if (await confirm({ title: t("Discard this workout?"), body: t("Nothing from it will be saved."), confirmLabel: t("Discard"), danger: true })) await discard();
          }}
          accessibilityRole="button"
          accessibilityLabel={t("Discard workout")}
          style={round}
        >
          <Icon name="trash" size={22} color={colors.danger} />
        </Pressable>
      </View>
      {dialog}
    </View>
  );
}

/** Opens the sign-in screen once per app start while signed out, until the user picks "Not now". */
function LoginPrompt() {
  const router = useRouter();
  const cloud = useCloud();
  const shown = React.useRef(false);
  React.useEffect(() => {
    if (shown.current || !cloud.configured || !cloud.ready || cloud.email || loginPromptDismissed()) return;
    shown.current = true;
    const id = setTimeout(() => router.push("/login"), 300);
    return () => clearTimeout(id);
  }, [cloud.configured, cloud.ready, cloud.email, router]);
  return null;
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs style={{ flex: 1, backgroundColor: colors.bg }}>
      <TabSlot style={{ flex: 1 }} />
      <LoginPrompt />
      <ActiveWorkoutBar />
      <TabList style={{ flexDirection: "row", backgroundColor: colors.tabBar, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingBottom: Math.max(insets.bottom, 4) }}>
        {TABS.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} href={tab.href as never} asChild>
            <TabButton label={tab.label()} icon={tab.icon} />
          </TabTrigger>
        ))}
      </TabList>
    </Tabs>
  );
}
