import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncDoc, SyncRemote } from "@ascend/storage";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider, useApp } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { createRuntime, type Runtime } from "../src/core/runtime";
import { SessionProvider, useSession } from "../src/core/SessionProvider";
import { AccountSection } from "../src/ui/AccountSection";

// A Supabase stand-in: the session is whatever `auth.user` says, and every sync goes through `remote`.
const mockAuth = {
  user: undefined as { id: string; email: string } | undefined,
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  signOut: jest.fn(),
  signUp: jest.fn(),
  updateUser: jest.fn(),
};
const mockRemote: { pull: jest.Mock; push: jest.Mock } = { pull: jest.fn(), push: jest.fn() };

jest.mock("../src/core/cloud", () => ({
  cloudConfigured: () => true,
  supabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: mockAuth.user ? { user: mockAuth.user } : null } }),
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        mockAuth.listener = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signOut: (opts: unknown) => mockAuth.signOut(opts),
      signUp: (args: unknown) => mockAuth.signUp(args),
      updateUser: (args: unknown) => mockAuth.updateUser(args),
    },
  }),
  supabaseRemote: () => mockRemote as SyncRemote,
}));
const mockKv = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({ createKvStore: () => ({ get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) }) }));
jest.mock("../src/core/telemetry", () => ({ telemetry: () => ({ ping: async () => {} }) }));
// English by default, so the screens read in English without a saved profile (a saved one is data on the device).
jest.mock("@ascend/domain", () => {
  const actual = jest.requireActual("@ascend/domain");
  return { ...actual, defaultProfile: () => ({ ...actual.defaultProfile(), language: "en" }) };
});

const A = { id: "user-a", email: "a@example.com" };
const B = { id: "user-b", email: "b@example.com" };

let rtRef: Runtime;
let cloudRef: ReturnType<typeof useCloud>;
let sessionRef: ReturnType<typeof useSession>;
let appRef: ReturnType<typeof useApp>;
function Probe() {
  cloudRef = useCloud();
  sessionRef = useSession();
  appRef = useApp();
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
          rtRef = rt;
          return rt;
        }}
      >
        <CloudProvider>
          <SessionProvider>
            <Probe />
            <AccountSection />
          </SessionProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>,
  );
  await waitFor(() => expect(cloudRef?.ready).toBe(true));
}

async function signInAs(user: { id: string; email: string } | undefined) {
  mockAuth.user = user;
  await act(async () => mockAuth.listener?.(user ? "SIGNED_IN" : "SIGNED_OUT", user ? { user } : null));
}

const seedWorkout = async (rt: Runtime) => {
  await rt.app.routines.create({ name: "Mine" });
};
const pushedKeys = () => mockRemote.push.mock.calls.flatMap((c) => (c[0] as SyncDoc[]).map((d) => d.key));

beforeEach(() => {
  mockKv.clear();
  mockAuth.user = undefined;
  // A real sign-out drops the stored session, which is what a remounted provider reads back.
  mockAuth.signOut.mockReset().mockImplementation(async () => {
    mockAuth.user = undefined;
    return { error: null };
  });
  mockAuth.signUp.mockReset().mockResolvedValue({ data: { session: null }, error: null });
  mockAuth.updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
  mockRemote.pull.mockReset().mockResolvedValue([]);
  mockRemote.push.mockReset().mockResolvedValue({ rejected: [] });
});

