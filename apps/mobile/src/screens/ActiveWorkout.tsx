import {
  activeDurationSeconds,
  clusterBlocksOf,
  CLUSTER_REST_SECONDS,
  formatClock,
  LONG_WORKOUT_CONFIRM_SECONDS,
  SET_TYPES,
  suggestedForgottenDurationSeconds,
  setLabels,
  workoutVolume,
  type ActiveSession,
  type CompletedSet,
  type ExerciseKind,
  type SessionExercise,
  type SessionSet,
  type SetValues,
} from "@ascend/domain";
import type { FinishReport } from "@ascend/app";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { errorMessage, useApp } from "../core/AppProvider";
import { usePicker } from "../core/PickerProvider";
import { useSession } from "../core/SessionProvider";
import { fmtNum, t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { exerciseName } from "../lib/names";
import { FIELDS_BY_KIND, FIELD_TO_VALUE_KEY, fieldLabel, formatDuration, formatWeightUnit, formatRest, fromFieldText, setSummary, toFieldText, type FieldKey } from "../lib/format";
import { Icon, ProgressBar } from "../ui/graphics";
import { RestPicker } from "../ui/RestPicker";
import { ActionSheet, Button, CellInput, KeyboardScrollView, Card, IconButton, Row, Screen, Sheet, T, TextField, commitActiveCell, setTypeColor, useConfirm, type SheetAction } from "../ui/kit";
import { colors, radius, space, typeface } from "../ui/theme";
import { ExerciseThumb } from "../ui/ExerciseThumb";
import { RirInfo } from "../ui/RirInfo";
import { WorkoutTimeSheet } from "../ui/WorkoutTimeSheet";


export default function ActiveWorkout() {
  const router = useRouter();
  const { profile, toast } = useApp();
  const pick = usePicker();
  const { session, ready, elapsedSeconds, restTimer, restRemaining, restExpired, run, discard, finish, addRest, subtractRest, skipRest, togglePause, paused, forgottenDue, forgottenNextSeconds, snoozeForgotten } = useSession();
  const { confirm, dialog } = useConfirm();
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [typeFor, setTypeFor] = useState<{ i: number; j: number } | null>(null);
  const [restFor, setRestFor] = useState<number | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [durationOpen, setDurationOpen] = useState(false);
  const [report, setReport] = useState<FinishReport | null>(null);
  const [busy, setBusy] = useState(false);
  // Hides the "forgot to finish?" sheet while a follow-up confirmation is open.
  const [forgottenHeld, setForgottenHeld] = useState(false);
  // "Edit and finish" (#109): the time sheet that finishes the workout once the duration or start is right.
  const [finishEdit, setFinishEdit] = useState(false);
  const [longAsk, setLongAsk] = useState<{ seconds: number; answer: (choice: LongChoice) => void }>();

  useEffect(() => {
    if (ready && !session && !report) router.replace("/");
  }, [ready, session, report, router]);

  if (report) return <Summary report={report} onDone={() => router.replace("/")} onView={() => router.replace(`/history/${report.workout.id}`)} />;
  if (!session) return <Screen><View /></Screen>;

  const addExercises = async () => {
    const ids = await pick({ multi: true, exclude: [] });
    if (!ids) return;
    for (const id of ids) await run((svc) => svc.addExercise(id));
  };

  /**
   * Runs the finish flow. `shortenTo` (the "forgot to finish" suggestion) is only written to the workout once every
   * confirmation passed, and is put back if saving fails, so cancelling leaves the workout exactly as it was.
   * `durationChecked`: the person just set the duration, so a long one is not questioned again.
   * Resolves to whether the workout was saved.
   */
  const doFinish = async (shortenTo?: number, durationChecked = false): Promise<boolean> => {
    if (busy) return false;
    const elapsed = shortenTo ?? elapsedSeconds;
    const completedSets = session.exercises.reduce((n, e) => n + e.sets.filter((s) => s.completed).length, 0);
    const totalSets = session.exercises.reduce((n, e) => n + e.sets.length, 0);
    if (completedSets === 0) {
      toast(t("Complete at least one set before finishing."), "error");
      return false;
    }
    const open = totalSets - completedSets;
    if (open > 0) {
      const ok = await confirm({ title: t("Finish workout?"), body: tn(open, "{n} set is not completed and will not be saved.", "{n} sets are not completed and will not be saved."), confirmLabel: t("Finish and save") });
      if (!ok) return false;
    }
    if (elapsed < 180) {
      if (!(await confirm({ title: t("That was quick"), body: t("This workout is shorter than 3 minutes. Save it anyway?"), confirmLabel: t("Save") }))) return false;
    } else if (elapsed > LONG_WORKOUT_CONFIRM_SECONDS && !durationChecked) {
      const choice = await new Promise<LongChoice>((answer) => setLongAsk({ seconds: elapsed, answer }));
      setLongAsk(undefined);
      if (choice === "adjust") setFinishEdit(true);
      if (choice !== "save") return false;
    }
    setBusy(true);
    const previous = shortenTo !== undefined ? activeDurationSeconds(session, Date.now()) : undefined;
    let saved = false;
    try {
      if (shortenTo !== undefined) await run((svc) => svc.duration(shortenTo));
      // Any duration above 5 hours was confirmed or set by the person above.
      const rep = await finish({ acknowledgeLongWorkout: true });
      saved = true;
      setReport(rep);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      // Not saved (cancelled at the last confirmation or failed): undo the shortened duration.
      if (!saved && previous !== undefined) await run((svc) => svc.duration(previous));
      setBusy(false);
    }
    return saved;
  };

  const hoursPrompted = Math.floor((forgottenNextSeconds ?? 0) / 3600);
  const forgottenFinish = async () => {
    // The workout was over after the last completed set: finish with the duration shortened to that point (plus two
    // minutes). Nothing is changed or snoozed until the user confirms; cancelling brings the prompt back.
    setForgottenHeld(true);
    const suggested = suggestedForgottenDurationSeconds(session, Date.now());
    const saved = await doFinish(suggested ?? undefined);
    if (!saved) setForgottenHeld(false);
  };
  const forgottenEdit = () => {
    setForgottenHeld(true);
    setFinishEdit(true);
  };
  const closeFinishEdit = () => {
    setFinishEdit(false);
    setForgottenHeld(false);
  };
  const finishEdited = async () => {
    setFinishEdit(false);
    const saved = await doFinish(undefined, true);
    if (!saved) setForgottenHeld(false);
  };
  const forgottenDiscard = async () => {
    setForgottenHeld(true);
    const ok = await confirm({ title: t("Discard this workout?"), body: t("Nothing from it will be saved."), confirmLabel: t("Discard"), danger: true });
    if (ok) {
      await discard();
      router.replace("/");
    } else setForgottenHeld(false);
  };

  const menuEx = menuFor !== null ? session.exercises[menuFor] : undefined;
  const menuActions = (): SheetAction[] => {
    if (menuFor === null || !menuEx) return [];
    const i = menuFor;
    const n = session.exercises.length;
    const out: SheetAction[] = [
      { label: t("Replace exercise"), icon: <Icon name="copy" size={22} />, onPress: async () => { const ids = await pick({ title: t("Replace with") }); if (ids?.[0]) await run((svc) => svc.replaceExercise(i, ids[0]!)); } },
      { label: t("Rest timer"), icon: <Icon name="timer" size={22} />, onPress: () => setRestFor(i) },
    ];
    if (i > 0) out.push({ label: t("Move up"), icon: <Icon name="arrowUp" size={22} />, onPress: () => void run((svc) => svc.reorder(swapOrder(n, i, i - 1))) });
    if (i < n - 1) out.push({ label: t("Move down"), icon: <Icon name="arrowDown" size={22} />, onPress: () => void run((svc) => svc.reorder(swapOrder(n, i, i + 1))) });
    if (i < n - 1) out.push({ label: t("Superset with next exercise"), icon: <Icon name="link" size={22} />, onPress: () => void run((svc) => svc.superset(i, i + 1)) });
    if (menuEx.supersetGroup !== undefined) out.push({ label: t("Remove from superset"), icon: <Icon name="link" size={22} />, onPress: () => void run((svc) => svc.leaveSuperset(i)) });
    out.push({ label: t("Remove exercise"), icon: <Icon name="x" size={22} color={colors.danger} />, danger: true, onPress: async () => { if (await confirm({ title: t("Remove exercise?"), body: t("Its sets in this workout are deleted."), confirmLabel: t("Remove"), danger: true })) await run((svc) => svc.removeExercise(i)); } });
    return out;
  };
  let liveKg = 0;
  let liveSets = 0;
  let totalSets = 0;
  for (const e of session.exercises) {
    for (const s of e.sets) {
      totalSets += 1;
      if (!s.completed) continue;
      liveSets += 1;
      if (s.type !== "warmup" && s.values.weightKg && s.values.reps) liveKg += s.values.weightKg * s.values.reps;
    }
  }
  const liveVolume = Math.round(profile.weightUnit === "kg" ? liveKg : liveKg * 2.20462);

  return (
    <Screen
      padded={false}
      scroll={false}
      footer={
        restTimer ? (
          // The bar keeps the same surface when the rest is over (a solid accent background hid the accent-coloured buttons).
          // The line on top shrinks with the time left and turns solid when the rest is over.
          <View style={{ backgroundColor: colors.card }}>
            <View style={{ height: 4, backgroundColor: restExpired ? colors.success : colors.surface2 }} testID="rest-progress">
              <View style={{ height: 4, width: `${Math.round(Math.min(1, restRemaining / Math.max(1, (restTimer.endAt - restTimer.startedAt) / 1000)) * 100)}%`, borderTopRightRadius: 2, borderBottomRightRadius: 2, backgroundColor: colors.rest }} />
            </View>
            <Row style={{ justifyContent: "space-between", padding: space.md }}>
              <Pressable accessibilityRole="button" accessibilityLabel={t("Subtract 15 seconds")} onPress={subtractRest} style={{ padding: space.sm }}>
                <T v="h3">-15</T>
              </Pressable>
              <View style={{ alignItems: "center" }}>
                <T v="tiny" color={restExpired ? colors.success : colors.muted}>{restExpired ? t("REST OVER") : t("REST")}</T>
                <T v="title" color={restExpired ? colors.success : colors.rest} testID="rest-remaining">{formatClock(restRemaining)}</T>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t("Add 15 seconds")} onPress={addRest} style={{ padding: space.sm }}>
                <T v="h3">+15</T>
              </Pressable>
              <Button label={restExpired ? t("Dismiss") : t("Skip")} kind={restExpired ? "primary" : "secondary"} small onPress={skipRest} />
            </Row>
          </View>
        ) : null
      }
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 60, paddingHorizontal: space.md, backgroundColor: colors.header, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
        <IconButton icon={<Icon name="chevronDown" size={28} />} label={t("Back to app")} onPress={() => router.back()} />
        <T v="h3" style={{ flex: 1, fontSize: 19, fontWeight: "500" }} numberOfLines={1}>{paused ? t("Paused") : t("Log workout")}</T>
        <IconButton icon={<Icon name={paused ? "play" : "pause"} size={24} color={paused ? colors.warn : colors.text} />} label={paused ? t("Resume timer") : t("Pause timer")} onPress={togglePause} />
        <Button label={busy ? t("Saving…") : t("Finish")} kind="primary" onPress={() => void doFinish()} disabled={busy} testID="finish" style={{ minHeight: 40 }} />
      </View>

      <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
        <Row gap={0}>
          <LiveStat label={t("Duration")} value={formatClock(elapsedSeconds)} color={paused ? colors.warn : colors.accent} testID="elapsed" onPress={() => setDurationOpen(true)} accessibilityLabel={t("Change workout duration")} />
          <LiveStat label={t("Volume")} value={`${fmtNum(liveVolume)} ${profile.weightUnit}`} />
          <LiveStat label={t("Sets")} value={String(liveSets)} />
        </Row>
        {totalSets > 0 ? (
          <Row gap={10}>
            <View style={{ flex: 1 }}>
              <ProgressBar value={liveSets / totalSets} />
            </View>
            <T v="small" color={colors.muted} style={{ fontWeight: "700" }}>{tn(totalSets, "{done} of {n} set", "{done} of {n} sets", { done: liveSets })}</T>
          </Row>
        ) : null}
      </View>

      {/* Only the exercises scroll: the header (Finish) and the live stats (duration) stay on screen. */}
      <KeyboardScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxl }}>
      {session.exercises.length === 0 ? (
        <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xxl, paddingBottom: space.lg }}>
          <Icon name="dumbbell" size={64} color={colors.faint} strokeWidth={1.5} />
          <T v="h2" style={{ marginTop: space.md }}>{t("Get started")}</T>
          <T color={colors.muted} style={{ textAlign: "center", fontSize: 17 }}>{t("Add an exercise to start your workout")}</T>
        </View>
      ) : (
        <>
          <TextField key={session.id} defaultValue={session.title} placeholder={t("Workout name")} onEndEditing={(e) => run((svc) => svc.title(e.nativeEvent.text))} accessibilityLabel={t("Workout name")} style={{ fontSize: 20, fontWeight: "700" }} />
          <Pressable onPress={() => setNotesOpen((o) => !o)} accessibilityRole="button">
            <T v="small" color={colors.muted}>{notesOpen ? t("Hide notes") : session.notes ? t("Notes: {text}", { text: session.notes.slice(0, 60) }) : t("+ Add notes")}</T>
          </Pressable>
          {notesOpen ? <TextField key={`notes-${session.id}`} defaultValue={session.notes} placeholder={t("How did it feel?")} multiline autoFocus onEndEditing={(e) => run((svc) => svc.notes(e.nativeEvent.text))} accessibilityLabel={t("Workout notes")} /> : null}
        </>
      )}

      {session.exercises.map((ex, i) => (
        <ExerciseCard key={ex.id} session={session} ex={ex} index={i} onMenu={() => setMenuFor(i)} onSetType={(j) => setTypeFor({ i, j })} onRest={() => setRestFor(i)} />
      ))}

      <Button label={t("+ Add exercise")} kind="primary" onPress={addExercises} testID="add-exercise" style={{ marginTop: space.sm }} />
      <Row gap={space.md}>
        <Button label={t("Settings")} kind="surface" style={{ flex: 1 }} onPress={() => router.push("/settings")} />
        <Button
          label={t("Discard workout")}
          kind="surfaceDanger"
          style={{ flex: 1 }}
          onPress={async () => {
            if (await confirm({ title: t("Discard this workout?"), body: t("Nothing from it will be saved."), confirmLabel: t("Discard"), danger: true })) {
              await discard();
              router.replace("/");
            }
          }}
        />
      </Row>
      </KeyboardScrollView>

      <ActionSheet visible={!!menuEx} onClose={() => setMenuFor(null)} title={menuEx ? exerciseName(menuEx.exercise.exerciseId, menuEx.exercise.name) : undefined} actions={menuActions()} />

      <Sheet visible={!!typeFor} onClose={() => setTypeFor(null)} title={t("Set type")}>
        {typeFor
          ? SET_TYPES.map((st) => (
              <Button key={st} label={L.setType(st)} kind={session.exercises[typeFor.i]?.sets[typeFor.j]?.type === st ? "primary" : "secondary"} onPress={() => { const { i, j } = typeFor; setTypeFor(null); void run((svc) => svc.setType(i, j, st)); }} />
            ))
          : null}
        {typeFor ? <Button label={t("Delete set")} kind="danger" onPress={() => { const { i, j } = typeFor; setTypeFor(null); void run((svc) => svc.removeSet(i, j)); }} /> : null}
      </Sheet>

      <RestPicker
        visible={restFor !== null}
        value={restFor !== null ? (session.exercises[restFor]?.restSeconds ?? profile.defaultRestSeconds) : 0}
        subtitle={restFor !== null && session.exercises[restFor] ? t("Rest timer - {name}", { name: exerciseName(session.exercises[restFor]!.exercise.exerciseId, session.exercises[restFor]!.exercise.name) }) : undefined}
        onClose={() => setRestFor(null)}
        onDone={(s) => {
          const i = restFor;
          if (i !== null) void run((svc) => svc.exerciseRest(i, s));
        }}
      />
      <WorkoutTimeSheet
        visible={durationOpen}
        onClose={() => setDurationOpen(false)}
        elapsedSeconds={elapsedSeconds}
        startedAt={session.startedAt}
        paused={paused}
        onDuration={(sec) => void run((svc) => svc.duration(sec))}
        onStart={(at) => void run((svc) => svc.startTime(at))}
        onTogglePause={() => void togglePause()}
      />
      <WorkoutTimeSheet
        visible={finishEdit}
        onClose={closeFinishEdit}
        elapsedSeconds={elapsedSeconds}
        startedAt={session.startedAt}
        paused={paused}
        onDuration={(sec) => void run((svc) => svc.duration(sec))}
        onStart={(at) => void run((svc) => svc.startTime(at))}
        onTogglePause={() => void togglePause()}
        onFinish={() => void finishEdited()}
      />
      <Sheet visible={!!longAsk} onClose={() => longAsk?.answer("cancel")} title={t("Workout over 5 hours")}>
        <T color={colors.muted}>{t("This workout lasted {duration}. Is that right?", { duration: formatDuration(longAsk?.seconds ?? 0) })}</T>
        <Button label={t("Save as is")} kind="primary" onPress={() => longAsk?.answer("save")} testID="long-save" />
        <Button label={t("Adjust duration")} onPress={() => longAsk?.answer("adjust")} testID="long-adjust" />
      </Sheet>
      <Sheet visible={forgottenDue && !forgottenHeld && !busy && !longAsk && !finishEdit} onClose={snoozeForgotten} title={t("Long workout")}>
        <T color={colors.muted}>{t("This workout has been going for over {h} hours. Did you forget to finish it?", { h: hoursPrompted })}</T>
        <Button label={t("Finish now")} kind="primary" onPress={() => void forgottenFinish()} testID="forgotten-finish" />
        <Button label={t("Edit and finish")} onPress={forgottenEdit} testID="forgotten-edit" />
        <Button label={t("Keep going")} onPress={snoozeForgotten} testID="forgotten-keep" />
        <Button label={t("Discard workout")} kind="danger" onPress={() => void forgottenDiscard()} testID="forgotten-discard" />
      </Sheet>
      {dialog}
    </Screen>
  );
}

