import { screen, waitFor } from "@testing-library/react-native";
import React from "react";
import RoutineDetail from "../src/screens/RoutineDetail";
import Train from "../src/screens/Train";
import { isActive } from "../src/ui/SideNav";
import { mockParams, renderScreen, runtime } from "./harness";

// A computer's browser (D77): routines and history only, no workouts started there.
jest.mock("../src/core/device", () => ({ ...jest.requireActual("../src/core/device"), canTrainHere: () => false }));

const seedRoutine = async () => {
  const r = await runtime().app.routines.create({ name: "Push A", exercises: [{ exerciseId: "lib:barbell-bench-press", restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8, weightKg: 60 } }] }] });
  mockParams.current = { id: r.id };
};

describe("Desktop browser", () => {
  it("plans routines on the Workout tab without start buttons", async () => {
    await renderScreen(<Train />, { seed: async () => seedRoutine() });
    expect(await screen.findByText("Push A")).toBeTruthy();
    expect(screen.getByTestId("train-on-phone")).toBeTruthy();
    expect(screen.queryByTestId("start-empty")).toBeNull();
    expect(screen.queryByText("Start routine")).toBeNull();
    expect(screen.getByText("New routine")).toBeTruthy();
  });

  it("shows a routine without starting it", async () => {
    await renderScreen(<RoutineDetail />, { seed: async () => seedRoutine() });
    expect(await screen.findByText("Start this routine in the app on your phone.")).toBeTruthy();
    expect(screen.queryByTestId("routine-start")).toBeNull();
    await waitFor(async () => expect((await runtime().app.session.current()).session).toBeFalsy());
  });

  it("highlights the side navigation item of the screens opened from it", () => {
    const train = { href: "/train", within: ["/routine", "/import-plan"] };
    expect(isActive(train, "/train")).toBe(true);
    expect(isActive(train, "/routine-detail/abc")).toBe(true);
    expect(isActive(train, "/routine/new")).toBe(true);
    expect(isActive({ href: "/" }, "/train")).toBe(false);
  });
});
