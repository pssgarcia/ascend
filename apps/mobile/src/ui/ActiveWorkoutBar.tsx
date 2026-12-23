import { formatClock } from "@ascend/domain";
import { usePathname, useRouter } from "expo-router";
import React from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useContentColumn } from "../core/device";
import { useSession } from "../core/SessionProvider";
import { t } from "../i18n";
import { exerciseName } from "../lib/names";
import { Icon } from "./graphics";
import { Row, T, useConfirm } from "./kit";
import { colors, radius, space } from "./theme";

/** Floating card above the tab bar while a workout is in progress: expand, status, discard. */
export function ActiveWorkoutBar() {
  const router = useRouter();
  const { session, elapsedSeconds, restTimer, restRemaining, restExpired, discard } = useSession();
  const { confirm, dialog } = useConfirm();
  const column = useContentColumn();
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
    <View style={[{ paddingHorizontal: space.md, paddingBottom: space.sm, backgroundColor: "transparent" }, column]}>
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

const TAB_PATHS = new Set(["/", "/train", "/diet"]);
const HIDDEN_PATHS = new Set(["/workout", "/login", "/coach", "/week"]);

/**
 * The same bar on stacked screens (a routine page, history, settings...), which sit outside the tab layout.
 * The tabs render their own bar above the tab bar; the full-screen modals show none.
 */
export function StackWorkoutBar() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  if (!session || TAB_PATHS.has(pathname) || HIDDEN_PATHS.has(pathname)) return null;
  return (
    <View style={{ backgroundColor: colors.bg, paddingTop: space.sm, paddingBottom: Math.max(insets.bottom, 4) }}>
      <ActiveWorkoutBar />
    </View>
  );
}
