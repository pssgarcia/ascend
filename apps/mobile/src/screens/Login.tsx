import { DISPLAY_NAME_MAX, normalizeDisplayName } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";
import { useApp } from "../core/AppProvider";
import { dismissLoginPrompt, useCloud } from "../core/CloudProvider";
import { t } from "../i18n";
import { isEmail, suggestEmail } from "../lib/email";
import { Icon } from "../ui/graphics";
import { Button, Screen, Segmented, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";

type Mode = "signin" | "signup";

/** New accounts need 8+ characters; sign-in still accepts the 6 that older accounts were created with (D71). */
export const NEW_PASSWORD_MIN = 8;
const OLD_PASSWORD_MIN = 6;

/** Supabase auth messages are English; show the common ones in the user's language. */
function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials")) return t("Wrong e-mail or password.");
  if (m.includes("already registered") || m.includes("already been registered")) return t("This e-mail already has an account. Use Sign in.");
  if (m.includes("email not confirmed")) return t("Confirm your e-mail first: open the link we sent you, then sign in.");
  if (m.includes("password") && (m.includes("at least") || m.includes("short") || m.includes("weak"))) return t("Use a password with at least {n} characters.", { n: NEW_PASSWORD_MIN });
  if (m.includes("rate limit") || m.includes("too many")) return t("Too many attempts. Wait a few minutes and try again.");
  if (m.includes("network") || m.includes("fetch")) return t("No connection. Check your internet and try again.");
  if (m.includes("invalid") && m.includes("email")) return t("Check the e-mail address.");
  return message;
}

/** Sign in or create an account. Shown once on first launch (dismissible) and from Settings. */
export default function Login() {
  const router = useRouter();
  const { toast } = useApp();
  const cloud = useCloud();
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const emailOk = isEmail(email);
  const suggestion = mode === "signup" && emailOk ? suggestEmail(email) : undefined;
  const nameOk = normalizeDisplayName(name) !== undefined;
  const passwordMin = mode === "signup" ? NEW_PASSWORD_MIN : OLD_PASSWORD_MIN;
  const passwordOk = password.length >= passwordMin && password.length <= 72;
  const canSubmit = emailOk && passwordOk && (mode === "signin" || (password === confirm && nameOk)) && !busy;

  const later = () => {
    dismissLoginPrompt();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      if (mode === "signin") {
        await cloud.signIn(email, password);
      } else {
        const result = await cloud.signUp(email, password, name);
        if (result === "confirm_email") {
          setNotice(t("Account created. Open the link we sent to {email}, then come back and sign in.", { email: email.trim() }));
          setMode("signin");
          return;
        }
      }
      dismissLoginPrompt();
      toast(t("Signed in. Your workouts are being saved to the cloud."));
      if (router.canGoBack()) router.back();
      else router.replace("/");
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xl, paddingBottom: space.md }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }}>
          <Icon name="dumbbell" size={36} color={colors.accent} />
        </View>
        <T v="title" style={{ textAlign: "center", fontSize: 28 }}>{mode === "signin" ? t("Welcome back") : t("Create your account")}</T>
        <T color={colors.muted} style={{ textAlign: "center" }}>{t("Your workouts are saved to your account and come back if you reinstall the app or change phones.")}</T>
      </View>

      <Segmented<Mode>
        options={[
          { value: "signin", label: t("Sign in") },
          { value: "signup", label: t("Create account") },
        ]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setError(undefined);
        }}
      />

      {mode === "signup" ? (
        <TextField label={t("Your name")} value={name} onChangeText={setName} maxLength={DISPLAY_NAME_MAX} autoCapitalize="words" autoComplete="name" textContentType="name" testID="login-name" />
      ) : null}
      <TextField label={t("E-mail")} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress"
        maxLength={254}
        testID="login-email"
      />
      {suggestion ? (
        <T v="small" color={colors.warn} onPress={() => setEmail(suggestion)} accessibilityRole="button" testID="login-email-suggestion">
          {t("Did you mean {email}? Tap to fix.", { email: suggestion })}
        </T>
      ) : null}
      <TextField label={t("Password")} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete={mode === "signin" ? "current-password" : "new-password"} textContentType={mode === "signin" ? "password" : "newPassword"}
        maxLength={72}
        error={mode === "signup" && password && password.length < NEW_PASSWORD_MIN ? t("Use a password with at least {n} characters.", { n: NEW_PASSWORD_MIN }) : undefined}
        testID="login-password"
      />
      {mode === "signup" ? (
        <TextField
          label={t("Repeat the password")}
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          error={confirm && confirm !== password ? t("The passwords do not match.") : undefined}
          testID="login-confirm"
        />
      ) : null}

      {error ? <T color={colors.danger}>{error}</T> : null}
      {notice ? <T color={colors.success}>{notice}</T> : null}

      <Button label={busy ? t("Please wait…") : mode === "signin" ? t("Sign in") : t("Create account")} kind="primary" disabled={!canSubmit} onPress={submit} testID="login-submit" />
      <Button label={t("Not now")} kind="ghost" onPress={later} testID="login-later" />
      <T v="small" color={colors.faint} style={{ textAlign: "center" }}>{t("You can use the app without an account. Your data then stays only on this phone.")}</T>
    </Screen>
  );
}
