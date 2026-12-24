import { defaultProfile, normalizeDisplayName, type Storage, type UserProfile } from "@ascend/domain";
import { emptySyncState, syncStorage, type SyncReport, type SyncState } from "@ascend/storage";
import type { Session } from "@supabase/supabase-js";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { t } from "../i18n";
import { googleSignInUrl, OAUTH_CALLBACK_PATH } from "../lib/oauthLink";
import { passwordResetRedirect } from "../lib/recoveryLink";
import { useApp } from "./AppProvider";
import { cloudConfigured, supabase, supabaseRemote } from "./cloud";
import { createKvStore } from "./kvStore";
import { ASCEND_PUBLIC_BASE_URL } from "./publicBaseUrl";
import { telemetry } from "./telemetry";

/** "foreign": the data on this phone belongs to another account; nothing syncs until the user chooses. */
export type SyncStatus = "off" | "signed_out" | "idle" | "syncing" | "error" | "foreign";
const SIGNUP_SOURCES = ["landing", "instagram", "workout"] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];

/** The `from` query parameter of a sign-up address, when it names a known source. */
export const signupSourceFrom = (from: unknown): SignupSource | undefined => SIGNUP_SOURCES.find((source) => source === from);

export interface SignOutOptions {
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
  /**
   * "confirm_email" when the project requires e-mail confirmation before the first sign-in. `source` is kept in the
   * account metadata as `signup_source`, to count sign-ups that came from the landing (`landing.md` L22).
   */
  signUp(email: string, password: string, name: string, source?: SignupSource): Promise<"signed_in" | "confirm_email">;
  /**
   * Signs out this device only (other devices stay signed in) and erases the account's data from it (D127), once a
   * last sync has backed it up. When that sync fails nothing is erased and nobody is signed out: "not_backed_up".
   * Another account's data (status "foreign") is not this account's to erase and stays.
   */
  signOut(options?: SignOutOptions): Promise<"signed_out" | "not_backed_up">;
  /**
   * Deletes the account and everything it keeps in the cloud for good (#127, migration 0019), then leaves this device
   * as a sign-out does, without the last sync: the account's data here is erased, another account's stays.
   */
  deleteAccount(): Promise<void>;
  /** E-mails a link to set a new password (#126). Succeeds the same whether or not the address has an account. */
  requestPasswordReset(email: string): Promise<void>;
  /**
   * Leaves for Google's sign-in (#128); the person comes back on `/auth-callback`, which opens the session. On the web
   * the page itself navigates away; in the app the system browser opens and a deep link brings the session back.
   */
  signInWithGoogle(): Promise<void>;
  /** Signs in with the session a link brought: a password reset link (#126) or the return from Google (#128). */
  openSession(accessToken: string, refreshToken: string): Promise<void>;
  /** Opens the session of the ID token Google sent back to this browser (#141). */
  openGoogleSession(idToken: string): Promise<void>;
  setPassword(password: string): Promise<void>;
  /** True when every local change reached the account. */
  syncNow(): Promise<boolean>;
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

const GOOGLE_NONCE_KEY = "google-nonce";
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

/** Whether anything was saved on this device (the workout in progress aside). */
export async function hasLocalData(storage: Storage): Promise<boolean> {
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
 * Makes a device nobody owns this account's, with whatever data it holds (D127): the next sync merges it with the
 * account's. The account's sync state starts over: one left from an earlier session on this device would read the
 * missing documents as deleted here and delete them from the cloud.
 */
async function bindUnownedDevice(storage: Storage, userId: string): Promise<void> {
  kv.set(stateKey(userId), JSON.stringify(emptySyncState()));
  await storage.owner.set(userId);
}

const NAME_PROMPT_KEY = "name-prompt-dismissed";
export const namePromptDismissed = (): boolean => kv.get(NAME_PROMPT_KEY) === "1";
export const dismissNamePrompt = (): void => kv.set(NAME_PROMPT_KEY, "1");

/** Account + background sync. Local data stays usable offline. */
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
      // Bind the device before anything is pulled or pushed: another account's data never syncs into this one.
      const owner = await deviceOwner(rt.storage);
      if (owner && owner !== userId) {
        setStatus("foreign");
        return false;
      }
      if (!owner) await bindUnownedDevice(rt.storage, userId);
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

  // The auth e-mails (reset password, confirm sign-up…) are Supabase templates that pick their language from the
  // account's metadata (#135): it follows the profile's language, after this account's sync like the name above.
  const accountLanguage = session?.user.user_metadata?.language as string | undefined;
  useEffect(() => {
    if (!session || status !== "idle" || !lastSyncAt || profile.language === accountLanguage) return;
    void supabase().auth.updateUser({ data: { language: profile.language } }).catch(() => {});
  }, [session, status, lastSyncAt, profile.language, accountLanguage]);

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

  // Drops the session on this device and, when the data on it is the account's, erases it (D127).
  const leave = useCallback(
    async (userId: string | undefined, removeData: boolean) => {
      signingOut.current = true;
      try {
        // This device only: the person's other phones and browsers stay signed in.
        const { error } = await supabase().auth.signOut({ scope: "local" });
        // supabase-js drops the local session even when the /logout request fails: then the sign-out did happen.
        if (error && (await supabase().auth.getSession()).data.session) throw new Error(error.message);
        // Coach chats are not synced and may hold health details: they leave with the account, never pass to the next one.
        rt.chats.clear();
        if (removeData) {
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
      } finally {
        signingOut.current = false;
      }
    },
    [rt, bump],
  );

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
      async signUp(email, password, name, source) {
        const fullName = normalizeDisplayName(name);
        // The language goes with the account from the start: the confirmation e-mail is written in it (#135).
        const metadata = { language: profile.language, ...(fullName ? { full_name: fullName } : {}), ...(source ? { signup_source: source } : {}) };
        const { data, error } = await supabase().auth.signUp({ email: email.trim(), password, options: { data: metadata } });
        if (error) throw new Error(error.message);
        // The name lives in the profile too, so it shows before the first sync; only on a device that is this account's
        // (elsewhere, or before the e-mail is confirmed, the first sync brings it from the account).
        const userId = data.session?.user.id;
        if (fullName && userId) {
          let owner = await deviceOwner(rt.storage);
          if (!owner) {
            await bindUnownedDevice(rt.storage, userId);
            owner = userId;
          }
          if (owner === userId) {
            await rt.app.profile.save({ displayName: fullName });
            bump();
          }
        }
        return data.session ? "signed_in" : "confirm_email";
      },
      async signOut(options) {
        const userId = session?.user.id;
        const owner = await deviceOwner(rt.storage);
        const removeData = !owner || owner === userId;
        // Removal waits for the latest changes to reach the account, unless the user chose to lose them.
        if (removeData && !options?.discardUnsynced && !(await syncNow())) return "not_backed_up";
        await leave(userId, removeData);
        return "signed_out";
      },
      async deleteAccount() {
        const userId = session?.user.id;
        if (!userId) return;
        const owner = await deviceOwner(rt.storage);
        signingOut.current = true;
        try {
          const { error } = await supabase().rpc("delete_my_account");
          if (error) throw new Error(error.message);
        } finally {
          signingOut.current = false;
        }
        await leave(userId, !owner || owner === userId);
      },
      async requestPasswordReset(email) {
        const origin = Platform.OS === "web" ? globalThis.location?.origin : undefined;
        const { error } = await supabase().auth.resetPasswordForEmail(email.trim(), { redirectTo: passwordResetRedirect(origin, ASCEND_PUBLIC_BASE_URL) });
        if (error) throw new Error(error.message);
      },
      async signInWithGoogle() {
        const web = Platform.OS === "web";
        // Google sends people back only to the production address; previews, localhost and the installed app go through Supabase.
        if (web && globalThis.location?.origin === ASCEND_PUBLIC_BASE_URL) {
          const nonce = Crypto.randomUUID();
          kv.set(GOOGLE_NONCE_KEY, nonce);
          globalThis.location.assign(googleSignInUrl(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce)));
          return;
        }
        const redirectTo = web ? `${globalThis.location?.origin}/${OAUTH_CALLBACK_PATH}` : Linking.createURL(OAUTH_CALLBACK_PATH);
        const { data, error } = await supabase().auth.signInWithOAuth({
          provider: "google",
          // Always the account chooser: on a shared browser the last Google account is not necessarily this person's.
          options: { redirectTo, skipBrowserRedirect: !web, queryParams: { prompt: "select_account" } },
        });
        if (error) throw new Error(error.message);
        if (!web && data.url) await Linking.openURL(data.url);
      },
      async openSession(accessToken, refreshToken) {
        const { error } = await supabase().auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        if (error) throw new Error(error.message);
      },
      async openGoogleSession(idToken) {
        const nonce = kv.get(GOOGLE_NONCE_KEY);
        kv.set(GOOGLE_NONCE_KEY, "");
        if (!nonce) throw new Error(t("This sign-in did not start in this browser. Try again."));
        const { error } = await supabase().auth.signInWithIdToken({ provider: "google", token: idToken, nonce });
        if (error) throw new Error(error.message);
      },
      async setPassword(password) {
        const { error } = await supabase().auth.updateUser({ password });
        if (error) throw new Error(error.message);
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
    }),
    [configured, ready, session, accountName, status, lastSyncAt, lastError, lastReport, syncNow, leave, rt, bump, profile.language],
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
  deleteAccount: async () => {},
  requestPasswordReset: async () => {},
  signInWithGoogle: async () => {},
  openSession: async () => {},
  openGoogleSession: async () => {},
  setPassword: async () => {},
  syncNow: async () => false,
  adoptDevice: async () => {},
};

/** Cloud state; outside the provider (tests, or no project configured) cloud features are simply off. */
export function useCloud(): CloudValue {
  return useContext(CloudContext) ?? OFF;
}
