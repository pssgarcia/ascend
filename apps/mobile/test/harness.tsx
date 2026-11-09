import { render } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import React from "react";
import { AppProvider } from "../src/core/AppProvider";
import { PickerProvider } from "../src/core/PickerProvider";
import { SessionProvider } from "../src/core/SessionProvider";
import type { KvStore } from "../src/core/kvStore";
import { createRuntime, type Runtime } from "../src/core/runtime";

// eslint-disable-next-line @typescript-eslint/no-require-imports
export const mockRouter = (require("expo-router") as { __router: { push: jest.Mock; replace: jest.Mock; back: jest.Mock } }).__router;
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const mockParams = (require("expo-router") as { __params: { current: Record<string, string> } }).__params;

// The chat store of a test device: in memory, but standing in for storage that survives a restart.
const deviceLikeKv = (): KvStore => {
  const mem = new Map<string, string>();
  return { durable: true, get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) };
};

/** Exposes the runtime so a test can seed data through the real services before the UI renders. */
let captured: Runtime | undefined;
export const runtime = () => {
  if (!captured) throw new Error("runtime not ready");
  return captured;
};

/**
 * Screens render in English in tests (the app default is Portuguese); i18n.test.ts covers Portuguese.
 * The coach server sees a signed-in user ("test-token") unless `accessToken` says otherwise.
 */
export async function renderScreen(
  ui: React.ReactElement,
  opts: { seed?: (rt: Runtime) => Promise<void>; language?: "en" | "pt"; accessToken?: () => Promise<string | undefined> } = {},
) {
  mockRouter.push.mockClear();
  mockRouter.replace.mockClear();
  mockRouter.back.mockClear();
  return await render(
    <SafeAreaProvider>
      <AppProvider
        initialTheme="dark"
        runtimeFactory={async (settings) => {
          const accessToken = opts.accessToken ?? (async () => "test-token");
          // A signed-in test user has an account id; a signed-out one has none (background sends then wait).
          const rt = await createRuntime(settings, { forceMemory: true, kv: deviceLikeKv(), accessToken, ownerId: async () => ((await accessToken()) ? "test-owner" : undefined) });
          captured = rt;
          await rt.app.profile.save({ language: opts.language ?? "en" });
          if (opts.seed) await opts.seed(rt);
          return rt;
        }}
      >
        <SessionProvider>
          <PickerProvider>{ui}</PickerProvider>
        </SessionProvider>
      </AppProvider>
    </SafeAreaProvider>,
  );
}
