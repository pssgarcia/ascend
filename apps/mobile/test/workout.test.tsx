import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { AppState } from "react-native";
import { activeDurationSeconds } from "@ascend/domain";
import ActiveWorkout from "../src/screens/ActiveWorkout";
import { renderScreen, runtime } from "./harness";
import { playRestBeep } from "../src/core/restBeep";

jest.mock("../src/core/restBeep", () => ({ playRestBeep: jest.fn() }));
const mockKv = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({ createKvStore: () => ({ get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) }) }));

const BENCH = "lib:barbell-bench-press";

async function seedRoutineSession(rt: ReturnType<typeof runtime>) {
  const r = await rt.app.routines.create({
    name: "Push A",
    exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { repRange: { min: 8, max: 10 }, weightKg: 60 } }, { type: "normal", target: { repRange: { min: 8, max: 10 }, weightKg: 60 } }] }],
  });
  await rt.app.session.start({ kind: "routine", routineId: r.id });
}

async function typeInto(testID: string, text: string) {
  const cell = screen.getByTestId(testID);
  await fireEvent(cell, "focus");
  await fireEvent.changeText(cell, text);
  await fireEvent(cell, "blur");
}

/** Recorded value of a cell (not its placeholder). */
const cellValue = (testID: string) => screen.getByTestId(testID).props.value;
/** Placeholder of a cell (the routine target or the previous value). */
const cellShown = (testID: string) => screen.getByTestId(testID).props.placeholder;

describe("Rest-end beep", () => {
  afterEach(() => jest.restoreAllMocks());

  it("beeps once when the rest timer expires, and again for the next timer", async () => {
    const real = Date.now.bind(Date);
    let offset = 0;
    jest.spyOn(Date, "now").mockImplementation(() => real() + offset);
    (playRestBeep as jest.Mock).mockClear();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await fireEvent.press(await screen.findByTestId("check-0-0"));
    await waitFor(() => expect(screen.getByTestId("rest-remaining")).toHaveTextContent("1:30"));
    expect(playRestBeep).not.toHaveBeenCalled();

    offset = 91_000;
    await waitFor(() => expect(playRestBeep).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 2200));
    expect(playRestBeep).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId("check-0-1"));
    offset = 183_000; // second rest started at ~91 s and lasts 90 s
    await waitFor(() => expect(playRestBeep).toHaveBeenCalledTimes(2), { timeout: 3000 });
  });
});

describe("Rest survives leaving the app", () => {
  afterEach(() => jest.restoreAllMocks());

  it("keeps the running rest when the app is reloaded mid-rest", async () => {
    const real = Date.now.bind(Date);
    let offset = 0;
    jest.spyOn(Date, "now").mockImplementation(() => real() + offset);
    const first = await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await fireEvent.press(await screen.findByTestId("check-0-0"));
    await waitFor(() => expect(screen.getByTestId("rest-remaining")).toHaveTextContent("1:30"));
    const draft = await runtime().storage.session.load();
    await first.unmount();

    offset = 30_000;
    await renderScreen(<ActiveWorkout />, { seed: async (rt) => rt.storage.session.save(draft!) });
    await waitFor(() => expect(screen.getByTestId("rest-remaining")).toHaveTextContent(/1:0\d/));
  });

  it("does not carry a rest into another workout", async () => {
    const first = await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await fireEvent.press(await screen.findByTestId("check-0-0"));
    await waitFor(() => expect(screen.getByTestId("rest-remaining")).toHaveTextContent("1:30"));
    await first.unmount();

    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await screen.findByTestId("check-0-0");
    expect(screen.queryByTestId("rest-remaining")).toBeNull();
  });
});

