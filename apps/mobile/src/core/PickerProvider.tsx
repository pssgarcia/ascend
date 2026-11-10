import {
  CUSTOM_EXERCISE_KINDS,
  EQUIPMENT,
  groupMuscles,
  MUSCLES,
  recentExerciseIds,
  searchExercises,
  suggestKind,
  type Equipment,
  type ExerciseDefinition,
  type ExerciseKind,
  type Muscle,
} from "@ascend/domain";
import React, { createContext, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";
import { Button, Chip, Row, Sheet, T, TextField } from "../ui/kit";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { Icon } from "../ui/graphics";
import { colors, radius, space } from "../ui/theme";
import { t } from "../i18n";
import { L } from "../i18n/labels";
import { defName } from "../lib/names";
import type { Runtime } from "./runtime";
import { errorMessage, useApp, useData } from "./AppProvider";

/** Exercises of the last workouts, for the picker's "Recent" group (cached, and prefetched at start-up). */
export const RECENT_EXERCISES_KEY = "picker-recent";
export const loadRecentExerciseIds = async (rt: Runtime): Promise<string[]> => recentExerciseIds(await rt.app.history.list({ limit: 10 }), 10, 12);

interface PickOptions {
  multi?: boolean;
  title?: string;
  /** Exercise ids to hide (already in the workout/routine). */
  exclude?: string[];
}

type PickFn = (opts?: PickOptions) => Promise<string[] | null>;
const Ctx = createContext<PickFn | null>(null);

export function usePicker(): PickFn {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePicker must be used inside PickerProvider");
  return v;
}

export function PickerProvider({ children }: { children: React.ReactNode }) {
  const [opts, setOpts] = useState<PickOptions | null>(null);
  const resolver = useRef<(v: string[] | null) => void>(undefined);
  const pick = useCallback<PickFn>((o = {}) => new Promise((resolve) => {
    resolver.current = resolve;
    setOpts(o);
  }), []);
  const close = (result: string[] | null) => {
    setOpts(null);
    resolver.current?.(result);
  };
  return (
    <Ctx.Provider value={pick}>
      {children}
      {opts ? <PickerSheet options={opts} onClose={close} /> : null}
    </Ctx.Provider>
  );
}

type PickerItem = { kind: "label"; key: string; label: string } | { kind: "exercise"; key: string; def: ExerciseDefinition };

/**
 * One row of the picker. Memoized: picking an exercise redraws that row only, not the whole list with its thumbnails.
 * In multi-select a circle on the right shows what is picked.
 */
const PickerRow = React.memo(function PickerRow({ def, on, multi, onToggle }: { def: ExerciseDefinition; on: boolean; multi: boolean; onToggle: (id: string) => void }) {
  const name = defName(def);
  const thumb = useMemo(() => ({ exerciseId: def.id, name, equipment: def.equipment, primaryMuscle: def.primaryMuscle, isCustom: def.isCustom }), [def, name]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: on }}
      onPress={() => onToggle(def.id)}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: 8, paddingHorizontal: space.sm, borderRadius: radius.md, backgroundColor: on ? colors.accentSoft : pressed ? colors.surface2 : "transparent" })}
    >
      <ExerciseThumb exercise={thumb} size={48} />
      <View style={{ flex: 1 }}>
        <T style={{ fontWeight: "600" }} numberOfLines={2}>{name}</T>
        <T v="small" color={colors.muted} numberOfLines={1}>{L.muscle(def.primaryMuscle)} · {L.equipment(def.equipment)}{def.isCustom ? ` · ${t("custom")}` : ""}</T>
      </View>
      {multi ? (
        <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
          {on ? <Icon name="check" size={16} color={colors.bg} strokeWidth={3} /> : null}
        </View>
      ) : null}
    </Pressable>
  );
});

