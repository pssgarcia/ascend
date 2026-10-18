import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { t } from "../i18n";
import { colors, radius, space } from "../ui/theme";
import { telemetry } from "./telemetry";

/**
 * In a release build an uncaught JS error closes the app (or leaves a blank screen) with no message. Instead, the
 * error is kept and shown on screen with its stack, so it can be read and reported. Dev builds keep the red box.
 */
type Listener = (e: Error) => void;
let last: Error | null = null;
const listeners = new Set<Listener>();

const report = (e: unknown) => {
  last = e instanceof Error ? e : new Error(String(e));
  for (const l of listeners) l(last);
};

interface ErrorUtilsLike {
  setGlobalHandler(handler: (error: unknown, isFatal?: boolean) => void): void;
}

export function installCrashReport() {
  const eu = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (__DEV__ || !eu) return;
  eu.setGlobalHandler((error, isFatal) => {
    telemetry().reportError(error, isFatal ?? false);
    report(error);
  });
}

/** A render error caught by the root error boundary: reported once when the error screen shows. */
export function useReportRenderError(error: Error) {
  useEffect(() => {
    if (!__DEV__) telemetry().reportError(error, true);
  }, [error]);
}

/** Full-screen error with its stack (selectable, so it can be copied) and a way back. */
export function CrashScreen({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 48, paddingHorizontal: space.lg, gap: space.md }}>
      <Text style={{ color: colors.text, fontSize: 20, fontWeight: "700" }}>{t("Something went wrong")}</Text>
      <Text style={{ color: colors.muted }}>{t("Take a screenshot of this screen and send it to the developer. Then tap the button to go back.")}</Text>
      <ScrollView style={{ flex: 1, backgroundColor: colors.surface, borderRadius: radius.md }} contentContainerStyle={{ padding: space.md }}>
        <Text selectable style={{ color: colors.danger, fontWeight: "700" }}>{`${error.name}: ${error.message}`}</Text>
        <Text selectable style={{ color: colors.muted, fontSize: 11, marginTop: space.sm }}>{(error.stack ?? "").split("\n").slice(0, 25).join("\n")}</Text>
      </ScrollView>
      <Pressable onPress={onRetry} accessibilityRole="button" style={{ backgroundColor: colors.accent, borderRadius: radius.md, padding: space.md, alignItems: "center", marginBottom: 32 }}>
        <Text style={{ color: colors.accentInk, fontWeight: "700" }}>{t("Back to the app")}</Text>
      </Pressable>
    </View>
  );
}

/** Covers the app when an error reaches the global handler (errors outside rendering, e.g. in a press handler). */
export function CrashOverlay() {
  const [error, setError] = useState<Error | null>(last);
  useEffect(() => {
    listeners.add(setError);
    return () => void listeners.delete(setError);
  }, []);
  if (!error) return null;
  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      <CrashScreen error={error} onRetry={() => { last = null; setError(null); }} />
    </View>
  );
}
