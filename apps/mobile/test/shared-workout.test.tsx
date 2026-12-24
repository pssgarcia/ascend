import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { SyncRemote } from "@ascend/storage";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider, useCloud } from "../src/core/CloudProvider";
import { createRuntime, type Runtime } from "../src/core/runtime";
import { SessionProvider } from "../src/core/SessionProvider";
import { parseSharedWorkout, pendingShared, setPendingShared } from "../src/core/sharedWorkout";
import { AccountGate } from "../src/screens/AccountGate";
import SharedWorkout from "../src/screens/SharedWorkout";
import { ShareWorkout } from "../src/ui/ShareWorkout";
import { mockParams, mockRouter } from "./harness";

const mockAuth = { user: undefined as { id: string; email: string } | undefined, rpc: jest.fn() };
jest.mock("../src/core/cloud", () => ({
  cloudConfigured: () => true,
  cloudReachable: async () => true,
  supabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: mockAuth.user ? { user: mockAuth.user } : null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      updateUser: async () => ({ data: {}, error: null }),
    },
    rpc: (fn: string, args: unknown) => mockAuth.rpc(fn, args),
  }),
  supabaseRemote: (): SyncRemote => ({ pull: async () => [], push: async () => ({ rejected: [] }) }),
}));
const mockKv = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({ createKvStore: () => ({ get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) }) }));
jest.mock("../src/core/telemetry", () => ({ telemetry: () => ({ ping: async () => {} }) }));
const mockShared: { app?: string; picture?: string; text?: string } = {};
jest.mock("../src/core/shareImage", () => ({
  sharesText: true,
  opensShareSheet: () => true,
  shareApps: () => ["Instagram", "WhatsApp", "X"],
  openShareApp: async (app: string, picture: string, text: string) => {
    Object.assign(mockShared, { app, picture, text });
    return { copied: true };
  },
  makePicture: async () => "picture",
  sharePicture: async (picture: string, text?: string) => void Object.assign(mockShared, { picture, text }),
  savePicture: async (picture: string) => void Object.assign(mockShared, { picture, text: undefined }),
}));
jest.mock("../src/core/linkPicture", () => ({ makeLinkPicture: async () => "/9j/" }));
jest.mock("@ascend/domain", () => {
  const actual = jest.requireActual("@ascend/domain");
  return { ...actual, defaultProfile: () => ({ ...actual.defaultProfile(), language: "en" }) };
});
const mockPathname = (require("expo-router") as { __pathname: { current: string } }).__pathname;

const TOKEN = "11111111-2222-4333-8444-555555555555";
const A = { id: "user-a", email: "a@example.com" };
const exercise = { exerciseId: "lib:barbell-bench-press", name: "Bench Press (Barbell)", kind: "weight_reps", equipment: "barbell", primaryMuscle: "chest", secondaryMuscles: [] };
const answer = {
  name: "Ana",
  unit: "kg",
  volume_kg: 855,
  records: [exercise.exerciseId],
  workout: { title: "Push", startedAt: 1_700_000_000_000, endedAt: 1_700_003_600_000, durationSeconds: 3600, exercises: [{ exercise, restSeconds: 90, sets: [{ type: "normal", weightKg: 60, reps: 8 }, { type: "normal", weightKg: 62.5, reps: 6 }] }] },
};

let rtRef: Runtime;
let ready = false;
function Probe() {
  ready = useCloud().ready;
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
          if (user) await rt.storage.owner.set(user.id);
          return (rtRef = rt);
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
  await waitFor(() => expect(ready).toBe(true));
}

beforeEach(() => {
  mockKv.clear();
  ready = false;
  delete mockShared.picture;
  delete mockShared.text;
  mockParams.current = { token: TOKEN };
  mockPathname.current = `/t/${TOKEN}`;
  mockAuth.rpc.mockReset().mockResolvedValue({ data: answer, error: null });
  mockRouter.push.mockClear();
  mockRouter.replace.mockClear();
});

