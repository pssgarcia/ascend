import { estimateOneRepMax } from "@ascend/domain";
import { beforeAll, describe, expect, it } from "vitest";
import type { TrainingContext } from "../src";
import { buildFacts, factsForModel, fillReferences, withoutReferences } from "../src/facts";
import { BENCH, HACK, benchmarkPerson, evolutionPerson, lighterLoadPerson, setup, train, world } from "./fixtures";

// The numbers a coach answer may state, computed before the model is asked (coach.md AI6, issue #207).

let benchmark: TrainingContext;
let evolution: TrainingContext;
let lighter: TrainingContext;
beforeAll(async () => {
  benchmark = (await benchmarkPerson()).ctx;
  evolution = (await evolutionPerson()).ctx;
  lighter = (await lighterLoadPerson()).ctx;
});
const value = (ctx: TrainingContext, id: string) => buildFacts(ctx).byId.get(id)?.value;

describe("coach facts", () => {
  it("frequency comes first when the person trains far below the plan, then the groups with no work", () => {
    expect(value(benchmark, "F1")).toBe("2 treinos em 12 semanas, contra 3 por semana planejados");
    expect(buildFacts(benchmark).priority).toEqual(["F1", "M1", "M6"]);
    expect(value(benchmark, "M1")).toBe("0 séries em 28 dias");
  });

  it("frequency counts from the first recorded workout, and is not judged in the first weeks", async () => {
    const w = world();
    await setup(w, { language: "pt" });
    expect(value(await w.coach().buildContext(), "F1")).toBeUndefined();
    const r = await w.app.routines.create({ name: "A", exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 10, weightKg: 60 } }] }] });
    await train(w, r.id, { [BENCH]: [[60, 10]] });
    const first = await w.coach().buildContext();
    expect(value(first, "F1")).toMatch(/^1 treino em 1 semana,/);
    expect(buildFacts(first).priority).not.toContain("F1");
    w.clock.advanceDays(28);
    const later = await w.coach().buildContext();
    expect(value(later, "F1")).toMatch(/^1 treino em 5 semanas,/);
    expect(later.adherence.averagePerWeek).toBe(0.2);
    expect(buildFacts(later).priority[0]).toBe("F1");
  });

  it("the next workout goes up by one load or asks for one more rep", () => {
    expect(value(benchmark, "N1")).toBe("100 kg x 10 → 102,5 kg x 8");
    expect(value(benchmark, "N2")).toBe("50 kg x 8, 8, 7 → 50 kg x 9, 9, 8");
  });

  it("evolution is ranked by strength and always reads before → after", () => {
    const trends = buildFacts(evolution).facts.filter((f) => f.kind === "trend");
    expect(trends[0]).toMatchObject({ id: "T1", value: "40 kg x 10 → 42,5 kg x 10", why: "mais carga, mesmas reps", period: "De 08/01 a 13/02" });
    expect(trends[4]).toMatchObject({ title: expect.stringMatching(/^Puxada/), value: "101 kg x 8 → 103 kg x 8" });
    for (const t of trends) expect(t.value).toContain(" → ");
  });

  it("less load with more reps is not evolution, and ranks after everything that is (AI24)", () => {
    const row = (from: [number, number], to: [number, number], pt = true) => {
      const ctx = structuredClone(lighter);
      if (!pt) ctx.profile.language = "en";
      const hack = ctx.exercises.find((e) => e.exerciseId === HACK)!;
      const session = (s: (typeof hack.recent)[number], [weightKg, reps]: [number, number]) => ({ ...s, topSet: { weightKg, reps }, minWeightKg: weightKg, repsPerSet: [reps], e1rmKg: estimateOneRepMax(weightKg, reps) });
      hack.recent = [session(hack.recent[0]!, from), session(hack.recent[hack.recent.length - 1]!, to)];
      return buildFacts(ctx).facts.find((f) => f.kind === "trend" && f.exerciseId === HACK)!;
    };
    expect(row([210, 6], [200, 10])).toMatchObject({ why: "carga menor e 4 reps a mais", note: expect.stringMatching(/^lighter load/) });
    // However good the estimate says it is.
    expect(row([72.5, 5], [70, 20], false)).toMatchObject({ why: "lighter load and 15 reps more", period: "Jan 5 to Jan 26" });
    expect(row([100, 8], [90, 8]).note).toMatch(/^went down/);
    // One more rep, or more load, is progress (D49, D50).
    expect(row([34, 7], [34, 8])).toMatchObject({ why: "1 rep a mais com a mesma carga", note: expect.stringMatching(/^got stronger/) });
    expect(row([60, 10], [62.5, 6]).note).toMatch(/^got stronger/);
    const trends = buildFacts(evolution).facts.filter((f) => f.kind === "trend");
    expect(trends.map((f) => f.note!.startsWith("got stronger"))).toEqual([true, true, true, true, true, false, false]);
  });

  it("the same top set still counts what the other sets gained", () => {
    const ctx = structuredClone(benchmark);
    const press = ctx.exercises.find((e) => e.exerciseId === "lib:overhead-press-barbell")!;
    const sessions = [...press.recent].sort((a, b) => a.date.localeCompare(b.date));
    sessions[0]!.repsPerSet = [8, 8, 7];
    sessions[sessions.length - 1]!.repsPerSet = [8, 8, 8];
    for (const s of sessions) Object.assign(s, { minWeightKg: 50, topSet: { weightKg: 50, reps: 8 } });
    const trend = buildFacts(ctx).facts.find((f) => f.kind === "trend" && f.exerciseId === press.exerciseId)!;
    expect(trend).toMatchObject({ value: "50 kg x 8, 8, 7 → 50 kg x 8", why: "1 rep a mais no total das séries" });
  });

  it("references are replaced by the recorded text; what does not exist is reported", () => {
    const facts = buildFacts(benchmark);
    expect(fillReferences("Suba para [[N1.load]].", facts)).toMatchObject({ text: "Suba para 102,5 kg.", unknown: [], loads: ["[[N1.load]]"] });
    expect(fillReferences("[[X9]]", facts).unknown).toHaveLength(1);
    expect(withoutReferences("Suba para [[N1.load]].")).not.toMatch(/\d/);
  });

  it("nothing recorded yet still builds, and the model never sees internal kinds of rule", async () => {
    const empty = await world().coach().buildContext();
    expect(() => buildFacts(empty)).not.toThrow();
    expect(JSON.stringify(factsForModel(buildFacts(benchmark)))).not.toMatch(/double_progression|increase_load|"hold"/);
  });
});
