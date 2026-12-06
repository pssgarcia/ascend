import { DISPLAY_NAME_MAX, normalizeDisplayName } from "@ascend/domain";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { useApp } from "../core/AppProvider";
import { type SignupSource, useCloud } from "../core/CloudProvider";
import { useGateCovering } from "../core/gateCover";
import { LEGAL_PAGES } from "../core/legalPages";
import { t } from "../i18n";
import { isEmail, suggestEmail } from "../lib/email";
import { AppIcon, GoogleMark } from "../ui/graphics";
import { Button, Screen, Segmented, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";

export type LoginMode = "signin" | "signup";

/** New accounts need 8+ characters; sign-in still accepts the 6 that older accounts were created with (D71). */
export const NEW_PASSWORD_MIN = 8;
const OLD_PASSWORD_MIN = 6;

/** Supabase auth messages are English; show the common ones in the user's language. */
export function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("for security purposes")) return t("Wait a minute before asking for another link.");
  if (m.includes("different from the old password")) return t("Choose a password different from the old one.");
  if (m.includes("session missing") || m.includes("session_not_found")) return t("This link has expired. Ask for a new one.");
  if (m.includes("invalid login credentials")) return t("Wrong e-mail or password.");
  if (m.includes("already registered") || m.includes("already been registered")) return t("This e-mail already has an account. Use Sign in.");
  if (m.includes("email not confirmed")) return t("Confirm your e-mail first: open the link we sent you, then sign in.");
  if (m.includes("password") && (m.includes("at least") || m.includes("short") || m.includes("weak"))) return t("Use a password with at least {n} characters.", { n: NEW_PASSWORD_MIN });
  if (m.includes("rate limit") || m.includes("too many")) return t("Too many attempts. Wait a few minutes and try again.");
  if (m.includes("network") || m.includes("fetch")) return t("No connection. Check your internet and try again.");
  if (m.includes("invalid") && m.includes("email")) return t("Check the e-mail address.");
  return message;
}

/** Sign in or create an account, from Settings (the route) or the account gate. */
export default function Login() {
  const router = useRouter();
  const cloud = useCloud();
  const covered = useGateCovering();
  // Someone already signed in who opens the /login address goes to the app; signing in here closes the modal instead.
  const signedInOnArrival = useRef<boolean>(undefined);
  if (cloud.ready && signedInOnArrival.current === undefined) signedInOnArrival.current = !!cloud.email;
  const leave = signedInOnArrival.current === true;
  useEffect(() => {
    if (leave) router.replace("/");
  }, [leave, router]);
  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };
  if (covered) return null;
  return (
    <Screen>
      <LoginForm initialMode="signin" onDone={close} onBack={close} />
    </Screen>
  );
}

/**
 * The form itself; `onDone` runs once signed in, `onBack` (when given) leaves without signing in. A new `initialMode`
 * switches the form without losing what was typed; `onModeChange` reports the person's own switches.
 */
