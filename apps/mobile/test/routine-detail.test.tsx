import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import RoutineDetail from "../src/screens/RoutineDetail";
import { mockParams, mockRouter, renderScreen, runtime } from "./harness";

describe("Routine detail", () => {
  it("shows planned sets and starts the routine", async () => {
    await renderScreen(<RoutineDetail />, {
      seed: async (rt) => {
        const r = await rt.app.routines.create({
          name: "Push A",
          exercises: [
            {
              exerciseId: "lib:barbell-bench-press",
              restSeconds: 90,
              notes: "Pause on the chest",
              sets: [
                { type: "warmup", target: { reps: 12, weightKg: 40 } },
                { type: "normal", target: { repRange: { min: 6, max: 8 }, weightKg: 60 } },
              ],
            },
          ],
        });
        mockParams.current = { id: r.id };
      },
    });
    expect(await screen.findByText("Push A")).toBeTruthy();
    expect(screen.getByText("Bench Press (Barbell)")).toBeTruthy();
    expect(screen.getByText("Pause on the chest")).toBeTruthy();
    expect(screen.getByText("Rest timer: 1min 30s")).toBeTruthy();
    expect(screen.getByText("W")).toBeTruthy();
    expect(screen.getByText("6-8")).toBeTruthy();
    expect(screen.getByText("Finish this routine twice to see your progress")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("routine-start"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/workout"));
    const { session } = await runtime().app.session.current();
    expect(session!.routineRef!.nameAtTime).toBe("Push A");
  });
});
