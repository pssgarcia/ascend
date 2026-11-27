import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
import { createKvStore, type KvStore } from "./kvStore";

/**
 * Anonymous usage and error reports (D68, supabase/migrations/0009). The install gets a random id kept on the device;
 * nothing else identifies the person (no e-mail, account id or training data). Once a day the app says it was opened
 * (platform, version, signed in or not), and uncaught errors send their message, the screen's route template and a
 * short stack. Reports never block or fail the app. They are always on (D70: the owner needs complete numbers);
 * Settings → Privacy says what is sent.
 */

const KEY = "aft.telemetry";
/** Errors sent per app run at most; repeated messages are sent once. */
const MAX_ERRORS_PER_RUN = 10;

interface Stored {
  installId?: string;
  /** "<day>:<signed in>" of the last ping that reached the server. */
  lastPing?: string;
}

export interface TelemetryDeps {
  kv: KvStore;
  /** Calls a Supabase RPC as an anonymous client; rejects when it did not reach the server. */
  rpc(fn: "app_ping" | "app_report_error", body: Record<string, unknown>): Promise<void>;
  platform: string;
  version: string;
  newId(): string;
  /** The local calendar day (YYYY-MM-DD). */
  today(): string;
}

export function createTelemetry(deps: TelemetryDeps) {
  let stored: Stored = {};
  try {
    stored = JSON.parse(deps.kv.get(KEY) ?? "{}") as Stored;
  } catch {
    // start over
  }
  const save = () => {
    try {
      deps.kv.set(KEY, JSON.stringify(stored));
    } catch {
      // kept in memory for this run
    }
  };
  const installId = () => {
    if (!stored.installId) {
      stored.installId = deps.newId();
      save();
    }
    return stored.installId;
  };
  let screen = "";
  const sentMessages = new Set<string>();

  return {
    /** Who is sending, for messages that go with the reports (feedback, D70). */
    origin: () => ({ install_id: installId(), platform: deps.platform, app_version: deps.version }),
    /** The route template of the current screen (e.g. "/history/[id]"), sent with errors. */
    setScreen(s: string) {
      screen = s;
    },
    /** Says the app is in use today; sent once a day, and again the same day if the account state changed. */
    async ping(signedIn: boolean) {
      const mark = `${deps.today()}:${signedIn ? 1 : 0}`;
      if (stored.lastPing === mark) return;
      try {
        await deps.rpc("app_ping", { install_id: installId(), platform: deps.platform, app_version: deps.version, signed_in: signedIn });
        stored.lastPing = mark;
        save();
      } catch {
        // tried again on the next start or return to the app
      }
    },
    reportError(error: unknown, fatal: boolean) {
      if (sentMessages.size >= MAX_ERRORS_PER_RUN) return;
      const e = error instanceof Error ? error : new Error(String(error));
      const message = `${e.name}: ${e.message}`.slice(0, 500);
      if (sentMessages.has(message)) return;
      sentMessages.add(message);
      const stack = (e.stack ?? "").split("\n").slice(0, 30).join("\n");
      void deps
        .rpc("app_report_error", { install_id: installId(), platform: deps.platform, app_version: deps.version, screen, fatal, message, stack })
        .catch(() => undefined);
    },
  };
}

export type Telemetry = ReturnType<typeof createTelemetry>;

const URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** "0.3.0" plus the first characters of the EAS Update id when the JS came from an update ("0.3.0+1a2b3c4d"). */
function appVersion(): string {
  const base = Constants.expoConfig?.version ?? "?";
  const update = Updates.isEmbeddedLaunch === false && Updates.updateId ? `+${Updates.updateId.slice(0, 8)}` : "";
  return `${base}${update}`;
}

function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

let instance: Telemetry | undefined;

/**
 * The app's reporter. Off in development (Metro sessions would count as users) and when the cloud settings are
 * missing; then every call is a no-op.
 */
export function telemetry(): Telemetry {
  instance ??= createTelemetry({
    kv: createKvStore(),
    async rpc(fn, body) {
      if (__DEV__ || !URL || !ANON_KEY) return;
      const res = await fetch(`${URL.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: { apikey: ANON_KEY, authorization: `Bearer ${ANON_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ p: body }),
      });
      if (!res.ok) throw new Error(`${fn} failed (${res.status})`);
    },
    platform: Platform.OS,
    version: appVersion(),
    newId: () => Crypto.randomUUID(),
    today: localDay,
  });
  return instance;
}
