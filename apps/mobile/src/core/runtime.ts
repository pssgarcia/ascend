import "./polyfills";
import { createAppServices, type AppServices } from "@ascend/app";
import type { IdGenerator, Storage } from "@ascend/domain";
import { systemClock } from "@ascend/domain";
import { createIndexedDbStorage, createMemoryStorage, createSqliteStorage } from "@ascend/storage";
import { CoachService, GatewayError, RemoteCoach, type CoachRequestMetadata } from "@ascend/tutor";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { openSqliteDriver } from "./sqliteDriver";
import type { ClientSettingsStore } from "./clientSettings";
import { createCoachChats, type CoachChats } from "./coachChats";
import { createGenerationClient } from "./coachGenerationClient";
import { createCoachGenerationCoordinator, createTabLock, type CoachGenerationCoordinator } from "./coachGenerationCoordinator";
import { expoRequestMetadata } from "./coachRequestMetadata";
import { errorText } from "../i18n/errors";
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
  /** Owns background coach sends for the whole app lifetime (started by AppProvider, not by a screen). */
  coordinator: CoachGenerationCoordinator;
  /** True when persistent storage was unavailable and data lives in memory only. */
  ephemeral: boolean;
}

// Database names keep the pre-rename id ("aft") so data already on phones is not lost.
const ids: IdGenerator = { next: () => Crypto.randomUUID() };

export async function createRuntime(settings: ClientSettingsStore, opts: { forceMemory?: boolean; dbName?: string; accessToken?: () => Promise<string | undefined>; requestMetadata?: () => CoachRequestMetadata; ownerId?: () => Promise<string | undefined>; kv?: KvStore } = {}): Promise<Runtime> {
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
  const kv = opts.kv ?? (opts.forceMemory ? memoryKv() : deviceKv());
  const chats = createCoachChats(kv);
  const coordinator = createCoachGenerationCoordinator({
    chats,
    client: createGenerationClient({ endpoint: () => settings.get().coachUrl, accessToken, requestMetadata }),
    owner: opts.ownerId ?? signedInUserId,
    // An answer is acknowledged to the server (which then deletes it) only when this store survives a restart.
    durable: () => kv.durable === true,
    buildContext: () => coach.buildContext(),
    materialize: async (answer, o) => {
      const r = await coach.materializeAnswer(answer, { recommendationId: o.recommendationId });
      // A swap dropped for a compatibility reason is worth a line; one dropped because it was not asked for is not.
      const discarded = r.flags.filter((f) => f.startsWith("swap_dropped:") && f !== "swap_dropped:unsolicited").length;
      return { message: r.message, followUp: r.followUp, analysis: r.analysis, recommendationIds: r.recommendations.map((x) => x.id), discarded };
    },
    failureText: (f) => errorText(new GatewayError("api", "local" in f ? localFailureKey(f) : (f.message ?? GENERIC_FAILURE_KEY))),
    // On the web several tabs share one store: only one drives the sends, the others just show what is saved.
    lock: Platform.OS === "web" && !opts.forceMemory ? createTabLock(kv, Crypto.randomUUID()) : undefined,
  });
  if (Platform.OS === "web" && !opts.forceMemory && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    // Another tab changed the conversations: screens and the driving tab re-read them.
    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === "coach-chats.v1") chats.refresh();
    });
  }
  return { storage, app, coach, coachServer, chats, coordinator, ephemeral };
}

const GENERIC_FAILURE_KEY = "The coach could not finish right now; try again";

/** The fixed sentence (an i18n source key) for an end that was decided on the phone. */
export function localFailureKey(f: { local: "submission_expired" | "delivery_expired" | "rejected"; error?: string }): string {
  if (f.local === "submission_expired") return "The message could not be sent to the coach; try again";
  if (f.local === "delivery_expired") return "The coach's answer is no longer available; send the question again";
  if (f.error === "plan_required") return "The AI coach is part of Ascend Pro";
  return f.error === "quota_exceeded" ? "You reached today's limit of coach questions. Try again tomorrow." : GENERIC_FAILURE_KEY;
}

/** The signed-in account's id; undefined when signed out (background sends then wait). */
async function signedInUserId(): Promise<string | undefined> {
  if (!cloudConfigured()) return undefined;
  const { data } = await supabase().auth.getSession();
  return data.session?.user.id;
}

/** The signed-in user's access token (refreshed by supabase-js when needed); undefined when signed out. */
async function signedInToken(): Promise<string | undefined> {
  if (!cloudConfigured()) return undefined;
  const { data } = await supabase().auth.getSession();
  return data.session?.access_token;
}

function memoryKv(): KvStore {
  const mem = new Map<string, string>();
  return { durable: false, get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) };
}

function deviceKv(): KvStore {
  try {
    return createKvStore();
  } catch {
    return memoryKv();
  }
}
