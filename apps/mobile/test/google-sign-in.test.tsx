import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncRemote } from "@ascend/storage";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { createRuntime } from "../src/core/runtime";
import { SessionProvider } from "../src/core/SessionProvider";
import { googleSignInUrl, parseOAuthReturn } from "../src/lib/oauthLink";
import { AccountGate } from "../src/screens/AccountGate";
import AuthCallback from "../src/screens/AuthCallback";
import { mockRouter } from "./harness";

// "Continue with Google" (#128) in the app: the system browser opens Supabase's OAuth URL and a deep link comes back.
const mockAuth = {
  user: undefined as { id: string; email: string } | undefined,
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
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
      signInWithOAuth: async (args: unknown) => {
        mockAuth.calls.push(["signInWithOAuth", args]);
        return { data: { provider: "google", url: "https://project.supabase.co/auth/v1/authorize?provider=google" }, error: null };
      },
      setSession: async (tokens: { access_token: string; refresh_token: string }) => {
        mockAuth.calls.push(["setSession", tokens]);
        mockAuth.user = { id: "user-g", email: "g@example.com" };
        mockAuth.listener?.("SIGNED_IN", { user: mockAuth.user });
        return { data: {}, error: null };
      },
      signInWithIdToken: async (args: unknown) => {
        mockAuth.calls.push(["signInWithIdToken", args]);
        mockAuth.user = { id: "user-g", email: "g@example.com" };
        mockAuth.listener?.("SIGNED_IN", { user: mockAuth.user });
        return { data: {}, error: null };
      },
      updateUser: async () => ({ data: {}, error: null }),
      signOut: async () => ({ error: null }),
    },
  }),
  supabaseRemote: (): SyncRemote => ({ pull: async () => [], push: async () => ({ rejected: [] }) }),
}));
const mockLinking = { url: null as string | null, opened: [] as string[] };
jest.mock("expo-linking", () => ({
  createURL: (path: string) => `ascend://${path}`,
  openURL: async (url: string) => void mockLinking.opened.push(url),
  useLinkingURL: () => mockLinking.url,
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
  mockAuth.calls = [];
  mockLinking.url = null;
  mockLinking.opened = [];
  mockPathname.current = "/";
  mockRouter.replace.mockClear();
});

describe("parseOAuthReturn", () => {
  it("reads the session from the fragment and errors from the fragment or the query", () => {
    expect(parseOAuthReturn("ascend://auth-callback#access_token=a&refresh_token=r&expires_in=3600")).toEqual({ kind: "session", accessToken: "a", refreshToken: "r" });
    expect(parseOAuthReturn("https://x.app/auth-callback?error=access_denied&error_description=The+user+denied")).toEqual({ kind: "error", message: "The user denied" });
    expect(parseOAuthReturn("https://x.app/auth-callback#error=server_error")).toEqual({ kind: "error", message: "server_error" });
    expect(parseOAuthReturn("https://x.app/auth-callback#id_token=h.p.s&authuser=0")).toEqual({ kind: "google", idToken: "h.p.s" });
    expect(parseOAuthReturn("https://x.app/auth-callback")).toEqual({ kind: "none" });
    expect(parseOAuthReturn(null)).toEqual({ kind: "none" });
  });
});

describe("going to Google directly (#141)", () => {
  it("asks Google to come back to our own domain with an ID token", () => {
    const url = new URL(googleSignInUrl("hashed"));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ redirect_uri: "https://ascendlift.app/auth-callback", response_type: "id_token", nonce: "hashed", prompt: "select_account" });
  });

  it("opens the session with the nonce kept on this device, once", async () => {
    mockPathname.current = "/auth-callback";
    mockKv.set("google-nonce", "raw");
    mockLinking.url = "https://x.app/auth-callback#id_token=h.p.s";
    await mount(<AuthCallback />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/"));
    expect(mockAuth.calls).toEqual([["signInWithIdToken", { provider: "google", token: "h.p.s", nonce: "raw" }]]);
    expect(mockKv.get("google-nonce")).toBe("");
  });

  it("refuses a token for a sign-in this device did not start", async () => {
    mockPathname.current = "/auth-callback";
    mockLinking.url = "https://x.app/auth-callback#id_token=h.p.s";
    await mount(<AuthCallback />);
    expect(await screen.findByTestId("oauth-error")).toBeTruthy();
    expect(mockAuth.calls).toEqual([]);
  });
});

describe("continue with Google", () => {
  it("opens Supabase's Google URL in the browser, asking to come back to the app's callback with the account chooser", async () => {
    await mount(<AccountGate />);
    await fireEvent.press(await screen.findByTestId("login-google"));
    await waitFor(() => expect(mockLinking.opened).toHaveLength(1));
    expect(mockAuth.calls[0]).toEqual([
      "signInWithOAuth",
      { provider: "google", options: { redirectTo: "ascend://auth-callback", skipBrowserRedirect: true, queryParams: { prompt: "select_account" } } },
    ]);
    expect(mockLinking.opened[0]).toMatch(/provider=google/);
  });

  it("the callback opens the session the link brought and goes home, outside the account gate", async () => {
    mockPathname.current = "/auth-callback";
    mockLinking.url = "ascend://auth-callback#access_token=aaa&refresh_token=rrr";
    await mount(
      <>
        <AuthCallback />
        <AccountGate />
      </>,
    );
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/"));
    expect(mockAuth.calls).toContainEqual(["setSession", { access_token: "aaa", refresh_token: "rrr" }]);
    expect(cloudRef.email).toBe("g@example.com");
    expect(screen.queryByTestId("account-gate")).toBeNull();
  });

  it("the callback explains a cancelled or refused sign-in", async () => {
    mockPathname.current = "/auth-callback";
    mockLinking.url = "ascend://auth-callback?error=access_denied&error_description=The+user+denied";
    await mount(<AuthCallback />);
    expect(await screen.findByText("Could not sign in with Google: The user denied")).toBeTruthy();
    expect(mockAuth.calls).toEqual([]);
    await act(async () => void fireEvent.press(screen.getByTestId("oauth-back")));
    expect(mockRouter.replace).toHaveBeenCalledWith("/");
  });
});
