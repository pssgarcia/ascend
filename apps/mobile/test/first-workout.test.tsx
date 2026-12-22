import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import * as device from "../src/core/device";
import Home from "../src/screens/Home";
import StarterPlans from "../src/screens/StarterPlans";
import Train from "../src/screens/Train";
import { STARTER_PLANS } from "@ascend/domain";
import { exercisePoses, setExerciseMediaStore } from "../src/illustrations/exerciseMedia";
import { mockRouter, renderScreen, runtime } from "./harness";

const seedRoutine = async (rt: ReturnType<typeof runtime>) => {
  await rt.app.routines.create({ name: "Push A", exercises: [{ exerciseId: "lib:barbell-bench-press", restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8 } }] }] });
};

afterEach(() => {
  jest.restoreAllMocks();
  setExerciseMediaStore(undefined);
});

describe("First workout", () => {
  it("offers the ways to start to an account with nothing (F1)", async () => {
    await renderScreen(<Home />);
    expect(await screen.findByText("How do you want to start?")).toBeTruthy();
    expect(screen.getByTestId("motion-lib:dumbbell-bench-press")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("first-starter"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/starter-plans");
    await fireEvent.press(screen.getByText("Import my plan (PDF)"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/import-plan");
    await fireEvent.press(screen.getByText("Build my own"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenLastCalledWith("/routine/new"));
    await fireEvent.press(screen.getByText("Train now, without a routine"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenLastCalledWith("/workout"));
  });

  it("puts the first routine one tap away from starting (F2)", async () => {
    await renderScreen(<Home />, { seed: seedRoutine });
    expect(await screen.findByText("Push A")).toBeTruthy();
    expect(screen.queryByText("How do you want to start?")).toBeNull();
    await fireEvent.press(screen.getByTestId("first-start"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/workout"));
    expect((await runtime().app.session.current()).session!.routineRef!.nameAtTime).toBe("Push A");
    expect(await screen.findByTestId("first-resume")).toBeTruthy();
  });

  it("points a computer to the phone instead of starting (F2, D77)", async () => {
    jest.spyOn(device, "canTrainHere").mockReturnValue(false);
    await renderScreen(<Home />, { seed: seedRoutine });
    expect(await screen.findByTestId("first-on-phone")).toBeTruthy();
    expect(screen.queryByTestId("first-start")).toBeNull();
  });

  it("creates the routines of the chosen plan (F3)", async () => {
    await renderScreen(<StarterPlans />);
    await fireEvent.press(await screen.findByText("4 days"));
    await fireEvent.press(screen.getByTestId("starter-save"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const names = (await runtime().app.routines.list()).map((r) => r.name);
    expect(names).toEqual(["Workout A: Upper body", "Workout B: Lower body", "Workout C: Upper body", "Workout D: Lower body"]);
  });

  it("shows the movement of the exercise tapped (F3)", async () => {
    await renderScreen(<StarterPlans />);
    expect(await screen.findByTestId("motion-lib:dumbbell-bench-press")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Leg Press (Machine)"));
    expect(screen.getByTestId("motion-lib:leg-press")).toBeTruthy();
    expect(screen.queryByTestId("motion-lib:dumbbell-bench-press")).toBeNull();
  });

  it("has a picture for every exercise of the starter plans (F4)", () => {
    const ids = STARTER_PLANS.flatMap((p) => p.routines.flatMap((r) => r.exercises.map((e) => e.exerciseId)));
    expect(ids.filter((id) => !exercisePoses(id))).toEqual([]);
  });

  it("illustrates a routine with its first exercise that has a picture (F4)", async () => {
    setExerciseMediaStore({ peek: (file) => `file:///media/${file}`, fetch: async (file) => `file:///media/${file}` });
    const exercise = (exerciseId: string) => ({ exerciseId, restSeconds: 90, notes: "", sets: [{ type: "normal" as const, target: { reps: 8 } }] });
    await renderScreen(<Home />, {
      seed: async (rt) => void (await rt.app.routines.create({ name: "Push A", exercises: [exercise("lib:incline-chest-press-machine"), exercise("lib:leg-press")] })),
    });
    expect(await screen.findByTestId("motion-lib:leg-press")).toBeTruthy();
    expect(screen.getByTestId("exercise-loop")).toBeTruthy();
  });

  it("offers the ready-made plans on the empty Workout tab (F3)", async () => {
    await renderScreen(<Train />);
    await fireEvent.press(await screen.findByText("Use a ready-made plan"));
    expect(mockRouter.push).toHaveBeenCalledWith("/starter-plans");
  });
});
