import { fireEvent, screen, waitFor } from "@testing-library/react-native";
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
  const cell = screen.getByTestId(testID);
  await fireEvent(cell, "focus");
  await fireEvent.changeText(cell, text);
  await fireEvent(cell, "blur");
}

describe("Active workout", () => {
  it("logs a routine workout end to end", async () => {
    await renderScreen(<ActiveWorkout />, { seed: seedRoutineSession });
    expect(await screen.findByText("Bench Press (Barbell)")).toBeTruthy();

    // The routine target is shown as a placeholder, not as a recorded value.
    expect(screen.getByTestId("cell-0-0-weight").props.placeholder).toBe("60");
    expect(screen.getByTestId("cell-0-0-weight").props.value).toBe("");

    // Completing a set with blanks records the placeholder values and starts the rest timer.
    await fireEvent.press(screen.getByTestId("check-0-0"));
    await waitFor(() => expect(screen.getByTestId("cell-0-0-weight").props.value).toBe("60"));
    expect(screen.getByTestId("cell-0-0-reps").props.value).toBe("8");
    expect(screen.getByTestId("rest-remaining")).toHaveTextContent("1:30");

    // Typing a heavier weight on set 2 and completing it.
    await typeInto("cell-0-1-weight", "62.5");
    await waitFor(() => expect(screen.getByTestId("cell-0-1-weight").props.value).toBe("62.5"));
    await fireEvent.press(screen.getByTestId("check-0-1"));
    await waitFor(() => expect(screen.getByTestId("cell-0-1-reps").props.value).toBe("8"));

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
    expect(screen.getByTestId("cell-0-0-weight").props.placeholder).toBe("80");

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
});
