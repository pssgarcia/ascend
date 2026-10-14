import { dietDate, type NewDietProtocolInput } from "@ascend/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Diet from "../src/screens/Diet";
import { mockRouter, renderScreen, runtime } from "./harness";

const todayLocal = () => dietDate(Date.now(), -new Date().getTimezoneOffset());

const plan: NewDietProtocolInput = {
  name: "Protocolo exemplo",
  phase: "cut",
  targets: { kcal: 2100, carbsG: 210, proteinG: 180, fatG: 55 },
  waterMl: 3000,
  startsOn: "2026-10-01",
  source: "pdf",
  meals: [
    { name: "Breakfast", options: [{ label: "A", items: ["2 eggs"] }, { label: "B", items: ["Yogurt"] }], groups: [], fixed: [] },
    { name: "Lunch", options: [], groups: [{ label: "Carbs", choices: ["160g rice", "200g potato"] }, { label: "Protein", choices: ["150g chicken (cru)"] }], fixed: ["Salad"] },
    { name: "Dinner", options: [], groups: [], fixed: ["4 eggs"] },
    { name: "Supper", options: [], groups: [], fixed: ["Yogurt"] },
  ],
  supplements: [{ name: "Creatine", dose: "1g per 10kg", perKg: { amount: 1, perKg: 10, unit: "g" } }],
  freeMeal: { perWeek: 1, replacesLastMeals: 2, lostIfOffPlan: true },
  cookingLoss: [{ method: "Air fryer", lossPct: 30 }],
  equivalences: [
    {
      label: "Carbs",
      items: [
        { food: "Cooked rice", amount: 100, unit: "g" },
        { food: "Sweet potato", amount: 120, unit: "g" },
        { food: "Bread", amount: 2, unit: "slices" },
      ],
    },
  ],
};

describe("Diet tab", () => {
  it("without a diet, offers to import the nutritionist's PDF", async () => {
    await renderScreen(<Diet />);
    expect(await screen.findByText("Bring your nutritionist's plan")).toBeTruthy();
    await fireEvent.press(screen.getByText("Import PDF"));
    expect(mockRouter.push).toHaveBeenCalledWith("/import-diet");
  });

  it("logs meals, water and the free meal for today", async () => {
    await renderScreen(<Diet />, {
      seed: async (rt) => {
        await rt.app.profile.save({ bodyweightKg: 79.6 });
        await rt.app.diet.start(plan);
      },
    });
    expect(await screen.findByText("Breakfast")).toBeTruthy();
    expect(screen.getByText("0/4")).toBeTruthy();
    expect(screen.getByText("8 g")).toBeTruthy(); // creatine from the bodyweight

    await fireEvent.press(screen.getByLabelText("Mark Breakfast"));
    expect(await screen.findByText("1/4")).toBeTruthy();

    // Choose the second carb in the meal sheet.
    await fireEvent.press(screen.getByLabelText("Lunch"));
    await fireEvent.press(await screen.findByLabelText("200g potato"));
    await fireEvent.press(screen.getByText("Mark as eaten"));
    expect(await screen.findByText("2/4")).toBeTruthy();

    await fireEvent.press(screen.getByText("+ 500 ml"));
    await fireEvent.press(screen.getByText("Use today"));
    expect(await screen.findByText("Undo")).toBeTruthy();
    expect(screen.getByText("4/4")).toBeTruthy();

    const day = (await runtime().app.diet.week(todayLocal(), 1))!.day!;
    const p = (await runtime().app.diet.active())!;
    expect(day.waterMl).toBe(500);
    expect(day.meals[p.meals[1]!.id]).toMatchObject({ status: "done", picks: [1, 0] });
    expect(day.freeMeal).toBe(true);
  });

  it("renames the diet from the plan sheet", async () => {
    await renderScreen(<Diet />, { seed: async (rt) => void (await rt.app.diet.start(plan)) });
    await fireEvent.press(await screen.findByLabelText("Diet plan"));
    const field = await screen.findByDisplayValue("Protocolo exemplo");
    await fireEvent(field, "endEditing", { nativeEvent: { text: "Cutting outubro" } });
    await waitFor(async () => expect((await runtime().app.diet.active())!.name).toBe("Cutting outubro"));
  });

  it("swaps a food with the plan's equivalence table and converts raw to cooked", async () => {
    await renderScreen(<Diet />, { seed: async (rt) => void (await rt.app.diet.start(plan)) });
    await fireEvent.press(await screen.findByLabelText("Swap a food"));
    await fireEvent.changeText(await screen.findByLabelText("Amount (g)"), "200");
    expect(await screen.findByText("240 g")).toBeTruthy(); // sweet potato
    expect(screen.getByText("4 slices")).toBeTruthy();
    await fireEvent.press(screen.getAllByRole("tab")[1]!); // "Raw to cooked" in the sheet
    await fireEvent.changeText(await screen.findByLabelText("Raw weight (g)"), "200");
    expect(await screen.findByText("≈ 140 g")).toBeTruthy();
  });

  it("deletes the diet after confirming and goes back to the import screen", async () => {
    await renderScreen(<Diet />, {
      seed: async (rt) => {
        await rt.app.diet.start(plan);
        await rt.app.diet.addWater(todayLocal(), 500);
      },
    });
    await fireEvent.press(await screen.findByLabelText("Diet plan"));
    void fireEvent.press(await screen.findByText("Delete diet")); // resolves only after the confirmation
    await fireEvent.press(await screen.findByText("Delete"));
    expect(await screen.findByText("Bring your nutritionist's plan")).toBeTruthy();
    expect(await runtime().app.diet.active()).toBeUndefined();
    expect(await runtime().storage.diet.days.list()).toEqual([]);
  });

  it("renders in Portuguese", async () => {
    await renderScreen(<Diet />, { language: "pt", seed: async (rt) => void (await rt.app.diet.start(plan)) });
    expect(await screen.findByText("REFEIÇÕES")).toBeTruthy();
    expect(screen.getByText("Refeição livre")).toBeTruthy();
    expect(screen.getByText("Usar hoje")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Informe seu peso em Configurações")).toBeTruthy());
  });
});
