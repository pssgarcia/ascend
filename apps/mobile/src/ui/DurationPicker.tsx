import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { t } from "../i18n";
import { Button, Row, Sheet, T, TextField } from "./kit";
import { colors, space } from "./theme";

const MAX_HOURS = 23;

/** Sheet to type a workout duration as hours and minutes (seconds are dropped). */
export function DurationPicker({
  visible,
  seconds,
  onClose,
  onDone,
  hint,
}: {
  visible: boolean;
  seconds: number;
  onClose: () => void;
  onDone: (seconds: number) => void;
  hint?: string;
}) {
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  useEffect(() => {
    if (!visible) return;
    setHours(String(Math.floor(seconds / 3600)));
    setMinutes(String(Math.floor((seconds % 3600) / 60)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefill only when the sheet opens: the running clock must not overwrite what is being typed.
  }, [visible]);

  const h = hours.trim() === "" ? 0 : Number(hours);
  const m = minutes.trim() === "" ? 0 : Number(minutes);
  const valid = Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= MAX_HOURS && m >= 0 && m <= 59;

  return (
    <Sheet visible={visible} onClose={onClose} title={t("Workout duration")}>
      {hint ? <T color={colors.muted}>{hint}</T> : null}
      <Row gap={space.md} style={{ alignItems: "flex-end" }}>
        <View style={{ flex: 1 }}>
          <TextField label={t("Hours")} value={hours} onChangeText={setHours} keyboardType="number-pad" maxLength={2} selectTextOnFocus testID="duration-hours" />
        </View>
        <View style={{ flex: 1 }}>
          <TextField label={t("Minutes")} value={minutes} onChangeText={setMinutes} keyboardType="number-pad" maxLength={2} selectTextOnFocus testID="duration-minutes" />
        </View>
      </Row>
      {valid ? null : <T v="small" color={colors.danger}>{t("Use 0-23 hours and 0-59 minutes.")}</T>}
      <Button
        label={t("Save")}
        kind="primary"
        disabled={!valid}
        testID="duration-save"
        onPress={() => {
          onClose();
          onDone(h * 3600 + m * 60);
        }}
      />
    </Sheet>
  );
}
