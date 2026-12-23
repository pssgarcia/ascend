import type { CompletedSet, CompletedWorkout } from "@ascend/domain";
import { BUILTIN_EXERCISES, toSnapshot } from "@ascend/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { type Entitlement, parseEntitlement } from "../src/core/entitlement";
import WorkoutSummary from "../src/screens/WorkoutSummary";
import { mockRouter, renderScreen } from "./harness";

// The end of a workout (#70, docs/specs/pro.md 2.4): basic for everyone, full with Pro, a locked preview for Free.

let mockPlan: Entitlement | undefined;
const mockRefresh = jest.fn(async () => {});
jest.mock("../src/core/EntitlementProvider", () => ({ useEntitlement: () => ({ entitlement: mockPlan, loading: false, refresh: mockRefresh }) }));
const mockRpc = jest.fn(async (_name: string) => ({ data: {}, error: null }));
jest.mock("../src/core/cloud", () => ({ ...jest.requireActual("../src/core/cloud"), supabase: () => ({ rpc: (n: string) => mockRpc(n) }) }));

const plan = (over: object = {}) => parseEntitlement({ pro_available: true, plan: "free", status: "none", ...over });
const PRO = plan({ plan: "pro", status: "granted", features: { full_post_workout_summary: true } });

const BENCH = "lib:barbell-bench-press";
const SQUAT = "lib:back-squat";
// A Wednesday at noon, so the days before it are in the same week.
const NOW = new Date(2026, 11, 16, 12).getTime();
const HOUR = 3_600_000;

const workout = (id: string, daysAgo: number, sets: Record<string, Array<[number, number]>>, routine = true): CompletedWorkout => ({
  id,
  title: "Push",
  notes: "",
  startedAt: NOW - daysAgo * 24 * HOUR - HOUR,
  endedAt: NOW - daysAgo * 24 * HOUR,
  durationSeconds: 3600,
  routineRef: routine ? { id: "r1", version: 1, nameAtTime: "Push" } : undefined,
  exercises: Object.entries(sets).map(([exerciseId, list]) => ({
    exercise: toSnapshot(BUILTIN_EXERCISES.find((e) => e.id === exerciseId)!),
    restSeconds: 90,
    notes: "",
    sets: list.map(([weightKg, reps]): CompletedSet => ({ type: "normal", weightKg, reps })),
  })),
  createdAt: NOW,
  schemaVersion: 1,
});

const show = (last: CompletedWorkout, before: CompletedWorkout[] = [], language: "en" | "pt" = "en") =>
  renderScreen(<WorkoutSummary report={{ workout: last, warnings: [], alreadySaved: false }} onDone={() => {}} onView={() => {}} />, {
    language,
    seed: async (rt) => {
      for (const w of [...before, last]) await rt.storage.history.append(w);
    },
  });

beforeEach(() => {
  mockPlan = undefined;
  jest.clearAllMocks();
});

const today = workout("today", 0, { [BENCH]: [[62.5, 8]], [SQUAT]: [[100, 5]] });
const last = workout("last", 2, { [BENCH]: [[60, 8]], [SQUAT]: [[100, 6]] });

describe("workout summary", () => {
  it("compares each exercise with the last workout of the routine and names the records", async () => {
    await show(today, [last]);
    expect(await screen.findByText("You beat your last workout in 1 of 2 exercises.")).toBeTruthy();
    expect(screen.getByText("+2.5 kg")).toBeTruthy();
    expect(screen.getByText("-1 rep")).toBeTruthy();
    expect(screen.getByText(/Heaviest weight/)).toBeTruthy();
    // Before launch nothing about Pro shows.
    expect(screen.queryByText("ASCEND PRO")).toBeNull();
    expect(screen.queryByText("Muscles today")).toBeNull();
  });

  it("shows only the day's numbers when there is nothing to compare with", async () => {
    await show(today);
    expect(await screen.findByText("Next time you do this routine, you will see here what you beat.")).toBeTruthy();
    expect(screen.queryByText("Compared with last time")).toBeNull();
    expect(screen.getByText("Workout saved")).toBeTruthy();
  });

  it("does not compare a workout started without a routine", async () => {
    mockPlan = plan();
    await show(workout("free", 0, { [BENCH]: [[60, 9]] }, false), [last]);
    expect(await screen.findByText("ASCEND PRO")).toBeTruthy();
    expect(screen.queryByText("Compared with last time")).toBeNull();
    expect(screen.queryByText(/Next time you do this routine/)).toBeNull();
  });

  it("adds trend, muscles and week with Pro", async () => {
    mockPlan = PRO;
    await show(today, [workout("a", 9, { [BENCH]: [[60, 6]], [SQUAT]: [[100, 6]] }), workout("b", 7, { [BENCH]: [[60, 7]], [SQUAT]: [[100, 6]] }), last]);
    expect(await screen.findByText("Trend: going up")).toBeTruthy();
    expect(screen.getByText("Trend: flat")).toBeTruthy();
    expect(screen.getByText("Muscles today")).toBeTruthy();
    // Bench: chest today and on Monday; last week's two workouts stay out.
    expect(screen.getByText("Chest")).toBeTruthy();
    expect(screen.getAllByText("1 set · 2 this week").length).toBeGreaterThan(0);
    expect(screen.getByText("Today: 50% of the sets and 48% of the volume.")).toBeTruthy();
    expect(screen.queryByText("See the full summary")).toBeNull();
  });

  it("says when the trend starts, for Pro without enough workouts", async () => {
    mockPlan = PRO;
    await show(today);
    expect(await screen.findByText("The trend of an exercise shows up after 3 workouts with it.")).toBeTruthy();
  });

  it("locks the Pro part for Free and starts the trial from it", async () => {
    mockPlan = plan();
    await show(today, [last]);
    expect(await screen.findByText("See the full summary")).toBeTruthy();
    expect(screen.queryByText("Muscles today")).toBeNull();
    fireEvent.press(screen.getByText("Try Pro for 7 days"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("start_trial"));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  it("offers the plans once the trial was used", async () => {
    mockPlan = plan({ trial_used: true });
    await show(today, [last]);
    fireEvent.press(await screen.findByText("See Ascend Pro"));
    expect(mockRouter.push).toHaveBeenCalledWith("/pro");
  });

  it("invites nobody with an unpaid renewal", async () => {
    mockPlan = plan({ trial_used: true, billing: { overdue: true } });
    await show(today, [last]);
    await screen.findByText("+2.5 kg");
    expect(screen.queryByText("See the full summary")).toBeNull();
  });

  it("speaks Portuguese", async () => {
    await show(today, [last], "pt");
    expect(await screen.findByText("Você superou o último treino em 1 de 2 exercícios.")).toBeTruthy();
    expect(screen.getByText("+2,5 kg")).toBeTruthy();
  });
});
