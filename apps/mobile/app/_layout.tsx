import "../src/core/polyfills";
import { Stack, useSegments } from "expo-router";
import React, { useEffect } from "react";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider } from "../src/core/CloudProvider";
import { CrashOverlay, CrashScreen, installCrashReport, useReportRenderError } from "../src/core/crashReport";
import { PickerProvider } from "../src/core/PickerProvider";
import { SessionProvider } from "../src/core/SessionProvider";
import { telemetry } from "../src/core/telemetry";
import { WebAnalytics } from "../src/core/WebAnalytics";
import { WorkoutNotification } from "../src/core/WorkoutNotification";
import { StackWorkoutBar } from "../src/ui/ActiveWorkoutBar";
import { colors } from "../src/ui/theme";

installCrashReport();

/** Render errors anywhere in the app land here instead of a blank screen. */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  useReportRenderError(error);
  return <CrashScreen error={error} onRetry={() => void retry()} />;
}

/** Keeps the current route template (e.g. "/history/[id]", never ids) for error reports. */
function ScreenTracker() {
  const segments = useSegments();
  useEffect(() => telemetry().setScreen(`/${segments.join("/")}`), [segments]);
  return null;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <CloudProvider>
        <SessionProvider>
          <PickerProvider>
            <View style={{ flex: 1, backgroundColor: colors.bg }}>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "slide_from_right" }}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="workout" options={{ presentation: "fullScreenModal", animation: "slide_from_bottom" }} />
                <Stack.Screen name="coach" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
                <Stack.Screen name="login" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
                <Stack.Screen name="your-name" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
                <Stack.Screen name="install-app" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
              </Stack>
              <StackWorkoutBar />
              <WorkoutNotification />
              <CrashOverlay />
              <ScreenTracker />
              <WebAnalytics />
            </View>
          </PickerProvider>
        </SessionProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>
  );
}
