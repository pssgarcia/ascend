import { useGlobalSearchParams, usePathname, useRouter } from "expo-router";
import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { useAccountGate } from "../core/accountGate";
import { signupSourceFrom, useCloud } from "../core/CloudProvider";
import { setGateCovering } from "../core/gateCover";
import { pendingShared, setPendingShared } from "../core/sharedWorkout";
import { t } from "../i18n";
import { LoginForm, type LoginMode } from "./Login";
import { AppIcon } from "../ui/graphics";
import { Button, Screen, Spinner, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

const UNGATED = new Set(["/reset-password", "/delete-account", "/auth-callback"]);
const SHARED_WORKOUT = "/t/";
/** The addresses the landing's buttons open (#145); after signing in there, the app opens at its root. */
const GATE_ADDRESSES = new Set(["/login", "/signup"]);

/**
 * Full-screen account gate over the whole app (D127): straight to the sign-up form, or the sign-in form at /login;
 * `useAccountGate` decides when.
 * Never covers the screens a signed-out person reaches by a link: the password reset (#126), account deletion (#127)
 * the return from Google's sign-in (#128) and a shared workout (#72).
 */
export function AccountGate() {
  const gate = useAccountGate();
  const pathname = usePathname();
  const router = useRouter();
  const { from } = useGlobalSearchParams<{ from?: string }>();
  const { email } = useCloud();
  const ungated = UNGATED.has(pathname) || pathname.startsWith(SHARED_WORKOUT);
  const covering = gate.state !== "open" && !ungated;
  const address = (mode: LoginMode) => `${mode === "signin" ? "/login" : "/signup"}${from ? `?from=${encodeURIComponent(from)}` : ""}`;
  // The URL names the form on screen, so a browser shows /signup or /login while the gate covers the app.
  const opensElsewhere = covering && gate.state === "sign_in" && !GATE_ADDRESSES.has(pathname);
  useEffect(() => {
    if (opensElsewhere) router.replace("/signup");
  }, [opensElsewhere, router]);
  // Back to the shared workout the person wanted to keep when they created the account.
  const signedIn = !!email && !ungated && !GATE_ADDRESSES.has(pathname);
  useEffect(() => {
    const token = signedIn ? pendingShared() : undefined;
    if (!token) return;
    setPendingShared(undefined);
    router.push(`${SHARED_WORKOUT}${token}`);
  }, [signedIn, router]);
  useEffect(() => {
    setGateCovering(covering);
    return () => setGateCovering(false);
  }, [covering]);
  if (!covering) return null;
  return (
    <View style={StyleSheet.absoluteFill} testID="account-gate">
      <Screen>
        {gate.state === "checking" ? (
          <Spinner />
        ) : gate.state === "offline" ? (
          <>
            <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xl, paddingBottom: space.md }}>
              <AppIcon size={72} />
              <T v="title" style={{ textAlign: "center", fontSize: 28 }}>{t("Connect to the internet to create your account")}</T>
              <T color={colors.muted} style={{ textAlign: "center" }}>{t("Creating an account or signing in needs a connection once. After that, workouts work without signal.")}</T>
            </View>
            <Button label={t("Try again")} kind="primary" onPress={gate.retry} testID="gate-retry" />
          </>
        ) : (
          <LoginForm
            initialMode={pathname === "/login" ? "signin" : "signup"}
            source={signupSourceFrom(from)}
            onModeChange={(mode) => router.replace(address(mode))}
            onDone={() => GATE_ADDRESSES.has(pathname) && router.replace("/")}
          />
        )}
      </Screen>
    </View>
  );
}
