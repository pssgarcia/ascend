import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncRemote } from "@ascend/storage";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { createRuntime } from "../src/core/runtime";
import { SessionProvider } from "../src/core/SessionProvider";
import type { RecoveryLink } from "../src/lib/recoveryLink";
import { AccountGate } from "../src/screens/AccountGate";
import ResetPassword from "../src/screens/ResetPassword";
import { mockRouter } from "./harness";

// A Supabase stand-in that records the password-recovery calls (#126).
const mockAuth = {
  user: undefined as { id: string; email: string } | undefined,
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  resetError: null as { message: string } | null,
  calls: [] as unknown[][],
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
      resetPasswordForEmail: async (email: string, options: unknown) => {
        mockAuth.calls.push(["resetPasswordForEmail", email, options]);
        return { data: {}, error: mockAuth.resetError };
      },
      setSession: async (tokens: { access_token: string; refresh_token: string }) => {
        mockAuth.calls.push(["setSession", tokens]);
        if (tokens.access_token === "used") return { data: {}, error: { message: "Invalid Refresh Token: Already Used" } };
        mockAuth.user = { id: "user-a", email: "a@example.com" };
        mockAuth.listener?.("PASSWORD_RECOVERY", { user: mockAuth.user });
        return { data: {}, error: null };
      },
      updateUser: async (attrs: unknown) => {
        mockAuth.calls.push(["updateUser", attrs]);
        return { data: {}, error: null };
      },
      signOut: async () => ({ error: null }),
    },
  }),
  supabaseRemote: (): SyncRemote => ({ pull: async () => [], push: async () => ({ rejected: [] }) }),
}));
const mockLink: { current: RecoveryLink } = { current: { kind: "none" } };
jest.mock("../src/lib/recoveryLink", () => ({
  ...jest.requireActual("../src/lib/recoveryLink"),
  readRecoveryLink: () => mockLink.current,
  reloadWithoutRecoveryLink: () => false,
}));
const mockKv = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({ createKvStore: () => ({ get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) }) }));
jest.mock("../src/core/telemetry", () => ({ telemetry: () => ({ ping: async () => {} }) }));
jest.mock("@ascend/domain", () => {
  const actual = jest.requireActual("@ascend/domain");
  return { ...actual, defaultProfile: () => ({ ...actual.defaultProfile(), language: "en" }) };
});
const mockPathname = (require("expo-router") as { __pathname: { current: string } }).__pathname;

let cloudRef: ReturnType<typeof useCloud>;
function Probe() {
  cloudRef = useCloud();
  return null;
}

async function mount(ui: React.ReactNode) {
  await render(
    <SafeAreaProvider>
      <AppProvider
        initialTheme="dark"
        runtimeFactory={async (settings) => {
          const rt = await createRuntime(settings, { forceMemory: true, accessToken: async () => "t" });
          rt.ephemeral = false;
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
}

beforeEach(() => {
  mockKv.clear();
  mockAuth.user = undefined;
  mockAuth.resetError = null;
  mockAuth.calls = [];
  mockLink.current = { kind: "none" };
  mockPathname.current = "/";
  mockRouter.replace.mockClear();
});

describe("forgot password", () => {
  it("sends the reset link from the sign-in form and never says whether the e-mail has an account", async () => {
    await mount(<AccountGate />);
    await fireEvent.press(await screen.findByText("Sign in"));
    await fireEvent.changeText(screen.getByTestId("login-email"), " me@example.com ");
    await fireEvent.press(screen.getByTestId("login-forgot"));
    // The e-mail typed for sign-in comes along.
    expect(screen.getByTestId("forgot-email").props.value).toBe(" me@example.com ");
    await fireEvent.press(screen.getByTestId("forgot-submit"));
    expect(await screen.findByTestId("forgot-sent")).toBeTruthy();
    expect(screen.getByText(/If me@example.com has an account/)).toBeTruthy();
    const [call] = mockAuth.calls;
    expect(call?.[0]).toBe("resetPasswordForEmail");
    expect(call?.[1]).toBe("me@example.com");
    expect((call?.[2] as { redirectTo: string }).redirectTo).toMatch(/\/reset-password$/);

    await fireEvent.press(screen.getByTestId("forgot-back"));
    expect(screen.getByTestId("login-password")).toBeTruthy();
  });

  it("explains Supabase's one-link-a-minute limit", async () => {
    mockAuth.resetError = { message: "For security purposes, you can only request this after 42 seconds." };
    await mount(<AccountGate />);
    await fireEvent.press(await screen.findByText("Sign in"));
    await fireEvent.press(screen.getByTestId("login-forgot"));
    await fireEvent.changeText(screen.getByTestId("forgot-email"), "me@example.com");
    await fireEvent.press(screen.getByTestId("forgot-submit"));
    expect(await screen.findByText("Wait a minute before asking for another link.")).toBeTruthy();
    expect(screen.queryByTestId("forgot-sent")).toBeNull();
  });
});

describe("reset password screen", () => {
  it("opens the session the link brought and saves the new password", async () => {
    mockLink.current = { kind: "session", accessToken: "aaa", refreshToken: "rrr" };
    await mount(<ResetPassword />);
    const submit = await screen.findByTestId("reset-submit");
    expect(mockAuth.calls[0]).toEqual(["setSession", { access_token: "aaa", refresh_token: "rrr" }]);
    expect(await screen.findByText("a@example.com")).toBeTruthy();
    expect(submit.props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByTestId("reset-password"), "short");
    expect(screen.getByText("Use a password with at least 8 characters.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("reset-password"), "newsecret");
    await fireEvent.changeText(screen.getByTestId("reset-confirm"), "newsecreT");
    expect(screen.getByTestId("reset-submit").props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("reset-confirm"), "newsecret");
    await fireEvent.press(screen.getByTestId("reset-submit"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/"));
    expect(mockAuth.calls).toContainEqual(["updateUser", { password: "newsecret" }]);
  });

  it("offers a new link when the link expired or was already used", async () => {
    mockLink.current = { kind: "expired" };
    await mount(<ResetPassword />);
    expect(await screen.findByTestId("reset-expired")).toBeTruthy();
    expect(screen.getByTestId("forgot-submit")).toBeTruthy();
    expect(mockAuth.calls).toEqual([]);
  });

  it("treats a token Supabase refuses as an expired link", async () => {
    mockLink.current = { kind: "session", accessToken: "used", refreshToken: "rrr" };
    await mount(<ResetPassword />);
    expect(await screen.findByTestId("reset-expired")).toBeTruthy();
  });

  it("is not covered by the account gate", async () => {
    mockLink.current = { kind: "expired" };
    mockPathname.current = "/reset-password";
    await mount(
      <>
        <ResetPassword />
        <AccountGate />
      </>,
    );
    expect(await screen.findByTestId("reset-expired")).toBeTruthy();
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByTestId("account-gate")).toBeNull();
  });

  it("the gate still shows on other screens while signed out", async () => {
    await mount(<AccountGate />);
    expect(await screen.findByTestId("account-gate")).toBeTruthy();
  });
});
