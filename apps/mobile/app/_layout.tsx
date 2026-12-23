import "../src/core/polyfills";
import { useFonts } from "expo-font";
import { Stack, usePathname, useSegments } from "expo-router";
import React, { useEffect } from "react";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { EntitlementProvider } from "../src/core/EntitlementProvider";
import { useWide } from "../src/core/device";
import { CrashOverlay, CrashScreen, installCrashReport, useReportRenderError } from "../src/core/crashReport";
import { PickerProvider } from "../src/core/PickerProvider";
import { SessionProvider } from "../src/core/SessionProvider";
import { telemetry } from "../src/core/telemetry";
import { WebAnalytics } from "../src/core/WebAnalytics";
import { WorkoutNotification } from "../src/core/WorkoutNotification";
import { AccountGate } from "../src/screens/AccountGate";
import { StackWorkoutBar } from "../src/ui/ActiveWorkoutBar";
import { SideNav } from "../src/ui/SideNav";
import { colors } from "../src/ui/theme";

installCrashReport();

// The Manrope weights the app uses (D75), by file: the package's index would also bundle the unused ones.
const FONTS = {
  Manrope_400Regular: require("@expo-google-fonts/manrope/400Regular/Manrope_400Regular.ttf"),
  Manrope_500Medium: require("@expo-google-fonts/manrope/500Medium/Manrope_500Medium.ttf"),
  Manrope_600SemiBold: require("@expo-google-fonts/manrope/600SemiBold/Manrope_600SemiBold.ttf"),
  Manrope_700Bold: require("@expo-google-fonts/manrope/700Bold/Manrope_700Bold.ttf"),
  Manrope_800ExtraBold: require("@expo-google-fonts/manrope/800ExtraBold/Manrope_800ExtraBold.ttf"),
};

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

/**
 * Phones: the stack fills the window. Desktop layout (D77): side navigation on the left of every screen. The tree
 * keeps its shape either way, so resizing the window does not remount the navigator.
 */
function Shell({ children }: { children: React.ReactNode }) {
  const wide = useWide();
  const { email } = useCloud();
  // A visitor without an account opened the link of a shared workout (#72): the app's menu is not theirs yet.
  const visitor = usePathname().startsWith("/t/") && !email;
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      {wide && !visitor ? <SideNav /> : null}
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

export default function RootLayout() {
  // Bundled files, so this takes a moment; if a file fails, text falls back to the system font.
  const [fontsLoaded, fontError] = useFonts(FONTS);
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <SafeAreaProvider>
      <AppProvider>
        <CloudProvider>
        <EntitlementProvider>
        <SessionProvider>
          <PickerProvider>
            <View style={{ flex: 1, backgroundColor: colors.bg }}>
              <Shell>
                <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "slide_from_right" }}>
                  <Stack.Screen name="(tabs)" />
                  {/* One workout screen at most: opening it again (bar, Resume, notification) brings back the open one
                      instead of stacking a copy that Back would have to close again. */}
                  <Stack.Screen name="workout" dangerouslySingular options={{ presentation: "fullScreenModal", animation: "slide_from_bottom" }} />
                  <Stack.Screen name="coach" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
                  <Stack.Screen name="week" options={{ presentation: "fullScreenModal", animation: "fade" }} />
                  <Stack.Screen name="login" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
                  <Stack.Screen name="your-name" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
                  <Stack.Screen name="install-app" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
                </Stack>
                <StackWorkoutBar />
              </Shell>
              <AccountGate />
              <WorkoutNotification />
              <CrashOverlay />
              <ScreenTracker />
              <WebAnalytics />
            </View>
          </PickerProvider>
        </SessionProvider>
        </EntitlementProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>
  );
}
