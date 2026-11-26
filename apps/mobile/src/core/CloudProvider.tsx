import { defaultProfile, normalizeDisplayName, type Storage, type UserProfile } from "@ascend/domain";
import { emptySyncState, syncStorage, type SyncReport, type SyncState } from "@ascend/storage";
import type { Session } from "@supabase/supabase-js";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { t } from "../i18n";
import { useApp } from "./AppProvider";
import { cloudConfigured, supabase, supabaseRemote } from "./cloud";
import { createKvStore } from "./kvStore";
import { telemetry } from "./telemetry";

/**
 * "foreign": the data on this phone belongs to another account; "unclaimed": it belongs to no account yet. Either way
 * nothing syncs until the user chooses.
 */
export type SyncStatus = "off" | "signed_out" | "idle" | "syncing" | "error" | "foreign" | "unclaimed";

export interface SignOutOptions {
  /**
   * Also erase this device's workouts, diet, body weight, profile and sync state, once a last sync has backed them up.
   * When that sync fails nothing is erased and nobody is signed out: the result is "not_backed_up".
   */
  removeData?: boolean;
  /** Erase even when the last sync fails: the user accepted losing the changes that are not in the account. */
  discardUnsynced?: boolean;
}

interface CloudValue {
  configured: boolean;
  email?: string;
  /** Supabase auth user id of the signed-in account (the owner-only coach gate compares it; the server checks it again). */
  userId?: string;
  /** Name stored on the account (auth user metadata `full_name`); mirrors the profile's display name. */
  accountName?: string;
  status: SyncStatus;
  lastSyncAt?: number;
  lastError?: string;
  lastReport?: SyncReport;
  /** True once the stored session (if any) has been read, so "signed out" is not a loading flash. */
  ready: boolean;
  signIn(email: string, password: string): Promise<void>;
  /** "confirm_email" when the project requires e-mail confirmation before the first sign-in. */
  signUp(email: string, password: string, name: string): Promise<"signed_in" | "confirm_email">;
  /** Signs out this device only (other devices stay signed in). */
  signOut(options?: SignOutOptions): Promise<"signed_out" | "not_backed_up">;
  /** True when every local change reached the account. */
  syncNow(): Promise<boolean>;
  /** Erases this phone's data and makes the signed-in account its owner (then downloads that account's data). */
  adoptDevice(): Promise<void>;
  /** Keeps this phone's data (it belonged to no account) and makes the signed-in account its owner, then syncs. */
  claimDevice(): Promise<void>;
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
/** Device key-value store shared by the account features (sync state, prompts, cached plan). */
export const cloudKv: { get(key: string): string | null; set(key: string, value: string): void } = kv;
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

// Which account the data on this phone belongs to. The owner lives in the storage next to the data (so wiping the data
// clears it), is set at sign-in before any sync, and a different account never syncs against it (that would copy one
// person's workouts into someone else's account). OWNER_KEY is where older versions kept it; read once, then emptied.
const OWNER_KEY = "local-data-owner";

async function deviceOwner(storage: Storage): Promise<string | undefined> {
  const owner = await storage.owner.get();
  if (owner) return owner;
  const legacy = kv.get(OWNER_KEY);
  if (!legacy) return undefined;
  await storage.owner.set(legacy);
  kv.set(OWNER_KEY, "");
  return legacy;
}

/** A profile with anything set (a name, body weight, injuries, even the language) is someone's data. */
function profileFilledIn(profile: UserProfile | undefined): boolean {
  if (!profile) return false;
  const base: Record<string, unknown> = { ...defaultProfile() };
  return Object.entries(profile).some(([field, value]) => value !== undefined && JSON.stringify(value) !== JSON.stringify(base[field]));
}

async function hasLocalData(storage: Storage): Promise<boolean> {
  const lists = await Promise.all([
    storage.history.listWorkouts({ includeDeleted: true }),
    storage.routines.list({ includeArchived: true }),
    storage.routines.folders.list(),
    storage.programs.list(),
    storage.exercises.list(),
    storage.recommendations.list(),
    storage.diet.protocols.list(),
    storage.diet.days.list(),
  ]);
  return lists.some((list) => list.length > 0) || profileFilledIn(await storage.profile.get());
}

/**
 * Makes an empty device nobody owns this account's. The account's sync state starts over: one left from an earlier
 * session on this device would read the missing documents as deleted here and delete them from the cloud.
 */
async function bindEmptyDevice(storage: Storage, userId: string): Promise<boolean> {
  if (await hasLocalData(storage)) return false;
  kv.set(stateKey(userId), JSON.stringify(emptySyncState()));
  await storage.owner.set(userId);
  return true;
}

const NAME_PROMPT_KEY = "name-prompt-dismissed";
export const namePromptDismissed = (): boolean => kv.get(NAME_PROMPT_KEY) === "1";
export const dismissNamePrompt = (): void => kv.set(NAME_PROMPT_KEY, "1");

const PROMPT_KEY = "login-prompt-dismissed";
export const loginPromptDismissed = (): boolean => kv.get(PROMPT_KEY) === "1";
export const dismissLoginPrompt = (): void => kv.set(PROMPT_KEY, "1");

/** Account + background sync. Local data stays usable offline and when signed out. */
export function CloudProvider({ children }: { children: React.ReactNode }) {
  const { rt, rev, bump, toast, profile } = useApp();
  const configured = cloudConfigured() && !rt.ephemeral;
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!configured);
  const [status, setStatus] = useState<SyncStatus>(configured ? "signed_out" : "off");
  const [lastSyncAt, setLastSyncAt] = useState<number>();
  const [lastError, setLastError] = useState<string>();
  const [lastReport, setLastReport] = useState<SyncReport>();
  const running = useRef(false);
  const again = useRef(false);
  // Settles when the sync in progress ends, so a sign-out that erases data can wait for it.
  const inflight = useRef<Promise<void>>(undefined);
  const synced = useRef(false);
  // No sync (and so no re-binding of the device) between the start of a sign-out and the session being dropped.
  const signingOut = useRef(false);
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

