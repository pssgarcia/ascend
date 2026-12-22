import type { Program, Routine, RoutineFolder } from "@ascend/domain";
import { formatClock } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useAction, useApp, useData } from "../core/AppProvider";
import { useSession } from "../core/SessionProvider";
import { canTrainHere } from "../core/device";
import type { Runtime } from "../core/runtime";
import { useStartWorkout } from "../core/useStartWorkout";
import { t, tn } from "../i18n";
import { exerciseName } from "../lib/names";
import { Icon } from "../ui/graphics";
import { ActionSheet, Button, Card, Chip, EmptyState, IconButton, Row, Screen, Sheet, Spinner, SurfaceButton, T, TextField } from "../ui/kit";
import { TabTitle } from "../ui/TopBar";
import { colors, radius, space } from "../ui/theme";
import { useRoutineLimit } from "../core/useRoutineLimit";
import { useCloud } from "../core/CloudProvider";
import { confirmDeleteRoutine } from "../core/deleteRoutine";
import { isPlanLimitMessage } from "@ascend/storage";

interface TrainData {
  routines: Routine[];
  /** Hidden from the list, but they still count toward the Free plan's limit (D108), so they can be deleted here. */
  archived: Routine[];
  folders: RoutineFolder[];
  programs: Program[];
}

/** Cached and prefetched at start-up (tabs layout), so the tab opens filled. */
export const TRAIN_DATA_KEY = "train";
export const loadTrainData = async (r: Runtime): Promise<TrainData> => {
  const [all, folders, programs] = await Promise.all([r.app.routines.list({ includeArchived: true }), r.app.routines.folders(), r.app.routines.programs()]);
  return { routines: all.filter((x) => !x.archived), archived: all.filter((x) => x.archived), folders, programs };
};

