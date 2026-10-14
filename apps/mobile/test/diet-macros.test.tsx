import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import ImportDiet from "../src/screens/ImportDiet";
import { mockParams, mockRouter, renderScreen, runtime } from "./harness";

afterEach(() => {
  mockParams.current = {};
});

describe("Typing the macro targets", () => {
  it("edits each target, one after the other, and saves them", async () => {
    mockParams.current = { mode: "edit" };
    await renderScreen(<ImportDiet />, {
      seed: async (rt) =>
        void (await rt.app.diet.start({
          name: "Plano",
          targets: { kcal: 2000 },
          startsOn: "2026-10-01",
          source: "pdf",
          meals: [{ name: "Lunch", options: [], groups: [], fixed: ["Rice"] }],
          supplements: [],
        })),
    });
    await screen.findByDisplayValue("Plano");
    const typed: Array<[string, string]> = [["kcal", "2100"], ["Carbs (g)", "250"], ["Protein (g)", "160"], ["Fat (g)", "60"], ["Fiber (g)", "30"], ["Water (L)", "3,5"]];
    for (const [label, text] of typed) {
      const field = screen.getByLabelText(label);
      await fireEvent(field, "focus");
      for (let i = 1; i <= text.length; i++) await fireEvent.changeText(field, text.slice(0, i));
      await fireEvent(field, "endEditing", { nativeEvent: { text } });
    }
    await fireEvent.press(screen.getByText("Save changes"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const p = (await runtime().app.diet.active())!;
    expect(p.targets).toEqual({ kcal: 2100, carbsG: 250, proteinG: 160, fatG: 60, fiberG: 30 });
    expect(p.waterMl).toBe(3500);
  });
});
