import { BUILTIN_EXERCISES, lastFullWeek, toSnapshot, type CompletedWorkout } from "@ascend/domain";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { AccessibilityInfo } from "react-native";
import { type Entitlement, parseEntitlement } from "../src/core/entitlement";
import Home from "../src/screens/Home";
import WeeklySummary from "../src/screens/WeeklySummary";
import { mockRouter, renderScreen } from "./harness";

// The weekly summary (#66, docs/specs/pro.md 2.3): numbers at once, the coach's text when the server has it.

let mockPlan: Entitlement | undefined;
const mockSync = jest.fn(async () => true);
const mockKv = new Map<string, string>();
jest.mock("../src/core/EntitlementProvider", () => ({ useEntitlement: () => ({ entitlement: mockPlan, loading: false, refresh: async () => {} }) }));
jest.mock("../src/core/CloudProvider", () => ({
  ...jest.requireActual("../src/core/CloudProvider"),
  useCloud: () => ({ configured: true, ready: true, userId: "u1", syncNow: mockSync }),
  cloudKv: { get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) },
}));
const mockRpc = jest.fn(async (_name: string) => ({ data: {}, error: null }));
jest.mock("../src/core/cloud", () => ({
  ...jest.requireActual("../src/core/cloud"),
  supabase: () => ({ rpc: (n: string) => mockRpc(n), auth: { getSession: async () => ({ data: { session: { access_token: "jwt" } } }) } }),
}));

const plan = (over: object = {}) => parseEntitlement({ pro_available: true, plan: "free", status: "none", ...over });
const PRO = plan({ plan: "pro", status: "granted", features: { weekly_summary: true, coach: true } });

const week = lastFullWeek(Date.now());
const HOUR = 3_600_000;
/** `day`: 0 is the Monday of last week, 7 the Monday of this one. */
const workout = (day: number, reps = 8): CompletedWorkout => ({
  id: `d${day}`,
  title: "Push",
  notes: "",
  startedAt: week.from + day * 24 * HOUR,
  endedAt: week.from + day * 24 * HOUR + 1,
  durationSeconds: 3600,
  exercises: [{ exercise: toSnapshot(BUILTIN_EXERCISES.find((e) => e.id === "lib:barbell-bench-press")!), restSeconds: 90, notes: "", sets: [{ type: "normal", weightKg: 60, reps }] }],
  createdAt: 0,
  schemaVersion: 1,
});

const READING = { focus: "Keep the bench moving", text: "Good week." };
const answer = (over: object) => ({ status: "ready", week_start: week.start, can_retry: false, facts: null, reading: null, ...over });
const mockFetch = jest.fn<Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>, [string, { body: string }]>();
const server = (...answers: Array<[number, object] | Error>) => {
  mockFetch.mockReset();
  for (const a of answers) {
    if (a instanceof Error) mockFetch.mockRejectedValueOnce(a);
    else mockFetch.mockResolvedValueOnce({ ok: a[0] < 300, status: a[0], json: async () => a[1] });
  }
};
const sent = () => mockFetch.mock.calls.map(([, init]) => JSON.parse(init.body) as { retry: boolean; workouts: number });

const show = (ui: React.ReactElement, workouts: CompletedWorkout[]) =>
  renderScreen(ui, {
    seed: async (rt) => {
      for (const w of workouts) await rt.storage.history.append(w);
    },
  });
const toLast = async () => {
  await screen.findByTestId("slide-days");
  while (screen.queryByTestId("stories-next")) await fireEvent.press(screen.getByTestId("stories-next"));
};
const LAST_WEEK = [workout(-7), workout(1), workout(3, 9)];

const realFetch = global.fetch;
beforeEach(() => {
  mockPlan = PRO;
  mockKv.clear();
  mockSync.mockClear();
  mockRpc.mockClear();
  global.fetch = mockFetch as unknown as typeof fetch;
  // Slides stay still, so the test moves them.
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});
afterAll(() => {
  global.fetch = realFetch;
});