export default function Train() {
  const router = useRouter();
  const { rt, exercises } = useApp();
  const act = useAction();
  const { session, recovered, discard, elapsedSeconds } = useSession();
  const { begin, confirm, dialog } = useStartWorkout();
  const limit = useRoutineLimit();
  const newRoutine = async () => {
    if (await limit.ensureRoom()) router.push("/routine/new");
  };
  // A computer's browser plans routines and reviews history but does not start workouts (D77).
  const canTrain = canTrainHere();
  const [menuFor, setMenuFor] = useState<Routine | null>(null);
  const [folderSheet, setFolderSheet] = useState(false);
  const [programSheet, setProgramSheet] = useState(false);
  const [moveFor, setMoveFor] = useState<Routine | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const { data } = useData(loadTrainData, [], { cacheKey: TRAIN_DATA_KEY });

  const names = useMemo(() => new Map(exercises.map((e) => [e.id, exerciseName(e.id, e.name)])), [exercises]);
  const exName = (id: string) => names.get(id) ?? t("Exercise");

  // No button role on the card: it holds its own buttons (options, start), and on the web a button role renders
  // a <button>, which cannot contain other buttons.
  // Routines the cloud refused over the Free plan's limit (D108): kept and usable here, not in the account.
  const { lastReport } = useCloud();
  const overLimit = new Set(
    (lastReport?.skipped ?? []).filter((x) => x.key.startsWith("routine:") && x.message && isPlanLimitMessage(x.message)).map((x) => x.key.slice("routine:".length)),
  );
  const routineCard = (r: Routine) => (
    <Pressable
      key={r.id}
      onPress={() => router.push(`/routine-detail/${r.id}`)}
      accessibilityLabel={t("Routine {name}", { name: r.name })}
      style={({ pressed }) => ({ backgroundColor: pressed ? colors.surface : colors.card, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.lg, padding: space.lg, gap: space.md })}
    >
      <View style={{ gap: 4 }}>
        <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <T v="h2" numberOfLines={1} style={{ flex: 1, fontSize: 18, fontWeight: "700" }}>{r.name}</T>
          <IconButton icon={<Icon name="more" size={22} strokeWidth={3} />} label={t("Options for {name}", { name: r.name })} onPress={() => setMenuFor(r)} />
        </Row>
        <T color={colors.muted} numberOfLines={2}>
          {r.exercises.length === 0 ? t("No exercises") : r.exercises.map((e) => exName(e.exerciseId)).join(", ")}
        </T>
        {overLimit.has(r.id) ? <T v="small" color={colors.warn}>{t("Not synced: Free plan limit")}</T> : null}
      </View>
      {canTrain ? <Button label={t("Start routine")} kind="secondary" icon={<Icon name="play" size={16} color={colors.accent} strokeWidth={2.5} />} onPress={() => void begin({ kind: "routine", routineId: r.id })} /> : null}
    </Pressable>
  );

  const list = (items: Routine[]) => <View style={{ gap: space.md }}>{items.map(routineCard)}</View>;

  const groupHeader = (label: string, closed: boolean, onToggle: () => void, accessibilityLabel: string, right?: React.ReactNode) => (
    <Row style={{ justifyContent: "space-between" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ expanded: !closed }} onPress={onToggle} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flex: 1, minHeight: 40 }}>
        <Icon name={closed ? "caretRight" : "caretDown"} size={16} color={colors.muted} strokeWidth={2.5} />
        <T v="h3" color={colors.muted} style={{ fontWeight: "500" }}>{label}</T>
      </Pressable>
      {right}
    </Row>
  );

  const deleteRoutine = (r: Routine) => confirmDeleteRoutine(r, { rt, act, confirm });
  const rootRoutines = data?.routines.filter((r) => !r.folderId) ?? [];
  const hasRoutines = (data?.routines.length ?? 0) > 0;

  return (
    <Screen>
      <TabTitle title={canTrain ? t("Workout") : t("Routines")} />

      {recovered ? (
        <Card style={{ backgroundColor: colors.warnSoft }}>
          <T v="h3">{t("Unsaved workout could not be restored")}</T>
          <T v="small" color={colors.muted}>{t("The saved draft was unreadable and has been cleared. Your completed workouts are not affected.")}</T>
        </Card>
      ) : null}

      {session ? (
        <Card style={{ borderWidth: 1, borderColor: colors.accent }}>
          <T v="tiny" color={colors.accent}>{t("IN PROGRESS")}</T>
          <T v="h2">{session.title || session.routineRef?.nameAtTime || t("Workout")}</T>
          <T color={colors.muted}>{`${tn(session.exercises.length, "{n} exercise", "{n} exercises")} · ${formatClock(elapsedSeconds)}`}</T>
          <Row>
            <Button label={t("Resume")} kind="primary" style={{ flex: 1 }} onPress={() => router.push("/workout")} />
            <Button
              label={t("Discard")}
              kind="danger"
              onPress={async () => {
                if (await confirm({ title: t("Discard this workout?"), body: t("Nothing from it will be saved."), confirmLabel: t("Discard"), danger: true })) await discard();
              }}
            />
          </Row>
        </Card>
      ) : canTrain ? (
        <SurfaceButton label={t("Start empty workout")} icon={<Icon name="plus" size={24} />} onPress={() => begin({ kind: "empty" })} testID="start-empty" />
      ) : (
        <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md, backgroundColor: colors.accentSoft, borderColor: "transparent" }}>
          <Icon name="phone" size={24} color={colors.accent} />
          <T style={{ flex: 1 }} testID="train-on-phone">{t("Workouts are logged in the app on your phone. Here you can plan routines and review your history.")}</T>
        </Card>
      )}

      <Row style={{ justifyContent: canTrain ? "space-between" : "flex-end", marginTop: space.sm }}>
        {canTrain ? <T v="h2">{t("Routines")}</T> : null}
        <Row gap={space.xs}>
          <IconButton icon={<Icon name="download" size={24} />} label={t("Import training plan (PDF)")} onPress={() => router.push("/import-plan")} testID="import-plan" />
          <IconButton icon={<Icon name="folderPlus" size={26} />} label={t("New folder")} onPress={() => setFolderSheet(true)} />
        </Row>
      </Row>
      <Row gap={space.md}>
        <SurfaceButton label={t("New routine")} icon={<Icon name="clipboard" size={22} />} style={{ flex: 1 }} onPress={() => void newRoutine()} />
        <SurfaceButton label={t("Exercises")} icon={<Icon name="search" size={22} />} style={{ flex: 1 }} onPress={() => router.push("/exercises")} />
      </Row>

      {data ? null : <Spinner />}

      {!hasRoutines && data ? (
        <EmptyState title={t("No routines yet")} body={t("Create a routine to plan your exercises, sets and rest times, then start it in one tap.")} action={
            <View style={{ gap: space.sm, alignSelf: "stretch" }}>
              <Button label={t("Use a ready-made plan")} kind="primary" onPress={() => router.push("/starter-plans")} />
              <Button label={t("Create a routine")} onPress={() => void newRoutine()} />
              <Button label={t("Import from a PDF")} onPress={() => router.push("/import-plan")} />
            </View>
          }
        />
      ) : null}

      {rootRoutines.length > 0 ? (
        <View style={{ gap: space.sm }}>
          {groupHeader(t("My routines ({n})", { n: rootRoutines.length }), !!collapsed.root, () => setCollapsed((c) => ({ ...c, root: !c.root })), t("My routines ({n})", { n: rootRoutines.length }))}
          {collapsed.root ? null : list(rootRoutines)}
        </View>
      ) : null}

      {data?.folders.map((f) => {
        const inside = data.routines.filter((r) => r.folderId === f.id);
        const closed = !!collapsed[f.id];
        return (
          <View key={f.id} style={{ gap: space.sm }}>
            {groupHeader(
              `${f.name} (${inside.length})`,
              closed,
              () => setCollapsed((c) => ({ ...c, [f.id]: !c[f.id] })),
              t("Folder {name}", { name: f.name }),
              <IconButton
                icon={<Icon name="trash" size={18} color={colors.faint} />}
                label={t("Delete folder {name}", { name: f.name })}
                onPress={async () => {
                  if (await confirm({ title: t('Delete folder "{name}"?', { name: f.name }), body: t("Its routines move out of the folder; nothing else is deleted."), confirmLabel: t("Delete folder"), danger: true })) await act(() => rt.app.routines.deleteFolder(f.id));
                }}
              />,
            )}
            {closed ? null : inside.length === 0 ? <T v="small" color={colors.faint}>{t("Empty folder")}</T> : list(inside)}
          </View>
        );
      })}

      {data && data.programs.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <T v="h2" style={{ marginTop: space.sm }}>{t("Programs")}</T>
          {data.programs.map((p) => {
            const slot = p.slots[p.nextIndex % p.slots.length]!;
            const routine = data.routines.find((r) => r.id === slot.routineId);
            return (
              <Card key={p.id}>
                <Row style={{ justifyContent: "space-between" }}>
                  <T v="h3">{p.name}</T>
                  <Pressable
                    accessibilityLabel={t("Delete program {name}", { name: p.name })}
                    onPress={async () => {
                      if (await confirm({ title: t('Delete "{name}"?', { name: p.name }), body: t("Your routines and workouts are kept."), confirmLabel: t("Delete"), danger: true })) await act(() => rt.app.routines.deleteProgram(p.id));
                    }}
                    hitSlop={10}
                  >
                    <Icon name="trash" size={18} color={colors.faint} />
                  </Pressable>
                </Row>
                <T color={colors.muted}>{t("Next: {label}", { label: slot.label })}{routine ? ` · ${routine.name}` : ` ${t("(routine missing)")}`}</T>
                {canTrain ? (
                  <Button
                    label={t("Start {label}", { label: slot.label })}
                    small
                    disabled={!routine}
                    onPress={() => begin({ kind: "routine", routineId: slot.routineId, program: { programId: p.id, slotIndex: p.nextIndex % p.slots.length } })}
                  />
                ) : null}
              </Card>
            );
          })}
        </View>
      ) : null}

      {hasRoutines ? <Button label={t("Create a program from routines")} onPress={() => setProgramSheet(true)} /> : null}

      {data && data.archived.length > 0 ? (
        <View style={{ gap: space.sm }}>
          {groupHeader(t("Archived ({n})", { n: data.archived.length }), collapsed.archived !== false, () => setCollapsed((c) => ({ ...c, archived: c.archived === false })), t("Archived routines ({n})", { n: data.archived.length }))}
          {collapsed.archived !== false
            ? null
            : data.archived.map((r) => (
                <Row key={r.id} style={{ justifyContent: "space-between" }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("Routine {name}", { name: r.name })} onPress={() => router.push(`/routine-detail/${r.id}`)} style={{ flex: 1, minHeight: 40, justifyContent: "center" }}>
                    <T numberOfLines={1} color={colors.muted}>{r.name}</T>
                  </Pressable>
                  <IconButton icon={<Icon name="trash" size={18} color={colors.faint} />} label={t("Delete routine {name}", { name: r.name })} onPress={() => void deleteRoutine(r)} />
                </Row>
              ))}
        </View>
      ) : null}

      <ActionSheet
        visible={!!menuFor}
        onClose={() => setMenuFor(null)}
        title={menuFor?.name}
        actions={
          menuFor
            ? [
                { label: t("Duplicate routine"), icon: <Icon name="copy" size={24} />, onPress: async () => { if (await limit.ensureRoom()) void act(() => rt.app.routines.duplicate(menuFor.id)); } },
                { label: t("Edit routine"), icon: <Icon name="edit" size={24} />, onPress: () => router.push(`/routine/${menuFor.id}`) },
                { label: t("Move to folder"), icon: <Icon name="folder" size={24} />, onPress: () => setMoveFor(menuFor) },
                {
                  label: t("Archive routine"),
                  icon: <Icon name="x" size={24} color={colors.danger} />,
                  danger: true,
                  onPress: async () => {
                    const r = menuFor;
                    if (await confirm({ title: t('Archive "{name}"?', { name: r.name }), body: t("It disappears from the list. Past workouts are not affected."), confirmLabel: t("Archive"), danger: true })) await act(() => rt.app.routines.archive(r.id));
                  },
                },
                {
                  label: t("Delete routine"),
                  icon: <Icon name="trash" size={24} color={colors.danger} />,
                  danger: true,
                  onPress: () => void deleteRoutine(menuFor),
                },
              ]
            : []
        }
      />

      <Sheet visible={!!moveFor} onClose={() => setMoveFor(null)} title={t("Move to folder")}>
        <Button label={t("No folder")} onPress={async () => { const id = moveFor!.id; setMoveFor(null); await act(() => rt.app.routines.moveToFolder(id, undefined)); }} />
        {data?.folders.map((f) => (
          <Button key={f.id} label={f.name} onPress={async () => { const id = moveFor!.id; setMoveFor(null); await act(() => rt.app.routines.moveToFolder(id, f.id)); }} />
        ))}
        {data && data.folders.length === 0 ? <T color={colors.muted}>{t('Create a folder first with "+ Folder".')}</T> : null}
      </Sheet>

      <FolderSheet visible={folderSheet} onClose={() => setFolderSheet(false)} />
      <ProgramSheet visible={programSheet} onClose={() => setProgramSheet(false)} routines={data?.routines ?? []} />
      {dialog}
      {limit.dialog}
    </Screen>
  );
}

function FolderSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { rt } = useApp();
  const act = useAction();
  const [name, setName] = useState("");
  return (
    <Sheet visible={visible} onClose={onClose} title={t("New folder")} footer={<Button label={t("Create folder")} kind="primary" disabled={!name.trim()} onPress={async () => { if (await act(() => rt.app.routines.createFolder(name))) { setName(""); onClose(); } }} />}>
      <TextField label={t("Name")} value={name} onChangeText={setName} autoFocus placeholder={t("e.g. Push / Pull / Legs")} />
    </Sheet>
  );
}

function ProgramSheet({ visible, onClose, routines }: { visible: boolean; onClose: () => void; routines: Routine[] }) {
  const { rt } = useApp();
  const act = useAction();
  const [name, setName] = useState("");
  const [order, setOrder] = useState<string[]>([]);
  const toggle = (id: string) => setOrder((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t("New program")}
      tall
      footer={
        <Button
          label={t("Create program")}
          kind="primary"
          disabled={!name.trim() || order.length === 0}
          onPress={async () => {
            if (await act(() => rt.app.routines.createProgram({ name, routineIds: order }))) {
              setName("");
              setOrder([]);
              onClose();
            }
          }}
        />
      }
    >
      <T color={colors.muted}>{t("A program cycles through routines in order. Tap routines in the order you train them.")}</T>
      <TextField label={t("Name")} value={name} onChangeText={setName} placeholder={t("e.g. 3-day split")} />
      {routines.map((r) => {
        const pos = order.indexOf(r.id);
        return <Chip key={r.id} label={pos >= 0 ? `${pos + 1}. ${r.name}` : r.name} selected={pos >= 0} onPress={() => toggle(r.id)} />;
      })}
    </Sheet>
  );
}
