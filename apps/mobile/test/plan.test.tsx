import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/core/AppProvider";
import { CloudProvider } from "../src/core/CloudProvider";
import { EntitlementProvider } from "../src/core/EntitlementProvider";
import { loadCachedEntitlement, parseEntitlement, saveCachedEntitlement } from "../src/core/entitlement";
import { createRuntime } from "../src/core/runtime";
import Plan from "../src/screens/Plan";

// The Plan screen and the plan read behind it (PR-03): `my_entitlement()` through a Supabase stand-in.

const mockAuth = { user: undefined as { id: string; email: string } | undefined, listener: undefined as ((e: string, s: unknown) => void) | undefined };
const mockRpc = jest.fn();

jest.mock("../src/core/cloud", () => ({
  cloudConfigured: () => true,
  supabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: mockAuth.user ? { user: mockAuth.user } : null } }),
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
        mockAuth.listener = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      updateUser: async () => ({ data: {}, error: null }),
    },
    rpc: (name: string) => mockRpc(name),
  }),
  supabaseRemote: () => ({ pull: async () => [], push: async () => ({ rejected: [] }) }),
}));
const mockKv = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({ createKvStore: () => ({ get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) }) }));
jest.mock("../src/core/telemetry", () => ({ telemetry: () => ({ ping: async () => {} }) }));
jest.mock("@ascend/domain", () => {
  const actual = jest.requireActual("@ascend/domain");
  return { ...actual, defaultProfile: () => ({ ...actual.defaultProfile(), language: "en" }) };
});

const USER = { id: "user-a", email: "a@example.com" };

const free = {
  pro_available: true,
  plan: "free",
  status: "none",
  source: null,
  current_period_end: null,
  cancel_at_period_end: false,
  interval: null,
  founder: false,
  trial_used: false,
  features: { coach: false, unlimited_routines: false, weekly_summary: false, full_post_workout_summary: false },
  limits: { routines: 5, daily_coach: 0, rolling_30d_coach: 0 },
  usage: { coach_left_today: 0, coach_left_30d: 0, coach_bonus_left: 0, routines: 3 },
};
const proAnnual = {
  ...free,
  plan: "pro",
  status: "active",
  source: "web_mock",
  current_period_end: "2027-11-20T03:00:00Z",
  interval: "year",
  founder: true,
  features: { coach: true, unlimited_routines: true, weekly_summary: true, full_post_workout_summary: true },
  limits: { routines: null, daily_coach: 10, rolling_30d_coach: 150 },
  usage: { coach_left_today: 7, coach_left_30d: 12, coach_bonus_left: 88, routines: 8 },
};

async function mount(user: typeof USER | undefined) {
  mockAuth.user = user;
  await render(
    <SafeAreaProvider>
      <AppProvider
        initialTheme="dark"
        runtimeFactory={async (settings) => {
          const rt = await createRuntime(settings, { forceMemory: true, accessToken: async () => "t" });
          rt.ephemeral = false; // cloud features are off on an in-memory runtime
          return rt;
        }}
      >
        <CloudProvider>
          <EntitlementProvider>
            <Plan />
          </EntitlementProvider>
        </CloudProvider>
      </AppProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  mockKv.clear();
  mockRpc.mockReset();
});

describe("parseEntitlement", () => {
  it("reads the server's JSON", () => {
    const e = parseEntitlement(proAnnual);
    expect(e).toMatchObject({ plan: "pro", status: "active", interval: "year", founder: true, periodEnd: Date.parse("2027-11-20T03:00:00Z") });
    expect(e.limits).toEqual({ routines: null, dailyCoach: 10, rolling30dCoach: 150 });
    expect(e.usage).toEqual({ coachLeftToday: 7, coachLeft30d: 12, coachBonusLeft: 88, routines: 8 });
  });

  it("reads anything unexpected as Free, never as more access", () => {
    for (const raw of [null, "pro", 42, { plan: "enterprise" }, { plan: "pro", features: "all" }]) {
      const e = parseEntitlement(raw);
      expect(e.features.coach && e.plan !== "pro").toBe(false);
    }
    expect(parseEntitlement({ plan: "enterprise" }).plan).toBe("free");
    expect(parseEntitlement({ plan: "pro", features: "all" }).features.coach).toBe(false);
    expect(parseEntitlement({}).limits.routines).toBe(5);
  });

  it("keeps one cache per account", () => {
    const kv = { get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) };
    saveCachedEntitlement(kv, "a", { value: parseEntitlement(proAnnual), fetchedAt: 1 });
    expect(loadCachedEntitlement(kv, "a")).toEqual({ value: parseEntitlement(proAnnual), fetchedAt: 1 });
    expect(loadCachedEntitlement(kv, "b")).toBeUndefined();
    mockKv.set("entitlement:c", "{broken");
    expect(loadCachedEntitlement(kv, "c")).toBeUndefined();
  });
});

describe("Plan screen", () => {
  it("asks a signed-out person to sign in", async () => {
    await mount(undefined);
    expect(await screen.findByText("Sign in to see your plan")).toBeTruthy();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("shows Free with the routine limit", async () => {
    mockRpc.mockResolvedValue({ data: free, error: null });
    await mount(USER);
    expect(await screen.findByText("Ascend Free")).toBeTruthy();
    expect(screen.getByText("3 of 5 routines")).toBeTruthy();
    expect(screen.queryByText("AI coach")).toBeNull();
    expect(mockRpc).toHaveBeenCalledWith("my_entitlement");
  });

  it("shows Pro annual with renewal, founder badge and coach usage", async () => {
    mockRpc.mockResolvedValue({ data: proAnnual, error: null });
    await mount(USER);
    expect(await screen.findByText("Ascend Pro")).toBeTruthy();
    expect(screen.getByText(/^Annual plan · Renews on /)).toBeTruthy();
    expect(screen.getByText("Founding member")).toBeTruthy();
    expect(screen.getByText("8 routines · no limit")).toBeTruthy();
    // The 30-day cap shows only when 20 or fewer are left.
    expect(screen.getByText("7 of 10 questions left today\n12 questions left in the last 30 days\nBonus: 88 questions")).toBeTruthy();
  });

  it("offline, shows the last plan saved on this device", async () => {
    mockKv.set("entitlement:user-a", JSON.stringify({ value: proAnnual, fetchedAt: Date.parse("2026-11-20T12:00:00Z") }));
    mockRpc.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    await mount(USER);
    expect(await screen.findByText("Ascend Pro")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Could not update. Showing the last plan saved on this device.")).toBeTruthy());
  });

  it("offline with nothing saved, offers to try again", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    await mount(USER);
    expect(await screen.findByText("Could not load your plan")).toBeTruthy();
    mockRpc.mockResolvedValue({ data: free, error: null });
    fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("Ascend Free")).toBeTruthy();
  });
});
