import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { fmtDate, fmtTime, t } from "../i18n";
import { formatDuration } from "../lib/format";
import { Icon } from "./graphics";
import { Button, Chip, Row, Sheet, T, TextField } from "./kit";
import { colors, space } from "./theme";

type Mode = "menu" | "duration" | "start";
const DAY = 86_400_000;

/**
 * Sheet opened from the workout's duration: shows the duration and the start time (each can be edited) and pauses
 * or resumes the workout timer. With `onFinish` ("Edit and finish", #109) an edit comes back to the sheet and the
 * button finishes the workout instead of pausing it.
 */
export function WorkoutTimeSheet({
  visible,
  onClose,
  elapsedSeconds,
  startedAt,
  paused,
  onDuration,
  onStart,
  onTogglePause,
  onFinish,
}: {
  visible: boolean;
  onClose: () => void;
  elapsedSeconds: number;
  startedAt: number;
  paused: boolean;
  onDuration: (seconds: number) => void;
  onStart: (at: number) => void;
  onTogglePause: () => void;
  onFinish?: () => void;
}) {
  const [mode, setMode] = useState<Mode>("menu");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [yesterday, setYesterday] = useState(false);
  useEffect(() => {
    if (visible) setMode("menu");
  }, [visible]);

  const editDuration = () => {
    setA(String(Math.floor(elapsedSeconds / 3600)));
    setB(String(Math.floor((elapsedSeconds % 3600) / 60)));
    setMode("duration");
  };
  const editStart = () => {
    const d = new Date(startedAt);
    setA(String(d.getHours()));
    setB(String(d.getMinutes()).padStart(2, "0"));
    setYesterday(startOfDay(Date.now()) > startedAt);
    setMode("start");
  };

  const x = a.trim() === "" ? 0 : Number(a);
  const y = b.trim() === "" ? 0 : Number(b);
  const inRange = Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x <= 23 && y >= 0 && y <= 59;
  const startAt = startOfDay(Date.now() - (yesterday ? DAY : 0)) + x * 3_600_000 + y * 60_000;
  const startInFuture = mode === "start" && inRange && startAt > Date.now();

  const save = () => {
    if (mode === "duration") onDuration(x * 3600 + y * 60);
    else onStart(startAt);
    if (onFinish) setMode("menu");
    else onClose();
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={onFinish ? t("Edit and finish") : t("Workout duration")}>
      {mode === "menu" ? (
        <>
          <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
            <TimeRow label={t("Duration")} value={formatDuration(elapsedSeconds)} onPress={editDuration} testID="time-duration" />
            <TimeRow label={t("Start time")} value={`${fmtDate(startedAt, { day: "numeric", month: "short", year: "numeric" })}, ${fmtTime(startedAt)}`} onPress={editStart} testID="time-start" />
          </View>
          {onFinish ? (
            <Button label={t("Finish workout")} kind="primary" onPress={onFinish} testID="time-finish" />
          ) : (
            <Pressable
              onPress={() => {
                onTogglePause();
                onClose();
              }}
              accessibilityRole="button"
              testID="time-pause"
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, minHeight: 48, borderRadius: 12, backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1 })}
            >
              <Icon name={paused ? "play" : "pause"} size={18} color={colors.accentInk} strokeWidth={2.5} />
              <T v="h3" color={colors.accentInk}>{paused ? t("Resume workout timer") : t("Pause workout timer")}</T>
            </Pressable>
          )}
        </>
      ) : (
        <>
          <T color={colors.muted}>{mode === "duration" ? t("Forgot to finish or to start? Set how long the workout really took; the timer goes on from there.") : t("Start time")}</T>
          {mode === "start" ? (
            <Row gap={space.sm}>
              <Chip label={t("Today")} selected={!yesterday} onPress={() => setYesterday(false)} />
              <Chip label={t("Yesterday")} selected={yesterday} onPress={() => setYesterday(true)} />
            </Row>
          ) : null}
          <Row gap={space.md} style={{ alignItems: "flex-end" }}>
            <View style={{ flex: 1 }}>
              <TextField label={mode === "duration" ? t("Hours") : t("Hour")} value={a} onChangeText={setA} keyboardType="number-pad" maxLength={2} selectTextOnFocus testID="time-a" />
            </View>
            <View style={{ flex: 1 }}>
              <TextField label={mode === "duration" ? t("Minutes") : t("Minute")} value={b} onChangeText={setB} keyboardType="number-pad" maxLength={2} selectTextOnFocus testID="time-b" />
            </View>
          </Row>
          {!inRange ? <T v="small" color={colors.danger}>{mode === "duration" ? t("Use 0-23 hours and 0-59 minutes.") : t("Use 0-23 for the hour and 0-59 for the minute.")}</T> : null}
          {startInFuture ? <T v="small" color={colors.danger}>{t("The start cannot be in the future.")}</T> : null}
          <Row gap={space.md}>
            <Button label={t("Back")} kind="surface" style={{ flex: 1 }} onPress={() => setMode("menu")} />
            <Button label={t("Save")} kind="primary" style={{ flex: 1 }} disabled={!inRange || startInFuture} onPress={save} testID="time-save" />
          </Row>
        </>
      )}
    </Sheet>
  );
}

function TimeRow({ label, value, onPress, testID }: { label: string; value: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      testID={testID}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, minHeight: 56, opacity: pressed ? 0.6 : 1 })}
    >
      <T style={{ fontSize: 17 }}>{label}</T>
      <T style={{ fontSize: 17, flexShrink: 1, textAlign: "right" }} color={colors.accent} numberOfLines={1}>{value}</T>
    </Pressable>
  );
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
