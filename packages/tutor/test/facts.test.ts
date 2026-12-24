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

  describe("what a comparison is about (AI24), from recorded workouts", () => {
    type Sets = Array<[weightKg: number, reps: number]>;
    const trendOf = async (exerciseId: string, ...sessions: Sets[]) => {
      const w = world();
      await setup(w, { language: "pt" });
      const r = await w.app.routines.create({ name: "A", exercises: [{ exerciseId, restSeconds: 90, notes: "", sets: sessions[0]!.map(() => ({ type: "normal" as const, target: { reps: 8 } })) }] });
      for (const s of sessions) {
        await train(w, r.id, { [exerciseId]: s });
        w.clock.advanceDays(7);
      }
      const { facts } = buildFacts(await w.coach().buildContext());
      return { trend: facts.find((f) => f.kind === "trend")!, last: facts.find((f) => f.kind === "last_session")! };
    };

    it("the heaviest set is compared, not a lighter one done for more reps after it", async () => {
      const { trend, last } = await trendOf(HACK, [[210, 6], [210, 6]], [[215, 6], [200, 10]]);
      for (const f of [trend, last]) expect(f).toMatchObject({ value: "210 kg x 6 → 215 kg x 6", why: "mais carga, mesmas reps" });
      expect(trend.note).toMatch(/^got stronger/);
    });

    it("a lighter load whose extra reps do not make up for it is a loss", async () => {
      expect((await trendOf(HACK, [[100, 8]], [[80, 9]])).trend).toMatchObject({ value: "100 kg x 8 → 80 kg x 9", note: expect.stringMatching(/^went down/) });
      // Within 5% it is neither, and above 12 reps the estimate says nothing.
      expect((await trendOf(HACK, [[40, 10]], [[37.5, 12]])).trend.note).toMatch(/^lighter load/);
      expect((await trendOf(HACK, [[60, 15]], [[50, 20]])).trend.note).toMatch(/^lighter load/);
    });

    it("added weight on a pull-up follows the same rule", async () => {
      expect((await trendOf("lib:pull-up", [[20, 5]], [[18, 10]])).trend).toMatchObject({ value: "20 kg x 5 → 18 kg x 10", why: "carga menor e 5 reps a mais", note: expect.stringMatching(/^lighter load/) });
      expect((await trendOf("lib:pull-up", [[20, 5]], [[0, 12]])).trend.note).toMatch(/^lighter load/);
      expect((await trendOf("lib:pull-up", [[20, 5]], [[20, 6]])).trend.note).toMatch(/^got stronger/);
      expect((await trendOf("lib:pull-up", [[20, 5]], [[22.5, 4]])).trend.note).toMatch(/^got stronger/);
    });

    it("on an assisted exercise the weight is help: less of it is progress, more is not", async () => {
      expect((await trendOf("lib:assisted-pull-up", [[30, 6]], [[20, 8]])).trend).toMatchObject({ why: "menos ajuda e 2 reps a mais", note: expect.stringMatching(/^got stronger/) });
      expect((await trendOf("lib:assisted-pull-up", [[20, 6]], [[30, 10]])).trend.note).not.toMatch(/^got stronger/);
    });

    it("an equal heaviest set with other loads around it did not evolve by the total of reps", async () => {
      expect((await trendOf(HACK, [[100, 5], [80, 6]], [[100, 5], [60, 8]])).trend).toMatchObject({ why: "sem mudança", note: expect.stringMatching(/^unchanged/) });
    });
  });

  describe("sets done at different loads never show under one load", () => {
    const factsOf = async (sessions: Array<Array<[weightKg: number, reps: number]>>, target: Record<string, unknown> = { reps: 8 }) => {
      const w = world();
      await setup(w, { language: "pt" });
      const r = await w.app.routines.create({ name: "A", exercises: [{ exerciseId: HACK, restSeconds: 90, notes: "", sets: sessions[0]!.map(() => ({ type: "normal" as const, target })) }] });
      for (const s of sessions) {
        await train(w, r.id, { [HACK]: s });
        w.clock.advanceDays(7);
      }
      const { facts } = buildFacts(await w.coach().buildContext());
      const one = (kind: string) => facts.find((f) => f.kind === kind)!;
      return { trend: one("trend"), last: one("last_session"), next: one("next") };
    };

    it("a heavy set before lighter ones is not counted at the lighter load", async () => {
      const { trend, last, next } = await factsOf([[[100, 5], [90, 10], [90, 8]], [[100, 5], [90, 10], [90, 9]]]);
      for (const f of [trend, last]) expect(f).toMatchObject({ value: "100 kg x 5 → 100 kg x 5", why: "sem mudança" });
      expect(next.value).toBe("100 kg x 5");
    });

    it("the next workout does not ask for less than the heaviest set when the load is kept", async () => {
      const sessions: Array<Array<[number, number]>> = [[[210, 6], [210, 6]], [[215, 6], [200, 10]]];
      for (const target of [{ reps: 8 }, { reps: 8, weightKg: 200 }]) {
        const { next } = await factsOf(sessions, target);
        expect(next).toMatchObject({ value: "215 kg x 6", note: expect.stringMatching(/^keep the load/) });
        expect(next.forms).not.toHaveProperty("load");
      }
    });

    it("a raise starts from the load it was worked out from, so it never reads as a drop", async () => {
      const { next } = await factsOf([[[200, 10], [200, 10]], [[215, 10], [200, 12]]], { repRange: { min: 6, max: 10 } });
      expect(next.note).toBe("raise the load");
      expect(next.value).toMatch(/^200 kg → 20\d(,\d+)? kg/);
    });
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
