import { describe, expect, it } from "vitest";
import { defaultProfile, type IdGenerator } from "@ascend/domain";
import { createMemoryStorage, exportBackup, importBackup, parseBackup, previewBackup, totalInvalid } from "@ascend/storage";
import { createAppServices } from "../src";

// Regression for ASC-06: a hand-edited or foreign backup used to store a workout without exercises, which made
// history.records() throw for every exercise, and replaced the local profile.
describe("importing a malformed backup", () => {
  it("keeps history reads working and the profile unchanged", async () => {
    let n = 0;
    const ids: IdGenerator = { next: () => `id-${++n}` };
    const storage = createMemoryStorage();
    const app = createAppServices({ storage, clock: { now: () => 1 }, ids });
    await storage.profile.save({ ...defaultProfile(), displayName: "Pedro", bodyweightKg: 82, goals: ["strength"] });

    const backup = parseBackup(
      JSON.stringify({
        format: "ascend-backup",
        version: 1,
        exportedAt: 1,
        data: {
          profile: { language: "en" },
          customExercises: [],
          folders: [],
          routineVersions: [],
          currentRoutines: [],
          programs: [],
          workouts: [{ id: "w-bad", startedAt: 1, endedAt: 2 }],
          revisions: [],
          recommendations: [],
        },
      }),
    );
    const report = await importBackup(storage, backup);

    expect(report.workoutsAdded).toBe(0);
    expect(report.invalid.workouts).toBe(1);
    expect(await app.history.list()).toEqual([]);
    await expect(app.history.records("lib:back-squat")).resolves.toBeDefined();
    expect(await storage.profile.get()).toMatchObject({ language: "pt", displayName: "Pedro", bodyweightKg: 82, goals: ["strength"] });
  });

  it("accepts every document the app itself writes", async () => {
    let n = 0;
    const ids: IdGenerator = { next: () => `id-${++n}` };
    let t = Date.UTC(2024, 0, 1, 12);
    const clock = { now: () => t };
    const storage = createMemoryStorage();
    const app = createAppServices({ storage, clock, ids });
    await app.session.start({ kind: "empty" });
    await app.session.addExercise("lib:barbell-bench-press");
    await app.session.updateValues(0, 0, { weightKg: 80, reps: 8 });
    t += 60_000;
    await app.session.complete(0, 0, true);
    t += 600_000;
    await app.session.finish();
    const routine = await app.routines.create({ name: "Push" });
    expect(routine).toBeDefined();
    const diet = await app.diet.start({
      name: "Plano",
      targets: { kcal: 2000 },
      startsOn: "2024-01-01",
      source: "manual",
      meals: [{ name: "Café", options: [], groups: [], fixed: ["x"] }],
      supplements: [{ name: "Creatina", dose: "5 g" }],
      freeMeal: { perWeek: 1, replacesLastMeals: 2, lostIfOffPlan: true },
    });
    await app.diet.logMeal("2024-01-01", diet.meals[0]!.id, { status: "done" });
    await app.diet.addWater("2024-01-01", 500);

    const preview = await previewBackup(createMemoryStorage(), parseBackup(JSON.stringify(await exportBackup(storage, t))));
    expect(totalInvalid(preview.invalid)).toBe(0);
    expect(preview.workoutsNew).toBe(1);
  });
});