describe("Rest-end beep is foreground only", () => {
  const real = Date.now.bind(Date);
  let offset = 0;
  const setAppState = (v: string) => Object.defineProperty(AppState, "currentState", { value: v, configurable: true });
  beforeEach(() => {
    offset = 0;
    jest.spyOn(Date, "now").mockImplementation(() => real() + offset);
    (playRestBeep as jest.Mock).mockClear();
  });
  afterEach(() => {
    setAppState("active");
    delete (globalThis as { document?: unknown }).document;
    jest.restoreAllMocks();
  });

  async function startRest() {
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await fireEvent.press(await screen.findByTestId("check-0-0"));
    await waitFor(() => expect(screen.getByTestId("rest-remaining")).toHaveTextContent("1:30"));
  }

  it("does not beep when the rest expires while the app is in the background, nor when returning later", async () => {
    await startRest();
    setAppState("background");
    offset = 95_000;
    await new Promise((r) => setTimeout(r, 1500));
    setAppState("active");
    await new Promise((r) => setTimeout(r, 1500));
    expect(playRestBeep).not.toHaveBeenCalled();
  });

  it("does not play a stale beep when a suspended app resumes long after the rest ended", async () => {
    await startRest();
    // Suspended: no ticks ran. Resume 10 minutes later.
    setAppState("background");
    offset = 600_000;
    setAppState("active");
    await new Promise((r) => setTimeout(r, 1500));
    expect(playRestBeep).not.toHaveBeenCalled();
  });

  it("does not beep in a hidden web tab", async () => {
    await startRest();
    (globalThis as { document?: unknown }).document = { visibilityState: "hidden" };
    offset = 95_000;
    await new Promise((r) => setTimeout(r, 1500));
    expect(playRestBeep).not.toHaveBeenCalled();
  });
});

