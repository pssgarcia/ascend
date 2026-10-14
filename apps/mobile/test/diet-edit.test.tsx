import { dayAdherence, dietDate, mealOutcome, type NewDietProtocolInput } from "@ascend/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Diet from "../src/screens/Diet";
import ImportDiet from "../src/screens/ImportDiet";
import { mockParams, mockRouter, renderScreen, runtime } from "./harness";

const todayLocal = () => dietDate(Date.now(), -new Date().getTimezoneOffset());

const plan: NewDietProtocolInput = {
  name: "Protocolo exemplo",
  targets: { kcal: 2000 },
  startsOn: "2026-10-01",
  source: "pdf",
  meals: [
    { name: "Breakfast", options: [{ label: "A", items: ["2 eggs"] }, { label: "B", items: ["Yogurt"] }], groups: [], fixed: [] },
    { name: "Lunch", options: [], groups: [{ label: "Carbs", choices: ["160g rice", "200g potato"] }], fixed: ["Salad"] },
  ],
  supplements: [{ name: "Creatine", dose: "5 g" }],
};

const add = async (label: string, text: string) => {
  const field = screen.getByLabelText(label);
  await fireEvent.changeText(field, text);
  await fireEvent(field, "submitEditing");
};

afterEach(() => {
  mockParams.current = {};
});

describe("Editing a saved diet", () => {
  it("opens the editor from the plan sheet", async () => {
    await renderScreen(<Diet />, { seed: async (rt) => void (await rt.app.diet.start(plan)) });
    await fireEvent.press(await screen.findByLabelText("Diet plan"));
    await fireEvent.press(await screen.findByText("Edit diet"));
    expect(mockRouter.push).toHaveBeenCalledWith("/import-diet?mode=edit");
  });

  it("loads the diet in use and saves the changes into the same protocol, keeping logged days", async () => {
    mockParams.current = { mode: "edit" };
    await renderScreen(<ImportDiet />, {
      seed: async (rt) => {
        const p = await rt.app.diet.start(plan);
        await rt.app.diet.logMeal(todayLocal(), p.meals[0]!.id, { status: "done", option: 1 });
        await rt.app.diet.setSupplement(todayLocal(), p.supplements[0]!.id, true);
      },
    });
    expect(await screen.findByText("Edit diet")).toBeTruthy();
    expect(await screen.findByDisplayValue("Protocolo exemplo")).toBeTruthy();
    expect(screen.getByLabelText("kcal").props.defaultValue).toBe("2000");
    expect(screen.getByText("Creatine")).toBeTruthy();
    const before = (await runtime().app.diet.active())!;
    const dayBefore = structuredClone(await runtime().storage.diet.days.get(todayLocal()));

    await fireEvent.changeText(screen.getByDisplayValue("Breakfast"), "Café da manhã");
    await fireEvent.press(screen.getByLabelText("Foods of Café da manhã"));
    await add("Add to option A", "1 fruit");
    await fireEvent.press(screen.getByLabelText("Remove option B")); // the option logged today
    await add("Add meal", "Supper");
    await fireEvent.press(screen.getByText("Save changes"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());

    const all = await runtime().storage.diet.protocols.list();
    expect(all).toHaveLength(1);
    const p = all[0]!;
    expect(p).toMatchObject({ id: before.id, createdAt: before.createdAt, startsOn: before.startsOn, source: "pdf" });
    expect(p.archived).toBeUndefined();
    expect(p.meals.map((m) => m.id).slice(0, 2)).toEqual(before.meals.map((m) => m.id));
    expect(p.meals[0]).toMatchObject({ name: "Café da manhã", options: [{ label: "A", items: ["2 eggs", "1 fruit"] }] });
    expect(p.supplements[0]!.id).toBe(before.supplements[0]!.id);
    // Supper has no food yet: it is kept as a meal with nothing to choose.
    expect(p.meals[2]).toMatchObject({ name: "Supper", options: [], groups: [], fixed: [] });

    // The day logged before the edit is untouched and its meal still counts as eaten.
    const day = await runtime().storage.diet.days.get(todayLocal());
    expect(day).toEqual(dayBefore);
    expect(mealOutcome(p, day, p.meals[0]!.id)).toBe("done");
    expect(dayAdherence(p, day).onPlan).toBe(1);
  });

  it("shows a day logged on a removed option as done with the first option", async () => {
    await renderScreen(<Diet />, {
      seed: async (rt) => {
        const p = await rt.app.diet.start(plan);
        await rt.app.diet.logMeal(todayLocal(), p.meals[0]!.id, { status: "done", option: 1 });
        await rt.app.diet.logMeal(todayLocal(), p.meals[1]!.id, { status: "done", picks: [1] });
        const { id, createdAt: _c, startsOn: _s, source: _src, ...draft } = structuredClone(p);
        draft.meals[0]!.options.splice(1, 1);
        draft.meals[1]!.groups[0]!.choices.splice(1, 1);
        await rt.app.diet.revise(id, draft);
      },
    });
    expect(await screen.findByText("Option A · 2 eggs")).toBeTruthy();
    expect(screen.getByText("160g rice")).toBeTruthy();
    expect(screen.getByLabelText("Mark Breakfast").props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByText("2/2")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Breakfast"));
    expect((await screen.findByLabelText("Option A")).props.accessibilityState).toMatchObject({ selected: true });
  });

  it("asks before discarding unsaved changes, and leaves directly when nothing changed", async () => {
    mockParams.current = { mode: "edit" };
    await renderScreen(<ImportDiet />, { seed: async (rt) => void (await rt.app.diet.start(plan)) });
    const name = await screen.findByDisplayValue("Protocolo exemplo");

    await fireEvent.press(screen.getByLabelText("Back"));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Discard changes?")).toBeNull();

    await fireEvent.changeText(name, "Outro nome");
    void fireEvent.press(screen.getByLabelText("Back")); // resolves only after the confirmation
    expect(await screen.findByText("Discard changes?")).toBeTruthy();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Discard"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(2));
    expect((await runtime().app.diet.active())!.name).toBe("Protocolo exemplo");
  });
});
