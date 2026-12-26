import { EQUIPMENT, MUSCLES, searchExercises, type Equipment, type ExerciseDefinition, type Muscle } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useCallback, useDeferredValue, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";
import { useApp } from "../core/AppProvider";
import { useContentColumn, useWide } from "../core/device";
import { CreateExercise } from "../core/PickerProvider";
import { useGoBack } from "../core/useGoBack";
import { t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { defName } from "../lib/names";
import { Icon } from "../ui/graphics";
import { Button, Card, Chip, EmptyState, Header, Row, Screen, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";

/**
 * The whole library (hundreds of exercises), shown at once: the catalog is already in memory (AppProvider) and sorted,
 * filtering is synchronous, and the list is virtualized so only the rows on screen are drawn.
 */
export default function Exercises() {
  const router = useRouter();
  const goBack = useGoBack();
  const wide = useWide();
  const column = useContentColumn();
  const { exercises, bump } = useApp();
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState<Muscle | null>(null);
  const [equipment, setEquipment] = useState<Equipment | null>(null);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  // Typing stays responsive: the list follows the query a frame later when the phone is busy.
  const search = useDeferredValue(query);
  const list = useMemo(() => {
    // Ranked by relevance when searching; otherwise the catalog's alphabetical order (in the app language).
    if (search.trim()) return searchExercises(exercises, { query: search, muscles: muscle ? [muscle] : [], equipment: equipment ? [equipment] : [], includeArchived: showArchived });
    return exercises.filter((e) => (showArchived || !e.archived) && (!muscle || e.primaryMuscle === muscle) && (!equipment || e.equipment === equipment));
  }, [exercises, search, muscle, equipment, showArchived]);

  const open = useCallback((id: string) => router.push(`/exercise/${encodeURIComponent(id)}`), [router]);
  const renderItem = useCallback(
    ({ item: e }: { item: ExerciseDefinition }) => (
      <Card onPress={() => open(e.id)} accessibilityLabel={defName(e)}>
        <Row style={{ justifyContent: "space-between" }}>
          <View style={{ flex: 1 }}>
            <T v="h3">{defName(e)}</T>
            <T v="small" color={colors.muted}>{L.muscle(e.primaryMuscle)} · {L.equipment(e.equipment)}{e.isCustom ? ` · ${t("custom")}` : ""}{e.archived ? ` · ${t("archived")}` : ""}</T>
          </View>
          <Icon name="chevronRight" size={18} color={colors.faint} />
        </Row>
      </Card>
    ),
    [open],
  );

  // An element (not a component) so the search field keeps its focus while the list re-renders.
  const header = (
    <View style={{ gap: space.md }}>
      <Header
        title={t("Exercises")}
        subtitle={tn(list.length, "{n} shown", "{n} shown")}
        left={
          // Desktop: the side navigation already leads here and away, so no back button (same on Statistics).
          wide ? undefined : (
            <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel={t("Back")} hitSlop={10} style={{ padding: 6 }}>
              <View style={{ transform: [{ rotate: "90deg" }] }}>
                <Icon name="chevronDown" size={26} />
              </View>
            </Pressable>
          )
        }
        right={<Chip label={t("+ New")} onPress={() => setCreating(true)} />}
      />
      <TextField placeholder={t("Search exercises")} value={query} onChangeText={setQuery} autoCorrect={false} accessibilityLabel={t("Search exercises")} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {MUSCLES.filter((m) => !["other", "neck", "full_body"].includes(m)).map((m) => (
          <Chip key={m} label={L.muscle(m)} selected={muscle === m} onPress={() => setMuscle(muscle === m ? null : m)} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {EQUIPMENT.map((q) => (
          <Chip key={q} label={L.equipment(q)} selected={equipment === q} onPress={() => setEquipment(equipment === q ? null : q)} />
        ))}
        <Chip label={t("Archived")} selected={showArchived} onPress={() => setShowArchived(!showArchived)} />
      </ScrollView>
    </View>
  );

  return (
    <Screen scroll={false} padded={false} fullWidth>
      <FlatList
        data={list}
        keyExtractor={(e) => e.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={<EmptyState title={t("No exercises match")} body={t("Try fewer filters, or create your own exercise.")} action={<Button label={t("New exercise")} onPress={() => setCreating(true)} />} />}
        contentContainerStyle={[{ padding: space.lg, gap: space.md, paddingBottom: space.xxl }, column]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={15}
        maxToRenderPerBatch={20}
        windowSize={9}
      />
      <CreateExercise visible={creating} initialName={query} onClose={() => setCreating(false)} onCreated={(e) => { setCreating(false); bump(); open(e.id); }} />
    </Screen>
  );
}