type LongChoice = "save" | "adjust" | "cancel";

function swapOrder(n: number, a: number, b: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  [order[a], order[b]] = [order[b]!, order[a]!];
  return order;
}

function ExerciseCard({ ex, index, onMenu, onSetType, onRest }: { session: ActiveSession; ex: SessionExercise; index: number; onMenu: () => void; onSetType: (j: number) => void; onRest: () => void }) {
  const router = useRouter();
  const { profile } = useApp();
  const { run } = useSession();
  const labels = setLabels(ex.sets);
  const fields = FIELDS_BY_KIND[ex.exercise.kind];
  const name = exerciseName(ex.exercise.exerciseId, ex.exercise.name);
  const superset = ex.supersetGroup !== undefined ? String.fromCharCode(65 + (ex.supersetGroup % 26)) : undefined;

  return (
    <View style={{ gap: space.md }}>
      <Row style={{ alignItems: "center" }} gap={space.md}>
        <Pressable style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.md }} onPress={() => router.push(`/exercise/${encodeURIComponent(ex.exercise.exerciseId)}`)} accessibilityRole="button" accessibilityLabel={t("{name} details", { name: name })}>
          <ExerciseThumb exercise={{ ...ex.exercise, name }} />
          <View style={{ flex: 1 }}>
            <T v="h3" style={{ fontSize: 17, fontWeight: "700" }}>{name}</T>
            {superset ? <T v="small" color={colors.info}>{t("Superset {letter}", { letter: superset })}</T> : null}
          </View>
        </Pressable>
        <IconButton icon={<Icon name="moreVertical" size={24} strokeWidth={3} />} label={t("Options for {name}", { name })} onPress={onMenu} />
      </Row>
      <TextInput
        defaultValue={ex.notes}
        placeholder={t("Add notes here…")}
        placeholderTextColor={colors.faint}
        multiline
        onEndEditing={(e) => run((svc) => svc.exerciseNotes(index, e.nativeEvent.text))}
        accessibilityLabel={t("Notes for {name}", { name })}
        style={{ color: colors.text, fontSize: 16, padding: 0, ...typeface() }}
      />
      <RirInfo notes={ex.notes} />
      <ProgressionBanner index={index} ex={ex} />
      <Pressable onPress={onRest} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 32 }}>
        <Icon name="timer" size={20} color={colors.rest} />
        <T color={colors.rest}>{ex.restSeconds ? t("Rest timer: {time}", { time: formatRest(ex.restSeconds) }) : t("Rest timer: off")}</T>
      </Pressable>

      <Row style={{ paddingHorizontal: 2 }} gap={6}>
        <T v="tiny" color={colors.faint} style={{ width: 40, textAlign: "center" }} numberOfLines={1} adjustsFontSizeToFit>{t("SET")}</T>
        <T v="tiny" color={colors.faint} style={{ flex: 1 }}>{t("PREVIOUS")}</T>
        {fields.map((f) => (
          <T key={f} v="tiny" color={colors.faint} style={{ width: 68, textAlign: "center" }}>{fieldLabel(f, ex.exercise.kind, profile).toUpperCase()}</T>
        ))}
        <View style={{ width: 44, alignItems: "center" }}>
          <Icon name="check" size={18} color={colors.faint} strokeWidth={2.5} />
        </View>
      </Row>
      {ex.sets.map((s, j) => (
        <SetRow key={s.id} ex={ex} set={s} i={index} j={j} label={labels[j]!} fields={fields} onType={() => onSetType(j)} />
      ))}
      <Button label={t("+ Add set")} kind="surface" onPress={() => run((svc) => svc.addSet(index))} />
    </View>
  );
}

