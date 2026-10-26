import { describe, expect, it } from "vitest";
import type { IdGenerator } from "@ascend/domain";
import { createMemoryStorage } from "@ascend/storage";
import { createAppServices } from "../src";

const PAGES = [
  ["Descanse entre 60 e 120 segundos."],
  ["TREINO A", "MANGUITO POLIA", "2X 8-12", "CADEIRA EXTENSORA", "3X 6-10", "DESENVOLVIMENTO ARTICULADO", "2X 5-9"],
  ["TREINO B", "MANGUITO POLIA", "2X 8-12", "SUPINO RETO ARTICULADO", "1X CLUSTER", "(CARGA 6-8, BLOCOS DE 2-3 REP)"],
];

function setup() {
  let n = 0;
  const ids: IdGenerator = { next: () => `id-${++n}` };
  const storage = createMemoryStorage();
  return { app: createAppServices({ storage, clock: { now: () => Date.UTC(2026, 9, 13) }, ids }), storage };
}

describe("training plan import", () => {
  it("drafts routines with preselected matches and proposed new exercises, saving nothing", async () => {
    const { app } = setup();
    const draft = await app.routines.draftPlan(PAGES);
    expect(draft.restSeconds).toBe(90);
    expect(draft.routines.map((r) => [r.name, r.exists])).toEqual([
      ["Treino A", false],
      ["Treino B", false],
    ]);
    const [manguito, extensora, desenvolvimento] = draft.routines[0]!.exercises;
    expect(extensora).toMatchObject({ exerciseId: "lib:leg-extension", sets: 3, repMin: 6, repMax: 10 });
    expect(manguito!.exerciseId).toBeUndefined();
    expect(manguito!.newExercise).toMatchObject({ namePt: "Manguito (polia)", primaryMuscle: "shoulders" });
    // a dumbbell press is suggested but not chosen for a plate-loaded press
    expect(desenvolvimento!.exerciseId).toBeUndefined();
    expect(desenvolvimento!.candidates).toContain("lib:overhead-press-dumbbell");
    expect(await app.routines.list()).toEqual([]);
    expect((await app.exercises.all()).filter((e) => e.isCustom)).toEqual([]);
  });

  it("creates the routines in a folder, each new exercise once, with ranges, notes and the chosen rest", async () => {
    const { app } = setup();
    const draft = await app.routines.draftPlan(PAGES);
    const res = await app.routines.importPlan({ routines: draft.routines, restSeconds: 90, folderName: "Plano do treinador" });
    expect(res).toEqual({ created: ["Treino A", "Treino B"], replaced: [], kept: [], exercisesCreated: 3 });
    const customs = (await app.exercises.all()).filter((e) => e.isCustom).map((e) => e.namePt ?? e.name);
    expect(customs.sort()).toEqual(["Desenvolvimento articulado", "Manguito (polia)", "Supino reto articulado"]);
    const [folder] = await app.routines.folders();
    expect(folder!.name).toBe("Plano do treinador");
    const [a, b] = await app.routines.list();
    expect(a!.folderId).toBe(folder!.id);
    expect(b!.folderId).toBe(folder!.id);
    // the same "Manguito polia" in both routines is one exercise
    expect(a!.exercises[0]!.exerciseId).toBe(b!.exercises[0]!.exerciseId);
    expect(a!.exercises[1]).toMatchObject({ exerciseId: "lib:leg-extension", restSeconds: 90 });
    expect(a!.exercises[1]!.sets).toHaveLength(3);
    expect(a!.exercises[1]!.sets[0]).toEqual({ type: "normal", target: { repRange: { min: 6, max: 10 } } });
    expect(b!.exercises[1]).toMatchObject({ notes: "Cluster\nCarga 6-8, blocos de 2-3 rep" });
    expect(b!.exercises[1]!.sets).toEqual([{ type: "normal", target: {} }]);
    expect(await app.history.list()).toEqual([]);
  });

  it("uses the exercise the user picked and reuses an existing custom exercise with the same name", async () => {
    const { app } = setup();
    const mine = await app.exercises.createCustom({ name: "Rotator Cuff (Cable)", namePt: "Manguito (polia)", kind: "weight_reps", equipment: "machine", primaryMuscle: "shoulders" });
    const draft = await app.routines.draftPlan(PAGES);
    // exact name of the user's own exercise: preselected
    expect(draft.routines[0]!.exercises[0]!.exerciseId).toBe(mine.id);
    const a = draft.routines[0]!;
    a.exercises[2] = { ...a.exercises[2]!, exerciseId: "lib:overhead-press-dumbbell" };
    // and an explicit "new exercise" with a name that already exists is not duplicated
    a.exercises[0] = { ...a.exercises[0]!, exerciseId: undefined };
    const res = await app.routines.importPlan({ routines: [a], restSeconds: 120 });
    expect(res.exercisesCreated).toBe(0);
    const [routine] = await app.routines.list();
    expect(routine!.exercises.map((e) => e.exerciseId)).toEqual([mine.id, "lib:leg-extension", "lib:overhead-press-dumbbell"]);
    expect(routine!.folderId).toBeUndefined();
  });

  it("keeps existing routines unless asked to replace them, and replacing keeps the old version", async () => {
    const { app } = setup();
    await app.routines.create({ name: "Treino A" });
    const draft = await app.routines.draftPlan(PAGES);
    expect(draft.routines[0]!.exists).toBe(true);
    expect(await app.routines.importPlan({ routines: draft.routines, restSeconds: 90 })).toMatchObject({ created: ["Treino B"], kept: ["Treino A"] });
    const again = await app.routines.importPlan({ routines: draft.routines.slice(0, 1), restSeconds: 90, effort: "1-2 RIR", replace: ["Treino A"] });
    expect(again).toMatchObject({ created: [], replaced: ["Treino A"], kept: [] });
    const a = (await app.routines.list()).find((r) => r.name === "Treino A")!;
    expect(a.version).toBe(2);
    expect(a.lastVersionSource).toBe("import");
    expect(a.exercises).toHaveLength(3);
    // A replaced routine gets the new notes: rep target and effort first.
    expect(a.exercises[0]!.notes).toMatch(/^\d+(-\d+)? reps \(1-2 RIR\)/);
    expect((await app.routines.versions(a.id)).map((v) => v.exercises.length)).toEqual(expect.arrayContaining([0, 3]));
  });

  it("writes nothing when a routine is invalid", async () => {
    const { app } = setup();
    const draft = await app.routines.draftPlan(PAGES);
    const many = Array.from({ length: 51 }, () => draft.routines[0]!.exercises[0]!);
    const bad = { ...draft.routines[0]!, exercises: many };
    await expect(app.routines.importPlan({ routines: [bad], restSeconds: 90, folderName: "Plano" })).rejects.toThrow();
    expect((await app.exercises.all()).filter((e) => e.isCustom)).toEqual([]);
    expect(await app.routines.folders()).toEqual([]);
  });
});
