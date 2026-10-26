import { useRouter } from "expo-router";
import React, { useRef } from "react";
import { Animated, Pressable, View } from "react-native";
import { useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { t } from "../i18n";
import { Icon } from "./graphics";
import { T, TitleBar } from "./kit";
import { colors, radius } from "./theme";

/**
 * Avatar in the top-right corner of the tab screens; opens the profile. Shows the initial of the person's name (or of
 * the account e-mail) when there is one. Header actions that come later (notifications) sit to its left.
 */
export function ProfileButton() {
  const router = useRouter();
  const cloud = useCloud();
  const { profile } = useApp();
  const initial = Array.from(profile.displayName ?? cloud.email?.trim() ?? "")[0]?.toUpperCase();
  return (
    <Pressable
      onPress={() => router.push("/profile")}
      accessibilityRole="button"
      accessibilityLabel={t("Profile")}
      hitSlop={8}
      style={({ pressed }) => ({ width: 38, height: 38, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: initial ? colors.accent : colors.surface2, opacity: pressed ? 0.7 : 1 })}
    >
      {initial ? <T style={{ color: colors.accentInk, fontWeight: "700", fontSize: 17 }}>{initial}</T> : <Icon name="user" size={20} color={colors.muted} />}
    </Pressable>
  );
}

/** Large title of a tab screen with its own actions and the profile avatar on the right. */
export function TabTitle({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return (
    <TitleBar
      title={title}
      right={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {actions}
          <ProfileButton />
        </View>
      }
    />
  );
}

/** Round button floating over the bottom-right corner of the tabs; opens the coach chat. */
export function CoachFab() {
  const router = useRouter();
  const scale = useRef(new Animated.Value(1)).current;
  const to = (v: number) => Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 30, bounciness: 8 }).start();
  return (
    <Animated.View style={{ position: "absolute", right: 16, bottom: 16, transform: [{ scale }] }}>
      <Pressable
        onPress={() => router.push("/coach")}
        onPressIn={() => to(0.92)}
        onPressOut={() => to(1)}
        accessibilityRole="button"
        accessibilityLabel={t("Open coach")}
        style={{ width: 58, height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent, shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8 }}
      >
        <Icon name="spark" size={26} color={colors.accentInk} />
      </Pressable>
    </Animated.View>
  );
}