/** Double-progression hint: the rule runs on the phone over past workouts; nothing changes until the user taps. */
function ProgressionBanner({ index, ex }: { index: number; ex: SessionExercise }) {
  const { profile } = useApp();
  const { run, progression, dismissProgression, repGoal } = useSession();
  const hint = progression(index);
  if (!hint) {
    // Not ready for more load yet: the goal is one more rep than last time (D50), shown in the reps cells.
    const chasing = ex.sets.some((s, j) => !s.completed && (repGoal(index, j)?.reps ?? 0) > (repGoal(index, j)?.previousReps ?? Infinity));
    if (!chasing) return null;
    return (
      <View testID={`rep-goal-${index}`} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="arrowUp" size={16} color={colors.accent} strokeWidth={2.5} />
        <T v="small" color={colors.accent} style={{ flex: 1 }}>{t("Today's goal: one more rep than last time.")}</T>
      </View>
    );
  }
  const toKgs = hint.perSet.map((p) => p.toKg);
  const lo = Math.min(...toKgs);
  const hi = Math.max(...toKgs);
  // A pyramid goes up one step per set: show the span of the new loads.
  const weight = lo === hi ? formatWeightUnit(lo, profile.weightUnit) : `${formatWeightUnit(lo, profile.weightUnit)} – ${formatWeightUnit(hi, profile.weightUnit)}`;
  return (
    <View testID={`progression-${index}`} style={{ backgroundColor: colors.accentSoft, borderRadius: radius.md, padding: space.md, gap: space.sm }}>
      <Row gap={space.sm} style={{ alignItems: "flex-start" }}>
        <Icon name="arrowUp" size={20} color={colors.accent} strokeWidth={2.5} />
        <View style={{ flex: 1, gap: 2 }}>
          <T v="h3" color={colors.accent}>{t("Time to go up: {weight}", { weight })}</T>
          <T v="small" color={colors.muted}>
            {hint.uniform
              ? t("You hit {sets}×{reps} with {weight} last time.", { sets: hint.sets, reps: hint.topReps, weight: formatWeightUnit(hint.fromKg, profile.weightUnit) })
              : t("You hit the top of every set's range last time.")}
          </T>
        </View>
        <Pressable onPress={() => dismissProgression(index)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("Dismiss suggestion")}>
          <Icon name="x" size={18} color={colors.faint} />
        </Pressable>
      </Row>
      <Button label={t("Use {weight}", { weight })} kind="primary" small onPress={() => run((svc) => svc.pendingWeights(index, hint.perSet))} testID={`progression-apply-${index}`} />
    </View>
  );
}