describe("Forgotten workout prompt", () => {
  const H = 3600_000;
  afterEach(() => jest.restoreAllMocks());
  function clock() {
    const real = Date.now.bind(Date);
    const c = { offset: 0 };
    jest.spyOn(Date, "now").mockImplementation(() => real() + c.offset);
    return c;
  }
  async function doneSets() {
    await fireEvent.press(await screen.findByTestId("check-0-0"));
    await fireEvent.press(screen.getByTestId("check-0-1"));
    await waitFor(() => expect(cellValue("cell-0-1-reps")).toBe("8"));
  }

  it("asks at 3 h, again once at 4 h after keep going, then stops", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 3 * H - 60_000;
    await new Promise((r) => setTimeout(r, 1200));
    expect(screen.queryByText("Long workout")).toBeNull();

    c.offset = 3 * H + 60_000;
    expect(await screen.findByText("Long workout", {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText(/over 3 hours/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("forgotten-keep"));
    await waitFor(() => expect(screen.queryByText("Long workout")).toBeNull());

    c.offset = 4 * H + 60_000;
    expect(await screen.findByText("Long workout", {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText(/over 4 hours/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("forgotten-keep"));
    c.offset = 6 * H;
    await new Promise((r) => setTimeout(r, 2200));
    expect(screen.queryByText("Long workout")).toBeNull();
  });

  it("finishes at the last completed set plus two minutes", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 3 * H + 60_000;
    await fireEvent.press(await screen.findByTestId("forgotten-finish", {}, { timeout: 3000 }));
    // Two minutes is under the 3 minute "quick" check.
    await fireEvent.press(await screen.findByText("Save"));
    expect(await screen.findByText("Workout saved")).toBeTruthy();
    const w = (await runtime().app.history.list())[0]!;
    expect(w.durationSeconds).toBeGreaterThanOrEqual(115);
    expect(w.durationSeconds).toBeLessThanOrEqual(130);
  });

  it("keeps the workout untouched when Finish now is cancelled at the quick-workout confirmation", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 3 * H + 60_000;
    await fireEvent.press(await screen.findByTestId("forgotten-finish", {}, { timeout: 3000 }));
    await fireEvent.press(await screen.findByText("Cancel"));
    const cur = (await runtime().app.session.current()).session!;
    expect(cur.durationAdjustSeconds).toBeUndefined();
    expect(activeDurationSeconds(cur, Date.now())).toBeGreaterThan(3 * 3600);
    // The prompt is still unanswered, so it comes back.
    expect(await screen.findByTestId("forgotten-keep", {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText(/over 3 hours/)).toBeTruthy();
  });

  it("keeps the workout untouched when Finish now is cancelled at the open-sets confirmation", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await fireEvent.press(await screen.findByTestId("check-0-0"));
    c.offset = 3 * H + 60_000;
    await fireEvent.press(await screen.findByTestId("forgotten-finish", {}, { timeout: 3000 }));
    await fireEvent.press(await screen.findByText("Cancel"));
    const cur = (await runtime().app.session.current()).session!;
    expect(cur.durationAdjustSeconds).toBeUndefined();
    expect(await screen.findByTestId("forgotten-keep", {}, { timeout: 3000 })).toBeTruthy();
  });

  it("restores the duration when saving fails after Finish now", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 3 * H + 60_000;
    jest.spyOn(runtime().app.session, "finish").mockRejectedValueOnce(new Error("disk full"));
    await fireEvent.press(await screen.findByTestId("forgotten-finish", {}, { timeout: 3000 }));
    await fireEvent.press(await screen.findByText("Save"));
    await waitFor(() => expect(runtime().app.session.finish).toHaveBeenCalled());
    await waitFor(async () => {
      const cur = (await runtime().app.session.current()).session!;
      expect(activeDurationSeconds(cur, Date.now())).toBeGreaterThan(3 * 3600);
    });
  });

  it("Edit and finish (#109): fixes the duration from the alert and saves without the long-workout confirmation", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 3 * H + 60_000;
    await fireEvent.press(await screen.findByTestId("forgotten-edit", {}, { timeout: 3000 }));
    await fireEvent.press(await screen.findByTestId("time-duration"));
    await fireEvent.changeText(await screen.findByTestId("time-a"), "5");
    await fireEvent.changeText(screen.getByTestId("time-b"), "30");
    await fireEvent.press(screen.getByTestId("time-save"));
    // Back on the sheet with the new duration, which now finishes instead of pausing.
    expect(await screen.findByText("5h 30min")).toBeTruthy();
    expect(screen.queryByTestId("time-pause")).toBeNull();
    await fireEvent.press(screen.getByTestId("time-finish"));
    expect(await screen.findByText("Workout saved")).toBeTruthy();
    expect(screen.queryByText("Workout over 5 hours")).toBeNull();
    const w = (await runtime().app.history.list())[0]!;
    expect(w.durationSeconds).toBeGreaterThanOrEqual(5.5 * 3600);
    expect(w.durationSeconds).toBeLessThan(5.5 * 3600 + 30);
  });

  it("closing Edit and finish without finishing brings the alert back", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 3 * H + 60_000;
    await fireEvent.press(await screen.findByTestId("forgotten-edit", {}, { timeout: 3000 }));
    await fireEvent.press(await screen.findByLabelText("Close"));
    expect(await screen.findByTestId("forgotten-keep", {}, { timeout: 3000 })).toBeTruthy();
    expect((await runtime().app.session.current()).session).toBeDefined();
  });

  it("asks once above 5 hours, even above 7 hours, and saves as is", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 8 * H;
    await waitFor(() => expect(screen.getByTestId("elapsed").props.children).toMatch(/^8:0/), { timeout: 3000 });
    await fireEvent.press(screen.getByTestId("finish"));
    expect(await screen.findByText("Workout over 5 hours")).toBeTruthy();
    expect(screen.getByText(/This workout lasted 8h 0min/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("long-save"));
    expect(await screen.findByText("Workout saved")).toBeTruthy();
    expect(screen.queryByText("Very long workout")).toBeNull();
    expect((await runtime().app.history.list())[0]!.durationSeconds).toBeGreaterThanOrEqual(8 * 3600 - 5);
  });

  it("Adjust duration at the 5 hour confirmation opens the time sheet, which then finishes", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await doneSets();
    c.offset = 6 * H;
    await waitFor(() => expect(screen.getByTestId("elapsed").props.children).toMatch(/^6:0/), { timeout: 3000 });
    await fireEvent.press(screen.getByTestId("finish"));
    await fireEvent.press(await screen.findByTestId("long-adjust"));
    await fireEvent.press(await screen.findByTestId("time-duration"));
    await fireEvent.changeText(await screen.findByTestId("time-a"), "1");
    await fireEvent.changeText(screen.getByTestId("time-b"), "15");
    await fireEvent.press(screen.getByTestId("time-save"));
    await fireEvent.press(await screen.findByTestId("time-finish"));
    expect(await screen.findByText("Workout saved")).toBeTruthy();
    const w = (await runtime().app.history.list())[0]!;
    expect(w.durationSeconds).toBeGreaterThanOrEqual(75 * 60);
    expect(w.durationSeconds).toBeLessThan(75 * 60 + 30);
  });

  it("discards only after confirming", async () => {
    const c = clock();
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await screen.findByText("Bench Press (Barbell)");
    c.offset = 3 * H + 60_000;
    await fireEvent.press(await screen.findByTestId("forgotten-discard", {}, { timeout: 3000 }));
    await fireEvent.press(await screen.findByText("Discard"));
    await waitFor(async () => expect((await runtime().app.session.current()).session).toBeUndefined());
  });
});

