import { exportBackup, importBackup, parseBackup, previewBackup, totalInvalid } from "@ascend/storage";
import { useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import React, { useState } from "react";
import { Linking, Platform, Pressable, Switch, View } from "react-native";
import { errorMessage, useAction, useApp } from "../core/AppProvider";
import { readPickedText } from "../core/files";
import { useInstallApp } from "../core/installApp";
import { LEGAL_PAGES } from "../core/legalPages";
import { fmtDate, fmtNum, t, tn } from "../i18n";
import { Icon } from "../ui/graphics";
import { RestPicker } from "../ui/RestPicker";
import { AccountSection } from "../ui/AccountSection";
import { formatRest } from "../lib/format";
import { Button, Chip, ListHeader, ListRow, NavHeader, Row, Screen, Sheet, T, TextField, useConfirm } from "../ui/kit";
import type { CsvRoutineCandidate, UserProfile } from "@ascend/domain";
import { queueCloudDeletions, useCloud } from "../core/CloudProvider";
import { useData } from "../core/AppProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { colors, space } from "../ui/theme";
import { useRoutineLimit } from "../core/useRoutineLimit";
import { useGoBack } from "../core/useGoBack";

/** Name of each profile field in the import confirmation. */
const profileFieldLabel = (field: keyof UserProfile): string => {
  switch (field) {
    case "displayName": return t("Name");
    case "language": return t("Language");
    case "weightUnit": return t("Weight unit");
    case "distanceUnit": return t("Distance unit");
    case "defaultRestSeconds": return t("Rest timer");
    case "weekStartsOn": return t("Week starts on");
    case "warmupSetsCount": return t("Warm-up sets count");
    case "doubleDumbbellVolume": return t("Double dumbbell volume");
    case "autoUpdateRoutine": return t("Auto-update routines");
    case "bodyweightKg": return t("Body weight");
    case "goals": return t("Goals");
    case "experience": return t("Experience level");
    case "trainingDaysPerWeek": return t("Training days per week");
    case "sessionMinutes": return t("Session length");
    case "availableEquipment": return t("Available equipment");
    case "constraints": return t("Limitations");
    case "notes": return t("Notes");
  }
};

export default function Settings() {
  const router = useRouter();
  const goBack = useGoBack();
  const { rt, profile, settings, toast, bump, setTheme } = useApp();
  const themeChoice = settings.get().theme;
  const act = useAction();
  const [restOpen, setRestOpen] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csv, setCsv] = useState<{ text: string; candidates: CsvRoutineCandidate[]; chosen: string[]; existing: string[] } | null>(null);
  const [conflicts, setConflicts] = useState<string[] | null>(null);
  const [csvResult, setCsvResult] = useState<{ created: string[]; replaced: string[]; kept: string[]; exercisesCreated: number } | null>(null);
  const cloud = useCloud();
  const { entitlement } = useEntitlement();
  const { confirm, dialog } = useConfirm();
  const limit = useRoutineLimit();
  const imported = useData((r) => r.app.history.importedCount());
  const install = useInstallApp();

  const save = (patch: Parameters<typeof rt.app.profile.save>[0]) => act(() => rt.app.profile.save(patch));

  const toggle = (label: string, value: boolean, onChange: (v: boolean) => void, hint?: string, last?: boolean) => (
    <ListRow label={label} hint={hint} last={last} right={<Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.accent, false: colors.surface3 }} />} />
  );
  const chevron = <Icon name="chevronRight" size={20} color={colors.faint} />;
  const sub = (label: string) => <T v="small" color={colors.muted}>{label}</T>;

  const doExport = async () => {
    try {
      const backup = await exportBackup(rt.storage, Date.now());
      const json = JSON.stringify(backup);
      const name = `ascend-backup-${new Date().toISOString().slice(0, 10)}.json`;
      if (Platform.OS === "web") {
        const blob = new Blob([json], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        return;
      }
      const file = new File(Paths.cache, name);
      file.create({ overwrite: true });
      file.write(json);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: "application/json", dialogTitle: t("Save your backup") });
      else toast(t("Backup saved to {path}", { path: file.uri }));
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const doImport = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: "application/json", copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      const text = await readPickedText(asset.uri);
      const backup = parseBackup(text);
      const preview = await previewBackup(rt.storage, backup);
      const bad = totalInvalid(preview.invalid);
      const lines = [
        tn(preview.workoutsNew, "{n} new workout", "{n} new workouts"),
        tn(preview.workoutsPresent, "{n} workout already on this phone (kept as it is)", "{n} workouts already on this phone (kept as they are)"),
        tn(preview.routinesChanged, "{n} routine added or updated", "{n} routines added or updated"),
      ];
      if (bad > 0) lines.push(tn(bad, "{n} damaged item will be skipped", "{n} damaged items will be skipped"));
      const ok = await confirm({ title: t("Import this backup?"), body: lines.join("\n"), confirmLabel: t("Import") });
      if (!ok) return;
      // The profile is yours: the backup's values replace it only after a separate yes, field by field.
      let profileFields: Array<keyof UserProfile> = [];
      if (preview.profileChanges.length > 0) {
        const replace = await confirm({
          title: t("Replace your profile details?"),
          body: t("The backup has different values for: {fields}. Replace them with the backup's values, or keep yours?", { fields: preview.profileChanges.map((c) => profileFieldLabel(c.field)).join(", ") }),
          confirmLabel: t("Replace"),
          cancelLabel: t("Keep mine"),
        });
        if (replace) profileFields = preview.profileChanges.map((c) => c.field);
      }
      const report = await importBackup(rt.storage, backup, { profileFields });
      rt.app.history.invalidate(); // the import wrote history directly; refresh cached lookups
      bump();
      toast(t("Imported: {added} new workouts, {skipped} already present, {routines} routines.", { added: report.workoutsAdded, skipped: report.workoutsSkipped, routines: report.routinesImported }));
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const doImportCsv = async () => {
    if (csvBusy) return;
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["text/csv", "text/comma-separated-values", "application/vnd.ms-excel", "text/plain", "*/*"], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      setCsvBusy(true);
      const text = await readPickedText(res.assets[0].uri);
      const candidates = await rt.app.routines.csvCandidates(text);
      if (candidates.length === 0) {
        toast(t("No workouts found in this file."), "error");
        return;
      }
      const names = new Set((await rt.app.routines.list()).map((r) => r.name.trim().toLowerCase()));
      setCsv({ text, candidates, chosen: candidates.filter((c) => c.recent).map((c) => c.title), existing: candidates.filter((c) => names.has(c.title.trim().toLowerCase())).map((c) => c.title) });
    } catch (e) {
      toast(e instanceof Error && e.name === "CsvImportError" ? t("This file is not a workout export (a CSV with one row per set).") : errorMessage(e), "error");
    } finally {
      setCsvBusy(false);
    }
  };

  const createRoutines = async (replace?: readonly string[]) => {
    if (!csv || csv.chosen.length === 0) return;
    const clashing = csv.chosen.filter((t) => csv.existing.includes(t));
    if (replace === undefined && clashing.length > 0) {
      setConflicts(clashing);
      return;
    }
    setConflicts(null);
    // Clashing routines are replaced or kept; only the others are new (D108).
    if (!(await limit.ensureRoom(csv.chosen.filter((name) => !csv.existing.includes(name)).length))) return;
    setCsvBusy(true);
    try {
      const order = csv.candidates.map((c) => c.title).filter((t) => csv.chosen.includes(t));
      const result = await rt.app.routines.importFromCsv(csv.text, order, profile.defaultRestSeconds, { replace: replace ?? [] });
      bump();
      setCsv(null);
      setCsvResult(result);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setCsvBusy(false);
    }
  };

  const removeImported = async () => {
    const n = imported.data ?? 0;
    const ok = await confirm({
      title: t("Delete imported workouts?"),
      body: tn(n, "{n} imported workout will be deleted from this phone and from your account. Your routines are kept.", "{n} imported workouts will be deleted from this phone and from your account. Your routines are kept."),
      confirmLabel: t("Delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await rt.app.history.removeImported();
      queueCloudDeletions(res.keys);
      bump();
      void cloud.syncNow();
      toast(t("Deleted {w} workouts and {e} unused exercises.", { w: res.workouts, e: res.exercises }));
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const legal = LEGAL_PAGES;
  return (
    <Screen padded={false} style={{ backgroundColor: colors.groupBg }}>
      <NavHeader title={t("Settings")} onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} />

      <AccountSection />
      {cloud.userId && entitlement?.proAvailable ? (
        <ListRow
          icon={<Icon name="star" />}
          label={t("Plan")}
          onPress={() => router.push("/plan")}
          chevron={chevron}
          right={entitlement ? <T color={colors.accent}>{entitlement.plan === "pro" ? "Pro" : "Free"}</T> : undefined}
          last
        />
      ) : null}

      <ListHeader title={t("Preferences")} />
      <ListRow icon={<Icon name="globe" />} label={t("Language")} hint={t("The coach also answers in this language.")}>
        <Row style={{ flexWrap: "wrap" }}>
          {([{ v: "pt", l: "Português (Brasil)" }, { v: "en", l: "English" }] as const).map((x) => <Chip key={x.v} label={x.l} selected={profile.language === x.v} onPress={() => save({ language: x.v })} />)}
        </Row>
      </ListRow>
      <ListRow icon={<Icon name="moon" />} label={t("Appearance")}>
        <Row style={{ flexWrap: "wrap" }}>
          {([{ v: "system", l: t("Automatic") }, { v: "light", l: t("Light") }, { v: "dark", l: t("Dark") }] as const).map((x) => <Chip key={x.v} label={x.l} selected={themeChoice === x.v} onPress={() => setTheme(x.v)} />)}
        </Row>
      </ListRow>
      <ListRow icon={<Icon name="ruler" />} label={t("Units")} last>
        {sub(t("Weight"))}
        <Row>
          {(["kg", "lb"] as const).map((u) => <Chip key={u} label={u} selected={profile.weightUnit === u} onPress={() => save({ weightUnit: u })} />)}
        </Row>
        {sub(t("Distance"))}
        <Row>
          {(["km", "mi"] as const).map((u) => <Chip key={u} label={u} selected={profile.distanceUnit === u} onPress={() => save({ distanceUnit: u })} />)}
        </Row>
      </ListRow>

      <ListHeader title={t("Training")} />
      <ListRow icon={<Icon name="timer" />} label={t("Default rest timer")} onPress={() => setRestOpen(true)} chevron={chevron} right={<T color={colors.accent}>{formatRest(profile.defaultRestSeconds)}</T>} />
      <RestPicker visible={restOpen} value={profile.defaultRestSeconds} allowOff={false} onClose={() => setRestOpen(false)} onDone={(s) => void save({ defaultRestSeconds: s })} />
      <ListRow icon={<Icon name="calendar" />} label={t("Week starts on")}>
        <Row style={{ flexWrap: "wrap" }}>
          {[{ d: 1, l: t("Monday") }, { d: 0, l: t("Sunday") }, { d: 6, l: t("Saturday") }].map((x) => <Chip key={x.d} label={x.l} selected={profile.weekStartsOn === x.d} onPress={() => save({ weekStartsOn: x.d })} />)}
        </Row>
      </ListRow>
      <ListRow icon={<Icon name="weight" />} label={t("Bodyweight")}>
        <TextField
          label={t("Bodyweight ({unit}) — used for bodyweight exercises", { unit: profile.weightUnit })}
          keyboardType="decimal-pad"
          defaultValue={profile.bodyweightKg ? fmtNum(Math.round((profile.weightUnit === "kg" ? profile.bodyweightKg : profile.bodyweightKg * 2.20462) * 10) / 10, 1) : ""}
          onEndEditing={(e) => {
            const n = Number(e.nativeEvent.text.replace(",", "."));
            if (!e.nativeEvent.text.trim()) void save({ bodyweightKg: undefined });
            else if (Number.isFinite(n) && n > 0) void save({ bodyweightKg: profile.weightUnit === "kg" ? n : n / 2.20462 });
          }}
        />
      </ListRow>
      {toggle(t("Count warm-up sets in records and volume"), profile.warmupSetsCount, (v) => save({ warmupSetsCount: v }))}
      {toggle(t("Double dumbbell weight in volume"), profile.doubleDumbbellVolume, (v) => save({ doubleDumbbellVolume: v }), t("Counts both hands for dumbbell exercises."))}
      {toggle(t('Show "What is RIR?" under exercise notes'), !settings.get().hideRirInfo, (v) => { settings.save({ hideRirInfo: !v }); bump(); })}
      {toggle(t("Update routine weights after a workout"), profile.autoUpdateRoutine, (v) => save({ autoUpdateRoutine: v }), t("When you finish a routine workout, its targets follow what you lifted (saved as a new routine version)."), true)}

      {Platform.OS === "web" && !install.installed ? (
        <>
          <ListHeader title={t("App")} />
          <ListRow icon={<Icon name="addSquare" />} label={t("Add to home screen")} hint={t("Step-by-step guide for iPhone, Android and computer.")} onPress={() => router.push("/install-app")} chevron={chevron} last />
        </>
      ) : null}

      <ListHeader title={t("Feedback")} />
      <ListRow icon={<Icon name="compose" />} label={t("Send feedback")} hint={t("Suggestions, problems or criticism. Every message is read.")} onPress={() => router.push("/feedback")} chevron={chevron} last />

      <ListHeader title={t("Privacy")} />
      <ListRow icon={<Icon name="info" />} label={t("Anonymous usage and error reports")} hint={t("To keep the app working well, it counts the days it is opened and sends the errors it hits, with a random id for this device. Never your workouts, diet, name or e-mail.")} last={!legal} />
      {legal ? (
        <>
          <ListRow icon={<Icon name="link" />} label={t("Privacy policy")} onPress={() => void Linking.openURL(legal.privacy)} chevron={chevron} />
          <ListRow icon={<Icon name="link" />} label={t("Terms of use")} onPress={() => void Linking.openURL(legal.terms)} chevron={chevron} last />
        </>
      ) : null}

      <ListHeader title={t("About")} />
      <ListRow icon={<Icon name="info" />} label={t("Credits")} onPress={() => router.push("/credits")} chevron={chevron} last />

      <ListHeader title={t("Your data")} />
      <ListRow icon={<Icon name="share" />} label={t("Export backup")} onPress={doExport} chevron={chevron} />
      <ListRow icon={<Icon name="download" />} label={t("Import backup")} onPress={doImport} chevron={chevron} />
      <ListRow
        icon={<Icon name="clipboard" />}
        label={t("Import training plan (PDF)")}
        hint={t("Turns the PDF from your coach into routines. You review every exercise first.")}
        onPress={() => router.push("/import-plan")}
        chevron={chevron}
      />
      <ListRow
        icon={<Icon name="clipboard" />}
        label={csvBusy ? t("Reading file…") : t("Import routines from CSV")}
        hint={t("Uses a workout log exported from another app: each routine is copied from the last workout with its name.")}
        onPress={doImportCsv}
        chevron={chevron}
        last={!imported.data}
      />
      {imported.data ? (
        <ListRow
          icon={<Icon name="trash" color={colors.danger} />}
          label={tn(imported.data, "Delete {n} imported workout", "Delete {n} imported workouts")}
          hint={t("Removes the history brought in from a CSV file, here and in your account.")}
          onPress={removeImported}
          chevron={chevron}
          last
        />
      ) : null}
      <View style={{ padding: space.lg, paddingBottom: space.xxl }}>
        <T v="small" color={colors.muted}>{t("Everything is stored on this device. Export a backup file to keep a copy or move to another phone. Importing never overwrites workouts you already have.")}</T>
      </View>
      <Sheet
        visible={!!csv}
        onClose={() => setCsv(null)}
        title={t("Choose routines")}
        tall
        footer={<Button label={csvBusy ? t("Creating…") : tn(csv?.chosen.length ?? 0, "Create {n} routine", "Create {n} routines")} kind="primary" disabled={csvBusy || !csv?.chosen.length} onPress={() => void createRoutines()} testID="csv-create-routines" />}
      >
        <T color={colors.muted}>{t("Each routine copies the exercises, sets, set types, weights, reps and notes of the last workout with that name. Rest times are not in the file, so your default rest is used.")}</T>
        {csv?.candidates.map((c) => {
          const on = csv.chosen.includes(c.title);
          return (
            <Pressable
              key={c.title}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={c.title}
              onPress={() => setCsv({ ...csv, chosen: on ? csv.chosen.filter((x) => x !== c.title) : [...csv.chosen, c.title] })}
              style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: 10 }}
            >
              <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: on ? colors.accent : colors.surface3, backgroundColor: on ? colors.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
                {on ? <Icon name="check" size={16} color={colors.accentInk} strokeWidth={3} /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Row gap={space.sm}>
                  <T style={{ fontSize: 17, fontWeight: "600" }}>{c.title}</T>
                  {csv.existing.includes(c.title) ? <Chip label={t("already exists")} tone="warn" /> : null}
                </Row>
                <T v="small" color={colors.muted}>{`${tn(c.exercises, "{n} exercise", "{n} exercises")} · ${tn(c.sets, "{n} set", "{n} sets")} · ${t("last on {date}", { date: fmtDate(c.lastAt, { day: "numeric", month: "short", year: "numeric" }) })} · ${tn(c.count, "{n} time", "{n} times")}`}</T>
              </View>
            </Pressable>
          );
        })}
      </Sheet>

      <Sheet visible={!!conflicts} onClose={() => setConflicts(null)} title={t("These routines already exist")}>
        {conflicts ? (
          <View style={{ gap: space.md }}>
            <T style={{ fontSize: 17 }}>{conflicts.join(", ")}</T>
            <T color={colors.muted}>{t("Replace them with the version from the file, or keep the ones you have? Replacing saves a new version; the current one stays in the routine's version history.")}</T>
            <Button label={tn(conflicts.length, "Replace {n} with the file's version", "Replace {n} with the file's version")} kind="primary" onPress={() => void createRoutines(conflicts)} testID="csv-replace" />
            <Button label={t("Keep the ones I have")} onPress={() => void createRoutines([])} testID="csv-keep" />
            <Button label={t("Cancel")} kind="ghost" onPress={() => setConflicts(null)} />
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={!!csvResult} onClose={() => setCsvResult(null)} title={t("Import finished")} footer={<Button label={t("Done")} kind="primary" onPress={() => setCsvResult(null)} />}>
        {csvResult ? (
          <View style={{ gap: space.sm }}>
            {csvResult.created.length > 0 ? <T style={{ fontSize: 17 }}>{csvResult.created.join(", ")}</T> : null}
            {csvResult.replaced.length > 0 ? <T color={colors.muted}>{t("Replaced with a new version: {names}", { names: csvResult.replaced.join(", ") })}</T> : null}
            {csvResult.kept.length > 0 ? <T color={colors.muted}>{t("Already existed, left as they are: {names}", { names: csvResult.kept.join(", ") })}</T> : null}
            {csvResult.exercisesCreated > 0 ? <T color={colors.muted}>{tn(csvResult.exercisesCreated, "{n} new custom exercise.", "{n} new custom exercises.")}</T> : null}
            <T color={colors.muted}>{t("Find them in the Workout tab.")}</T>
          </View>
        ) : null}
      </Sheet>
      {dialog}
      {limit.dialog}
    </Screen>
  );
}
