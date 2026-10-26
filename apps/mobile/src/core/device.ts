import { Platform, useWindowDimensions, type ViewStyle } from "react-native";
import { installEnv } from "./installApp";

/** Window width (web only) from which the app switches to the desktop layout: side navigation, centred column (D77). */
export const WIDE_MIN = 900;
/** Widest the content column gets in the desktop layout. */
export const CONTENT_MAX = 760;

/** Desktop layout: a browser window wide enough for the side navigation. Phones and the APK never get it. */
export function useWide(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === "web" && width >= WIDE_MIN;
}

/** Style that centres a screen's content in the desktop column; undefined on phones. */
export function useContentColumn(): ViewStyle | undefined {
  return useWide() ? { width: "100%", maxWidth: CONTENT_MAX, alignSelf: "center" } : undefined;
}

/**
 * Workouts are logged on the phone, as in the reference app's web version: a computer's browser reviews history and
 * plans routines, but does not start workouts (D77). Decided by the device (user agent), not the window width, so a
 * narrow desktop window still cannot start one and a tablet browser still can.
 */
export function canTrainHere(): boolean {
  return installEnv().platform !== "desktop";
}