describe("Active workout", () => {
  it("logs a routine workout end to end", async () => {
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    expect(await screen.findByText("Bench Press (Barbell)")).toBeTruthy();

    // The routine target is shown as a placeholder, not as a recorded value.
    expect(cellShown("cell-0-0-weight")).toBe("60");
    expect(cellValue("cell-0-0-weight")).toBe("");

    // Completing a set with blanks records the placeholder values and starts the rest timer.
    await fireEvent.press(screen.getByTestId("check-0-0"));
    await waitFor(() => expect(cellValue("cell-0-0-weight")).toBe("60"));
    expect(cellValue("cell-0-0-reps")).toBe("8");
    expect(screen.getByTestId("rest-remaining")).toHaveTextContent("1:30");

    await typeInto("cell-0-1-weight", "62.5");
    await waitFor(() => expect(cellValue("cell-0-1-weight")).toBe("62.5"));
    await fireEvent.press(screen.getByTestId("check-0-1"));
    await waitFor(() => expect(cellValue("cell-0-1-reps")).toBe("8"));

    // Finish (the workout is under 3 minutes, so the app asks first).
    // The handler waits for the confirmation sheet, so do not await the press itself.
    void fireEvent.press(screen.getByTestId("finish"));
    await fireEvent.press(await screen.findByText("Save"));
    expect(await screen.findByText("Workout saved")).toBeTruthy();
    expect(screen.getByText("The routine now uses today's weights.")).toBeTruthy();

    const history = await runtime().app.history.list();
    expect(history).toHaveLength(1);
    expect(history[0]!.exercises[0]!.sets.map((s) => [s.weightKg, s.reps])).toEqual([[60, 8], [62.5, 8]]);
    expect((await runtime().app.session.current()).session).toBeUndefined();
  });

  it("suggests the next load in the exercise card after the top of the range was hit last time", async () => {
    await renderScreen(<ActiveWorkout />, {
      seed: async (rt) => {
        const r = await rt.app.routines.create({
          name: "Push A",
          exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [0, 1].map(() => ({ type: "normal" as const, target: { repRange: { min: 8, max: 10 }, weightKg: 60 } })) }],
        });
        await rt.app.session.start({ kind: "routine", routineId: r.id });
        for (const j of [0, 1]) {
          await rt.app.session.updateValues(0, j, { reps: 10 });
          await rt.app.session.complete(0, j, true);
        }
        await rt.app.session.finish({ acknowledgeLongWorkout: true });
        await rt.app.session.start({ kind: "routine", routineId: r.id });
      },
    });
    expect(await screen.findByText("Time to go up: 62.5 kg")).toBeTruthy();
    expect(screen.getByText("You hit 2×10 with 60 kg last time.")).toBeTruthy();
    expect(cellShown("cell-0-0-weight")).toBe("60");

    await fireEvent.press(screen.getByTestId("progression-apply-0"));
    await waitFor(() => expect(cellValue("cell-0-0-weight")).toBe("62.5"));
    expect(cellValue("cell-0-1-weight")).toBe("62.5");
    expect(screen.queryByTestId("progression-0")).toBeNull();
    // Only the draft changed: the saved workout keeps its loads.
    const history = await runtime().app.history.list();
    expect(history.flatMap((w) => w.exercises[0]!.sets.map((x) => x.weightKg))).toEqual([60, 60]);
  });

  it("sets a goal of one more rep than last time and celebrates beating it", async () => {
    const LATERAL = "lib:lateral-raise-dumbbell";
    await renderScreen(<ActiveWorkout />, {
      seed: async (rt) => {
        const r = await rt.app.routines.create({
          name: "Shoulders",
          exercises: [{ exerciseId: LATERAL, restSeconds: 90, notes: "", sets: [0, 1].map(() => ({ type: "normal" as const, target: { repRange: { min: 6, max: 10 }, weightKg: 18 } })) }],
        });
        await rt.app.session.start({ kind: "routine", routineId: r.id });
        for (const j of [0, 1]) {
          await rt.app.session.updateValues(0, j, { reps: 7 });
          await rt.app.session.complete(0, j, true);
        }
        await rt.app.session.finish({ acknowledgeLongWorkout: true });
        await rt.app.session.start({ kind: "routine", routineId: r.id });
      },
    });
    // Last time 7 reps with 18 kg: today's goal is 8, not the bottom of the range; no load suggestion yet.
    expect(await screen.findByText("Today's goal: one more rep than last time.")).toBeTruthy();
    expect(cellShown("cell-0-0-reps")).toBe("8");
    expect(screen.queryByTestId("progression-0")).toBeNull();

    await typeInto("cell-0-0-reps", "8");
    await waitFor(() => expect(cellValue("cell-0-0-reps")).toBe("8"));
    await fireEvent.press(screen.getByTestId("check-0-0"));
    expect(await screen.findByText("+1 rep vs last time")).toBeTruthy();

    // Typing fewer reps than the goal and tapping the check with the keyboard still open (no blur): the typed
    // value is recorded, not the goal, and there is nothing to celebrate.
    const cell = screen.getByTestId("cell-0-1-reps");
    await fireEvent(cell, "focus");
    await fireEvent.changeText(cell, "7");
    await fireEvent.press(screen.getByTestId("check-0-1"));
    await waitFor(async () => expect((await runtime().app.session.current()).session!.exercises[0]!.sets[1]).toMatchObject({ completed: true, values: { reps: 7 } }));
    expect(screen.queryByTestId("gain-0-1")).toBeNull();
    // The field keeps focus (the keyboard stays open); leaving it later does not send the value again.
    await fireEvent(cell, "blur");
    expect(screen.getAllByText("+1 rep vs last time")).toHaveLength(1);
  });

  it("the RIR explanation can hide its link for good", async () => {
    await renderScreen(<ActiveWorkout />, {
      seed: async (rt) => {
        const r = await rt.app.routines.create({
          name: "Push A",
          exercises: [BENCH, "lib:overhead-press-barbell"].map((exerciseId) => ({ exerciseId, restSeconds: 90, notes: "1-2 RIR", sets: [{ type: "normal" as const, target: { reps: 8 } }] })),
        });
        await rt.app.session.start({ kind: "routine", routineId: r.id });
      },
    });
    expect(await screen.findAllByText("What is RIR?")).toHaveLength(2);
    await fireEvent.press(screen.getAllByText("What is RIR?")[0]!);
    await fireEvent.press(await screen.findByTestId("rir-hide"));
    await waitFor(() => expect(screen.queryAllByText("What is RIR?")).toHaveLength(0));
  });

  it("will not finish a workout with no completed sets", async () => {
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await screen.findByText("Bench Press (Barbell)");
    await fireEvent.press(screen.getByTestId("finish"));
    expect(await screen.findByText(/Complete at least one set/)).toBeTruthy();
    expect(await runtime().app.history.list()).toHaveLength(0);
    expect((await runtime().app.session.current()).session).toBeDefined();
  });

  it("shows the previous performance and shows a live record badge when the previous best is beaten", async () => {
    await renderScreen(<ActiveWorkout />, {
      seed: async (rt) => {
        // History: one earlier bench workout at 80 x 5.
        await rt.app.session.start({ kind: "empty" });
        await rt.app.session.addExercise(BENCH);
        await rt.app.session.updateValues(0, 0, { weightKg: 80, reps: 5 });
        await rt.app.session.complete(0, 0, true);
        await rt.app.session.finish({ acknowledgeLongWorkout: true });
        await rt.app.session.start({ kind: "empty" });
        await rt.app.session.addExercise(BENCH);
      },
    });
    await screen.findByText("Bench Press (Barbell)");
    // "Previous" column and placeholders come from the last time.
    expect(await screen.findByText("80 kg x 5")).toBeTruthy();
    expect(cellShown("cell-0-0-weight")).toBe("80");

    await typeInto("cell-0-0-weight", "85");
    await fireEvent.press(screen.getByTestId("check-0-0"));
    expect(await screen.findByText("Heaviest weight")).toBeTruthy();
  });

  it("supports adding a set, changing its type and removing it", async () => {
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await screen.findByText("Bench Press (Barbell)");
    await fireEvent.press(screen.getByText("+ Add set"));
    await waitFor(() => expect(screen.getByTestId("cell-0-2-weight")).toBeTruthy());
    await fireEvent.press(screen.getByLabelText("Set 3 type"));
    await fireEvent.press(await screen.findByText("Warm-up"));
    await waitFor(() => expect(screen.getAllByText("W").length).toBeGreaterThan(0));
    await fireEvent.press(screen.getByLabelText("Set W type"));
    await fireEvent.press(await screen.findByText("Delete set"));
    await waitFor(() => expect(screen.queryByTestId("cell-0-2-weight")).toBeNull());
  });

  it("corrects the duration of a workout left running", async () => {
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await screen.findByText("Bench Press (Barbell)");
    await fireEvent.press(screen.getByLabelText("Change workout duration"));
    await fireEvent.press(await screen.findByTestId("time-duration"));
    await fireEvent.changeText(await screen.findByTestId("time-a"), "1");
    await fireEvent.changeText(screen.getByTestId("time-b"), "10");
    await fireEvent.press(screen.getByTestId("time-save"));
    await waitFor(() => expect(screen.getByTestId("elapsed").props.children).toMatch(/^1:10:0\d$/));
    const s = (await runtime().app.session.current()).session!;
    expect(s.durationAdjustSeconds).toBeDefined();
  });

  it("moves the start time and pauses the timer from the duration sheet", async () => {
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    await screen.findByText("Bench Press (Barbell)");
    const before = (await runtime().app.session.current()).session!.startedAt;
    await fireEvent.press(screen.getByLabelText("Change workout duration"));
    await fireEvent.press(await screen.findByTestId("time-start"));
    const d = new Date(before - 30 * 60_000);
    await fireEvent.changeText(await screen.findByTestId("time-a"), String(d.getHours()));
    await fireEvent.changeText(screen.getByTestId("time-b"), String(d.getMinutes()));
    if (new Date(before).getDate() !== d.getDate()) await fireEvent.press(screen.getByText("Yesterday"));
    await fireEvent.press(screen.getByTestId("time-save"));
    await waitFor(async () => expect((await runtime().app.session.current()).session!.startedAt).toBeLessThan(before - 29 * 60_000));
    await fireEvent.press(screen.getByLabelText("Change workout duration"));
    await fireEvent.press(await screen.findByTestId("time-pause"));
    await waitFor(() => expect(screen.getByText("Paused")).toBeTruthy());
  });
});
