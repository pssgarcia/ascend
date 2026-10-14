import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import React from "react";
import ActiveWorkout from "../src/screens/ActiveWorkout";
import { renderScreen, runtime } from "./harness";

const BENCH = "lib:barbell-bench-press";

async function seedRoutineSession(rt: ReturnType<typeof runtime>) {
  const r = await rt.app.routines.create({
    name: "Push A",
    exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8, weightKg: 60 } }, { type: "normal", target: { reps: 8, weightKg: 60 } }] }],
  });
  await rt.app.session.start({ kind: "routine", routineId: r.id });
}

async function typeInto(testID: string, text: string) {
  // A cell is a plain button until tapped; the tap swaps in the text field.
  await fireEvent.press(screen.getByTestId(testID));
  const input = screen.getByTestId(testID);
  await fireEvent.changeText(input, text);
  await fireEvent(input, "blur");
}

/** Recorded value of a cell (not its placeholder). */
const cellValue = (testID: string) => screen.getByTestId(testID).props.accessibilityValue?.text;
/** Text a cell shows: its value, or the placeholder when empty. */
const cellShown = (testID: string) => within(screen.getByTestId(testID)).getByText(/./).props.children;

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

    // Typing a heavier weight on set 2 and completing it.
    await typeInto("cell-0-1-weight", "62.5");
    await waitFor(() => expect(cellValue("cell-0-1-weight")).toBe("62.5"));
    await fireEvent.press(screen.getByTestId("check-0-1"));
    await waitFor(() => expect(cellValue("cell-0-1-reps")).toBe("8"));

    // Finish (the workout is under 3 minutes, so the app asks first).
    // The handler waits for the confirmation sheet, so do not await the press itself.
    void fireEvent.press(screen.getByTestId("finish"));
    await fireEvent.press(await screen.findByText("Save"));
    expect(await screen.findByText("Workout saved")).toBeTruthy();
    expect(screen.getByText("Routine updated")).toBeTruthy();

    const history = await runtime().app.history.list();
    expect(history).toHaveLength(1);
    expect(history[0]!.exercises[0]!.sets.map((s) => [s.weightKg, s.reps])).toEqual([[60, 8], [62.5, 8]]);
    expect((await runtime().app.session.current()).session).toBeUndefined();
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
        // New workout.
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
