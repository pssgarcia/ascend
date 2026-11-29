import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { t } from "../i18n";
import { readRecoveryLink, reloadWithoutRecoveryLink } from "../lib/recoveryLink";
import { AppIcon } from "../ui/graphics";
import { Button, Screen, Spinner, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";
import { ForgotPasswordForm, friendly, NEW_PASSWORD_MIN } from "./Login";

type Stage = "opening" | "choose" | "expired";

/**
 * Where the "reset your password" e-mail link lands (#126): the link signs the person in, then they choose the new
 * password here. The account gate stays out of this screen (`AccountGate`).
 */
export default function ResetPassword() {
  const router = useRouter();
  const { toast } = useApp();
  const cloud = useCloud();
  const [stage, setStage] = useState<Stage>("opening");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link] = useState(readRecoveryLink);
  const opened = useRef(false);
  const { ready, email, openRecoverySession } = cloud;

  // Once: opening the session changes the account, which would run this again. The session is stored before the
  // reload that takes its token out of the address bar; the reloaded page finds it signed in.
  useEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true;
    const settle = (next: Exclude<Stage, "opening">) => {
      if (!reloadWithoutRecoveryLink(next)) setStage(next);
    };
    if (link.kind === "session") {
      openRecoverySession(link.accessToken, link.refreshToken).then(
        () => settle("choose"),
        () => settle("expired"),
      );
    } else if (link.kind === "none" && email) {
      setStage("choose");
    } else {
      settle("expired");
    }
  }, [ready, email, link, openRecoverySession]);

  const passwordOk = password.length >= NEW_PASSWORD_MIN && password.length <= 72;
  const canSubmit = passwordOk && password === confirm && !busy;

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await cloud.setPassword(password);
      toast(t("Password changed. You're signed in."));
      router.replace("/");
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {stage === "opening" ? (
        <Spinner />
      ) : stage === "expired" ? (
        <>
          <T color={colors.danger} testID="reset-expired">{t("This link has expired or was already used. Ask for a new one below.")}</T>
          <ForgotPasswordForm />
        </>
      ) : (
        <>
          <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xl, paddingBottom: space.md }}>
            <AppIcon size={72} />
            <T v="title" style={{ textAlign: "center", fontSize: 28 }}>{t("Choose a new password")}</T>
            {cloud.email ? <T color={colors.muted} style={{ textAlign: "center" }}>{cloud.email}</T> : null}
          </View>
          <TextField label={t("New password")} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword"
            maxLength={72}
            error={password && password.length < NEW_PASSWORD_MIN ? t("Use a password with at least {n} characters.", { n: NEW_PASSWORD_MIN }) : undefined}
            testID="reset-password"
          />
          <TextField label={t("Repeat the password")} value={confirm} onChangeText={setConfirm} secureTextEntry autoCapitalize="none" autoComplete="new-password"
            maxLength={72}
            error={confirm && confirm !== password ? t("The passwords do not match.") : undefined}
            testID="reset-confirm"
          />
          {error ? <T color={colors.danger}>{error}</T> : null}
          <Button label={busy ? t("Please wait…") : t("Save new password")} kind="primary" disabled={!canSubmit} onPress={submit} testID="reset-submit" />
        </>
      )}
    </Screen>
  );
}
