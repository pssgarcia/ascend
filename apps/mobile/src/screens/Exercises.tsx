import { EQUIPMENT, MUSCLES, type Equipment, type ExerciseDefinition, type Muscle } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useApp } from "../core/AppProvider";
import { useWide } from "../core/device";
import { CreateExercise } from "../core/PickerProvider";
import { t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { byDisplayName, defName } from "../lib/names";
import { Icon } from "../ui/graphics";
import { Button, Card, Chip, EmptyState, Header, Row, Screen, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";

export default function Exercises() {
  const router = useRouter();
  const wide = useWide();
  const { rt, rev, bump } = useApp();
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState<Muscle | null>(null);
  const [equipment, setEquipment] = useState<Equipment | null>(null);
  const [list, setList] = useState<ExerciseDefinition[]>([]);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    let alive = true;
    rt.app.exercises
      .search({ query, muscles: muscle ? [muscle] : [], equipment: equipment ? [equipment] : [], includeArchived: showArchived })
      .then((r) => alive && setList(query.trim() ? r : byDisplayName(r)));
    return () => {
      alive = false;
    };
  }, [rt, rev, query, muscle, equipment, showArchived]);

  return (
    <Screen>
      <Header
        title={t("Exercises")}
        subtitle={tn(list.length, "{n} shown", "{n} shown")}
        left={
          // Desktop: the side navigation already leads here and away, so no back button (same on Statistics).
          wide ? undefined : (
            <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t("Back")} hitSlop={10} style={{ padding: 6 }}>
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
      {list.length === 0 ? <EmptyState title={t("No exercises match")} body={t("Try fewer filters, or create your own exercise.")} action={<Button label={t("New exercise")} onPress={() => setCreating(true)} />} /> : null}
      {list.map((e) => (
        <Card key={e.id} onPress={() => router.push(`/exercise/${encodeURIComponent(e.id)}`)} accessibilityLabel={defName(e)}>
          <Row style={{ justifyContent: "space-between" }}>
            <View style={{ flex: 1 }}>
              <T v="h3">{defName(e)}</T>
              <T v="small" color={colors.muted}>{L.muscle(e.primaryMuscle)} · {L.equipment(e.equipment)}{e.isCustom ? ` · ${t("custom")}` : ""}{e.archived ? ` · ${t("archived")}` : ""}</T>
            </View>
            <Icon name="chevronRight" size={18} color={colors.faint} />
          </Row>
        </Card>
      ))}
      <CreateExercise visible={creating} initialName={query} onClose={() => setCreating(false)} onCreated={(e) => { setCreating(false); bump(); router.push(`/exercise/${encodeURIComponent(e.id)}`); }} />
    </Screen>
  );
}
