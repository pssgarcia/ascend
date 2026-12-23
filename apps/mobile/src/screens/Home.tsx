import { workoutRecordCounts, type CompletedWorkout } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import { FlatList, Platform, Pressable, View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useContentColumn } from "../core/device";
import { dismissInstallHint, installHintDismissed, useInstallApp } from "../core/installApp";
import { useProNotice } from "../core/proNotice";
import { useNewWeek } from "../core/weeklySummary";
import { fmtDate, t, tn } from "../i18n";
import { Icon, type IconName } from "../ui/graphics";
import { Screen, Spinner, T } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";
import { FirstSteps } from "../ui/FirstSteps";
import { TabTitle } from "../ui/TopBar";
import { WorkoutPost } from "../ui/WorkoutPost";

/** Dismissible hint above the feed. */
function HintCard({ icon, title, body, onPress, onDismiss, testID }: { icon: IconName; title: string; body: string; onPress: () => void; onDismiss: () => void; testID: string }) {
  return (
    <View style={{ marginHorizontal: space.lg, marginBottom: space.md, borderRadius: radius.lg, backgroundColor: colors.accentSoft, flexDirection: "row", alignItems: "center" }}>
      <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={({ pressed }) => ({ flex: 1, padding: space.md, borderRadius: radius.lg, opacity: pressed ? 0.7 : 1, flexDirection: "row", alignItems: "center", gap: space.md })}>
        <Icon name={icon} size={22} color={colors.accent} />
        <View style={{ flex: 1 }}>
          <T style={{ fontWeight: "600" }}>{title}</T>
          <T v="small" color={colors.muted}>{body}</T>
        </View>
      </Pressable>
      <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel={t("Dismiss")} hitSlop={8} testID={`${testID}-dismiss`} style={{ padding: space.md }}>
        <Icon name="x" size={18} color={colors.muted} />
      </Pressable>
    </View>
  );
}

/** Feed of finished workouts, newest first, laid out like a timeline (local only, no social features). */
export default function Home() {
  const router = useRouter();
  const { profile } = useApp();
  const { data, loading } = useData(async (rt) => {
    const list = await rt.app.history.list();
    return { list, records: workoutRecordCounts(list, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg }) };
  }, [], { cacheKey: "home" });

  const column = useContentColumn();
  const install = useInstallApp();
  const [hintDismissed, setHintDismissed] = useState(installHintDismissed);
  // Web only: the APK is already installed.
  const showInstall = Platform.OS === "web" && !install.installed && !hintDismissed;

  const { notice, dismiss: dismissNotice } = useProNotice();
  const { isNew: newWeek, markOpened } = useNewWeek(data?.list);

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
      {showInstall ? (
        <HintCard
          icon="addSquare"
          title={t("Add Ascend to your home screen")}
          body={t("Opens like an app and keeps your data safer. See how.")}
          onPress={() => router.push("/install-app")}
          onDismiss={() => {
            dismissInstallHint();
            setHintDismissed(true);
          }}
          testID="install-hint"
        />
      ) : null}
      {notice?.where === "home" ? (
        <HintCard
          icon="star"
          title={
            notice.kind === "annual-ending"
              ? t("Your Pro year ends on {date}", { date: fmtDate(notice.endsAt, { day: "numeric", month: "long" }) })
              : t("Your Pro trial ends on {date}", { date: fmtDate(notice.endsAt, { day: "numeric", month: "long" }) })
          }
          body={notice.kind === "annual-ending" ? t("It does not renew by itself. Buy the next year without losing a day.") : t("Your routines and history stay either way. See the plans.")}
          onPress={() => router.push("/pro")}
          onDismiss={dismissNotice}
          testID="pro-notice"
        />
      ) : null}
      {newWeek ? (
        <HintCard
          icon="spark"
          title={t("Your week is ready")}
          body={t("See how your last week of training went.")}
          onPress={() => router.push("/week")}
          onDismiss={markOpened}
          testID="week-card"
        />
      ) : null}
      {loading ? <Spinner /> : null}
      {data && data.list.length === 0 ? <FirstSteps /> : null}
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
