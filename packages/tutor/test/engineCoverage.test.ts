import { describe, expect, it } from "vitest";
import { deloadKg, deterministicProgression, ruleBasedRecommendations } from "../src";
import { BENCH, CURL, pushRoutine, runSessions, setup, sets, world, type World } from "./fixtures";

const range = { min: 8, max: 10 };

async function routineOf(w: World, name: string, exerciseIds: string[], kg: number) {
  return w.app.routines.create({
    name,
    exercises: exerciseIds.map((exerciseId) => ({ exerciseId, restSeconds: 90, notes: "", sets: Array.from({ length: 3 }, () => ({ type: "normal" as const, target: { repRange: range, weightKg: kg } })) })),
  });
}

describe("every routine row gets an engine decision (ENG-2)", () => {
  it("4 routines x 8 exercises, all at the top of the range: 32 rows and every exercise in its routine's card", async () => {
    const w = world();
    await setup(w);
    const barbell = (await w.app.exercises.all()).filter((e) => e.kind === "weight_reps" && e.equipment === "barbell" && !e.archived).map((e) => e.id);
    expect(barbell.length).toBeGreaterThanOrEqual(32);
    const routines = [];
    for (let r = 0; r < 4; r++) routines.push(await routineOf(w, `Day ${r + 1}`, barbell.slice(r * 8, r * 8 + 8), 40));
    // The first three routines are trained more often, so the fourth holds the least frequent exercises.
    const top = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, sets(40, 10, 10, 10)]));
    for (const [r, times] of [3, 3, 3, 1].entries()) {
      const routine = routines[r]!;
      await runSessions(w, routine.id, Array.from({ length: times }, () => top(routine.exercises.map((e) => e.exerciseId))), 1);
    }
    const ctx = await w.coach().buildContext();
    expect(ctx.exercises).toHaveLength(32);
    expect(ctx.deterministicProgression.recommendations).toHaveLength(32);
    expect(ctx.deterministicProgression.recommendations.every((r) => r.kind === "increase_load" && r.toKg === 42.5)).toBe(true);
    const cards = ruleBasedRecommendations(ctx);
    expect(cards).toHaveLength(4);
    for (const card of cards) expect(new Set(card.changes.map((c) => (c.op === "set_set_target" ? c.rowId : ""))).size).toBe(8);
    // The server recomputes the rows from the context it receives: nothing is lost on the way.
    expect(deterministicProgression(JSON.parse(JSON.stringify(ctx)))).toEqual(ctx.deterministicProgression.recommendations);
  });

  it("the cap still limits exercises that are in no routine", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    const extra = (await w.app.exercises.all()).filter((e) => e.kind === "weight_reps" && e.equipment === "dumbbell" && !e.archived).slice(0, 30);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 9, 9, 9) }]);
    const { session } = await w.app.session.start({ kind: "empty" });
    expect(session.exercises).toHaveLength(0);
    for (const [i, def] of extra.entries()) {
      await w.app.session.addExercise(def.id);
      await w.app.session.updateValues(i, 0, { weightKg: 10, reps: 10 });
      await w.app.session.complete(i, 0, true);
    }
    await w.app.session.finish();
    const ctx = await w.coach().buildContext();
    expect(ctx.exercises).toHaveLength(25);
    // The routine's exercise is kept whatever its rank.
    expect(ctx.exercises.some((e) => e.exerciseId === BENCH)).toBe(true);
  });
});

describe("the deload lands on a load the equipment can make (ENG-3)", () => {
  it("takes off whole load steps, about 10%, at least one", () => {
    expect(deloadKg(60, 2.5)).toBe(55); // was 53.75
    expect(deloadKg(80, 2.5)).toBe(72.5);
    expect(deloadKg(100, 2.5)).toBe(90);
    expect(deloadKg(20, 2)).toBe(18);
    expect(deloadKg(12, 2)).toBe(10); // 1.2 kg is less than a step: one step
    expect(deloadKg(22.5, 1.25)).toBe(20);
    expect(deloadKg(61.25, 2.5)).toBe(56.25); // a load off the usual grid stays on its own
    expect(deloadKg(2, 2)).toBeUndefined();
    expect(deloadKg(60, 0)).toBeUndefined();
  });

  it("barbell bench stalled at 60 kg: row, change and card text all say 55 kg", async () => {
    const w = world();
    await setup(w, { language: "pt" });
    const routine = await pushRoutine(w, 60);
    const same = { [BENCH]: sets(60, 10, 9, 8) };
    await runSessions(w, routine.id, [same, same, same, same]);
    const coach = w.coach();
    const row = (await coach.buildContext()).deterministicProgression.recommendations.find((r) => r.exerciseId === BENCH)!;
    expect(row).toMatchObject({ kind: "deload", fromKg: 60, toKg: 55 });
    expect(row.reason).toMatch(/55 kg/);
    const [card] = await coach.refreshRuleBased();
    expect(card!.changes.map((c) => (c.op === "set_set_target" ? c.target.weightKg : undefined))).toEqual([55, 55, 55]);
    expect(card!.rationale).toMatch(/Sugestão: 55 kg/);
  });

  it("dumbbells step in 2 kg: a stalled 20 kg curl goes to 18 kg", async () => {
    const w = world();
    await setup(w);
    const routine = await routineOf(w, "Arms", [CURL], 20);
    const same = { [CURL]: sets(20, 10, 9, 8) };
    await runSessions(w, routine.id, [same, same, same, same]);
    const row = (await w.coach().buildContext()).deterministicProgression.recommendations.find((r) => r.exerciseId === CURL)!;
    expect(row).toMatchObject({ kind: "deload", fromKg: 20, toKg: 18 });
  });
});
