import { usePathname, useRouter, type Href } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { canTrainHere } from "../core/device";
import { t } from "../i18n";
import { BrandMark, Icon, type IconName } from "./graphics";
import { T } from "./kit";
import { colors, radius, space } from "./theme";

interface NavItem {
  href: string;
  label: () => string;
  icon: IconName;
  /** Path prefixes of the screens opened from this item, which keep it highlighted. */
  within?: string[];
}

const MAIN: NavItem[] = [
  { href: "/", label: () => t("Home"), icon: "home", within: ["/history/"] },
  // A computer only plans routines (D77), so the item is named after them there.
  { href: "/train", label: () => (canTrainHere() ? t("Workout") : t("Routines")), icon: "dumbbell", within: ["/routine", "/import-plan", "/starter-plans"] },
  { href: "/diet", label: () => t("Diet"), icon: "apple", within: ["/import-diet"] },
  { href: "/exercises", label: () => t("Exercises"), icon: "search", within: ["/exercise/"] },
  { href: "/statistics", label: () => t("Statistics"), icon: "chart" },
  { href: "/coach", label: () => t("Coach"), icon: "spark" },
];

const BOTTOM: NavItem[] = [
  { href: "/profile", label: () => t("Profile"), icon: "user" },
  { href: "/settings", label: () => t("Settings"), icon: "gear", within: ["/feedback", "/install-app"] },
];

const TAB_HREFS = new Set(["/", "/train", "/diet"]);

export const isActive = (item: Pick<NavItem, "href" | "within">, pathname: string): boolean =>
  pathname === item.href || !!item.within?.some((p) => pathname.startsWith(p));

/**
 * Side navigation of the desktop layout (D77), next to every screen. It replaces the bottom tab bar and the coach
 * button; each item starts from the tabs, so the stack never grows past one screen opened from here.
 */
export function SideNav() {
  const router = useRouter();
  const pathname = usePathname();
  const go = (href: string) => {
    if (pathname === href) return;
    if (router.canDismiss()) router.dismissAll();
    if (TAB_HREFS.has(href)) router.navigate(href as Href);
    else router.push(href as Href);
  };
  const item = (it: NavItem) => {
    const active = isActive(it, pathname);
    const color = active ? colors.accent : colors.muted;
    return (
      <Pressable
        key={it.href}
        onPress={() => go(it.href)}
        accessibilityRole="link"
        accessibilityLabel={it.label()}
        accessibilityState={{ selected: active }}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.md, minHeight: 44, borderRadius: radius.md, backgroundColor: active ? colors.tabPill : pressed ? colors.surface : "transparent" })}
      >
        <Icon name={it.icon} size={22} color={color} strokeWidth={active ? 2.2 : 1.8} />
        <T color={active ? colors.accent : colors.text} style={{ fontWeight: active ? "700" : "500" }}>{it.label()}</T>
      </Pressable>
    );
  };
  return (
    <View style={{ width: 232, backgroundColor: colors.tabBar, borderRightWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: space.md, paddingVertical: space.xl, gap: space.xs }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, marginBottom: space.lg }}>
        <BrandMark size={30} />
        <T v="title" style={{ fontSize: 26, letterSpacing: -0.5 }}>Ascend</T>
      </View>
      {MAIN.map(item)}
      <View style={{ flex: 1 }} />
      {BOTTOM.map(item)}
    </View>
  );
}