function SetRow({ ex, set, i, j, label, fields, onType }: { ex: SessionExercise; set: SessionSet; i: number; j: number; label: string; fields: FieldKey[]; onType: () => void }) {
  const { profile } = useApp();
  const { run, complete, placeholder, previous, livePRs, repGoal, setProgress } = useSession();
  const kind: ExerciseKind = ex.exercise.kind;
  const ph = placeholder(i, j);
  const prev = previous(i, j);
  const prs = set.completed ? livePRs(i, j) : [];
  const goal = set.completed ? undefined : repGoal(i, j);
  const beatsLast = !!goal && goal.reps > goal.previousReps;
  const gain = set.completed ? setProgress(i, j) : undefined;
  const typeColor = setTypeColor(set.type);

  const commit = (f: FieldKey) => (text: string) => {
    const parsed = fromFieldText(f, kind, text, profile);
    if (parsed === undefined) return;
    const key = FIELD_TO_VALUE_KEY[f];
    const patch: Partial<SetValues> = parsed === null ? { [key]: undefined } : parsed;
    void run((svc) => svc.updateValues(i, j, patch));
  };

  return (
    <View style={{ gap: 4 }}>
      <Row gap={6} style={{ backgroundColor: set.completed ? colors.successSoft : set.warning ? colors.dangerSoft : "transparent", borderRadius: radius.md, paddingVertical: 4, paddingHorizontal: 2 }}>
        <Pressable onPress={onType} accessibilityRole="button" accessibilityLabel={t("Set {label} type", { label })} style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: set.completed ? "transparent" : colors.surface2, alignItems: "center", justifyContent: "center" }}>
          <T v="h3" color={typeColor}>{label}</T>
        </Pressable>
        <T v="small" color={colors.muted} style={{ flex: 1 }} numberOfLines={1}>{prev ? setSummary(kind, prev, profile) : "–"}</T>
        {fields.map((f) => (
          <View key={f} style={{ width: 68 }}>
            <CellInput
              testID={`cell-${i}-${j}-${f}`}
              accessibilityLabel={`${exerciseName(ex.exercise.exerciseId, ex.exercise.name)} ${t("set")} ${label} ${fieldLabel(f, kind, profile)}`}
              value={toFieldText(f, kind, set.values, profile)}
              placeholder={toFieldText(f, kind, ph, profile) || (f === "duration" ? "0:00" : "0")}
              placeholderColor={f === "reps" && beatsLast ? colors.accent : undefined}
              keyboardType={f === "duration" ? "numbers-and-punctuation" : f === "reps" ? "number-pad" : "decimal-pad"}
              onCommit={commit(f)}
            />
          </View>
        ))}
        <Pressable
          testID={`check-${i}-${j}`}
          accessibilityRole="checkbox"
          accessibilityLabel={t("Complete set {label} of {name}", { label, name: exerciseName(ex.exercise.exerciseId, ex.exercise.name) })}
          accessibilityState={{ checked: set.completed }}
          onPress={() => complete(i, j, !set.completed)}
          style={{ width: 44, height: 44, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: set.completed ? colors.success : colors.surface2 }}
        >
          <Icon name="check" color={set.completed ? colors.successInk : colors.faint} size={22} strokeWidth={3} />
        </Pressable>
      </Row>
      {set.type === "cluster" ? <ClusterStrip ex={ex} set={set} i={i} j={j} prev={prev} /> : null}
      {gain ? (
        <View testID={`gain-${i}-${j}`} style={{ flexDirection: "row", alignItems: "center", paddingLeft: 36, gap: 6 }}>
          <Icon name="arrowUp" size={16} color={colors.success} strokeWidth={2.5} />
          <T v="small" color={colors.success} style={{ fontWeight: "700" }}>
            {gain.weightKg ? t("+{weight} vs last time", { weight: formatWeightUnit(gain.weightKg, profile.weightUnit) }) : tn(gain.reps ?? 0, "+{n} rep vs last time", "+{n} reps vs last time")}
          </T>
        </View>
      ) : null}
      {prs.length > 0 ? (
        <Row style={{ flexWrap: "wrap", paddingLeft: 36 }} gap={6}>
          <Icon name="trophy" size={16} color={colors.pr} />
          {prs.map((p) => (
            <T key={p.type} v="small" color={colors.pr} style={{ fontWeight: "700" }}>{L.pr(p.type)}</T>
          ))}
        </Row>
      ) : null}
    </View>
  );
}

