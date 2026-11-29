import { usePathname } from "expo-router";
import React from "react";
import { StyleSheet, View } from "react-native";
import { useAccountGate } from "../core/accountGate";
import { t } from "../i18n";
import { LoginForm } from "./Login";
import { AppIcon } from "../ui/graphics";
import { Button, Screen, Spinner, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

const UNGATED = new Set(["/reset-password", "/delete-account", "/auth-callback"]);

/**
 * Full-screen account gate over the whole app (D127): straight to the sign-up form; `useAccountGate` decides when.
 * Never covers the screens a signed-out person reaches by a link: the password reset (#126), account deletion (#127)
 * and the return from Google's sign-in (#128).
 */
export function AccountGate() {
  const gate = useAccountGate();
  const pathname = usePathname();
  if (gate.state === "open" || UNGATED.has(pathname)) return null;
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
          <LoginForm initialMode="signup" onDone={() => {}} />
        )}
      </Screen>
    </View>
  );
}
