import "./polyfills";
import { createAppServices, type AppServices } from "@ascend/app";
import type { IdGenerator, Storage } from "@ascend/domain";
import { systemClock } from "@ascend/domain";
import { createIndexedDbStorage, createMemoryStorage, createSqliteStorage } from "@ascend/storage";
import { CoachService, RemoteCoach, type CoachRequestMetadata } from "@ascend/tutor";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { openSqliteDriver } from "./sqliteDriver";
import type { ClientSettingsStore } from "./clientSettings";
import { createCoachChats, type CoachChats } from "./coachChats";
import { expoRequestMetadata } from "./coachRequestMetadata";
import { createKvStore, type KvStore } from "./kvStore";
import { cloudConfigured, supabase } from "./cloud";

export interface Runtime {
  storage: Storage;
  app: AppServices;
  coach: CoachService;
  /** The AI coach server; questions are signed with the user's Supabase session. */
  coachServer: RemoteCoach;
  /** Coach conversations on this device. */
  chats: CoachChats;
  /** True when persistent storage was unavailable and data lives in memory only. */
  ephemeral: boolean;
}

// Database names keep the pre-rename id ("aft") so data already on phones is not lost.
const ids: IdGenerator = { next: () => Crypto.randomUUID() };

export async function createRuntime(settings: ClientSettingsStore, opts: { forceMemory?: boolean; dbName?: string; accessToken?: () => Promise<string | undefined>; requestMetadata?: () => CoachRequestMetadata } = {}): Promise<Runtime> {
  let storage: Storage;
  let ephemeral = false;
  try {
    if (opts.forceMemory) throw new Error("memory requested");
    storage = Platform.OS === "web" ? await createIndexedDbStorage(opts.dbName ?? "aft") : await createSqliteStorage(await openSqliteDriver(opts.dbName ?? "aft.db"));
  } catch {
    storage = createMemoryStorage();
    ephemeral = true;
  }
  const deps = { storage, clock: systemClock, ids };
  const app = createAppServices(deps);
  const accessToken = opts.accessToken ?? signedInToken;
  const requestMetadata = opts.requestMetadata ?? expoRequestMetadata();
  const coachServer = new RemoteCoach(() => ({ endpoint: settings.get().coachUrl, accessToken, requestMetadata }));
  const coach = new CoachService({
    history: storage.history,
    plans: {
      routines: () => app.routines.list(),
      programs: () => app.routines.programs(),
      profile: () => app.profile.get(),
      exercises: () => app.exercises.all(),
    },
    recommendations: storage.recommendations,
    backend: coachServer,
    clock: systemClock,
    ids,
    tzOffsetMinutes: -new Date().getTimezoneOffset(),
  });
  return { storage, app, coach, coachServer, chats: createCoachChats(opts.forceMemory ? memoryKv() : deviceKv()), ephemeral };
}

/** The signed-in user's access token (refreshed by supabase-js when needed); undefined when signed out. */
async function signedInToken(): Promise<string | undefined> {
  if (!cloudConfigured()) return undefined;
  const { data } = await supabase().auth.getSession();
  return data.session?.access_token;
}

function memoryKv(): KvStore {
  const mem = new Map<string, string>();
  return { get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) };
}

function deviceKv(): KvStore {
  try {
    return createKvStore();
  } catch {
    return memoryKv();
  }
}