/**
 * Blocks of a cluster set: the reps of each block so far (their sum is the set's reps), a field for the next block and
 * the buttons to add it (starting the short block rest) or undo the last one. After the set is completed only the
 * breakdown remains.
 */
function ClusterStrip({ ex, set, i, j, prev }: { ex: SessionExercise; set: SessionSet; i: number; j: number; prev: CompletedSet | undefined }) {
  const { run, clusterBlock } = useSession();
  const [draft, setDraft] = useState("");
  const draftRef = React.useRef("");
  const blocks = clusterBlocksOf({ blocks: set.blocks, reps: set.values.reps });
  const placeholder = blocks?.at(-1) ?? prev?.blocks?.[0] ?? 3;
  const name = exerciseName(ex.exercise.exerciseId, ex.exercise.name);
  const add = () => {
    // A block still being typed goes in first (the field commits on blur or here).
    commitActiveCell();
    const typed = Number.parseInt(draftRef.current, 10);
    draftRef.current = "";
    setDraft("");
    void clusterBlock(i, j, Number.isFinite(typed) && typed > 0 ? typed : placeholder);
  };
  const summary = blocks ? (blocks.length > 1 ? `${blocks.join(" + ")} = ${blocks.reduce((a, b) => a + b, 0)}` : String(blocks[0])) : undefined;
  return (
    <View testID={`cluster-${i}-${j}`} style={{ gap: 6, paddingLeft: 36, paddingRight: 2, paddingBottom: 4 }}>
      {summary ? (
        <T v="small" color={colors.accent} style={{ fontWeight: "700" }} testID={`cluster-blocks-${i}-${j}`}>{summary}</T>
      ) : set.completed ? null : (
        <T v="small" color={colors.muted}>{t("Add each block of reps; a {n} s rest starts after each one.", { n: CLUSTER_REST_SECONDS })}</T>
      )}
      {set.completed ? null : (
        <Row gap={6} style={{ alignItems: "center" }}>
          <View style={{ width: 64 }}>
            <CellInput
              testID={`block-reps-${i}-${j}`}
              accessibilityLabel={t("Reps in this block of {name}", { name })}
              value={draft}
              placeholder={String(placeholder)}
              keyboardType="number-pad"
              onCommit={(text) => {
                draftRef.current = text;
                setDraft(text);
              }}
            />
          </View>
          <Button label={t("Add block")} kind="secondary" small onPress={add} testID={`block-add-${i}-${j}`} />
          {blocks ? <Button label={t("Undo")} kind="surface" small onPress={() => void run((svc) => svc.removeClusterBlock(i, j))} testID={`block-undo-${i}-${j}`} /> : null}
        </Row>
      )}
    </View>
  );
}

