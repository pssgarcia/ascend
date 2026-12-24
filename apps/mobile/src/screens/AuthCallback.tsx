import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { t } from "../i18n";
import { parseOAuthReturn } from "../lib/oauthLink";
import { Button, Screen, Spinner, T } from "../ui/kit";
import { colors } from "../ui/theme";
import { friendly } from "./Login";

/**
 * Where "Continue with Google" comes back (#128): opens the session the link brought, then goes home. Outside the
 * account gate (`AccountGate`).
 */
export default function AuthCallback() {
  const router = useRouter();
  const { toast } = useApp();
  const { ready, email, openSession, openGoogleSession } = useCloud();
  const url = Linking.useLinkingURL();
  const [error, setError] = useState<string>();
  const handled = useRef(false);

  useEffect(() => {
    if (!ready || handled.current) return;
    const back = parseOAuthReturn(url);
    // The deep link may arrive a moment after the screen; a signed-in person with nothing to open just goes home.
    if (back.kind === "none" && !email) return;
    handled.current = true;
    const home = () => {
      // On the web a full navigation, so the token leaves the address bar and the history entry (see recoveryLink.ts).
      if (Platform.OS === "web") globalThis.location?.replace("/");
      else router.replace("/");
    };
    if (back.kind === "error") {
      setError(friendly(back.message));
    } else if (back.kind === "session" || back.kind === "google") {
      const opened = back.kind === "google" ? openGoogleSession(back.idToken) : openSession(back.accessToken, back.refreshToken);
      opened.then(
        () => {
          toast(t("Signed in. Your workouts are being saved to the cloud."));
          home();
        },
        (e: unknown) => setError(friendly(e instanceof Error ? e.message : String(e))),
      );
    } else {
      home();
    }
  }, [ready, email, url, openSession, openGoogleSession, router, toast]);

  return (
    <Screen>
      {error ? (
        <>
          <T color={colors.danger} testID="oauth-error">{t("Could not sign in with Google: {error}", { error })}</T>
          <Button label={t("Back to sign in")} kind="primary" onPress={() => router.replace("/")} testID="oauth-back" />
        </>
      ) : (
        <>
          <Spinner />
          <T color={colors.muted} style={{ textAlign: "center" }}>{t("Signing you in…")}</T>
        </>
      )}
    </Screen>
  );
}
