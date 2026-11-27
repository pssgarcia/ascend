import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useAccountGate } from "../core/accountGate";
import { t } from "../i18n";
import { LoginForm, type LoginMode } from "./Login";
import { AppIcon, Icon, type IconName } from "../ui/graphics";
import { Button, Screen, Spinner, T } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

/** Full-screen account gate over the whole app (D127); `useAccountGate` decides when it shows. */
export function AccountGate() {
  const gate = useAccountGate();
  const [form, setForm] = useState<LoginMode>();
  if (gate.state === "open") return null;
  return (
    <View style={StyleSheet.absoluteFill} testID="account-gate">
      <Screen>
        {gate.state === "checking" ? (
          <Spinner />
        ) : gate.state === "offline" ? (
          <>
            <Heading title={t("Connect to the internet to create your account")} body={t("Creating an account or signing in needs a connection once. After that, workouts work without signal.")} />
            <Button label={t("Try again")} kind="primary" onPress={gate.retry} testID="gate-retry" />
          </>
        ) : form ? (
          <LoginForm initialMode={form} onDone={() => setForm(undefined)} onBack={() => setForm(undefined)} />
        ) : (
          <>
            <Heading
              title={t("Keep your workouts in your account")}
              body={gate.hasData ? t("Ascend now works with an account. The workouts on this device stay here and go into your account.") : t("Ascend works with an account. Create yours to start.")}
            />
            <View style={{ gap: space.sm, paddingVertical: space.sm }}>
              <Benefit icon="phone" label={t("Kept if you change or lose your phone")} />
              <Benefit icon="globe" label={t("On your phone and on your computer")} />
              <Benefit icon="spark" label={t("The base the coach uses to follow your progress")} />
            </View>
            <Button label={t("Create account")} kind="primary" onPress={() => setForm("signup")} testID="gate-signup" />
            <Button label={t("I already have an account")} onPress={() => setForm("signin")} testID="gate-signin" />
          </>
        )}
      </Screen>
    </View>
  );
}

function Heading({ title, body }: { title: string; body: string }) {
  return (
    <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.xl, paddingBottom: space.md }}>
      <AppIcon size={72} />
      <T v="title" style={{ textAlign: "center", fontSize: 28 }}>{title}</T>
      <T color={colors.muted} style={{ textAlign: "center" }}>{body}</T>
    </View>
  );
}

function Benefit({ icon, label }: { icon: IconName; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.accentSoft }}>
      <Icon name={icon} size={22} color={colors.accent} />
      <T style={{ flex: 1 }}>{label}</T>
    </View>
  );
}