describe("device owner", () => {
  it("binds an empty device to the account before the first sync, so a failed sync cannot leave it unowned", async () => {
    await mount();
    mockRemote.pull.mockRejectedValue(new Error("offline"));
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("error"));
    expect(await rtRef.storage.owner.get()).toBe(A.id);
  });

  it("a device holding another account's data is foreign: nothing of it is pushed and nothing is pulled", async () => {
    await mount(seedWorkout);
    await rtRef.storage.owner.set(A.id);
    await signInAs(B);
    await waitFor(() => expect(cloudRef.status).toBe("foreign"));
    expect(mockRemote.push).not.toHaveBeenCalled();
    expect(mockRemote.pull).not.toHaveBeenCalled();
    expect((await rtRef.app.routines.list()).length).toBe(1);
  });

  it("the first sign-in on a device with data from no account adds it to the account and merges it with the cloud", async () => {
    const cloud = new Map<string, SyncDoc>();
    mockRemote.pull.mockImplementation(async () => [...cloud.values()]);
    mockRemote.push.mockImplementation(async (docs: SyncDoc[]) => {
      for (const d of docs) cloud.set(d.key, d);
      return { rejected: [] };
    });
    await mount();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    await rtRef.app.routines.createFolder("From the cloud");
    await act(async () => void (await cloudRef.syncNow()));
    await act(async () => void (await cloudRef.signOut()));
    expect(await rtRef.app.routines.folders()).toEqual([]);

    // Used without an account, then signed in: no question, nothing deleted on either side.
    const local = await rtRef.app.routines.create({ name: "Made on this phone" });
    await rtRef.app.profile.save({ displayName: "Ana", bodyweightKg: 70 });
    mockRemote.push.mockClear();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    expect(await rtRef.storage.owner.get()).toBe(A.id);
    expect(pushedKeys()).toContain(`routine:${local.id}`);
    expect(mockRemote.push.mock.calls.flatMap((c) => c[0] as SyncDoc[]).filter((d) => d.deleted)).toEqual([]);
    expect((await rtRef.app.routines.folders()).map((f) => f.name)).toEqual(["From the cloud"]);
    expect((await rtRef.app.routines.list()).map((r) => r.name)).toEqual(["Made on this phone"]);
    expect((await rtRef.storage.profile.get())?.displayName).toBe("Ana");
  });

  it("an emptied device bound again to an account starts from a clean sync state and deletes nothing in the cloud", async () => {
    const cloud = new Map<string, SyncDoc>();
    mockRemote.pull.mockImplementation(async () => [...cloud.values()]);
    mockRemote.push.mockImplementation(async (docs: SyncDoc[]) => {
      for (const d of docs) cloud.set(d.key, d);
      return { rejected: [] };
    });
    await mount();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    await rtRef.app.routines.createFolder("A's folder");
    await act(async () => cloudRef.syncNow());
    expect(pushedKeys().some((k) => k.startsWith("folder:"))).toBe(true);
    await act(async () => cloudRef.signOut());
    mockRemote.push.mockClear();

    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    const pushed = mockRemote.push.mock.calls.flatMap((c) => c[0] as SyncDoc[]);
    expect(pushed.filter((d) => d.deleted)).toEqual([]);
    expect((await rtRef.app.routines.folders()).map((f) => f.name)).toEqual(["A's folder"]);
  });

  it("a new account that confirms its e-mail later finds the device empty, not holding someone else's data", async () => {
    await mount();
    await act(async () => void expect(await cloudRef.signUp(A.email, "secret", "Ana")).toBe("confirm_email"));
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    expect(await rtRef.storage.owner.get()).toBe(A.id);
  });

  it("reads the owner older versions kept outside the storage, once", async () => {
    await mount(seedWorkout);
    mockKv.set("local-data-owner", A.id);
    await signInAs(B);
    await waitFor(() => expect(cloudRef.status).toBe("foreign"));
    expect(await rtRef.storage.owner.get()).toBe(A.id);
  });

  it("adoptDevice erases the other account's data, makes the signed-in account the owner and downloads its data", async () => {
    await mount(seedWorkout);
    await rtRef.storage.owner.set(A.id);
    await signInAs(B);
    await waitFor(() => expect(cloudRef.status).toBe("foreign"));
    await act(async () => cloudRef.adoptDevice());
    expect(await rtRef.app.routines.list()).toEqual([]);
    expect(await rtRef.storage.owner.get()).toBe(B.id);
    expect(mockRemote.pull).toHaveBeenCalled();
    expect(cloudRef.status).toBe("idle");
  });

  it("taking over another account's device sends none of its profile to the new account", async () => {
    await mount();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    await act(async () => {
      await rtRef.app.profile.save({ displayName: "Alice", language: "pt" });
      appRef.bump();
    });
    await waitFor(() => expect(appRef.profile.displayName).toBe("Alice"));
    expect(appRef.profile.language).toBe("pt");
    await act(async () => void (await cloudRef.syncNow()));
    await signInAs(B);
    await waitFor(() => expect(cloudRef.status).toBe("foreign"));
    mockAuth.updateUser.mockClear();
    mockRemote.push.mockClear();
    // A slow storage read (IndexedDB) at the start of the sync lets the screen render between the wipe and the sync.
    const ownerGet = rtRef.storage.owner.get.bind(rtRef.storage.owner);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slowGet = jest.spyOn(rtRef.storage.owner, "get").mockImplementation(async () => {
      await gate;
      return ownerGet();
    });
    let adopted!: Promise<void>;
    await act(async () => {
      adopted = cloudRef.adoptDevice();
      await waitFor(() => expect(slowGet).toHaveBeenCalled());
    });
    await act(async () => {
      release();
      await adopted;
    });
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    // Only the emptied device's own default language may reach B (#135), never Alice's name or language.
    const sent = mockAuth.updateUser.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);
    expect(sent.some((d) => "full_name" in d)).toBe(false);
    expect(sent.map((d) => d.language)).not.toContain("pt");
    const pushedProfiles = mockRemote.push.mock.calls.flatMap((c) => c[0] as SyncDoc[]).filter((d) => d.key.startsWith("profile"));
    expect(JSON.stringify(pushedProfiles)).not.toContain("Alice");
  });
});

