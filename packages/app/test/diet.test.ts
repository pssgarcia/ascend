import { describe, expect, it } from "vitest";
import { dayAdherence, type DietProtocolDraft, type IdGenerator, type NewDietProtocolInput } from "@ascend/domain";
import { createMemoryStorage } from "@ascend/storage";
import { createAppServices } from "../src";

function setup() {
  let n = 0;
  const ids: IdGenerator = { next: () => `id-${++n}` };
  const clock = { now: () => Date.UTC(2026, 9, 14, 15) };
  const storage = createMemoryStorage();
  const app = createAppServices({ storage, clock, ids });
  return { app, storage };
}

const plan = (name = "Plano"): NewDietProtocolInput => ({
  name,
  targets: { kcal: 2000 },
  startsOn: "2026-10-01",
  source: "manual",
  meals: ["Café", "Almoço", "Jantar", "Ceia"].map((m) => ({ name: m, options: [], groups: [], fixed: ["x"] })),
  supplements: [{ name: "Creatina", dose: "5 g" }],
  freeMeal: { perWeek: 1, replacesLastMeals: 2, lostIfOffPlan: true },
});

describe("diet service", () => {
  it("has no diet until one is imported; a new one archives the previous", async () => {
    const { app } = setup();
    expect(await app.diet.active()).toBeUndefined();
    expect(await app.diet.week("2026-10-14", 1)).toBeUndefined();
    const first = await app.diet.start(plan("Primeiro"));
    const second = await app.diet.start(plan("Segundo"));
    expect((await app.diet.active())!.id).toBe(second.id);
    expect((await app.diet.protocol(first.id))!.archived).toBe(true);
  });

  it("logs meals, water and supplements on the day", async () => {
    const { app } = setup();
    const p = await app.diet.start(plan());
    await app.diet.logMeal("2026-10-14", p.meals[0]!.id, { status: "done", option: 1 });
    await app.diet.logMeal("2026-10-14", p.meals[1]!.id, { status: "skipped" });
    await app.diet.addWater("2026-10-14", 500);
    await app.diet.addWater("2026-10-14", -800);
    await app.diet.addWater("2026-10-14", 250);
    await app.diet.setSupplement("2026-10-14", p.supplements[0]!.id, true);
    const w = (await app.diet.week("2026-10-14", 1))!;
    expect(w.day!.meals[p.meals[0]!.id]).toMatchObject({ status: "done", option: 1 });
    expect(w.day!.waterMl).toBe(250);
    expect(w.day!.supplements).toEqual({ [p.supplements[0]!.id]: true });
    expect(dayAdherence(p, w.day)).toMatchObject({ onPlan: 1, skipped: 1, pending: 2 });
    await app.diet.logMeal("2026-10-14", p.meals[1]!.id, null);
    expect((await app.diet.week("2026-10-14", 1))!.day!.meals[p.meals[1]!.id]).toBeUndefined();
    await expect(app.diet.logMeal("2026-10-14", "nope", { status: "done" })).rejects.toThrow(/Meal not found/);
  });

  it("allows one free meal per week and refuses it after a meal off plan", async () => {
    const { app } = setup();
    const p = await app.diet.start(plan());
    await app.diet.setFreeMeal("2026-10-13", true, 1);
    await expect(app.diet.setFreeMeal("2026-10-14", true, 1)).rejects.toThrow(/already used/);
    await app.diet.setFreeMeal("2026-10-13", false, 1);
    await app.diet.logMeal("2026-10-12", p.meals[0]!.id, { status: "off" });
    await expect(app.diet.setFreeMeal("2026-10-14", true, 1)).rejects.toThrow(/lost/);
    // Next week starts fresh.
    await app.diet.setFreeMeal("2026-10-19", true, 1);
    expect((await app.diet.week("2026-10-19", 1))!.free).toMatchObject({ usedToday: true, usedThisWeek: 1 });
  });

  it("a day logged under the previous protocol starts over, keeping the water", async () => {
    const { app } = setup();
    const a = await app.diet.start(plan());
    await app.diet.logMeal("2026-10-14", a.meals[0]!.id, { status: "done" });
    await app.diet.addWater("2026-10-14", 1000);
    const b = await app.diet.start(plan("Novo"));
    expect((await app.diet.week("2026-10-14", 1))!.day).toBeUndefined();
    const day = await app.diet.logMeal("2026-10-14", b.meals[0]!.id, { status: "done" });
    expect(day).toMatchObject({ protocolId: b.id, waterMl: 1000, meals: { [b.meals[0]!.id]: { status: "done" } } });
  });
});

describe("deleting a diet", () => {
  it("removes the protocol and the days logged under it, and returns their sync keys", async () => {
    const { app } = setup();
    const old = await app.diet.start(plan("Antigo"));
    await app.diet.addWater("2026-10-12", 500);
    const p = await app.diet.start(plan("Atual"));
    await app.diet.logMeal("2026-10-13", p.meals[0]!.id, { status: "done" });
    await app.diet.addWater("2026-10-14", 250);
    const { keys } = await app.diet.remove(p.id);
    expect(keys.sort()).toEqual([`diet_day:2026-10-13`, `diet_day:2026-10-14`, `diet_protocol:${p.id}`].sort());
    expect(await app.diet.active()).toBeUndefined(); // the archived one does not come back
    expect(await app.diet.protocol(old.id)).toBeDefined();
    expect(await app.diet.week("2026-10-14", 1)).toBeUndefined();
    await expect(app.diet.remove(p.id)).rejects.toThrow(/Diet not found/);
  });

  it("edits the diet in place: same protocol, logged days untouched and still counted", async () => {
    const { app, storage } = setup();
    const p = await app.diet.start(plan());
    await app.diet.logMeal("2026-10-13", p.meals[0]!.id, { status: "done" });
    await app.diet.logMeal("2026-10-13", p.meals[1]!.id, { status: "done" });
    await app.diet.setSupplement("2026-10-13", p.supplements[0]!.id, true);
    const before = structuredClone(await storage.diet.days.get("2026-10-13"));

    const { id: _id, createdAt: _c, startsOn: _s, source: _src, ...rest } = structuredClone(p);
    const draft: DietProtocolDraft = rest;
    draft.meals[0]!.name = "Café da manhã";
    draft.meals.splice(1, 1); // "Almoço" removed
    draft.meals.push({ name: "Pós-treino", options: [], groups: [], fixed: ["y"] });
    draft.supplements = [];
    const edited = await app.diet.revise(p.id, draft);

    expect(edited.id).toBe(p.id);
    expect(await storage.diet.protocols.list()).toHaveLength(1);
    expect((await app.diet.active())!).toMatchObject({ id: p.id, startsOn: p.startsOn, createdAt: p.createdAt });
    expect(edited.meals[0]!.id).toBe(p.meals[0]!.id);
    expect(await storage.diet.days.get("2026-10-13")).toEqual(before);
    // The removed meal's log is ignored; the kept meal still counts as done.
    const w = (await app.diet.week("2026-10-13", 1))!;
    expect(dayAdherence(w.protocol, w.day)).toMatchObject({ onPlan: 1, pending: 3, total: 4 });
    await expect(app.diet.revise("nope", draft)).rejects.toThrow(/Diet not found/);
  });
});
