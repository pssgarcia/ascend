import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import RoutineEditor from "../src/screens/RoutineEditor";
import WorkoutDetail from "../src/screens/WorkoutDetail";
import Home from "../src/screens/Home";
import { mockParams, mockRouter, renderScreen, runtime } from "./harness";

jest.setTimeout(20000);
const BENCH = "lib:barbell-bench-press";

describe("Routine editor", () => {
  it("creates a routine with exercises through the picker", async () => {
    mockParams.current = { id: "new" };
    await renderScreen(<RoutineEditor />);
    await fireEvent.changeText(await screen.findByTestId("routine-name"), "Push A");
    // The handler waits for the picker, so do not await the press itself.
    void fireEvent.press(screen.getByTestId("routine-add-exercise"));
    // Pick from the exercise sheet (multi-select) and add.
    await fireEvent.changeText(await screen.findByLabelText("Search exercises"), "bench press");
    await fireEvent.press(await screen.findByLabelText("Bench Press (Barbell)"));
    await fireEvent.press(await screen.findByText("Add 1"));
    expect(await screen.findByText("Bench Press (Barbell)")).toBeTruthy();

    // Targets: "8-10" reps and 60 kg on the first set.
    const reps = await screen.findByLabelText("Bench Press (Barbell) set 1 reps");
    await fireEvent(reps, "focus");
    await fireEvent.changeText(reps, "8-10");
    await fireEvent(reps, "blur");
    const weight = screen.getByLabelText("Bench Press (Barbell) set 1 weight");
    await fireEvent(weight, "focus");
    await fireEvent.changeText(weight, "60");
    await fireEvent(weight, "blur");

    await fireEvent.press(screen.getByTestId("save-routine"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const [routine] = await runtime().app.routines.list();
    expect(routine!.name).toBe("Push A");
    expect(routine!.exercises[0]!.exerciseId).toBe(BENCH);
    expect(routine!.exercises[0]!.sets).toHaveLength(3);
    expect(routine!.exercises[0]!.sets[0]!.target).toEqual({ repRange: { min: 8, max: 10 }, weightKg: 60 });
  });

  it("saving an edit creates a new version and keeps the old one", async () => {
    let routineId = "";
    mockParams.current = { id: "" };
    await renderScreen(<RoutineEditor />, {
      seed: async (rt) => {
        const r = await rt.app.routines.create({ name: "Legs", exercises: [{ exerciseId: "lib:back-squat", restSeconds: 120, notes: "", sets: [{ type: "normal", target: { reps: 5, weightKg: 100 } }] }] });
        routineId = r.id;
        mockParams.current = { id: r.id };
      },
    });
    const name = await screen.findByTestId("routine-name");
    await fireEvent.changeText(name, "Leg Day");
    await fireEvent.press(screen.getByTestId("save-routine"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const versions = await runtime().app.routines.versions(routineId);
    expect(versions.map((v) => [v.version, v.name])).toEqual([[1, "Legs"], [2, "Leg Day"]]);
  });

  it("will not save a routine without a name", async () => {
    mockParams.current = { id: "new" };
    await renderScreen(<RoutineEditor />);
    await screen.findByTestId("routine-name");
    expect(screen.getByTestId("save-routine").props.accessibilityState.disabled).toBe(true);
  });
});

async function seedWorkout(rt: ReturnType<typeof runtime>) {
  await rt.app.session.start({ kind: "empty" });
  await rt.app.session.addExercise(BENCH);
  await rt.app.session.updateValues(0, 0, { weightKg: 80, reps: 8 });
  await rt.app.session.complete(0, 0, true);
  await rt.app.session.title("Chest day");
  return (await rt.app.session.finish({ acknowledgeLongWorkout: true })).workout;
}

describe("Home feed", () => {
  it("lists completed workouts", async () => {
    await renderScreen(<Home />, { seed: async (rt) => void (await seedWorkout(rt)) });
    expect(await screen.findByText("Chest day")).toBeTruthy();
    expect(screen.getByText(/1 set Bench Press/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Workout Chest day"));
    expect(mockRouter.push).toHaveBeenCalledWith(expect.stringMatching(/^\/history\//));
  });

  it("editing a completed workout records an auditable revision and keeps the original", async () => {
    let id = "";
    await renderScreen(<WorkoutDetail />, {
      seed: async (rt) => {
        id = (await seedWorkout(rt)).id;
        mockParams.current = { id };
      },
    });
    expect(await screen.findByText("Chest day")).toBeTruthy();
    await fireEvent.press(screen.getByText("Edit workout"));
    const reps = await screen.findByLabelText("Bench Press (Barbell) set 1 reps");
    await fireEvent(reps, "focus");
    await fireEvent.changeText(reps, "9");
    await fireEvent(reps, "blur");
    await fireEvent.changeText(screen.getByPlaceholderText("e.g. fixed a typo"), "typo");
    await fireEvent.press(screen.getByText("Save changes"));
    await waitFor(async () => expect((await runtime().app.history.get(id))!.exercises[0]!.sets[0]!.reps).toBe(9));
    const revisions = await runtime().storage.history.listRevisions(id);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ actor: "user", reason: "typo" });
    expect(revisions[0]!.before.exercises[0]!.sets[0]!.reps).toBe(8);
  });

  it("deleting a workout is a soft delete recorded in the edit log", async () => {
    let id = "";
    await renderScreen(<WorkoutDetail />, {
      seed: async (rt) => {
        id = (await seedWorkout(rt)).id;
        mockParams.current = { id };
      },
    });
    await screen.findByText("Chest day");
    await fireEvent.press(screen.getByLabelText("More options"));
    void fireEvent.press(await screen.findByText("Delete workout"));
    await fireEvent.press(await screen.findByText("Delete"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(await runtime().app.history.list()).toHaveLength(0);
    expect((await runtime().app.history.get(id))!.deleted).toBe(true);
    expect((await runtime().storage.history.listRevisions(id))[0]!.kind).toBe("delete");
  });
});
