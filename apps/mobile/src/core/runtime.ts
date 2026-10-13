import "./polyfills";
import { createAppServices, type AppServices } from "@ascend/app";
import type { IdGenerator, Storage } from "@ascend/domain";
import { systemClock } from "@ascend/domain";
import { createIndexedDbStorage, createMemoryStorage, createSqliteStorage } from "@ascend/storage";
import { CoachService, RemoteGateway } from "@ascend/tutor";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { openSqliteDriver } from "./sqliteDriver";
import type { ClientSettingsStore } from "./clientSettings";

export interface Runtime {
  storage: Storage;
  app: AppServices;
  coach: CoachService;
  gateway: RemoteGateway;
  /** True when persistent storage was unavailable and data lives in memory only. */
  ephemeral: boolean;
}

// Database names keep the pre-rename id ("aft") so data already on phones is not lost.
const ids: IdGenerator = { next: () => Crypto.randomUUID() };

export async function createRuntime(settings: ClientSettingsStore, opts: { forceMemory?: boolean; dbName?: string } = {}): Promise<Runtime> {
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
  const gateway = new RemoteGateway(() => ({ endpoint: settings.get().coachUrl, token: settings.get().coachToken || undefined }));
  const coach = new CoachService({
    history: storage.history,
    plans: {
      routines: () => app.routines.list(),
      programs: () => app.routines.programs(),
      profile: () => app.profile.get(),
      exercises: () => app.exercises.all(),
    },
    recommendations: storage.recommendations,
    gateway,
    clock: systemClock,
    ids,
    tzOffsetMinutes: -new Date().getTimezoneOffset(),
  });
  return { storage, app, coach, gateway, ephemeral };
}
