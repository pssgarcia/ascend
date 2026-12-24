import { describe, expect, it } from "vitest";
import type { IdGenerator } from "@ascend/domain";
import { createMemoryStorage } from "@ascend/storage";
import { createAppServices } from "../src";

const CSV = [
  '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"',
  '"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","","Bench Press (Barbell)",,"",0,"warmup",40,12,,,',
  '"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","","Bench Press (Barbell)",,"",1,"normal",80,8,,,',
  '"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","","Manguito",,"",0,"failure",11.25,6,,,',
  '"Legs","9 Oct 2026, 21:03","9 Oct 2026, 22:10","","Squat (Barbell)",,"",0,"normal",100,5,,,',
].join("\n");

function setup() {
  let n = 0;
  const ids: IdGenerator = { next: () => `id-${++n}` };
  const storage = createMemoryStorage();
  return { app: createAppServices({ storage, clock: { now: () => Date.UTC(2026, 9, 13) }, ids }), storage };
}

describe("CSV import", () => {
  it("adds workouts, creates unknown exercises and feeds stats and records", async () => {
    const { app } = setup();
    const report = await app.history.importCsv(CSV);
    expect(report).toMatchObject({ workoutsAdded: 2, workoutsSkipped: 0, setsImported: 4, exercisesMatched: 2, exercisesCreated: ["Rotator Cuff"] });
    const list = await app.history.list();
    expect(list.map((w) => w.title)).toEqual(["Upper", "Legs"]);
    expect((await app.exercises.all()).some((e) => e.isCustom && e.namePt === "Manguito")).toBe(true);
    expect((await app.history.records("lib:barbell-bench-press")).best_weight?.value).toBe(80);
  });

  it("is idempotent and never touches workouts already in the history", async () => {
    const { app } = setup();
    await app.history.importCsv(CSV);
    const [upper] = await app.history.list();
    await app.history.revise(upper!.id, (d) => void (d.title = "Upper (edited)"), "typo");
    const again = await app.history.importCsv(CSV);
    expect(again).toMatchObject({ workoutsAdded: 0, workoutsSkipped: 2, exercisesCreated: [] });
    expect((await app.history.list()).map((w) => w.title)).toContain("Upper (edited)");
    expect((await app.exercises.all()).filter((e) => e.namePt === "Manguito")).toHaveLength(1);
  });

  it("turns the chosen titles into routines from their latest workout", async () => {
    const { app } = setup();
    const candidates = await app.routines.csvCandidates(CSV);
    expect(candidates.map((c) => c.title)).toEqual(["Upper", "Legs"]);
    const res = await app.routines.importFromCsv(CSV, ["Upper"], 90);
    expect(res).toEqual({ created: ["Upper"], replaced: [], kept: [], exercisesCreated: 1 });
    const [upper] = await app.routines.list();
    expect(upper!.exercises.map((e) => e.sets.length)).toEqual([2, 1]);
    expect(upper!.exercises[0]!.sets[1]).toEqual({ type: "normal", target: { repRange: { min: 6, max: 10 }, weightKg: 80 } });
    const manguito = (await app.exercises.all()).find((e) => e.id === upper!.exercises[1]!.exerciseId)!;
    expect(manguito).toMatchObject({ name: "Rotator Cuff", namePt: "Manguito", isCustom: true });
    expect(await app.history.list()).toEqual([]);
    // importing again keeps the existing routine unless asked to replace it
    expect(await app.routines.importFromCsv(CSV, ["Upper"], 90)).toEqual({ created: [], replaced: [], kept: ["Upper"], exercisesCreated: 0 });
    expect((await app.routines.list())[0]!.version).toBe(1);
  });

  it("replaces an existing routine with a new version when asked, keeping the old one in its history", async () => {
    const { app } = setup();
    await app.routines.create({ name: "upper", exercises: [{ exerciseId: "lib:back-squat", restSeconds: 60, notes: "", sets: [{ type: "normal", target: { reps: 5 } }] }] });
    const res = await app.routines.importFromCsv(CSV, ["Upper", "Legs"], 90, { replace: ["Upper"] });
    expect(res).toMatchObject({ created: ["Legs"], replaced: ["upper"], kept: [] });
    const upper = (await app.routines.list()).find((r) => r.name === "upper")!;
    expect(upper.version).toBe(2);
    expect(upper.lastVersionSource).toBe("import");
    expect(upper.exercises[0]!.exerciseId).toBe("lib:barbell-bench-press");
    expect((await app.routines.versions(upper.id))[0]!.exercises[0]!.exerciseId).toBe("lib:back-squat");
  });

  it("undoes a history import but keeps exercises that routines use", async () => {
    const { app } = setup();
    await app.history.importCsv(CSV);
    await app.routines.importFromCsv(CSV, ["Upper"], 90);
    const res = await app.history.removeImported();
    expect(res.workouts).toBe(2);
    expect(res.keys.filter((k) => k.startsWith("workout:"))).toHaveLength(2);
    expect(await app.history.list()).toEqual([]);
    expect(await app.history.importedCount()).toBe(0);
    // the custom exercise from the history import is unused by routines... but Upper uses one created by the routine import
    const custom = (await app.exercises.all()).filter((e) => e.isCustom);
    expect(custom.every((e) => res.keys.every((k) => k !== `exercise:${e.id}`))).toBe(true);
    expect((await app.routines.list())[0]!.exercises).toHaveLength(2);
  });

  it("gives exercises from an older import their Portuguese name when a routine uses them", async () => {
    const { app, storage } = setup();
    await app.history.importCsv(CSV);
    const old = (await storage.exercises.list()).find((e) => e.namePt === "Manguito")!;
    await storage.exercises.save({ ...old, name: "Manguito", namePt: undefined, aliases: [] });
    await app.routines.importFromCsv(CSV, ["Upper"], 90);
    expect((await storage.exercises.list()).find((e) => e.id === old.id)).toMatchObject({ name: "Rotator Cuff", namePt: "Manguito" });
  });

  it("undoing an import never deletes exercises created by hand", async () => {
    const { app } = setup();
    await app.history.importCsv(CSV);
    const inDraft = await app.exercises.createCustom({ name: "Cable Y-Raise", kind: "weight_reps", equipment: "machine", primaryMuscle: "shoulders" });
    const unused = await app.exercises.createCustom({ name: "Band Pull-Apart", kind: "reps_only", equipment: "resistance_band", primaryMuscle: "upper_back" });
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(inDraft.id);
    const res = await app.history.removeImported();
    const left = (await app.exercises.all()).filter((e) => e.isCustom).map((e) => e.name);
    expect(left).toEqual(expect.arrayContaining(["Cable Y-Raise", "Band Pull-Apart"]));
    expect(left).not.toContain("Rotator Cuff");
    expect(res.keys).not.toContain(`exercise:${inDraft.id}`);
    expect(res.keys).not.toContain(`exercise:${unused.id}`);
  });
});
