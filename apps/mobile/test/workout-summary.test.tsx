import type { CompletedSet, CompletedWorkout } from "@ascend/domain";
import { BUILTIN_EXERCISES, toSnapshot } from "@ascend/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { AccessibilityInfo } from "react-native";
import { type Entitlement, parseEntitlement } from "../src/core/entitlement";
import { platesOf, shareCardOf, workoutLines } from "../src/lib/pile";
import WorkoutSummary from "../src/screens/WorkoutSummary";
import { mockRouter, renderScreen, runtime } from "./harness";

// The end of a workout (#70, docs/specs/pro.md 2.4): basic for everyone, full with Pro, a locked preview for Free.

let mockPlan: Entitlement | undefined;
const mockRefresh = jest.fn(async () => {});
jest.mock("../src/core/EntitlementProvider", () => ({ useEntitlement: () => ({ entitlement: mockPlan, loading: false, refresh: mockRefresh }) }));
const mockRpc = jest.fn(async (_name: string) => ({ data: {}, error: null }));
jest.mock("../src/core/cloud", () => ({ ...jest.requireActual("../src/core/cloud"), supabase: () => ({ rpc: (n: string) => mockRpc(n) }) }));

const plan = (over: object = {}) => parseEntitlement({ pro_available: true, plan: "free", status: "none", ...over });
const PRO = plan({ plan: "pro", status: "granted", features: { full_post_workout_summary: true, coach: true } });

const BENCH = "lib:barbell-bench-press";
const SQUAT = "lib:back-squat";
const ROW = "lib:barbell-row";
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

const show = (last: CompletedWorkout, before: CompletedWorkout[] = [], language: "en" | "pt" = "en", routine?: Record<string, number>) =>
  renderScreen(<WorkoutSummary report={{ workout: last, warnings: [], alreadySaved: false }} onDone={() => {}} onView={onView} />, {
    language,
    seed: async (rt) => {
      for (const w of [...before, last]) await rt.storage.history.append(w);
      if (routine) {
        const exercises = Object.entries(routine).map(([exerciseId, weightKg]) => ({ exerciseId, notes: "", restSeconds: 90, sets: [{ type: "normal" as const, target: { weightKg, repRange: { min: 8, max: 12 } } }] }));
        last.routineRef!.id = (await rt.app.routines.create({ name: "Push", exercises })).id;
      }
    },
  });

const onView = jest.fn();
const pile = async () => (await screen.findByTestId("plate-pile")).props.accessibilityLabel as string;

beforeEach(() => {
  mockPlan = undefined;
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
});

const today = workout("today", 0, { [BENCH]: [[62.5, 8]], [SQUAT]: [[100, 5]] });
const last = workout("last", 2, { [BENCH]: [[60, 8]], [SQUAT]: [[100, 6]] });

const older = [workout("a", 16, { [BENCH]: [[60, 6]], [SQUAT]: [[100, 6]] }), workout("b", 9, { [BENCH]: [[60, 7]], [SQUAT]: [[100, 6]] })];

