import React, { useState } from "react";
import { Pressable } from "react-native";
import { useApp } from "../core/AppProvider";
import { t } from "../i18n";
import { Icon } from "./graphics";
import { Button, Sheet, T } from "./kit";
import { colors, space } from "./theme";

const MENTIONS_RIR = /\bRIR\b/i;

/**
 * Small "(i) RIR" link shown under exercise notes that mention RIR; a tap explains the term. The explanation can
 * hide the link everywhere (device setting, back on in Settings).
 */
export function RirInfo({ notes }: { notes?: string }) {
  const { settings, bump, toast } = useApp();
  const [open, setOpen] = useState(false);
  if (!notes || !MENTIONS_RIR.test(notes) || settings.get().hideRirInfo) return null;
  const hide = () => {
    setOpen(false);
    settings.save({ hideRirInfo: true });
    bump();
    toast(t("Hidden. You can show it again in Settings."));
  };
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={t("What is RIR?")} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start" }}>
        <Icon name="info" size={16} color={colors.accent} />
        <T v="small" color={colors.accent}>{t("What is RIR?")}</T>
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={t("RIR: reps in reserve")}>
        <T color={colors.muted}>{t("RIR is how many more reps you could still do with good form when you end the set.")}</T>
        <T color={colors.muted}>{t("1-2 RIR: stop when you could still do 1 or 2 more reps. To failure (0 RIR): keep going until another rep with good form is not possible.")}</T>
        <T color={colors.muted} style={{ marginBottom: space.md }}>{t("Leaving reps in reserve on the first sets keeps the quality of the workout; the last set to failure makes sure the effort was enough.")}</T>
        <Button label={t("Got it")} kind="primary" onPress={() => setOpen(false)} />
        <Button label={t("I already know this, don't show again")} kind="secondary" onPress={hide} testID="rir-hide" />
      </Sheet>
    </>
  );
}
