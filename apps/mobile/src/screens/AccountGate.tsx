import { usePathname } from "expo-router";
import React from "react";
import { StyleSheet, View } from "react-native";
import { useAccountGate } from "../core/accountGate";
import { t } from "../i18n";
import { LoginForm } from "./Login";
import { AppIcon } from "../ui/graphics";
import { Button, Screen, Spinner, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

/**
 * Full-screen account gate over the whole app (D127): straight to the sign-up form; `useAccountGate` decides when.
 * The password reset link's screen is never covered: the person arrives there signed out (#126).
 */
export function AccountGate() {
  const gate = useAccountGate();
  const pathname = usePathname();
  if (gate.state === "open" || pathname === "/reset-password") return null;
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