export function LoginForm({ initialMode, onDone, onBack, source, onModeChange }: { initialMode: LoginMode; onDone: () => void; onBack?: () => void; source?: SignupSource; onModeChange?: (mode: LoginMode) => void }) {
  const { toast } = useApp();
  const cloud = useCloud();
  const [mode, setOwnMode] = useState<LoginMode>(initialMode);
  useEffect(() => setOwnMode(initialMode), [initialMode]);
  const setMode = (next: LoginMode) => {
    setOwnMode(next);
    onModeChange?.(next);
  };
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [forgot, setForgot] = useState(false);

  const emailOk = isEmail(email);
  const suggestion = mode === "signup" && emailOk ? suggestEmail(email) : undefined;
  const nameOk = normalizeDisplayName(name) !== undefined;
  const passwordMin = mode === "signup" ? NEW_PASSWORD_MIN : OLD_PASSWORD_MIN;
  const passwordOk = password.length >= passwordMin && password.length <= 72;
  const canSubmit = emailOk && passwordOk && (mode === "signin" || (password === confirm && nameOk)) && !busy;

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      if (mode === "signin") {
        await cloud.signIn(email, password);
      } else {
        const result = await cloud.signUp(email, password, name, source);
        if (result === "confirm_email") {
          setNotice(t("Account created. Open the link we sent to {email}, then come back and sign in.", { email: email.trim() }));
          setMode("signin");
          return;
        }
      }
      toast(t("Signed in. Your workouts are being saved to the cloud."));
      onDone();
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  if (forgot) {
    return (
      <>
        <ForgotPasswordForm initialEmail={email} />
        <Button
          label={t("Back to sign in")}
          kind="ghost"
          onPress={() => {
            setForgot(false);
            setError(undefined);
          }}
          testID="forgot-back"
        />
      </>
    );
  }

  return (
    <>
      <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xl, paddingBottom: space.md }}>
        <AppIcon size={72} />
        <T v="title" style={{ textAlign: "center", fontSize: 28 }}>{mode === "signin" ? t("Welcome back") : t("Create your account")}</T>
        <T color={colors.muted} style={{ textAlign: "center" }}>{t("Real progress, workout after workout.")}</T>
      </View>

      <Button
        label={t("Continue with Google")}
        kind="surface"
        icon={<GoogleMark size={20} />}
        disabled={busy}
        onPress={async () => {
          setBusy(true);
          setError(undefined);
          try {
            await cloud.signInWithGoogle();
          } catch (e) {
            setError(friendly(e instanceof Error ? e.message : String(e)));
          } finally {
            setBusy(false);
          }
        }}
        testID="login-google"
      />
      <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("or with e-mail")}</T>

      <Segmented<LoginMode>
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
      {mode === "signin" ? (
        <T v="small" color={colors.accent} onPress={() => setForgot(true)} accessibilityRole="button" testID="login-forgot">
          {t("Forgot your password?")}
        </T>
      ) : null}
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
      {mode === "signup" && LEGAL_PAGES ? <LegalConsent pages={LEGAL_PAGES} /> : null}
      {onBack ? <Button label={t("Back")} kind="ghost" onPress={onBack} testID="login-back" /> : null}
    </>
  );
}

/** The line under "Create account" (#147). */
function LegalConsent({ pages }: { pages: { terms: string; privacy: string } }) {
  const link = (label: string, url: string, testID: string) => (
    <T v="small" color={colors.accent} accessibilityRole="link" onPress={() => void Linking.openURL(url)} testID={testID}>
      {label}
    </T>
  );
  return (
    <T v="small" color={colors.muted} style={{ textAlign: "center" }} testID="login-legal">
      {t("By creating your account, you agree to the")} {link(t("Terms of use"), pages.terms, "login-terms")} {t("and the")}{" "}
      {link(t("Privacy policy"), pages.privacy, "login-privacy")}.
    </T>
  );
}

/**
 * "Forgot your password?" (#126): e-mails a link to set a new one. The answer never says whether the address has an
 * account, so the form cannot be used to find out who uses the app.
 */
export function ForgotPasswordForm({ initialEmail = "" }: { initialEmail?: string }) {
  const cloud = useCloud();
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sentTo, setSentTo] = useState<string>();

  const send = async () => {
    setBusy(true);
    setError(undefined);
    setSentTo(undefined);
    try {
      await cloud.requestPasswordReset(email);
      setSentTo(email.trim());
    } catch (e) {
      setError(friendly(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xl, paddingBottom: space.md }}>
        <AppIcon size={72} />
        <T v="title" style={{ textAlign: "center", fontSize: 28 }}>{t("Reset your password")}</T>
        <T color={colors.muted} style={{ textAlign: "center" }}>{t("Type your account's e-mail and we'll send a link to choose a new password.")}</T>
      </View>
      <TextField label={t("E-mail")} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress"
        maxLength={254}
        testID="forgot-email"
      />
      {error ? <T color={colors.danger}>{error}</T> : null}
      {sentTo ? (
        <T color={colors.success} testID="forgot-sent">
          {t("If {email} has an account, we sent it a link to choose a new password. Check the inbox and the spam folder.", { email: sentTo })}
        </T>
      ) : null}
      <Button label={busy ? t("Please wait…") : t("Send link")} kind="primary" disabled={!isEmail(email) || busy} onPress={send} testID="forgot-submit" />
    </>
  );
}
