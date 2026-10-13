import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Train from "../src/screens/Train";
import { mockRouter, renderScreen, runtime } from "./harness";

describe("Train tab", () => {
  it("shows an empty state and starts an empty workout", async () => {
    await renderScreen(<Train />);
    expect(await screen.findByText("No routines yet")).toBeTruthy();
    await fireEvent.press(screen.getByText("Start empty workout"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/workout"));
    expect((await runtime().app.session.current()).session).toBeDefined();
  });

  it("lists routines and starts one", async () => {
    await renderScreen(<Train />, {
      seed: async (rt) => {
        await rt.app.routines.create({
          name: "Push A",
          exercises: [{ exerciseId: "lib:barbell-bench-press", restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8, weightKg: 60 } }] }],
        });
      },
    });
    expect(await screen.findByText("Push A")).toBeTruthy();
    expect(screen.getByText("Bench Press (Barbell)")).toBeTruthy();
    await fireEvent.press(screen.getByText("Start routine"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/workout"));
    const { session } = await runtime().app.session.current();
    expect(session!.routineRef!.nameAtTime).toBe("Push A");
  });

  it("renders in Portuguese by default", async () => {
    await renderScreen(<Train />, { language: "pt" });
    expect(await screen.findByText("Iniciar treino vazio")).toBeTruthy();
    expect(screen.getByText("Nenhuma rotina ainda")).toBeTruthy();
  });
});
