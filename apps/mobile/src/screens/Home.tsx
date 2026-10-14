import { workoutRecordCounts, type CompletedWorkout } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useCallback } from "react";
import { FlatList, Pressable, View } from "react-native";
import { useApp, useData } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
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
  });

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
      {loading ? <Spinner /> : null}
      {data && data.list.length === 0 ? (
        <EmptyState
          title={t("No workouts yet")}
          body={t("Finished workouts appear here, with every set you logged.")}
          action={<Button label={t("Start a workout")} kind="primary" onPress={() => router.push("/train")} />}
        />
      ) : null}
    </>
  );

  return (
    <Screen scroll={false} padded={false}>
      <FlatList
        data={data?.list ?? []}
        keyExtractor={(w) => w.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListFooterComponent={
          data && data.list.length > 0 ? (
            <View style={{ backgroundColor: colors.surface, padding: space.lg }}>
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