  const syncNow = useCallback(async (): Promise<boolean> => {
    const userId = session?.user.id;
    if (!configured || !userId || signingOut.current) return false;
    if (running.current) {
      // The sync in progress runs once more and covers this request.
      again.current = true;
      await inflight.current;
      return synced.current;
    }
    running.current = true;
    let ok = false;
    let release!: () => void;
    inflight.current = new Promise<void>((resolve) => (release = resolve));
    try {
      // Bind the device before anything is pulled or pushed: only an empty device may become this account's.
      const owner = await deviceOwner(rt.storage);
      if (owner && owner !== userId) {
        setStatus("foreign");
        return false;
      }
      if (!owner && !(await bindEmptyDevice(rt.storage, userId))) {
        setStatus("unclaimed");
        return false;
      }
      setStatus("syncing");
      do {
        again.current = false;
        const deletions = pendingDeletions();
        const { state, report } = await syncStorage(rt.storage, supabaseRemote(supabase()), loadState(userId), Date.now(), { deletions });
        kv.set(stateKey(userId), JSON.stringify(state));
        // Sync writes straight to storage; drop cached history lookups so placeholders see the new data.
        rt.app.history.invalidate();
        if (deletions.length > 0) kv.set(DELETIONS_KEY, JSON.stringify(pendingDeletions().filter((k) => !deletions.includes(k))));
        setLastReport(report);
        setLastSyncAt(Date.now());
        setLastError(undefined);
        ok = !report.skipped.some((doc) => doc.direction === "push");
        if (report.applied > 0) {
          ownBump.current = true;
          bump();
        }
      } while (again.current);
      setStatus("idle");
    } catch (e) {
      ok = false;
      setLastError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    } finally {
      synced.current = ok;
      running.current = false;
      release();
    }
    return ok;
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

  // Keep the account name and the profile's display name in step (D71). After a sync, so a name typed on another phone
  // has arrived: a profile without a name takes the account's (it was given at sign-up, maybe on another device); a
  // profile name the account does not have yet is sent to the account.
  const accountName = normalizeDisplayName(session?.user.user_metadata?.full_name as string | undefined);
  useEffect(() => {
    if (!session || status !== "idle" || !lastSyncAt) return;
    const local = profile.displayName;
    if (!local && accountName) {
      void rt.app.profile.save({ displayName: accountName }).then(bump, () => {});
    } else if (local && local !== accountName) {
      // onAuthStateChange("USER_UPDATED") brings the new metadata back into the session.
      void supabase().auth.updateUser({ data: { full_name: local } }).catch(() => {});
    }
  }, [session, status, lastSyncAt, profile.displayName, accountName, rt, bump]);

  useEffect(() => {
    if (status === "foreign") toast(t("This phone has another account's data. Open Settings → Account to choose what to do."), "error");
    if (status === "unclaimed") toast(t("This phone has data that is not in any account. Open Settings → Account to choose what to do."), "error");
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
      userId: session?.user.id,
      accountName,
      status,
      lastSyncAt,
      lastError,
      lastReport,
      ready,
      async signIn(email, password) {
        const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw new Error(error.message);
      },
      async signUp(email, password, name) {
        const fullName = normalizeDisplayName(name);
        const { data, error } = await supabase().auth.signUp({ email: email.trim(), password, options: fullName ? { data: { full_name: fullName } } : undefined });
        if (error) throw new Error(error.message);
        // The name lives in the profile too, so it shows before the first sync; only on a device that is this account's
        // (elsewhere, or before the e-mail is confirmed, the first sync brings it from the account).
        const userId = data.session?.user.id;
        if (fullName && userId) {
          const owner = (await deviceOwner(rt.storage)) ?? ((await bindEmptyDevice(rt.storage, userId)) ? userId : undefined);
          if (owner === userId) {
            await rt.app.profile.save({ displayName: fullName });
            bump();
          }
        }
        return data.session ? "signed_in" : "confirm_email";
      },
      async signOut(options) {
        // Removal waits for the latest changes to reach the account, unless the user chose to lose them.
        if (options?.removeData && !options.discardUnsynced && !(await syncNow())) return "not_backed_up";
        const userId = session?.user.id;
        signingOut.current = true;
        try {
          // This device only: the person's other phones and browsers stay signed in.
          const { error } = await supabase().auth.signOut({ scope: "local" });
          // supabase-js drops the local session even when the /logout request fails: then the sign-out did happen.
          if (error && (await supabase().auth.getSession()).data.session) throw new Error(error.message);
          // Coach chats are not synced and may hold health details: they leave with the account, never pass to the next one.
          rt.chats.clear();
          if (options?.removeData) {
            // A sync still running would write the cloud copy back after the wipe.
            await inflight.current;
            await rt.storage.wipe();
            kv.set(DELETIONS_KEY, "[]");
            kv.set(OWNER_KEY, "");
            if (userId) kv.set(stateKey(userId), "");
            rt.app.history.invalidate();
            bump();
          }
          setSession(null);
          return "signed_out";
        } finally {
          signingOut.current = false;
        }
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
        kv.set(OWNER_KEY, "");
        await rt.storage.owner.set(userId);
        bump();
        // The last sync was the previous account's: the name check (D71) waits for this account's sync, so the erased
        // profile still on screen is never sent to this account.
        setLastSyncAt(undefined);
        setStatus("idle");
        await syncNow();
      },
      async claimDevice() {
        const userId = session?.user.id;
        if (!userId) return;
        // Only a device nobody owns can be claimed: another account's data is never merged into this one.
        if (await deviceOwner(rt.storage)) return;
        kv.set(stateKey(userId), JSON.stringify(emptySyncState()));
        await rt.storage.owner.set(userId);
        setStatus("idle");
        await syncNow();
      },
    }),
    [configured, ready, session, accountName, status, lastSyncAt, lastError, lastReport, syncNow, rt, bump],
  );
  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}

const OFF: CloudValue = {
  configured: false,
  status: "off",
  ready: true,
  signIn: async () => {},
  signUp: async () => "signed_in",
  signOut: async () => "signed_out",
  syncNow: async () => false,
  adoptDevice: async () => {},
  claimDevice: async () => {},
};

/** Cloud state; outside the provider (tests, or no project configured) cloud features are simply off. */
export function useCloud(): CloudValue {
  return useContext(CloudContext) ?? OFF;
}
