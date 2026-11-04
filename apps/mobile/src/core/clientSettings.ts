import { Platform } from "react-native";
import { createKvStore } from "./kvStore";
import { ASCEND_PUBLIC_BASE_URL } from "./publicBaseUrl";

/** Device-local settings that are not part of the training data. */
export interface ClientSettings {
  coachUrl: string;
  theme: "system" | "light" | "dark";
  /** Hides the "What is RIR?" link under exercise notes (for people who already know the term). */
  hideRirInfo?: boolean;
}

const KEY = "aft.client-settings";

export function resolveCoachUrl(fromEnv: string | undefined, platform: string): string {
  const trimmed = fromEnv?.trim();
  if (trimmed) return trimmed;
  if (platform === "web") return "/api/tutor";
  return `${ASCEND_PUBLIC_BASE_URL}/api/tutor`;
}

/** Local-dev addresses an older build saved as the default; they never work for a real install. */
const STALE_LOCAL_COACH_URL = /localhost|127\.0\.0\.1|10\.0\.2\.2/;

export function defaultCoachUrl(): string {
  return resolveCoachUrl(process.env.EXPO_PUBLIC_TUTOR_URL, Platform.OS);
}

export function createClientSettings() {
  const store = createKvStore();
  let current: ClientSettings = { coachUrl: defaultCoachUrl(), theme: "system" };
  const persist = () => {
    try {
      store.set(KEY, JSON.stringify(current));
    } catch {
      // settings stay in memory for this run
    }
  };
  try {
    const raw = store.get(KEY);
    if (raw) current = { ...current, ...(JSON.parse(raw) as Partial<ClientSettings>) };
  } catch {
    // keep defaults
  }
  // The coach address is no longer user-editable: heal an empty or stale local-dev value saved by an older build.
  if (!current.coachUrl || STALE_LOCAL_COACH_URL.test(current.coachUrl)) {
    current = { ...current, coachUrl: defaultCoachUrl() };
    persist();
  }
  return {
    get: (): ClientSettings => current,
    save(patch: Partial<ClientSettings>) {
      current = { ...current, ...patch };
      persist();
      return current;
    },
  };
}

export type ClientSettingsStore = ReturnType<typeof createClientSettings>;
