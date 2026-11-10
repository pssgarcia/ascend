import { useRouter } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import React from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { prefetchData, useApp } from "../../src/core/AppProvider";
import { loadRecentExerciseIds, RECENT_EXERCISES_KEY } from "../../src/core/PickerProvider";
import { dietTodayKey, loadDietToday } from "../../src/screens/Diet";
import { loadProfileData, PROFILE_DATA_KEY } from "../../src/screens/Profile";
import { loadTrainData, TRAIN_DATA_KEY } from "../../src/screens/Train";
import { useWide } from "../../src/core/device";
import { loginPromptDismissed, namePromptDismissed, useCloud } from "../../src/core/CloudProvider";
import { t } from "../../src/i18n";
import { ActiveWorkoutBar } from "../../src/ui/ActiveWorkoutBar";
import { Icon, type IconName } from "../../src/ui/graphics";
import { T } from "../../src/ui/kit";
import { CoachFab } from "../../src/ui/TopBar";
import { colors } from "../../src/ui/theme";

const TABS: Array<{ name: string; href: string; label: () => string; icon: IconName }> = [
  { name: "index", href: "/", label: () => t("Home"), icon: "home" },
  { name: "train", href: "/train", label: () => t("Workout"), icon: "dumbbell" },
  { name: "diet", href: "/diet", label: () => t("Diet"), icon: "apple" },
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

/**
 * Asks signed-in people without a name what to call them (D71), once, after the first sync of the session (a name
 * given on another phone arrives with it) and until they answer or pick "Not now".
 */
function NamePrompt() {
  const router = useRouter();
  const cloud = useCloud();
  const { profile } = useApp();
  const shown = React.useRef(false);
  const missing = !!cloud.email && cloud.status === "idle" && !!cloud.lastSyncAt && !profile.displayName && !cloud.accountName;
  React.useEffect(() => {
    if (shown.current || !missing || namePromptDismissed()) return;
    shown.current = true;
    const id = setTimeout(() => router.push("/your-name"), 600);
    return () => clearTimeout(id);
  }, [missing, router]);
  return null;
}

/**
 * Loads the other tabs' data (and the profile page and the picker's recent exercises) once the first screen is up, so
 * they open already filled instead of showing a spinner.
 */
function Prefetch() {
  const { rt, profile } = useApp();
  React.useEffect(() => {
    const id = setTimeout(() => {
      prefetchData(rt, TRAIN_DATA_KEY, loadTrainData);
      prefetchData(rt, dietTodayKey(profile.weekStartsOn), loadDietToday(profile.weekStartsOn));
      prefetchData(rt, PROFILE_DATA_KEY, loadProfileData(profile));
      prefetchData(rt, RECENT_EXERCISES_KEY, loadRecentExerciseIds);
    }, 300);
    return () => clearTimeout(id);
    // Once per runtime: the screens keep their data fresh themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt]);
  return null;
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  // Desktop layout (D77): the side navigation takes over the tab bar and the coach button. The list stays mounted
  // (hidden) because its triggers declare the tabs.
  const wide = useWide();
  return (
    <Tabs style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ flex: 1 }}>
        <TabSlot style={{ flex: 1 }} />
        {wide ? null : <CoachFab />}
      </View>
      <LoginPrompt />
      <NamePrompt />
      <Prefetch />
      <ActiveWorkoutBar />
      <TabList style={{ display: wide ? "none" : "flex", flexDirection: "row", backgroundColor: colors.tabBar, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingBottom: Math.max(insets.bottom, 4) }}>
        {TABS.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} href={tab.href as never} asChild>
            <TabButton label={tab.label()} icon={tab.icon} />
          </TabTrigger>
        ))}
      </TabList>
    </Tabs>
  );
}
