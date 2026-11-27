import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncRemote } from "@ascend/storage";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { createRuntime, type Runtime } from "../src/core/runtime";
import { SessionProvider, useSession } from "../src/core/SessionProvider";
import { AccountGate } from "../src/screens/AccountGate";

// A Supabase stand-in: the session is whatever `auth.user` says; `online` is whether the project answers.
const mockAuth = {
  user: undefined as { id: string; email: string } | undefined,
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  online: true,
};
jest.mock("../src/core/cloud", () => ({
  cloudConfigured: () => true,
  cloudReachable: async () => mockAuth.online,
  supabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: mockAuth.user ? { user: mockAuth.user } : null } }),
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        mockAuth.listener = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signInWithPassword: async ({ email }: { email: string }) => {
        mockAuth.user = { id: "user-a", email };
        mockAuth.listener?.("SIGNED_IN", { user: mockAuth.user });
        return { error: null };
      },
      signOut: async () => ({ error: null }),
      updateUser: async () => ({ data: {}, error: null }),
    },
  }),
  supabaseRemote: (): SyncRemote => ({ pull: async () => [], push: async () => ({ rejected: [] }) }),
}));
const mockKv = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({ createKvStore: () => ({ get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) }) }));
jest.mock("../src/core/telemetry", () => ({ telemetry: () => ({ ping: async () => {} }) }));
// English by default, so the screens read in English without a saved profile (a saved one is data on the device).
jest.mock("@ascend/domain", () => {
  const actual = jest.requireActual("@ascend/domain");
  return { ...actual, defaultProfile: () => ({ ...actual.defaultProfile(), language: "en" }) };
});

let cloudRef: ReturnType<typeof useCloud>;
let sessionRef: ReturnType<typeof useSession>;
function Probe() {
  cloudRef = useCloud();
  sessionRef = useSession();
  return null;
}

async function mount(seed?: (rt: Runtime) => Promise<void>) {
  await render(
    <SafeAreaProvider>
      <AppProvider
        initialTheme="dark"
        runtimeFactory={async (settings) => {
          const rt = await createRuntime(settings, { forceMemory: true, accessToken: async () => "t" });
          rt.ephemeral = false; // cloud features are off on an in-memory runtime
          if (seed) await seed(rt);
          return rt;
        }}
      >
        <CloudProvider>
          <SessionProvider>
            <Probe />
            <AccountGate />
          </SessionProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>,
  );
  await waitFor(() => expect(cloudRef?.ready && sessionRef?.ready).toBe(true));
}

const withData = async (rt: Runtime) => {
  await rt.app.routines.create({ name: "Mine" });
};
const withWorkout = async (rt: Runtime) => {
  await rt.app.session.start({ kind: "empty" });
};
/** Lets the storage read and the connection check settle. */
const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  mockKv.clear();
  mockAuth.user = undefined;
  mockAuth.online = true;
});

describe("account gate", () => {
  it("stops someone signed out at app open and explains the account before the form", async () => {
    await mount(withData);
    expect(await screen.findByText("Keep your workouts in your account")).toBeTruthy();
    expect(screen.getByText("Ascend now works with an account. The workouts on this device stay here and go into your account.")).toBeTruthy();
    expect(screen.getByText("Kept if you change or lose your phone")).toBeTruthy();
    expect(screen.queryByText(/pay|plan|Pro\b|price/i)).toBeNull();
    await fireEvent.press(screen.getByTestId("gate-signup"));
    expect(screen.getByTestId("login-name")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("login-back"));
    expect(screen.getByText("Keep your workouts in your account")).toBeTruthy();
  });

  it("goes away once the person signs in", async () => {
    await mount(withData);
    await fireEvent.press(await screen.findByTestId("gate-signin"));
    await fireEvent.changeText(screen.getByTestId("login-email"), "me@example.com");
    await fireEvent.changeText(screen.getByTestId("login-password"), "secret1");
    await fireEvent.press(screen.getByTestId("login-submit"));
    await waitFor(() => expect(screen.queryByTestId("account-gate")).toBeNull());
    expect(cloudRef.email).toBe("me@example.com");
  });

  it("never interrupts a workout in progress: it comes once the workout is discarded", async () => {
    await mount(withWorkout);
    await settle();
    expect(sessionRef.session).toBeDefined();
    expect(screen.queryByTestId("account-gate")).toBeNull();
    await act(async () => sessionRef.discard());
    expect(await screen.findByText("Keep your workouts in your account")).toBeTruthy();
  });

  it("lets someone with data on the device keep using it without a connection", async () => {
    mockAuth.online = false;
    await mount(withData);
    await settle();
    expect(screen.queryByTestId("account-gate")).toBeNull();
  });

  it("asks a fresh install without a connection to connect first, and shows the account once online", async () => {
    mockAuth.online = false;
    await mount();
    expect(await screen.findByText("Connect to the internet to create your account")).toBeTruthy();
    expect(screen.queryByTestId("gate-signup")).toBeNull();
    mockAuth.online = true;
    await fireEvent.press(screen.getByTestId("gate-retry"));
    expect(await screen.findByText("Ascend works with an account. Create yours to start.")).toBeTruthy();
  });

  it("never stops someone signed in, even without a connection", async () => {
    mockAuth.online = false;
    mockAuth.user = { id: "user-a", email: "a@example.com" };
    await mount();
    await settle();
    expect(cloudRef.email).toBe("a@example.com");
    expect(screen.queryByTestId("account-gate")).toBeNull();
  });

  it("comes back after signing out, with the device emptied", async () => {
    mockAuth.user = { id: "user-a", email: "a@example.com" };
    await mount();
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    expect(screen.queryByTestId("account-gate")).toBeNull();
    await act(async () => void (await cloudRef.signOut()));
    mockAuth.user = undefined;
    expect(await screen.findByText("Ascend works with an account. Create yours to start.")).toBeTruthy();
  });
});