describe("the page of a shared workout (#72)", () => {
  it("opens without an account, and the gate stays away", async () => {
    await mount(<><SharedWorkout /><AccountGate /></>);
    expect(await screen.findByText(/^Ana trained on /)).toBeTruthy();
    expect(screen.getByText("855 kg")).toBeTruthy();
    expect(screen.getByText("62.5 kg x 6")).toBeTruthy();
    expect(screen.getAllByText("Weight record")).toHaveLength(1);
    expect(screen.queryByTestId("account-gate")).toBeNull();
    expect(mockAuth.rpc).toHaveBeenCalledWith("shared_workout", { p_token: TOKEN });
  });

  it("someone without an account creates one and comes back to the workout", async () => {
    await mount(<SharedWorkout />);
    await fireEvent.press(await screen.findByText("Save this workout to my routines"));
    expect(mockRouter.push).toHaveBeenCalledWith("/signup?from=workout");
    expect(await rtRef.app.routines.list()).toEqual([]);
    expect(pendingShared()).toBe(TOKEN);
    await screen.unmount();

    mockPathname.current = "/";
    mockRouter.push.mockClear();
    await mount(<AccountGate />, A);
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith(`/t/${TOKEN}`));
    expect(pendingShared()).toBeUndefined();
  });

  it("the page left open under the sign-up form does not forget it", async () => {
    setPendingShared(TOKEN);
    await mount(<SharedWorkout />, A);
    await screen.findByText(/^Ana trained on /);
    expect(pendingShared()).toBe(TOKEN);
  });

  it("someone signed in keeps it as a routine", async () => {
    await mount(<SharedWorkout />, A);
    await fireEvent.press(await screen.findByText("Save this workout to my routines"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    const [routine] = await rtRef.app.routines.list();
    expect(routine).toMatchObject({ name: "Push" });
    expect(mockRouter.replace).toHaveBeenCalledWith(`/routine-detail/${routine!.id}`);
  });

  it("says when there is no such workout, and when it could not be loaded", async () => {
    mockAuth.rpc.mockResolvedValue({ data: null, error: null });
    await mount(<SharedWorkout />);
    expect(await screen.findByText("This workout is not available")).toBeTruthy();
    mockAuth.rpc.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("The workout could not be opened. Check your connection.")).toBeTruthy();
  });

  it("refuses a page whose data is not a workout", () => {
    expect(parseSharedWorkout(TOKEN, { ...answer, workout: { ...answer.workout, exercises: [{ exercise, sets: "x" }] } })).toBeNull();
    expect(parseSharedWorkout(TOKEN, "nope")).toBeNull();
  });
});

describe("sharing sends the link", () => {
  const workout = parseSharedWorkout(TOKEN, answer)!.workout;
  const share = async (button: string, user?: typeof A) => {
    await mount(<ShareWorkout workout={{ ...workout, id: "w1" }} visible onClose={() => {}} />, user);
    await waitFor(() => expect(screen.getByLabelText(button).props.accessibilityState?.disabled).not.toBe(true));
    await waitFor(async () => {
      await fireEvent.press(screen.getByLabelText(button));
      expect(mockShared.picture).toBe("picture");
    });
  };
  const published = () => mockAuth.rpc.mock.calls.filter(([fn]) => fn === "share_workout");

  it("with the picture, creating its page", async () => {
    await share("WhatsApp", A);
    const [[, args]] = published() as [[string, { p_token: string }]];
    expect(args).toMatchObject({ p_workout_id: "w1", p_volume_kg: 855, p_records: [], p_preview: "/9j/" });
    expect(mockShared).toMatchObject({ app: "WhatsApp", text: `See my workout on Ascend!\nhttps://ascendlift.app/t/${args.p_token}` });
    expect(await screen.findByText("Picture copied. Paste it in WhatsApp.")).toBeTruthy();
  });

  it("opens each app at its own address", () => {
    const { appAddress } = jest.requireActual("../src/core/shareImage.ts") as typeof import("../src/core/shareImage");
    expect(appAddress("X", "a b\nc", "ios")).toBe("twitter://post?message=a%20b%0Ac");
    expect(appAddress("X", "a", "android")).toBe("https://x.com/intent/post?text=a");
    expect(appAddress("WhatsApp", "a", "ios")).toBe("whatsapp://send?text=a");
    expect(appAddress("WhatsApp", "a", "desktop")).toBe("https://wa.me/?text=a");
  });

  it("hands Instagram the picture alone, through the share sheet", async () => {
    const { openShareApp } = jest.requireActual("../src/core/shareImage.ts") as typeof import("../src/core/shareImage");
    const nav = { userAgent: "iPhone", maxTouchPoints: 5, canShare: () => true, share: jest.fn(async () => {}) };
    const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });
    try {
      const picture = new File([""], "ascend.png", { type: "image/png" });
      expect(await openShareApp("Instagram", picture, "text")).toEqual({ copied: false });
      expect(nav.share).toHaveBeenCalledWith({ files: [picture] });
    } finally {
      if (before) Object.defineProperty(globalThis, "navigator", before);
    }
  });

  it("not when the picture is only downloaded or goes to Instagram, nor without an account", async () => {
    await share("Download", A);
    expect(published()).toEqual([]);
    await screen.unmount();
    delete mockShared.picture;
    await share("Instagram", A);
    await screen.unmount();
    delete mockShared.picture;
    await share("WhatsApp");
    expect(published()).toEqual([]);
    expect(mockShared.text).toBe("See my workout on Ascend!\nhttps://ascendlift.app");
  });
});
