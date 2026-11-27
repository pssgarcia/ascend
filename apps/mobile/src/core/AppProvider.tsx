import { defaultProfile, type ExerciseDefinition, type UserProfile } from "@ascend/domain";
import { StatusBar } from "expo-status-bar";
import React, { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Appearance, Pressable, View } from "react-native";
import { getLang, setLang, t } from "../i18n";
import { errorText } from "../i18n/errors";
import { T } from "../ui/kit";
import { applyScheme, colors, radius, space, type Scheme } from "../ui/theme";
import { createClientSettings, type ClientSettings, type ClientSettingsStore } from "./clientSettings";
import { createRuntime, type Runtime } from "./runtime";
import { byDisplayName, setCustomExerciseNames } from "../lib/names";

interface AppContextValue {
  rt: Runtime;
  settings: ClientSettingsStore;
  /** Increments after every data change so screens reload. */
  rev: number;
  bump: () => void;
  profile: UserProfile;
  /**
   * The whole exercise catalog (library + custom, archived included), sorted by the name in the app language. Kept in
   * memory from start-up and refreshed after every change, so lists and pickers render it at once, without a load.
   */
  exercises: ExerciseDefinition[];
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

/** Same catalog (the library objects never change; custom ones are compared by content), so no re-sort or re-render. */
const sameCatalog = (a: readonly ExerciseDefinition[], b: readonly ExerciseDefinition[]): boolean =>
  a.length === b.length && a.every((d, i) => d === b[i] || JSON.stringify(d) === JSON.stringify(b[i]));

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
  const [catalog, setCatalog] = useState<ExerciseDefinition[]>([]);
  const applyCatalog = useCallback((all: ExerciseDefinition[]) => {
    setCustomExerciseNames(all);
    setCatalog((prev) => (sameCatalog(prev, all) ? prev : all));
  }, []);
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
        const all = await r.app.exercises.all();
        if (alive) {
          applyCatalog(all);
          setProfile(p);
          setRt(r);
        }
      })
      .catch((e) => alive && setFailure(errorText(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the runtime is built once per storage mode, not per render.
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
    void rt.app.exercises.all().then(applyCatalog);
  }, [rt, rev, applyCatalog]);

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

  // eslint-disable-next-line react-hooks/exhaustive-deps -- the sort follows the language (module-level, set above)
  const exercises = useMemo(() => byDisplayName(catalog), [catalog, profile.language]);
  const value = useMemo(() => (rt ? { rt, settings: settings.current!, rev, bump, profile, exercises, scheme, setTheme, toast } : null), [rt, rev, bump, profile, exercises, scheme, setTheme, toast]);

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

// Last result of each cached `useData`, per runtime (a new runtime, e.g. in each test, starts empty).
const dataCache = new WeakMap<Runtime, Map<string, unknown>>();
const cacheOf = (rt: Runtime): Map<string, unknown> => {
  let m = dataCache.get(rt);
  if (!m) dataCache.set(rt, (m = new Map()));
  return m;
};
// Cached data can hold names in the app language.
const fullKey = (key: string) => `${getLang()}:${key}`;

/** Loads a screen's data ahead of time (e.g. the other tabs at start-up), so the screen opens already filled. */
export function prefetchData<T>(rt: Runtime, cacheKey: string, load: (rt: Runtime) => Promise<T>): void {
  const key = fullKey(cacheKey);
  if (cacheOf(rt).has(key)) return;
  load(rt).then((data) => cacheOf(rt).set(key, data), () => undefined);
}

/**
 * Loads data through the services and reloads whenever `rev` changes. With a `cacheKey`, the screen opens at once
 * with the last result (stale-while-revalidate) and refreshes it in the background; `loading` is then only true the
 * very first time.
 */
export function useData<T>(
  load: (rt: Runtime) => Promise<T>,
  deps: React.DependencyList = [],
  opts: { cacheKey?: string } = {},
): { data?: T; loading: boolean; error?: string; reload: () => void } {
  const { rt, rev } = useApp();
  const key = opts.cacheKey === undefined ? undefined : fullKey(opts.cacheKey);
  const fromCache = (): { data?: T; loading: boolean } => (key !== undefined && cacheOf(rt).has(key) ? { data: cacheOf(rt).get(key) as T, loading: false } : { loading: true });
  const [state, setState] = useState<{ data?: T; loading: boolean; error?: string }>(fromCache);
  // A new key (e.g. another day on the diet tab) shows that key's cached result right away, when there is one.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    const cached = fromCache();
    if (!cached.loading) setState(cached);
  }
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    load(rt)
      .then((data) => {
        if (key !== undefined) cacheOf(rt).set(key, data);
        if (alive) setState({ data, loading: false });
      })
      .catch((e) => alive && setState((s) => ({ ...s, loading: false, error: errorText(e) })));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, rev, tick, key, ...deps]);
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