function Summary({ report, onDone, onView }: { report: FinishReport; onDone: () => void; onView: () => void }) {
  const { profile } = useApp();
  const w = report.workout;
  const sets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
  const volume = workoutVolume(w, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
  return (
    <Screen>
      <View style={{ alignItems: "center", paddingVertical: space.xl, gap: space.sm }}>
        <Icon name="check" size={48} color={colors.accent} strokeWidth={3} />
        <T v="title">{report.alreadySaved ? t("Already saved") : t("Workout saved")}</T>
        <T color={colors.muted}>{w.title}</T>
      </View>
      <Card>
        <Row style={{ justifyContent: "space-around" }}>
          <Stat label={t("Duration")} value={formatDuration(w.durationSeconds)} />
          <Stat label={t("Sets")} value={String(sets)} />
          <Stat label={t("Volume")} value={`${fmtNum(Math.round(profile.weightUnit === "kg" ? volume : volume * 2.20462))} ${profile.weightUnit}`} />
        </Row>
      </Card>
      {report.routineUpdated ? (
        <Card style={{ backgroundColor: colors.infoSoft, borderColor: colors.info }}>
          <T v="h3">{t("Routine updated")}</T>
          <T v="small" color={colors.muted}>{t('"{name}" now uses the weights from this workout (version {version}). Earlier versions are kept, and this workout is unchanged by future edits.', { name: report.routineUpdated.name, version: report.routineUpdated.version })}</T>
        </Card>
      ) : null}
      {report.programAdvanced ? (
        <Card>
          <T v="h3">{t("Program advanced")}</T>
          <T v="small" color={colors.muted}>{t('Next up in "{name}": {label}.', { name: report.programAdvanced.name, label: report.programAdvanced.slots[report.programAdvanced.nextIndex]?.label ?? "" })}</T>
        </Card>
      ) : null}
      {report.warnings.includes("too_short") ? <T v="small" color={colors.warn}>{t("This workout was very short.")}</T> : null}
      <Button label={t("View workout")} onPress={onView} />
      <Button label={t("Done")} kind="primary" onPress={onDone} testID="summary-done" />
    </Screen>
  );
}

function LiveStat({ label, value, color, testID, onPress, accessibilityLabel }: { label: string; value: string; color?: string; testID?: string; onPress?: () => void; accessibilityLabel?: string }) {
  const body = (
    <>
      <Row gap={4}>
        <T v="small" color={colors.muted}>{label}</T>
        {onPress ? <Icon name="edit" size={12} color={colors.muted} /> : null}
      </Row>
      <T style={{ fontSize: 18 }} color={color} testID={testID}>{value}</T>
    </>
  );
  if (!onPress) return <View style={{ flex: 1, gap: 2 }}>{body}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} hitSlop={8} style={({ pressed }) => ({ flex: 1, gap: 2, opacity: pressed ? 0.6 : 1 })}>
      {body}
    </Pressable>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: "center" }}>
      <T v="h2">{value}</T>
      <T v="tiny" color={colors.muted}>{label.toUpperCase()}</T>
    </View>
  );
}
