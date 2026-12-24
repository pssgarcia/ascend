import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncRemote } from "@ascend/storage";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { createRuntime, type Runtime } from "../src/core/runtime";
import { SessionProvider, useSession } from "../src/core/SessionProvider";
import { AccountGate } from "../src/screens/AccountGate";
import Login from "../src/screens/Login";
import Signup from "../src/screens/Signup";
import { mockParams, mockRouter } from "./harness";

const mockPathname = (require("expo-router") as { __pathname: { current: string } }).__pathname;

// A Supabase stand-in: the session is whatever `auth.user` says; `online` is whether the project answers.
const mockAuth = {
  user: undefined as { id: string; email: string } | undefined,
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  online: true,
  signUpOptions: undefined as { data?: Record<string, unknown> } | undefined,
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
      signUp: async ({ email, options }: { email: string; options?: { data?: Record<string, unknown> } }) => {
        mockAuth.signUpOptions = options;
        mockAuth.user = { id: "user-new", email };
        mockAuth.listener?.("SIGNED_IN", { user: mockAuth.user });
        return { data: { session: { user: mockAuth.user } }, error: null };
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

async function mount(seed?: (rt: Runtime) => Promise<void>, route?: React.ReactNode) {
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
            {route}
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
  mockAuth.signUpOptions = undefined;
  mockPathname.current = "/";
  mockParams.current = {};
  mockRouter.replace.mockClear();
});

async function signUp() {
  await fireEvent.changeText(await screen.findByTestId("login-name"), "Ana");
  await fireEvent.changeText(screen.getByTestId("login-email"), "ana@example.com");
  await fireEvent.changeText(screen.getByTestId("login-password"), "secret12");
  await fireEvent.changeText(screen.getByTestId("login-confirm"), "secret12");
  await fireEvent.press(screen.getByTestId("login-submit"));
  await waitFor(() => expect(screen.queryByTestId("account-gate")).toBeNull());
}

describe("account gate addresses (#145)", () => {
  it("opens on the sign-in form at /login", async () => {
    mockPathname.current = "/login";
    await mount(withData);
    expect(await screen.findByText("Welcome back")).toBeTruthy();
    expect(screen.queryByTestId("login-name")).toBeNull();
  });

  it("opens on the create-account form at /signup", async () => {
    mockPathname.current = "/signup";
    await mount(withData);
    expect(await screen.findByTestId("login-name")).toBeTruthy();
    expect(screen.getByText("Create your account")).toBeTruthy();
  });

  it("shows the form's address in the URL: /signup when the gate opens elsewhere", async () => {
    mockPathname.current = "/";
    await mount(withData);
    await screen.findByTestId("login-name");
    expect(mockRouter.replace).toHaveBeenCalledWith("/signup");
  });

  it("leaves the URL alone when the gate already opened on its address", async () => {
    mockPathname.current = "/signup";
    await mount(withData);
    await screen.findByTestId("login-name");
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("switches the URL with the form, keeping what was typed and the landing parameter", async () => {
    mockPathname.current = "/signup";
    mockParams.current = { from: "landing" };
    await mount(withData);
    await fireEvent.changeText(await screen.findByTestId("login-email"), "me@example.com");
    await fireEvent.press(screen.getByText("Sign in"));
    expect(mockRouter.replace).toHaveBeenLastCalledWith("/login?from=landing");
    mockPathname.current = "/login";
    await fireEvent.press(screen.getByText("Create account"));
    expect(mockRouter.replace).toHaveBeenLastCalledWith("/signup?from=landing");
    expect(screen.getByTestId("login-email").props.value).toBe("me@example.com");
  });

  it("draws a single form at /login and /signup: the route's own form hides under the gate", async () => {
    mockPathname.current = "/login";
    await mount(withData, <><Login /><Signup /></>);
    await screen.findByText("Welcome back");
    expect(screen.getAllByTestId("login-submit")).toHaveLength(1);
    expect(screen.getAllByTestId("login-email")).toHaveLength(1);
  });

  it("shows the /login form itself when the gate stays open (data on the device, no connection)", async () => {
    mockAuth.online = false;
    mockPathname.current = "/login";
    await mount(withData, <Login />);
    await settle();
    expect(screen.queryByTestId("account-gate")).toBeNull();
    expect(screen.getAllByTestId("login-submit")).toHaveLength(1);
  });

  it("leaves /login for the app once signed in", async () => {
    mockPathname.current = "/login";
    mockParams.current = { from: "landing" };
    await mount(withData);
    await fireEvent.changeText(await screen.findByTestId("login-email"), "me@example.com");
    await fireEvent.changeText(screen.getByTestId("login-password"), "secret1");
    await fireEvent.press(screen.getByTestId("login-submit"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/"));
  });

  it("records the landing as the sign-up source of an account created from /signup?from=landing", async () => {
    mockPathname.current = "/signup";
    mockParams.current = { from: "landing" };
    await mount(withData);
    await signUp();
    expect(mockAuth.signUpOptions?.data).toMatchObject({ signup_source: "landing", full_name: "Ana" });
    expect(mockRouter.replace).toHaveBeenCalledWith("/");
  });

  it("records Instagram as the source of an account created from the link in its bio", async () => {
    mockPathname.current = "/signup";
    mockParams.current = { from: "instagram" };
    await mount(withData);
    await signUp();
    expect(mockAuth.signUpOptions?.data).toMatchObject({ signup_source: "instagram" });
  });

  it("records no source without the landing parameter, or with an unknown one", async () => {
    mockPathname.current = "/signup";
    mockParams.current = { from: "elsewhere" };
    await mount(withData);
    await signUp();
    expect(mockAuth.signUpOptions?.data).not.toHaveProperty("signup_source");
  });

  it("sends someone already signed in from /signup to the app", async () => {
    mockAuth.user = { id: "user-a", email: "me@example.com" };
    mockPathname.current = "/signup";
    await mount(undefined, <Signup />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/"));
  });

  it("sends someone already signed in from /login to the app", async () => {
    mockAuth.user = { id: "user-a", email: "me@example.com" };
    mockPathname.current = "/login";
    await mount(undefined, <Login />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/"));
  });
});

describe("account gate", () => {
  it("stops someone signed out at app open, straight on the create-account form", async () => {
    await mount(withData);
    expect(await screen.findByTestId("login-name")).toBeTruthy();
    expect(screen.getByTestId("login-confirm")).toBeTruthy();
    expect(screen.queryByTestId("login-back")).toBeNull();
    expect(screen.queryByText(/pay|plan|Pro\b|price/i)).toBeNull();
  });

  it("goes away once the person signs in", async () => {
    await mount(withData);
    await screen.findByTestId("login-name");
    await fireEvent.press(screen.getByText("Sign in"));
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
    expect(await screen.findByTestId("login-name")).toBeTruthy();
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
    expect(screen.queryByTestId("login-name")).toBeNull();
    mockAuth.online = true;
    await fireEvent.press(screen.getByTestId("gate-retry"));
    expect(await screen.findByTestId("login-name")).toBeTruthy();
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
    expect(await screen.findByTestId("login-name")).toBeTruthy();
  });
});
