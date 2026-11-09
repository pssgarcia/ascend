import { defaultProfile, type UserProfile } from "@ascend/domain";
import { StatusBar } from "expo-status-bar";
import React, { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Appearance, Pressable, View } from "react-native";
import { setLang, t } from "../i18n";
import { errorText } from "../i18n/errors";
import { T } from "../ui/kit";
import { applyScheme, colors, radius, space, type Scheme } from "../ui/theme";
import { createClientSettings, type ClientSettings, type ClientSettingsStore } from "./clientSettings";
import { createRuntime, type Runtime } from "./runtime";
import { setCustomExerciseNames } from "../lib/names";

interface AppContextValue {
  rt: Runtime;
  settings: ClientSettingsStore;
  /** Increments after every data change so screens reload. */
  rev: number;
  bump: () => void;
  profile: UserProfile;
  scheme: Scheme;
  setTheme: (theme: ClientSettings["theme"]) => void;
  toast: (message: string, tone?: "info" | "error") => void;
}

const Ctx = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}

export const errorMessage = errorText;

const resolveScheme = (theme: ClientSettings["theme"]): Scheme => (theme === "system" ? (Appearance.getColorScheme() === "light" ? "light" : "dark") : theme);

export function AppProvider({
  children,
  forceMemory,
  initialTheme,
  runtimeFactory,
}: {
  children: React.ReactNode;
  forceMemory?: boolean;
  initialTheme?: ClientSettings["theme"];
  /** Test hook: build (and seed) the runtime yourself. */
  runtimeFactory?: (settings: ClientSettingsStore) => Promise<Runtime>;
}) {
  const [rt, setRt] = useState<Runtime | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [profile, setProfile] = useState<UserProfile>(defaultProfile());
  const [message, setMessage] = useState<{ text: string; tone: "info" | "error"; id: number } | null>(null);
  const settings = useRef<ClientSettingsStore | null>(null);
  if (!settings.current) settings.current = createClientSettings();
  const [theme, setThemeState] = useState<ClientSettings["theme"]>(initialTheme ?? settings.current.get().theme);
  const [scheme, setScheme] = useState<Scheme>(resolveScheme(theme));

  // The palette and language are module-level, so apply them before any child renders.
  applyScheme(scheme);
  setLang(profile.language);

  useEffect(() => {
    let alive = true;
    (runtimeFactory ? runtimeFactory(settings.current!) : createRuntime(settings.current!, { forceMemory }))
      .then(async (r) => {
        const p = await r.app.profile.get();
        setCustomExerciseNames(await r.app.exercises.all());
        if (alive) {
          setProfile(p);
          setRt(r);
        }
      })
      .catch((e) => alive && setFailure(errorText(e)));
    return () => {
      alive = false;
    };
  }, [forceMemory]);

  // Background coach sends belong to the app, not to a screen: the coordinator starts with the runtime, pauses in the
  // background or offline, and resumes (polling at once) when the app returns.
  useEffect(() => {
    if (!rt) return;
    void rt.coordinator.start();
    const state = AppState.addEventListener("change", (s) => rt.coordinator.setForeground(s === "active"));
    const online = () => rt.coordinator.setOnline(true);
    const offline = () => rt.coordinator.setOnline(false);
    const hasWindow = typeof window !== "undefined" && typeof window.addEventListener === "function";
    if (hasWindow) {
      window.addEventListener("online", online);
      window.addEventListener("offline", offline);
    }
    // A saved answer may carry a new swap card: screens that list suggestions reload.
    const unsubscribe = rt.coordinator.subscribeDeliveries(() => setRev((r) => r + 1));
    return () => {
      unsubscribe();
      state.remove();
      if (hasWindow) {
        window.removeEventListener("online", online);
        window.removeEventListener("offline", offline);
      }
      rt.coordinator.stop();
    };
  }, [rt]);

  useEffect(() => {
    if (!rt) return;
    void rt.app.profile.get().then(setProfile);
    void rt.app.exercises.all().then(setCustomExerciseNames);
  }, [rt, rev]);

  useEffect(() => {
    setScheme(resolveScheme(theme));
    if (theme !== "system") return;
    const sub = Appearance.addChangeListener(({ colorScheme }) => setScheme(colorScheme === "light" ? "light" : "dark"));
    return () => sub.remove();
  }, [theme]);

  const setTheme = useCallback((next: ClientSettings["theme"]) => {
    settings.current!.save({ theme: next });
    setThemeState(next);
  }, []);
  const bump = useCallback(() => setRev((r) => r + 1), []);
  const toast = useCallback((text: string, tone: "info" | "error" = "info") => {
    const id = Date.now();
    setMessage({ text, tone, id });
    setTimeout(() => setMessage((m) => (m && m.id === id ? null : m)), 3500);
  }, []);

  const value = useMemo(() => (rt ? { rt, settings: settings.current!, rev, bump, profile, scheme, setTheme, toast } : null), [rt, rev, bump, profile, scheme, setTheme, toast]);

  if (failure) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: "center", padding: space.xl }}>
        <T v="h2">{t("Could not open your data")}</T>
        <T color={colors.muted}>{failure}</T>
      </View>
    );
  }
  if (!value) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  return (
    <Ctx.Provider value={value}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {/* Remount the tree when the language or palette changes so every string and color is refreshed. */}
      <Fragment key={`${profile.language}-${scheme}`}>{children}</Fragment>
      {message ? (
        <Pressable onPress={() => setMessage(null)} accessibilityLiveRegion="polite" style={{ position: "absolute", left: space.lg, right: space.lg, bottom: 96 }}>
          <View style={{ backgroundColor: message.tone === "error" ? colors.danger : colors.text, borderRadius: radius.md, padding: space.md, width: "100%", maxWidth: 520, alignSelf: "center" }}>
            <T color={message.tone === "error" ? "#FFFFFF" : colors.bg} style={{ fontWeight: "600" }}>{message.text}</T>
          </View>
        </Pressable>
      ) : null}
      {rt!.ephemeral ? (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, backgroundColor: colors.warn, paddingVertical: 2 }}>
          <T v="tiny" color="#2a1d00" style={{ textAlign: "center" }}>{t("Storage unavailable: data will not be kept after closing the app")}</T>
        </View>
      ) : null}
    </Ctx.Provider>
  );
}

/** Loads data through the services and reloads whenever `rev` changes. */
export function useData<T>(load: (rt: Runtime) => Promise<T>, deps: React.DependencyList = []): { data?: T; loading: boolean; error?: string; reload: () => void } {
  const { rt, rev } = useApp();
  const [state, setState] = useState<{ data?: T; loading: boolean; error?: string }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    load(rt)
      .then((data) => alive && setState({ data, loading: false }))
      .catch((e) => alive && setState((s) => ({ ...s, loading: false, error: errorText(e) })));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, rev, tick, ...deps]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

/** Runs a mutation, reports errors as a toast, and bumps the data revision on success. */
export function useAction() {
  const { bump, toast } = useApp();
  return useCallback(
    async <T,>(fn: () => Promise<T>, opts: { silent?: boolean } = {}): Promise<T | undefined> => {
      try {
        const out = await fn();
        bump();
        return out;
      } catch (e) {
        if (!opts.silent) toast(errorText(e), "error");
        return undefined;
      }
    },
    [bump, toast],
  );
}
