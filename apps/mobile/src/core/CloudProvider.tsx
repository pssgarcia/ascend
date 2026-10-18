import { emptySyncState, syncStorage, type SyncReport, type SyncState } from "@ascend/storage";
import type { Session } from "@supabase/supabase-js";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { t } from "../i18n";
import { useApp } from "./AppProvider";
import { cloudConfigured, supabase, supabaseRemote } from "./cloud";
import { createKvStore } from "./kvStore";
import { telemetry } from "./telemetry";

/** "foreign": the data on this phone belongs to another account; nothing syncs until the user chooses. */
export type SyncStatus = "off" | "signed_out" | "idle" | "syncing" | "error" | "foreign";

interface CloudValue {
  configured: boolean;
  email?: string;
  status: SyncStatus;
  lastSyncAt?: number;
  lastError?: string;
  lastReport?: SyncReport;
  /** True once the stored session (if any) has been read, so "signed out" is not a loading flash. */
  ready: boolean;
  signIn(email: string, password: string): Promise<void>;
  /** "confirm_email" when the project requires e-mail confirmation before the first sign-in. */
  signUp(email: string, password: string): Promise<"signed_in" | "confirm_email">;
  signOut(): Promise<void>;
  syncNow(): Promise<void>;
  /** Erases this phone's data and makes the signed-in account its owner (then downloads that account's data). */
  adoptDevice(): Promise<void>;
}

const CloudContext = createContext<CloudValue | null>(null);
// Created on first use; falls back to memory where no persistent store exists (tests, odd platforms).
let kvStore: ReturnType<typeof createKvStore> | undefined;
const kv = {
  get(key: string): string | null {
    return store().get(key);
  },
  set(key: string, value: string): void {
    store().set(key, value);
  },
};
function store(): ReturnType<typeof createKvStore> {
  if (kvStore) return kvStore;
  try {
    kvStore = createKvStore();
    kvStore.get('probe');
  } catch {
    const mem = new Map<string, string>();
    kvStore = { get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) };
  }
  return kvStore;
}
// Wait for a quiet moment after local changes; syncing walks the whole local database.
const DEBOUNCE_MS = 15000;

const stateKey = (userId: string) => `sync-state:${userId}`;
function loadState(userId: string): SyncState {
  try {
    const raw = kv.get(stateKey(userId));
    return raw ? (JSON.parse(raw) as SyncState) : emptySyncState();
  } catch {
    return emptySyncState();
  }
}