describe("sign out", () => {
  const openSheet = async () => {
    await fireEvent.press(await screen.findByText("Sign out"));
    return screen.findByTestId("signout-confirm");
  };

  it("signs out this device only", async () => {
    await mount();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    await act(async () => cloudRef.signOut());
    expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("empties the device and clears the owner and sync state", async () => {
    await mount(seedWorkout);
    await rtRef.storage.owner.set(A.id);
    await rtRef.app.profile.save({ displayName: "Ana" });
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    await fireEvent.press(await screen.findByText("Sign out"));
    await fireEvent.press(await screen.findByTestId("signout-confirm"));
    await waitFor(() => expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: "local" }));
    await waitFor(async () => expect(await rtRef.storage.profile.get()).toBeUndefined());
    expect(await rtRef.storage.history.listWorkouts({ includeDeleted: true })).toEqual([]);
    expect(await rtRef.storage.diet.protocols.list()).toEqual([]);
    expect(await rtRef.app.routines.list({ includeArchived: true })).toEqual([]);
    expect(await rtRef.storage.owner.get()).toBeUndefined();
    expect(mockKv.get("local-data-owner") || null).toBeNull();
    expect(mockKv.get(`sync-state:${A.id}`) || null).toBeNull();
  });

  it("also ends the workout in progress on screen", async () => {
    await mount();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    await act(async () => void (await sessionRef.start({ kind: "empty" })));
    expect(sessionRef.session).toBeDefined();
    await act(async () => cloudRef.signOut());
    await waitFor(() => expect(sessionRef.session).toBeUndefined());
  });

  it("a failed sign-out says so, keeps the sheet open and leaves the data and the session", async () => {
    await mount(seedWorkout);
    await rtRef.storage.owner.set(A.id);
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    mockAuth.signOut.mockResolvedValue({ error: { message: "network down" } });
    await openSheet();
    await fireEvent.press(screen.getByTestId("signout-confirm"));
    expect(await screen.findByText("Could not sign out: network down")).toBeTruthy();
    expect(screen.getByTestId("signout-confirm")).toBeTruthy();
    expect(cloudRef.email).toBe(A.email);
    expect((await rtRef.app.routines.list()).length).toBe(1);
    expect(await rtRef.storage.owner.get()).toBe(A.id);
  });

  it("a logout request that fails after the session was dropped still finishes the sign-out and the removal", async () => {
    await mount(seedWorkout);
    await rtRef.storage.owner.set(A.id);
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    rtRef.chats.save({ id: "c1", title: "Knee pain", createdAt: 1, updatedAt: 1, messages: [] });
    // supabase-js removes the local session before it reports that /logout failed.
    mockAuth.signOut.mockImplementation(async () => {
      mockAuth.user = undefined;
      return { error: { message: "Failed to fetch" } };
    });
    await act(async () => void expect(await cloudRef.signOut()).toBe("signed_out"));
    expect(cloudRef.email).toBeUndefined();
    expect(await rtRef.app.routines.list({ includeArchived: true })).toEqual([]);
    expect(await rtRef.storage.owner.get()).toBeUndefined();
    expect(rtRef.chats.list()).toEqual([]);
  });

  it("on a foreign device signs out without erasing the other account's data", async () => {
    await mount(seedWorkout);
    await rtRef.storage.owner.set(A.id);
    await signInAs(B);
    await waitFor(() => expect(cloudRef.status).toBe("foreign"));
    await openSheet();
    expect(screen.getByText("The data on this device belongs to another account and stays here.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("signout-confirm"));
    await waitFor(() => expect(mockAuth.signOut).toHaveBeenCalled());
    expect((await rtRef.app.routines.list()).length).toBe(1);
    expect(await rtRef.storage.owner.get()).toBe(A.id);
  });

  it("backs up a change not synced yet before removing the data", async () => {
    await mount();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    const routine = await rtRef.app.routines.create({ name: "Edited just now" });
    mockRemote.push.mockClear();
    await act(async () => void expect(await cloudRef.signOut()).toBe("signed_out"));
    expect(pushedKeys()).toContain(`routine:${routine.id}`);
    expect(await rtRef.app.routines.list()).toEqual([]);
  });

  it("a failed last sync erases nothing until the user signs out anyway, and can be cancelled", async () => {
    await mount();
    await signInAs(A);
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    await rtRef.app.routines.create({ name: "Offline edit" });
    mockRemote.pull.mockRejectedValue(new Error("offline"));
    await openSheet();
    await fireEvent.press(screen.getByTestId("signout-confirm"));
    expect(await screen.findByTestId("signout-unsynced")).toBeTruthy();
    expect(mockAuth.signOut).not.toHaveBeenCalled();
    expect((await rtRef.app.routines.list()).length).toBe(1);
    expect(cloudRef.email).toBe(A.email);

    await fireEvent.press(screen.getByText("Cancel"));
    expect(mockAuth.signOut).not.toHaveBeenCalled();
    await openSheet();
    await fireEvent.press(screen.getByTestId("signout-confirm"));
    expect(await screen.findByTestId("signout-unsynced")).toBeTruthy();
    expect(screen.getByTestId("signout-confirm")).toHaveTextContent("Sign out anyway");
    await fireEvent.press(screen.getByTestId("signout-confirm"));
    await waitFor(() => expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: "local" }));
    await waitFor(async () => expect(await rtRef.app.routines.list()).toEqual([]));
  });
});

