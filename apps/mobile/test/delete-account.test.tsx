import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncRemote } from "@ascend/storage";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { createRuntime, type Runtime } from "../src/core/runtime";
import { SessionProvider } from "../src/core/SessionProvider";
import { AccountGate } from "../src/screens/AccountGate";
import DeleteAccount from "../src/screens/DeleteAccount";
import { AccountSection } from "../src/ui/AccountSection";
import { mockRouter } from "./harness";

// A Supabase stand-in for account deletion (#127): `rpc` is the call to delete_my_account (migration 0019).
const mockAuth = {
  user: undefined as { id: string; email: string } | undefined,
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  signOut: jest.fn(),
  rpc: jest.fn(),
};
jest.mock("../src/core/cloud", () => ({
  cloudConfigured: () => true,
  cloudReachable: async () => true,
  supabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: mockAuth.user ? { user: mockAuth.user } : null } }),
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        mockAuth.listener = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signOut: (opts: unknown) => mockAuth.signOut(opts),
      updateUser: async () => ({ data: {}, error: null }),
    },
    rpc: (fn: string) => mockAuth.rpc(fn),
  }),
  supabaseRemote: (): SyncRemote => ({ pull: async () => [], push: async () => ({ rejected: [] }) }),
}));
const mockKv = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({ createKvStore: () => ({ get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) }) }));
jest.mock("../src/core/telemetry", () => ({ telemetry: () => ({ ping: async () => {} }) }));
jest.mock("@ascend/domain", () => {
  const actual = jest.requireActual("@ascend/domain");
  return { ...actual, defaultProfile: () => ({ ...actual.defaultProfile(), language: "en" }) };
});
const mockPathname = (require("expo-router") as { __pathname: { current: string } }).__pathname;

const A = { id: "user-a", email: "a@example.com" };

let rtRef: Runtime;
let cloudRef: ReturnType<typeof useCloud>;
function Probe() {
  cloudRef = useCloud();
  return null;
}

async function mount(ui: React.ReactNode, user?: typeof A) {
  mockAuth.user = user;
  await render(
    <SafeAreaProvider>
      <AppProvider
        initialTheme="dark"
        runtimeFactory={async (settings) => {
          const rt = await createRuntime(settings, { forceMemory: true, accessToken: async () => "t" });
          rt.ephemeral = false;
          await rt.app.routines.create({ name: "Mine" });
          if (user) await rt.storage.owner.set(user.id);
          rtRef = rt;
          return rt;
        }}
      >
        <CloudProvider>
          <SessionProvider>
            <Probe />
            {ui}
          </SessionProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>,
  );
  await waitFor(() => expect(cloudRef?.ready).toBe(true));
  if (user) await waitFor(() => expect(cloudRef.status).toBe("idle"));
}

beforeEach(() => {
  mockKv.clear();
  mockPathname.current = "/delete-account";
  mockAuth.signOut.mockReset().mockImplementation(async () => {
    mockAuth.user = undefined;
    // The account is gone: the /logout request fails, but the local session is dropped anyway.
    return { error: { message: "User not found" } };
  });
  mockAuth.rpc.mockReset().mockResolvedValue({ data: null, error: null });
  mockRouter.push.mockClear();
  mockRouter.replace.mockClear();
});

describe("delete account", () => {
  it("asks for the typed word, deletes the account on the server and erases this device's copy", async () => {
    await mount(<DeleteAccount />, A);
    rtRef.chats.save({ id: "c1", title: "Knee", createdAt: 1, updatedAt: 1, messages: [] });
    expect(await screen.findByText(A.email)).toBeTruthy();
    const confirm = screen.getByTestId("delete-confirm");
    expect(confirm.props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("delete-typed"), "delet");
    expect(screen.getByTestId("delete-confirm").props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("delete-typed"), " delete ");
    await fireEvent.press(screen.getByTestId("delete-confirm"));

    expect(await screen.findByTestId("delete-done")).toBeTruthy();
    expect(mockAuth.rpc).toHaveBeenCalledWith("delete_my_account");
    expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(cloudRef.email).toBeUndefined();
    expect(await rtRef.app.routines.list({ includeArchived: true })).toEqual([]);
    expect(await rtRef.storage.owner.get()).toBeUndefined();
    expect(rtRef.chats.list()).toEqual([]);
  });

  it("keeps everything when the server refuses", async () => {
    mockAuth.rpc.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    await mount(<DeleteAccount />, A);
    await fireEvent.changeText(await screen.findByTestId("delete-typed"), "DELETE");
    await fireEvent.press(screen.getByTestId("delete-confirm"));

    expect(await screen.findByText("No connection. Check your internet and try again.")).toBeTruthy();
    expect(mockAuth.signOut).not.toHaveBeenCalled();
    expect(cloudRef.email).toBe(A.email);
    expect((await rtRef.app.routines.list()).length).toBe(1);
  });

  it("signed out (the web link), asks to sign in first and the account gate stays away", async () => {
    await mount(
      <>
        <DeleteAccount />
        <AccountGate />
      </>,
    );
    expect(await screen.findByTestId("delete-signin")).toBeTruthy();
    expect(screen.getByTestId("login-email")).toBeTruthy();
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByTestId("account-gate")).toBeNull();
  });

  it("Settings → Account opens it", async () => {
    await mount(<AccountSection />, A);
    await fireEvent.press(await screen.findByText("Delete account"));
    expect(mockRouter.push).toHaveBeenCalledWith("/delete-account");
  });
});
