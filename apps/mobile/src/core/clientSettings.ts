import { Platform } from "react-native";
import { createKvStore } from "./kvStore";

/** Device-local settings that are not part of the training data. */
export interface ClientSettings {
  coachUrl: string;
  coachToken: string;
  theme: "system" | "light" | "dark";
  /** Hides the "What is RIR?" link under exercise notes (for people who already know the term). */
  hideRirInfo?: boolean;
}

const KEY = "aft.client-settings";

export function defaultCoachUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_TUTOR_URL;
  if (fromEnv) return fromEnv;
  // With `adb reverse tcp:8787 tcp:8787` a physical phone reaches the PC's coach server as localhost.
  // The Android emulator reaches the host at 10.0.2.2 instead (set it in Settings).
  return "http://localhost:8787/api/tutor";
}

export function createClientSettings() {
  const store = createKvStore();
  let current: ClientSettings = { coachUrl: defaultCoachUrl(), coachToken: process.env.EXPO_PUBLIC_TUTOR_TOKEN ?? "", theme: "system" };
  try {
    const raw = store.get(KEY);
    if (raw) current = { ...current, ...(JSON.parse(raw) as Partial<ClientSettings>) };
  } catch {
    // keep defaults
  }
  void Platform;
  return {
    get: (): ClientSettings => current,
    save(patch: Partial<ClientSettings>) {
      current = { ...current, ...patch };
      try {
        store.set(KEY, JSON.stringify(current));
      } catch {
        // settings stay in memory for this run
      }
      return current;
    },
  };
}

export type ClientSettingsStore = ReturnType<typeof createClientSettings>;
