import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import RoutineEditor from "../src/screens/RoutineEditor";
import WorkoutDetail from "../src/screens/WorkoutDetail";
import Home from "../src/screens/Home";
import { mockParams, mockRouter, renderScreen, runtime } from "./harness";

jest.setTimeout(20000);
const BENCH = "lib:barbell-bench-press";

async function typeIntoCell(label: string, text: string) {
  const input = await screen.findByLabelText(label);
  await fireEvent(input, "focus");
  await fireEvent.changeText(input, text);
  await fireEvent(input, "blur");
}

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
    await typeIntoCell("Bench Press (Barbell) set 1 reps", "8-10");
    await typeIntoCell("Bench Press (Barbell) set 1 weight", "60");

    await fireEvent.press(screen.getByTestId("save-routine"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const [routine] = await runtime().app.routines.list();
    expect(routine!.exercises[0]!.sets[1]!.target).toEqual({ repRange: { min: 8, max: 12 } });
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

  it("a working set only takes a rep range: a single number becomes the range around it (R9)", async () => {
    mockParams.current = { id: "" };
    await renderScreen(<RoutineEditor />, {
      seed: async (rt) => {
        const range = { repRange: { min: 6, max: 8 } };
        const r = await rt.app.routines.create({ name: "Legs", exercises: [{ exerciseId: "lib:back-squat", restSeconds: 120, notes: "", sets: [{ type: "warmup", target: {} }, { type: "normal", target: range }] }] });
        mockParams.current = { id: r.id };
      },
    });
    const cell = async (set: string) => (await screen.findByLabelText(new RegExp(`set ${set} reps$`))).props.value;
    const squat = (await screen.findByLabelText(/set 1 reps$/)).props.accessibilityLabel as string;
    await typeIntoCell(squat, "10");
    expect(await cell("1")).toBe("8-12");
    await typeIntoCell(squat, "10");
    expect(await cell("1")).toBe("8-12");
    await typeIntoCell(squat, "12-8");
    expect(await cell("1")).toBe("8-12");
    await typeIntoCell(squat.replace("set 1", "set W"), "12");
    expect(await cell("W")).toBe("12");
    await fireEvent.press(screen.getByTestId("save-routine"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const [routine] = await runtime().app.routines.list();
    expect(routine!.exercises[0]!.sets.map((s) => s.target)).toEqual([{ reps: 12 }, { repRange: { min: 8, max: 12 } }]);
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
    await typeIntoCell("Bench Press (Barbell) set 1 reps", "9");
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
