import { DISPLAY_NAME_MAX, normalizeDisplayName } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";
import { useAction, useApp } from "../core/AppProvider";
import { dismissNamePrompt } from "../core/CloudProvider";
import { t } from "../i18n";
import { Icon } from "../ui/graphics";
import { Button, Screen, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";

/**
 * Asks what to call the person (D71). Opened once for accounts created before sign-up asked for a name, and from
 * Settings / Profile to change it. The name goes to the profile; CloudProvider copies it to the account.
 */
export default function YourName() {
  const router = useRouter();
  const { rt, profile, toast } = useApp();
  const act = useAction();
  const [name, setName] = useState(profile.displayName ?? "");
  const editing = !!profile.displayName;
  const ok = normalizeDisplayName(name) !== undefined;

  const close = () => {
    dismissNamePrompt();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };
  const save = async () => {
    const saved = await act(() => rt.app.profile.save({ displayName: name }));
    if (!saved) return;
    toast(t("Saved."));
    close();
  };

  return (
    <Screen>
      <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xl, paddingBottom: space.md }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }}>
          <Icon name="user" size={36} color={colors.accent} />
        </View>
        <T v="title" style={{ textAlign: "center", fontSize: 28 }}>{editing ? t("Your name") : t("What should we call you?")}</T>
        {editing ? null : <T color={colors.muted} style={{ textAlign: "center" }}>{t("Your name shows on your profile. You can change it later in Settings.")}</T>}
      </View>
      <TextField
        label={t("Your name")}
        value={name}
        onChangeText={setName}
        maxLength={DISPLAY_NAME_MAX}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => ok && void save()}
        testID="name-input"
      />
      <Button label={t("Save")} kind="primary" disabled={!ok} onPress={() => void save()} testID="name-save" />
      <Button label={editing ? t("Cancel") : t("Not now")} kind="ghost" onPress={close} testID="name-later" />
    </Screen>
  );
}