describe("account language for the auth e-mails (#135)", () => {
  const languageWrites = () => mockAuth.updateUser.mock.calls.map((c) => (c[0] as { data: { language?: string } }).data.language).filter(Boolean);

  it("sends the profile's language with the sign-up, so the confirmation e-mail is in it", async () => {
    await mount();
    await act(async () => void (await cloudRef.signUp(A.email, "secret12", "Ana")));
    expect(mockAuth.signUp).toHaveBeenCalledWith(expect.objectContaining({ options: { data: { language: "en", full_name: "Ana" } } }));
  });

  it("keeps the account's language equal to the profile's, after this account's sync", async () => {
    await mount();
    await signInAs(A);
    await waitFor(() => expect(languageWrites()).toEqual(["en"]));

    mockAuth.updateUser.mockClear();
    await act(async () => {
      await rtRef.app.profile.save({ language: "pt" });
      appRef.bump();
    });
    await waitFor(() => expect(languageWrites()).toContain("pt"));
  });

  it("writes nothing while the account already has the profile's language", async () => {
    await mount();
    const withLanguage = { ...A, user_metadata: { language: "en" } };
    mockAuth.user = withLanguage;
    await act(async () => mockAuth.listener?.("SIGNED_IN", { user: withLanguage }));
    await waitFor(() => expect(cloudRef.status).toBe("idle"));
    expect(languageWrites()).toEqual([]);
  });

  it("sends no language from a device that holds another account's data", async () => {
    mockKv.set("local-data-owner", A.id);
    await mount();
    await signInAs(B);
    await waitFor(() => expect(cloudRef.status).toBe("foreign"));
    expect(languageWrites()).toEqual([]);
  });
});