const DELETIONS_KEY = "sync-deletions";
function pendingDeletions(): string[] {
  try {
    return JSON.parse(kv.get(DELETIONS_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}
/** Documents removed on purpose on this device; the next sync removes them from the cloud too. */
export function queueCloudDeletions(keys: readonly string[]): void {
  if (keys.length === 0) return;
  kv.set(DELETIONS_KEY, JSON.stringify([...new Set([...pendingDeletions(), ...keys])]));
}

// Which account the data on this phone belongs to. Set by the first successful sync; a different account never
// syncs against it (that would copy one person's workouts into someone else's account).
const OWNER_KEY = "local-data-owner";

const PROMPT_KEY = "login-prompt-dismissed";
export const loginPromptDismissed = (): boolean => kv.get(PROMPT_KEY) === "1";
export const dismissLoginPrompt = (): void => kv.set(PROMPT_KEY, "1");

/** Account + background sync. Local data stays usable offline and when signed out. */
export function CloudProvider({ children }: { children: React.ReactNode }) {
  const { rt, rev, bump, toast } = useApp();
  const configured = cloudConfigured() && !rt.ephemeral;
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!configured);
  const [status, setStatus] = useState<SyncStatus>(configured ? "signed_out" : "off");
  const [lastSyncAt, setLastSyncAt] = useState<number>();
  const [lastError, setLastError] = useState<string>();
  const [lastReport, setLastReport] = useState<SyncReport>();
  const running = useRef(false);
  const again = useRef(false);
  const ownBump = useRef(false);

  useEffect(() => {
    if (!configured) return;
    const db = supabase();
    void db.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      .finally(() => setReady(true));
    const { data } = db.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, [configured]);

  const syncNow = useCallback(async () => {
    const userId = session?.user.id;
    if (!configured || !userId) return;
    if (running.current) {
      again.current = true;
      return;
    }
    const owner = kv.get(OWNER_KEY);
    if (owner && owner !== userId) {
      setStatus("foreign");
      return;
    }
    running.current = true;
    setStatus("syncing");
    try {
      do {
        again.current = false;
        const deletions = pendingDeletions();
        const { state, report } = await syncStorage(rt.storage, supabaseRemote(supabase()), loadState(userId), Date.now(), { deletions });
        kv.set(stateKey(userId), JSON.stringify(state));
        if (!kv.get(OWNER_KEY)) kv.set(OWNER_KEY, userId);
        // Sync writes straight to storage; drop cached history lookups so placeholders see the new data.
        rt.app.history.invalidate();
        if (deletions.length > 0) kv.set(DELETIONS_KEY, JSON.stringify(pendingDeletions().filter((k) => !deletions.includes(k))));
        setLastReport(report);
        setLastSyncAt(Date.now());
        setLastError(undefined);
        if (report.applied > 0) {
          ownBump.current = true;
          bump();
        }
      } while (again.current);
      setStatus("idle");
    } catch (e) {
      setLastError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    } finally {
      running.current = false;
    }
  }, [configured, session, rt, bump]);

  // Anonymous "app in use today" report (D68): once the stored session is known, and on every return to the app (a
  // new day, or a sign-in, sends again; otherwise it is a no-op).
  useEffect(() => {
    if (!ready) return;
    const ping = () => void telemetry().ping(!!session);
    ping();
    const sub = AppState.addEventListener("change", (s) => s === "active" && ping());
    return () => sub.remove();
  }, [ready, session]);

  useEffect(() => {
    if (status === "foreign") toast(t("This phone has another account's data. Open Settings → Account to choose what to do."), "error");
  }, [status, toast]);

  // Sync on sign-in / app start, when the app comes back to the foreground, and shortly after local changes.
  useEffect(() => {
    if (session) void syncNow();
    else if (configured) setStatus("signed_out");
  }, [session, configured, syncNow]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && void syncNow());
    return () => sub.remove();
  }, [syncNow]);
  useEffect(() => {
    if (!session) return;
    if (ownBump.current) {
      ownBump.current = false;
      return;
    }
    const id = setTimeout(async () => {
      // Never sync in the middle of a workout: it competes with logging sets. Finishing triggers a sync.
      if (await rt.storage.session.load()) return;
      void syncNow();
    }, DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [rev, session, syncNow, rt]);

  const value = useMemo<CloudValue>(
    () => ({
      configured,
      email: session?.user.email ?? undefined,
      status,
      lastSyncAt,
      lastError,
      lastReport,
      ready,
      async signIn(email, password) {
        const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw new Error(error.message);
      },
      async signUp(email, password) {
        const { data, error } = await supabase().auth.signUp({ email: email.trim(), password });
        if (error) throw new Error(error.message);
        return data.session ? "signed_in" : "confirm_email";
      },
      async signOut() {
        await supabase().auth.signOut();
        // Coach chats are not synced and may hold health details: they leave with the account, never pass to the next one.
        rt.chats.clear();
        setSession(null);
      },
      syncNow,
      async adoptDevice() {
        const userId = session?.user.id;
        if (!userId) return;
        await rt.storage.wipe();
        rt.chats.clear();
        rt.app.history.invalidate();
        kv.set(DELETIONS_KEY, "[]");
        kv.set(stateKey(userId), JSON.stringify(emptySyncState()));
        kv.set(OWNER_KEY, userId);
        bump();
        setStatus("idle");
        await syncNow();
      },
    }),
    [configured, ready, session, status, lastSyncAt, lastError, lastReport, syncNow, rt, bump],
  );
  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}

const OFF: CloudValue = {
  configured: false,
  status: "off",
  ready: true,
  signIn: async () => {},
  signUp: async () => "signed_in",
  signOut: async () => {},
  syncNow: async () => {},
  adoptDevice: async () => {},
};

/** Cloud state; outside the provider (tests, or no project configured) cloud features are simply off. */
export function useCloud(): CloudValue {
  return useContext(CloudContext) ?? OFF;
}