function PickerSheet({ options, onClose }: { options: PickOptions; onClose: (ids: string[] | null) => void }) {
  const { exercises, bump, toast } = useApp();
  const [query, setQuery] = useState("");
  const [muscles, setMuscles] = useState<Muscle[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const excludeKey = (options.exclude ?? []).join("|");
  const multi = !!options.multi;

  // The catalog is already in memory and sorted (AppProvider): the sheet opens filled, and filtering is synchronous.
  const search = useDeferredValue(query);
  const results = useMemo(() => {
    const exclude = new Set(options.exclude ?? []);
    const found = search.trim()
      ? searchExercises(exercises, { query: search, muscles, equipment })
      : exercises.filter((e) => !e.archived && (!muscles.length || muscles.includes(e.primaryMuscle)) && (!equipment.length || equipment.includes(e.equipment)));
    return found.filter((e) => !exclude.has(e.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercises, search, muscles, equipment, excludeKey]);

  const { data: recentIds } = useData(loadRecentExerciseIds, [], { cacheKey: RECENT_EXERCISES_KEY });
  const recent = useMemo(() => {
    const exclude = new Set(options.exclude ?? []);
    const byId = new Map(exercises.map((e) => [e.id, e]));
    return (recentIds ?? []).map((id) => byId.get(id)).filter((e): e is ExerciseDefinition => !!e && !e.archived && !exclude.has(e.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercises, recentIds, excludeKey]);
  const showRecent = !search.trim() && muscles.length === 0 && equipment.length === 0 && recent.length > 0;

  // Recent and all exercises in one virtualized list: only the rows on screen are drawn.
  const items = useMemo<PickerItem[]>(() => {
    const all = results.map((def): PickerItem => ({ kind: "exercise", key: def.id, def }));
    if (!showRecent) return all;
    return [
      { kind: "label", key: "label:recent", label: t("RECENT") },
      ...recent.map((def): PickerItem => ({ kind: "exercise", key: `recent:${def.id}`, def })),
      { kind: "label", key: "label:all", label: t("ALL EXERCISES") },
      ...all,
    ];
  }, [results, recent, showRecent]);

  // Stable across renders, so the memoized rows do not redraw when something else changes.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const toggle = useCallback(
    (id: string) => {
      if (!multi) return closeRef.current([id]);
      setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    },
    [multi],
  );
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const renderItem = useCallback(
    ({ item }: { item: PickerItem }) =>
      item.kind === "label" ? (
        <T v="tiny" color={colors.muted} style={{ paddingTop: space.md, paddingBottom: space.xs, paddingHorizontal: space.sm }}>{item.label}</T>
      ) : (
        <PickerRow def={item.def} on={selectedSet.has(item.def.id)} multi={multi} onToggle={toggle} />
      ),
    [selectedSet, multi, toggle],
  );

  return (
    <Sheet
      visible
      tall
      scroll={false}
      title={options.title ?? (multi ? t("Add exercises") : t("Choose an exercise"))}
      onClose={() => onClose(null)}
      footer={
        <Row>
          <Button label={t("New exercise")} onPress={() => setCreating(true)} style={{ flex: 1 }} />
          {multi ? <Button label={selected.length ? t("Add {n}", { n: selected.length }) : t("Add")} kind="primary" disabled={!selected.length} onPress={() => onClose(selected)} style={{ flex: 1 }} /> : null}
        </Row>
      }
    >
      {/* Search and filters stay on top while the list scrolls under them. */}
      <TextField placeholder={t("Search exercises")} value={query} onChangeText={setQuery} autoCorrect={false} accessibilityLabel={t("Search exercises")} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm }} style={{ flexGrow: 0 }}>
        {(["chest", "back", "legs", "shoulders", "arms", "core"] as const).map((g) => {
          const members = groupMuscles(g);
          const on = members.every((m) => muscles.includes(m));
          return <Chip key={g} label={L.group(g)} selected={on} onPress={() => setMuscles(on ? muscles.filter((m) => !members.includes(m)) : [...new Set([...muscles, ...members])])} />;
        })}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm }} style={{ flexGrow: 0 }}>
        {EQUIPMENT.map((q) => (
          <Chip key={q} label={L.equipment(q)} selected={equipment.includes(q)} onPress={() => setEquipment(equipment.includes(q) ? equipment.filter((x) => x !== q) : [...equipment, q])} />
        ))}
      </ScrollView>
      <FlatList
        style={{ flex: 1, marginHorizontal: -space.sm }}
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        extraData={selectedSet}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        ListEmptyComponent={<T color={colors.muted} style={{ textAlign: "center", padding: space.lg }}>{t("No exercises match. Try fewer filters or create a new one.")}</T>}
      />
      <CreateExercise
        visible={creating}
        initialName={query}
        onClose={() => setCreating(false)}
        onCreated={(e) => {
          setCreating(false);
          bump();
          toast(t("Created {name}", { name: e.name }));
          toggle(e.id);
        }}
      />
    </Sheet>
  );
}

export function CreateExercise({ visible, initialName, onClose, onCreated }: { visible: boolean; initialName: string; onClose: () => void; onCreated: (e: ExerciseDefinition) => void }) {
  const { rt } = useApp();
  const [name, setName] = useState(initialName);
  const [equipment, setEquipment] = useState<Equipment>("barbell");
  const [muscle, setMuscle] = useState<Muscle>("chest");
  const [kind, setKind] = useState<ExerciseKind>("weight_reps");
  const [kindTouched, setKindTouched] = useState(false);
  const [error, setError] = useState<string | undefined>();
  useEffect(() => setName(initialName), [initialName, visible]);
  useEffect(() => {
    if (!kindTouched) setKind(suggestKind(equipment, muscle));
  }, [equipment, muscle, kindTouched]);

  const save = async () => {
    try {
      onCreated(await rt.app.exercises.createCustom({ name, kind, equipment, primaryMuscle: muscle }));
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("New exercise")} tall footer={<Button label={t("Create exercise")} kind="primary" onPress={save} />}>
      <TextField label={t("Name")} value={name} onChangeText={setName} error={error} autoFocus />
      <T v="tiny" color={colors.muted}>{t("EQUIPMENT")}</T>
      <Row style={{ flexWrap: "wrap" }}>
        {EQUIPMENT.map((q) => (
          <Chip key={q} label={L.equipment(q)} selected={equipment === q} onPress={() => setEquipment(q)} />
        ))}
      </Row>
      <T v="tiny" color={colors.muted}>{t("PRIMARY MUSCLE")}</T>
      <Row style={{ flexWrap: "wrap" }}>
        {MUSCLES.map((m) => (
          <Chip key={m} label={L.muscle(m)} selected={muscle === m} onPress={() => setMuscle(m)} />
        ))}
      </Row>
      <T v="tiny" color={colors.muted}>{t("HOW IT IS LOGGED")}</T>
      <Row style={{ flexWrap: "wrap" }}>
        {CUSTOM_EXERCISE_KINDS.map((k) => (
          <Chip key={k} label={L.kind(k)} selected={kind === k} onPress={() => { setKind(k); setKindTouched(true); }} />
        ))}
      </Row>
    </Sheet>
  );
}
