import {
  CUSTOM_EXERCISE_KINDS,
  EQUIPMENT,
  MUSCLES,
  recentExerciseIds,
  suggestKind,
  type Equipment,
  type ExerciseDefinition,
  type ExerciseKind,
  type Muscle,
} from "@ascend/domain";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";
import { Button, Chip, Row, Sheet, T, TextField } from "../ui/kit";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { Icon } from "../ui/graphics";
import { colors, radius, space } from "../ui/theme";
import { t } from "../i18n";
import { L } from "../i18n/labels";
import { defName } from "../lib/names";
import { errorMessage, useApp } from "./AppProvider";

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

function PickerSheet({ options, onClose }: { options: PickOptions; onClose: (ids: string[] | null) => void }) {
  const { rt, bump, toast } = useApp();
  const [query, setQuery] = useState("");
  const [muscles, setMuscles] = useState<Muscle[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [results, setResults] = useState<ExerciseDefinition[]>([]);
  const [recent, setRecent] = useState<ExerciseDefinition[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [reload, setReload] = useState(0);
  const exclude = new Set(options.exclude ?? []);

  useEffect(() => {
    let alive = true;
    rt.app.exercises.search({ query, muscles, equipment }).then((r) => alive && setResults(r.filter((e) => !exclude.has(e.id))));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, query, muscles, equipment, reload]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const workouts = await rt.app.history.list({ limit: 10 });
      const ids = recentExerciseIds(workouts, 10, 12);
      const all = await rt.app.exercises.all();
      if (alive) setRecent(ids.map((id) => all.find((e) => e.id === id)).filter((e): e is ExerciseDefinition => !!e && !e.archived && !exclude.has(e.id)));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, reload]);

  const toggle = (id: string) => {
    if (!options.multi) return onClose([id]);
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  };
  const showRecent = !query && muscles.length === 0 && equipment.length === 0 && recent.length > 0;

  const renderRow = (e: ExerciseDefinition) => {
    const on = selected.includes(e.id);
    return (
      <Pressable
        key={e.id}
        accessibilityRole="button"
        accessibilityLabel={defName(e)}
        accessibilityState={{ selected: on }}
        onPress={() => toggle(e.id)}
        style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: 10, paddingHorizontal: space.sm, borderRadius: radius.md, backgroundColor: on ? colors.accentSoft : "transparent" }}
      >
        <ExerciseThumb exercise={{ exerciseId: e.id, name: defName(e), equipment: e.equipment, primaryMuscle: e.primaryMuscle, isCustom: e.isCustom }} size={48} />
        <View style={{ flex: 1 }}>
          <T style={{ fontWeight: "600" }}>{defName(e)}</T>
          <T v="small" color={colors.muted}>{L.muscle(e.primaryMuscle)} · {L.equipment(e.equipment)}{e.isCustom ? ` · ${t("custom")}` : ""}</T>
        </View>
        {on ? <Icon name="check" color={colors.accent} /> : null}
      </Pressable>
    );
  };

  return (
    <Sheet
      visible
      tall
      title={options.title ?? (options.multi ? t("Add exercises") : t("Choose an exercise"))}
      onClose={() => onClose(null)}
      footer={
        <Row>
          <Button label={t("New exercise")} onPress={() => setCreating(true)} style={{ flex: 1 }} />
          {options.multi ? <Button label={selected.length ? t("Add {n}", { n: selected.length }) : t("Add")} kind="primary" disabled={!selected.length} onPress={() => onClose(selected)} style={{ flex: 1 }} /> : null}
        </Row>
      }
    >
      <TextField placeholder={t("Search exercises")} value={query} onChangeText={setQuery} autoCorrect={false} accessibilityLabel={t("Search exercises")} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {(["chest", "back", "legs", "shoulders", "arms", "core"] as const).map((g) => {
          const groupMuscles = MUSCLES.filter((m) => ({ chest: ["chest"], back: ["lats", "upper_back", "lower_back", "traps"], legs: ["quadriceps", "hamstrings", "glutes", "calves", "abductors", "adductors"], shoulders: ["shoulders"], arms: ["biceps", "triceps", "forearms"], core: ["abdominals"] }[g] as string[]).includes(m));
          const on = groupMuscles.every((m) => muscles.includes(m));
          return <Chip key={g} label={L.group(g)} selected={on} onPress={() => setMuscles(on ? muscles.filter((m) => !groupMuscles.includes(m)) : [...new Set([...muscles, ...groupMuscles])])} />;
        })}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {EQUIPMENT.map((q) => (
          <Chip key={q} label={L.equipment(q)} selected={equipment.includes(q)} onPress={() => setEquipment(equipment.includes(q) ? equipment.filter((x) => x !== q) : [...equipment, q])} />
        ))}
      </ScrollView>
      {showRecent ? (
        <View style={{ gap: 2 }}>
          <T v="tiny" color={colors.muted}>{t("RECENT")}</T>
          {recent.map(renderRow)}
          <T v="tiny" color={colors.muted} style={{ marginTop: space.md }}>{t("ALL EXERCISES")}</T>
        </View>
      ) : null}
      {results.length === 0 ? <T color={colors.muted} style={{ textAlign: "center", padding: space.lg }}>{t("No exercises match. Try fewer filters or create a new one.")}</T> : null}
      <FlatList data={results} keyExtractor={(e) => e.id} renderItem={({ item }) => renderRow(item)} scrollEnabled={false} />
      <CreateExercise
        visible={creating}
        initialName={query}
        onClose={() => setCreating(false)}
        onCreated={(e) => {
          setCreating(false);
          bump();
          setReload((r) => r + 1);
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
