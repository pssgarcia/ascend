import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { createKvStore } from "./kvStore";

/**
 * "Add to home screen" for the web app (PWA). The APK is already an installed app, so everything here is web only.
 * Chrome/Edge on Android and desktop fire `beforeinstallprompt`, which public/index.html keeps in
 * `window.__installPrompt` (it can fire before this bundle runs); iOS has no such event, so it gets steps instead.
 */
export type InstallPlatform = "ios" | "android" | "desktop";

export interface InstallEnv {
  /** The page runs in a browser built into another app (Instagram, WhatsApp…), which cannot install it. */
  inAppBrowser: boolean;
  /** On iOS, a browser other than Safari (Chrome, Edge, Firefox). */
  iosNotSafari: boolean;
  platform: InstallPlatform;
}

/** Pure, so tests can feed user agents. iPadOS reports itself as a Mac; touch points tell them apart. */
export function detectInstallEnv(ua: string, maxTouchPoints = 0): InstallEnv {
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  return {
    platform: ios ? "ios" : android ? "android" : "desktop",
    inAppBrowser: /Instagram|FBAN|FBAV|FB_IAB|WhatsApp|Line\/|TikTok|musical_ly|Snapchat|LinkedInApp|; wv\)/i.test(ua),
    iosNotSafari: ios && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua),
  };
}

interface PromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}
type InstallWindow = Window & { __installPrompt?: PromptEvent | null };

const web = Platform.OS === "web" && typeof window !== "undefined";

/** Opened from the home-screen icon (standalone display), so there is nothing left to teach. */
export function isInstalled(): boolean {
  if (!web) return true;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches);
}

export function installEnv(): InstallEnv {
  if (!web) return { platform: Platform.OS === "ios" ? "ios" : "android", inAppBrowser: false, iosNotSafari: false };
  return detectInstallEnv(navigator.userAgent, navigator.maxTouchPoints);
}

/** State of the install offer, updated when the browser offers its prompt or the app gets installed. */
export function useInstallApp() {
  const [state, setState] = useState(() => ({ installed: isInstalled(), canPrompt: web && !!(window as InstallWindow).__installPrompt }));
  useEffect(() => {
    if (!web) return;
    const update = () => setState({ installed: isInstalled(), canPrompt: !!(window as InstallWindow).__installPrompt });
    // This tab stays a browser tab after installing, so display-mode alone would not notice.
    const installed = () => setState({ installed: true, canPrompt: false });
    window.addEventListener("installpromptready", update);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("installpromptready", update);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  /** Shows the browser's own install dialog; true when the person accepted. The prompt can be used only once. */
  const prompt = async (): Promise<boolean> => {
    const w = window as InstallWindow;
    const e = w.__installPrompt;
    if (!e) return false;
    w.__installPrompt = null;
    try {
      await e.prompt();
      const { outcome } = await e.userChoice;
      setState({ installed: outcome === "accepted" || isInstalled(), canPrompt: false });
      return outcome === "accepted";
    } catch {
      setState({ installed: isInstalled(), canPrompt: false });
      return false;
    }
  };
  return { ...state, prompt };
}

const HINT_KEY = "install-hint-dismissed";
let kv: ReturnType<typeof createKvStore> | undefined;
function store() {
  try {
    return (kv ??= createKvStore());
  } catch {
    return undefined;
  }
}
export const installHintDismissed = (): boolean => {
  if (!web) return true;
  try {
    return store()?.get(HINT_KEY) === "1";
  } catch {
    return false;
  }
};
export const dismissInstallHint = (): void => {
  try {
    store()?.set(HINT_KEY, "1");
  } catch {
    // shown again next time
  }
};