describe("workout summary", () => {
  it("answers whether the last workout was beaten, exercise by exercise", async () => {
    await show(today, [last]);
    expect(await pile()).toBe("1 of 2 exercises above your last workout. Bench Press: +2.5 kg. Squat: -1 rep. View workout");
    fireEvent.press(screen.getByTestId("plate-pile"));
    expect(onView).toHaveBeenCalled();
    // Before launch nothing about Pro shows.
    expect(screen.queryByText("ASCEND PRO")).toBeNull();
    expect(screen.queryByText("Your next workout")).toBeNull();
  });

  it("celebrates a load never lifted before", async () => {
    await show(today, [last]);
    expect(await screen.findByText("You have never trained as well as today!")).toBeTruthy();
    expect(screen.getByText("Bench Press (Barbell): 62.5 kg, the heaviest you have logged.")).toBeTruthy();
    expect(await screen.findByTestId("confetti", { includeHiddenElements: true }, { timeout: 4000 })).toBeTruthy();
  });

  it("keeps the words and drops the movement with reduced motion", async () => {
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    await show(today, [last]);
    expect(await screen.findByText("You have never trained as well as today!")).toBeTruthy();
    expect(await pile()).toContain("Bench Press: +2.5 kg");
    expect(screen.queryByTestId("confetti", { includeHiddenElements: true })).toBeNull();
  });

  it("is kind and honest when nothing went up: no confetti, no score", async () => {
    await show(workout("less", 0, { [BENCH]: [[60, 7]] }), [last]);
    expect(await screen.findByText("You showed up, and that counts.")).toBeTruthy();
    expect(await pile()).toBe("Bench Press: -1 rep. View workout");
    expect(screen.queryByTestId("confetti", { includeHiddenElements: true })).toBeNull();
  });

  it("does not call one more rep a 1RM record", async () => {
    await show(workout("reps", 0, { [BENCH]: [[60, 9]] }), [last]);
    expect(await pile()).toContain("Bench Press: +1 rep");
    expect(screen.queryByText(/1RM/)).toBeNull();
  });

  it("shows only the day's numbers when there is nothing to compare with", async () => {
    await show(today, [workout("other", 2, { [BENCH]: [[70, 5]] }, false)]);
    expect(await screen.findByText("Next time you do this routine, you will see here what you beat.")).toBeTruthy();
    expect(await pile()).toBe("Squat: 100 kg x 5. Bench Press: 62.5 kg x 8. View workout");
    expect(screen.getByText("Workout saved")).toBeTruthy();
  });

  it("does not compare a workout started without a routine", async () => {
    mockPlan = plan();
    await show(workout("free", 0, { [BENCH]: [[60, 9]] }, false), [last]);
    expect(await screen.findByText("ASCEND PRO")).toBeTruthy();
    expect(await pile()).toBe("Bench Press: 60 kg x 9. View workout");
    expect(screen.queryByText(/Next time you do this routine/)).toBeNull();
  });

  it("shows the growth and hands the question to the coach with Pro", async () => {
    mockPlan = PRO;
    await show(today, [...older, last]);
    expect(await screen.findByText("stronger in this routine in 2 weeks")).toBeTruthy();
    expect(screen.getByText(/^Growing the most: Bench Press/)).toBeTruthy();
    expect(screen.queryByText("ASCEND PRO")).toBeNull();
    fireEvent.press(screen.getByText("Ask the coach"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/coach", params: { ask: "How was my workout today, and what should I focus on in the next one?" } });
  });

  it("plans the next workout with Pro: up at the top of the range, one more rep below it", async () => {
    mockPlan = PRO;
    const done = workout("done", 0, { [BENCH]: [[60, 12]], [SQUAT]: [[100, 9]] });
    await show(done, [], "en", { [BENCH]: 60, [SQUAT]: 100 });
    expect(await screen.findByText("Your next workout")).toBeTruthy();
    expect(screen.getByText("Go up to 62.5 kg")).toBeTruthy();
    expect(screen.getByText("100 kg x 10")).toBeTruthy();
  });

  it("locks the growth for Free, without the number, and starts the trial from it", async () => {
    mockPlan = plan();
    await show(today, [...older, last]);
    expect(await screen.findByText("You got stronger in this routine. See how much.")).toBeTruthy();
    expect(screen.queryByText(/stronger in this routine in/)).toBeNull();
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
    await pile();
    expect(screen.queryByText("ASCEND PRO")).toBeNull();
  });

  it("speaks Portuguese", async () => {
    await show(today, [last], "pt");
    expect(await pile()).toMatch(/^1 de 2 exercícios acima do último treino\. .*\+2,5 kg/);
    expect(screen.getByText("Compartilhe:")).toBeTruthy();
  });

  it("opens the picture from either app icon", async () => {
    await show(today, [last]);
    fireEvent.press(await screen.findByLabelText("WhatsApp"));
    expect(await screen.findByLabelText("62.5 kg. My record: Bench Press")).toBeTruthy();
    expect(screen.getByText("Use a photo of mine")).toBeTruthy();
  });
});

describe("plates (#71)", () => {
  const profile = async () => {
    await show(today);
    return runtime().app.profile.get();
  };
  const three = (id: string, daysAgo: number, bench: [number, number], squat: [number, number], row: [number, number]) => workout(id, daysAgo, { [ROW]: [row], [BENCH]: [bench], [SQUAT]: [squat] });

  it("piles up from what stayed to the record on top", async () => {
    const p = await profile();
    const before = three("p", 2, [60, 8], [100, 6], [70, 8]);
    const now = three("n", 0, [62.5, 8], [100, 6], [70, 9]);
    expect(platesOf(workoutLines([before, now], now, p).lines, p).map((x) => [x.tone, x.value])).toEqual([["plain", "Same"], ["up", "+1 rep"], ["record", "+2.5 kg"]]);
  });

  it("does not tell others what went below last time", async () => {
    const p = await profile();
    const card = shareCardOf([last, today], today, p);
    expect(card.plates.map((x) => x.value)).toEqual(["100 kg x 5", "+2.5 kg"]);
    expect(card.headline).toMatchObject({ value: "62.5", unit: "kg", text: "My record: Bench Press" });
  });

  it("speaks of the exercises that went up, or of the work done, when there is no record", async () => {
    const p = await profile();
    const up = workout("up", 0, { [BENCH]: [[60, 9]], [SQUAT]: [[100, 6]] });
    expect(shareCardOf([last, up], up, p).headline).toMatchObject({ value: "1", unit: "of 2", text: "exercises above my last workout" });
    expect(shareCardOf([last], last, p).headline).toMatchObject({ value: "2", unit: "sets", text: "One more workout in the bank" });
  });

  it("joins the exercises that do not fit into the bottom plate", async () => {
    const p = await profile();
    const long = workout("long", 0, Object.fromEntries(BUILTIN_EXERCISES.filter((e) => e.kind === "weight_reps").slice(0, 13).map((e) => [e.id, [[50, 10]] as Array<[number, number]>])));
    const plates = platesOf(workoutLines([long], long, p).lines, p);
    expect(plates).toHaveLength(10);
    expect(plates[0]).toEqual({ name: "4 more exercises", value: "", tone: "plain" });
  });
});
