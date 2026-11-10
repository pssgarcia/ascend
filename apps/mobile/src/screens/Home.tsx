import { workoutRecordCounts, type CompletedWorkout } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import { FlatList, Platform, Pressable, View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { canTrainHere, useContentColumn } from "../core/device";
import { dismissInstallHint, installHintDismissed, useInstallApp } from "../core/installApp";
import { t, tn } from "../i18n";
import { Icon } from "../ui/graphics";
import { Button, EmptyState, Screen, Spinner, T } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";
import { TabTitle } from "../ui/TopBar";
import { WorkoutPost } from "../ui/WorkoutPost";

/** Feed of finished workouts, newest first, laid out like a timeline (local only, no social features). */
export default function Home() {
  const router = useRouter();
  const { profile } = useApp();
  const cloud = useCloud();
  const { data, loading } = useData(async (rt) => {
    const list = await rt.app.history.list();
    return { list, records: workoutRecordCounts(list, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg }) };
  }, [], { cacheKey: "home" });

  const column = useContentColumn();
  const install = useInstallApp();
  const [hintDismissed, setHintDismissed] = useState(installHintDismissed);
  // Web only (the APK is already installed); it waits for the sign-in card to go so only one shows at a time.
  const showInstall = Platform.OS === "web" && !install.installed && !hintDismissed && !(cloud.configured && cloud.ready && !cloud.email);

  const open = useCallback((id: string) => router.push(`/history/${id}`), [router]);
  const renderItem = useCallback(
    ({ item, index }: { item: CompletedWorkout; index: number }) => <WorkoutPost workout={item} records={data?.records.get(item.id) ?? 0} profile={profile} separated={index > 0} onOpen={open} />,
    [data, profile, open],
  );

  const header = (
    <>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm }}>
        <TabTitle title={t("Home")} />
      </View>
      {cloud.configured && cloud.ready && !cloud.email ? (
        <Pressable onPress={() => router.push("/login")} accessibilityRole="button" style={({ pressed }) => ({ marginHorizontal: space.lg, marginBottom: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: pressed ? colors.surface2 : colors.accentSoft, flexDirection: "row", alignItems: "center", gap: space.md })}>
          <Icon name="user" size={22} color={colors.accent} />
          <View style={{ flex: 1 }}>
            <T style={{ fontWeight: "600" }}>{t("Save your workouts to the cloud")}</T>
            <T v="small" color={colors.muted}>{t("Sign in so nothing is lost if you change phones.")}</T>
          </View>
          <Icon name="chevronRight" size={18} color={colors.accent} />
        </Pressable>
      ) : null}
      {showInstall ? (
        <View style={{ marginHorizontal: space.lg, marginBottom: space.md, borderRadius: radius.lg, backgroundColor: colors.accentSoft, flexDirection: "row", alignItems: "center" }}>
          <Pressable onPress={() => router.push("/install-app")} accessibilityRole="button" testID="install-hint" style={({ pressed }) => ({ flex: 1, padding: space.md, borderRadius: radius.lg, opacity: pressed ? 0.7 : 1, flexDirection: "row", alignItems: "center", gap: space.md })}>
            <Icon name="addSquare" size={22} color={colors.accent} />
            <View style={{ flex: 1 }}>
              <T style={{ fontWeight: "600" }}>{t("Add Ascend to your home screen")}</T>
              <T v="small" color={colors.muted}>{t("Opens like an app and keeps your data safer. See how.")}</T>
            </View>
          </Pressable>
          <Pressable onPress={() => { dismissInstallHint(); setHintDismissed(true); }} accessibilityRole="button" accessibilityLabel={t("Dismiss")} hitSlop={8} testID="install-hint-dismiss" style={{ padding: space.md }}>
            <Icon name="x" size={18} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}
      {loading ? <Spinner /> : null}
      {data && data.list.length === 0 ? (
        <EmptyState
          title={t("No workouts yet")}
          body={t("Finished workouts appear here, with every set you logged.")}
          action={<Button label={canTrainHere() ? t("Start a workout") : t("Plan a routine")} kind="primary" onPress={() => router.push("/train")} />}
        />
      ) : null}
    </>
  );

  return (
    <Screen scroll={false} padded={false} fullWidth>
      <FlatList
        contentContainerStyle={column}
        data={data?.list ?? []}
        keyExtractor={(w) => w.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListFooterComponent={
          data && data.list.length > 0 ? (
            <View style={{ padding: space.lg, paddingBottom: space.xxl }}>
              <T v="small" color={colors.faint} style={{ textAlign: "center" }}>{tn(data.list.length, "{n} workout logged", "{n} workouts logged")}</T>
            </View>
          ) : null
        }
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={5}
        removeClippedSubviews
      />
    </Screen>
  );
}
