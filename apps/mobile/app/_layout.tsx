import "../src/core/polyfills";
import { Stack } from "expo-router";
import React from "react";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider } from "../src/core/CloudProvider";
import { PickerProvider } from "../src/core/PickerProvider";
import { SessionProvider } from "../src/core/SessionProvider";
import { WorkoutNotification } from "../src/core/WorkoutNotification";
import { StackWorkoutBar } from "../src/ui/ActiveWorkoutBar";
import { colors } from "../src/ui/theme";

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
              </Stack>
              <StackWorkoutBar />
              <WorkoutNotification />
            </View>
          </PickerProvider>
        </SessionProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>
  );
}
