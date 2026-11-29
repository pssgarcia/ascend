import { useRouter } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";
import { errorMessage } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { t } from "../i18n";
import { Icon } from "../ui/graphics";
import { Button, NavHeader, Screen, Spinner, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";
import { friendly, LoginForm } from "./Login";

/**
 * Deleting the account (#127, docs/specs/sync.md Y15), from Settings or from the web address the Play Store lists. The
 * account gate never covers it: someone signed out (who may have uninstalled the app) signs in here first.
 */
export default function DeleteAccount() {
  const router = useRouter();
  const cloud = useCloud();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [deleted, setDeleted] = useState(false);
  const word = t("DELETE");
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await cloud.deleteAccount();
      setDeleted(true);
    } catch (e) {
      setError(friendly(errorMessage(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen padded={false}>
      <NavHeader title={t("Delete account")} onBack={deleted ? () => router.replace("/") : close} backIcon={<Icon name="arrowLeft" size={26} />} />
      <View style={{ padding: space.lg, gap: space.md }}>
        {!cloud.ready ? (
          <Spinner />
        ) : deleted ? (
          <>
            <T v="title" testID="delete-done">{t("Your account was deleted")}</T>
            <T color={colors.muted}>{t("Your workouts, routines, diet and profile were removed from the cloud and from this device.")}</T>
            <Button label={t("Close")} kind="primary" onPress={() => router.replace("/")} />
          </>
        ) : !cloud.email ? (
          <>
            <T color={colors.muted} testID="delete-signin">{t("Sign in to the account you want to delete.")}</T>
            <LoginForm initialMode="signin" onDone={() => {}} />
          </>
        ) : (
          <>
            <T v="title">{t("Delete your account?")}</T>
            <T>{cloud.email}</T>
            <T color={colors.muted}>
              {t("Your workouts, routines, diet, profile and coach usage are deleted from the cloud for good, and this device's copy is erased. Nobody can bring them back, not even support.")}
            </T>
            <T color={colors.muted}>{t("To leave only this phone and keep the account, sign out instead.")}</T>
            <TextField
              label={t("Type {word} to confirm", { word })}
              value={typed}
              onChangeText={setTyped}
              autoCapitalize="characters"
              autoCorrect={false}
              testID="delete-typed"
            />
            {error ? <T color={colors.danger}>{error}</T> : null}
            <Button
              label={busy ? t("Please wait…") : t("Delete account for good")}
              kind="danger"
              disabled={busy || typed.trim().toUpperCase() !== word}
              onPress={submit}
              testID="delete-confirm"
            />
          </>
        )}
      </View>
    </Screen>
  );
}
