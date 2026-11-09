import { AppState } from "react-native";

/** The rest-end cue (beep + haptic) only counts if it lands this soon after the rest ended; a late tick means the app was suspended. */
export const REST_CUE_FRESH_MS = 3000;

/** True while the user can actually see the app: native active state, and (web) a visible document. */
export function appIsForeground(): boolean {
  const doc = (globalThis as { document?: { visibilityState?: string } }).document;
  if (doc?.visibilityState === "hidden") return false;
  const state = AppState.currentState as string | null | undefined;
  return state !== "background" && state !== "inactive";
}

/**
 * Whether to play the rest-end cue for a timer that ended at `endAt`. Only while in the foreground and right when the
 * rest ends: an expiry that happened while hidden or suspended is dropped, not replayed when the user comes back.
 */
export function shouldPlayRestCue(endAt: number, now: number, foreground: boolean = appIsForeground()): boolean {
  return foreground && now - endAt <= REST_CUE_FRESH_MS;
}