describe("weekly summary", () => {
  it("shows the week from this device, syncs, then the text the server wrote", async () => {
    server([200, answer({ reading: READING })]);
    await show(<WeeklySummary />, LAST_WEEK);
    expect(await screen.findByText("You trained on 2 days last week")).toBeTruthy();
    await toLast();
    expect(await screen.findByText(READING.focus)).toBeTruthy();
    expect(mockSync).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual([{ retry: false, workouts: 2 }]);
    await fireEvent.press(screen.getByText("Ask the coach"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/coach", params: { ask: expect.stringContaining(READING.focus) } });
  });

  it("a failure of the coach keeps the numbers and offers the one retry the server allows", async () => {
    server([200, answer({ status: "failed", can_retry: true })], [200, answer({ status: "failed" })]);
    await show(<WeeklySummary />, LAST_WEEK);
    await toLast();
    await fireEvent.press(await screen.findByTestId("week-retry"));
    expect(await screen.findByText("The coach could not write about your week.")).toBeTruthy();
    expect(screen.queryByTestId("week-retry")).toBeNull();
    expect(sent().map((x) => x.retry)).toEqual([false, true]);
  });

  it("without a connection it says so, and trying again does not ask for the retry", async () => {
    server(new Error("offline"), [200, answer({ reading: READING })]);
    await show(<WeeklySummary />, LAST_WEEK);
    await toLast();
    expect(await screen.findByText(/Check your internet/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("week-retry"));
    expect(await screen.findByText(READING.focus)).toBeTruthy();
    expect(sent().map((x) => x.retry)).toEqual([false, false]);
  });

  it("waits for a summary that another opening is writing", async () => {
    server([202, answer({ status: "generating" })], [200, answer({ reading: READING })]);
    await show(<WeeklySummary />, LAST_WEEK);
    await toLast();
    expect(screen.getByText("The coach is writing about your week")).toBeTruthy();
    expect(await screen.findByText(READING.focus, {}, { timeout: 5000 })).toBeTruthy();
  }, 10_000);

  it("Free sees its own days and a locked slide that starts the trial right there", async () => {
    mockPlan = plan();
    server([403, { error: "plan_required" }]);
    await show(<WeeklySummary />, LAST_WEEK);
    await toLast();
    expect(screen.getByTestId("slide-pro")).toBeTruthy();
    expect(mockSync).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Try Pro for 7 days"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("start_trial"));
  });

  it("a summary written while Pro stays readable after going back to Free", async () => {
    mockPlan = plan({ trial_used: true });
    server([200, answer({ reading: READING })]);
    await show(<WeeklySummary />, LAST_WEEK);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    await toLast();
    expect(await screen.findByText(READING.focus)).toBeTruthy();
  });

  it("asks nothing of the server for a week without workouts, or before the first full week is over", async () => {
    server();
    const { unmount } = await show(<WeeklySummary />, [workout(-7)]);
    expect(await screen.findByText("No workouts last week. This one is a new start.")).toBeTruthy();
    await act(async () => unmount());
    await show(<WeeklySummary />, [workout(7)]);
    expect(await screen.findByText("Your summary is ready on Monday")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("the card on Home", () => {
  it("invites to a week not opened yet, and leaves once it was opened", async () => {
    server([200, answer({ reading: READING })]);
    const { unmount } = await show(<Home />, LAST_WEEK);
    await fireEvent.press(await screen.findByTestId("week-card"));
    expect(mockRouter.push).toHaveBeenCalledWith("/week");
    await act(async () => unmount());
    await show(<><WeeklySummary /><Home /></>, LAST_WEEK);
    await screen.findByTestId("slide-days");
    await waitFor(() => expect(screen.queryByTestId("week-card")).toBeNull());
  });

  it("does not exist without workouts last week, or while Pro does not exist for the person", async () => {
    const { unmount } = await show(<Home />, [workout(-7)]);
    expect(await screen.findByText("1 workout logged")).toBeTruthy();
    expect(screen.queryByTestId("week-card")).toBeNull();
    await act(async () => unmount());
    mockPlan = parseEntitlement({ plan: "free" });
    await show(<Home />, LAST_WEEK);
    expect(await screen.findByText("3 workouts logged")).toBeTruthy();
    expect(screen.queryByTestId("week-card")).toBeNull();
  });
});
