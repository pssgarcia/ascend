import "../src/core/polyfills";
import { Stack } from "expo-router";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider } from "../src/core/CloudProvider";
import { PickerProvider } from "../src/core/PickerProvider";
import { SessionProvider } from "../src/core/SessionProvider";
import { colors } from "../src/ui/theme";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <CloudProvider>
        <SessionProvider>
          <PickerProvider>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "slide_from_right" }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="workout" options={{ presentation: "fullScreenModal", animation: "slide_from_bottom" }} />
              <Stack.Screen name="login" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
            </Stack>
          </PickerProvider>
        </SessionProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>
  );
}
