import { useGlobalSearchParams, useRouter } from "expo-router";
import React, { useEffect } from "react";
import { signupSourceFrom, useCloud } from "../core/CloudProvider";
import { useGateCovering } from "../core/gateCover";
import { Screen } from "../ui/kit";
import { LoginForm } from "./Login";

/**
 * The /signup address the landing's "Criar conta" opens (#145). Signed out, the account gate covers it with the
 * create-account form and this screen draws nothing; its own form shows only when the gate stays open (no connection,
 * data on the device).
 */
export default function Signup() {
  const router = useRouter();
  const cloud = useCloud();
  const covered = useGateCovering();
  const { from } = useGlobalSearchParams<{ from?: string }>();
  const signedIn = cloud.ready && !!cloud.email;
  useEffect(() => {
    if (signedIn) router.replace("/");
  }, [signedIn, router]);
  if (signedIn || covered) return null;
  return (
    <Screen>
      <LoginForm initialMode="signup" source={signupSourceFrom(from)} onDone={() => router.replace("/")} />
    </Screen>
  );
}
