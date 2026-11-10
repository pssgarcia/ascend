import { describe, expect, it } from "vitest";
import { analyzeProgress, type SessionSummary } from "../src";
import { BENCH, pushRoutine, runSessions, setup, sets, world, type SetPlan } from "./fixtures";

// ENG-1: more reps at the same load is progress (D49/D50), even while the best set, already at the top of the rep
// range, cannot raise the estimated 1RM. Everything below runs the real services and the real engine.

type Experience = "beginner" | "intermediate";

/** Bench 3 x 8-10 at 60 kg, one session per entry; returns what the engine and the stored cards say afterwards. */
async function benchAt60(experience: Experience, sessions: number[][], plan: (reps: number[]) => SetPlan = (reps) => sets(60, ...reps)) {
  const w = world();
  await setup(w, { experience });
  const routine = await pushRoutine(w, 60);
  await runSessions(w, routine.id, sessions.map((reps) => ({ [BENCH]: plan(reps) })));
  const coach = w.coach();
  const ctx = await coach.buildContext();
  const row = ctx.deterministicProgression.recommendations.find((r) => r.exerciseId === BENCH)!;
  const cards = await coach.refreshRuleBased();
  return { signal: ctx.exercises.find((e) => e.exerciseId === BENCH)!.signal, row, cards };
}

describe("one more rep at the same load is progress (ENG-1)", () => {
  it("A. intermediate: 10,8,8 -> 10,9,8 -> 10,9,9 -> 10,10,9 is progress, with no plateau, deload or card", async () => {
    const { signal, row, cards } = await benchAt60("intermediate", [[10, 8, 8], [10, 9, 8], [10, 9, 9], [10, 10, 9]]);
    expect(signal.kind).toBe("progressing");
    expect(signal.reason).toMatch(/total reps .* went from 27 to 29/);
    // The engine row agrees with the in-workout goal (10, 10, 10 next): hold the load, one rep to go.
    expect(row).toMatchObject({ kind: "hold", rule: "hold", fromKg: 60, toKg: 60 });
    expect(cards).toEqual([]);
  });

  it("B. beginner: 9,8,8 -> 9,9,8 -> 9,9,9 is progress, with no plateau or deload", async () => {
    const { signal, row, cards } = await benchAt60("beginner", [[9, 8, 8], [9, 9, 8], [9, 9, 9]]);
    expect(signal.kind).toBe("progressing");
    expect(row).toMatchObject({ kind: "hold", toKg: 60 });
    expect(cards.filter((c) => c.kind === "deload")).toEqual([]);
  });

  it("C. genuine plateau: identical sessions still stall and deload (over 3 sessions, any experience; D102)", async () => {
    const same = [10, 9, 8];
    const intermediate = await benchAt60("intermediate", [same, same, same, same]);
    expect(intermediate.signal).toMatchObject({ kind: "stalled", sessionsConsidered: 3 });
    expect(intermediate.row).toMatchObject({ kind: "deload", rule: "plateau_deload", fromKg: 60 });
    expect(intermediate.cards.map((c) => c.kind)).toEqual(["deload"]);

    const beginner = await benchAt60("beginner", [same, same, same]);
    expect(beginner.signal).toMatchObject({ kind: "stalled", sessionsConsidered: 3 });
    expect(beginner.cards.map((c) => c.kind)).toEqual(["deload"]);
  });

  it("C. a rep gained before the last 3 sessions does not count: 3 sessions without beating the oldest is a stall", async () => {
    const history = [[10, 8, 8], [10, 9, 8], [10, 9, 8], [10, 9, 8]];
    for (const experience of ["intermediate", "beginner"] as const) {
      const { signal, row } = await benchAt60(experience, history);
      expect(signal.kind).toBe("stalled");
      expect(row.kind).toBe("deload");
    }
    // Two sessions without a gain are not yet a stall.
    expect((await benchAt60("intermediate", [[10, 8, 8], [10, 8, 8], [10, 9, 8], [10, 9, 8]])).signal.kind).toBe("progressing");
  });

  it("C. fewer reps at the same load is not progress", async () => {
    const { signal, row } = await benchAt60("intermediate", [[10, 10, 9], [10, 9, 9], [10, 9, 8], [10, 8, 8]]);
    expect(signal.kind).toBe("stalled");
    expect(row.kind).toBe("deload");
  });

  it("D. a real regression (two sessions in a row well below the recent best) is still reported and deloaded", async () => {
    const { signal, row, cards } = await benchAt60("intermediate", [[10, 10, 9], [10, 10, 9], [7, 7, 6], [7, 6, 6]]);
    expect(signal.kind).toBe("regressing");
    expect(signal.reason).toMatch(/last two session scores/);
    expect(row).toMatchObject({ kind: "deload", rule: "plateau_deload", toKg: 55 });
    expect(cards.map((c) => c.kind)).toEqual(["deload"]);
  });
});

describe("one weak session alone is not a trend (ENG-4, D101)", () => {
  it("progressing lifter, one bad day: no regression, no deload, no card (any experience)", async () => {
    for (const experience of ["intermediate", "beginner"] as const) {
      const { signal, row, cards } = await benchAt60(experience, [[9, 8, 8], [9, 9, 8], [9, 9, 9], [10, 9, 9], [7, 7, 6]]);
      expect(signal.kind).toBe("progressing");
      expect(signal.reason).toMatch(/one weak session alone is not a trend/);
      expect(row).toMatchObject({ kind: "hold", toKg: 60 });
      expect(cards).toEqual([]);
    }
  });

  it("the investigation's probe: 10,10,9 then one 8,8,7 session proposes nothing", async () => {
    const { signal, row, cards } = await benchAt60("beginner", [[10, 10, 9], [10, 10, 9], [8, 8, 7]]);
    expect(signal.kind).not.toBe("regressing");
    expect(row.kind).toBe("hold");
    expect(cards).toEqual([]);
  });

  it("a second weak session in a row is a regression", async () => {
    const { signal, row } = await benchAt60("beginner", [[10, 10, 9], [10, 10, 9], [7, 7, 6], [7, 7, 6]]);
    expect(signal.kind).toBe("regressing");
    expect(row.kind).toBe("deload");
  });

  it("a weak session after a real plateau does not hide the plateau", async () => {
    const same = [10, 9, 8];
    const { signal, row } = await benchAt60("intermediate", [same, same, same, same, [7, 7, 6]]);
    expect(signal.kind).toBe("stalled");
    expect(row.kind).toBe("deload");
  });

  it("the Portuguese card names both sessions", async () => {
    const w = world();
    await setup(w, { language: "pt" });
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [[10, 10, 9], [10, 10, 9], [7, 7, 6], [7, 6, 6]].map((reps) => ({ [BENCH]: sets(60, ...reps) })));
    const [card] = await w.coach().refreshRuleBased();
    expect(card!.rationale).toMatch(/As duas últimas sessões \(72,3 e 72,3\) ficaram mais de 5% abaixo do melhor recente \(80\)/);
  });

  it("more reps only count at the same load and over the sets both sessions have", () => {
    const s = (id: string, kg: number, reps: number[]): SessionSummary => ({ workoutId: id, date: "2026-01-01", workingSets: reps.length, repsPerSet: reps, minWeightKg: kg, volumeKg: 0, e1rmKg: 80, topSet: { weightKg: kg, reps: reps[0] } });
    // Same score, lighter load and more reps: only one session at the new load, too few to judge a stall (D102).
    expect(analyzeProgress([s("a", 60, [10, 8, 8]), s("b", 60, [10, 8, 8]), s("c", 57.5, [11, 9, 9])]).kind).toBe("insufficient_data");
    // An extra set is not "one more rep": only the first three sets are compared.
    expect(analyzeProgress([s("a", 60, [10, 8, 8]), s("b", 60, [10, 8, 8]), s("c", 60, [10, 8, 8, 6])]).kind).toBe("stalled");
    expect(analyzeProgress([s("a", 60, [10, 8, 8]), s("b", 60, [10, 8, 8]), s("c", 60, [10, 9, 8])]).kind).toBe("progressing");
  });
});

describe("fewer reps right after a load step is progress (D102)", () => {
  /** Bench 3 x 6-10 with the routine following the last workout, as the app does by default. */
  async function benchSteps(sessions: Array<[number, number[]]>) {
    const w = world();
    await setup(w, { autoUpdate: true });
    const routine = await pushRoutine(w, 60, { min: 6, max: 10 });
    await runSessions(w, routine.id, sessions.map(([kg, reps]) => ({ [BENCH]: sets(kg, ...reps) })));
    const coach = w.coach();
    const ctx = await coach.buildContext();
    const row = ctx.deterministicProgression.recommendations.find((r) => r.exerciseId === BENCH)!;
    const cards = await coach.refreshRuleBased();
    return { signal: ctx.exercises.find((e) => e.exerciseId === BENCH)!.signal, row, cards };
  }
  const top: [number, number[]] = [60, [10, 10, 10]];
  const stepped: [number, number[]] = [62.5, [6, 6, 6]];

  it("10,10,10 then two sessions of 6,6,6 one load step up: progressing, hold the new load, no deload", async () => {
    const { signal, row, cards } = await benchSteps([[60, [8, 8, 8]], [60, [9, 9, 9]], top, stepped, stepped]);
    expect(signal.kind).toBe("progressing");
    expect(signal.reason).toMatch(/load went up from 60 to 62.5 kg 2 session\(s\) ago/);
    expect(row).toMatchObject({ kind: "hold", rule: "hold", toKg: 62.5 });
    expect(cards.filter((c) => c.kind === "deload")).toEqual([]);
  });

  it("one more rep at the new load is progress: 6,6,6 -> 7,6,6 -> 7,6,6 holds", async () => {
    const { signal, row } = await benchSteps([top, stepped, [62.5, [7, 6, 6]], [62.5, [7, 6, 6]]]);
    expect(signal.kind).toBe("progressing");
    expect(row.kind).toBe("hold");
  });

  it("three sessions in a row at the new load without improvement is a stall: deload", async () => {
    const three = await benchSteps([top, stepped, stepped, stepped]);
    expect(three.signal).toMatchObject({ kind: "stalled", sessionsConsidered: 3 });
    expect(three.row).toMatchObject({ kind: "deload", rule: "plateau_deload", fromKg: 62.5 });
    expect(three.cards.map((c) => c.kind)).toEqual(["deload"]);

    const afterAGain = await benchSteps([top, stepped, [62.5, [7, 6, 6]], [62.5, [7, 6, 6]], [62.5, [7, 6, 6]]]);
    expect(afterAGain.signal.kind).toBe("stalled");
    expect(afterAGain.row.kind).toBe("deload");
  });

  it("reps falling at the new load are still judged at that load: two weak sessions there are a regression", async () => {
    const { signal, row } = await benchSteps([top, [62.5, [8, 8, 7]], [62.5, [8, 8, 7]], [62.5, [6, 5, 5]], [62.5, [6, 5, 5]]]);
    expect(signal.kind).toBe("regressing");
    expect(row.kind).toBe("deload");
  });
});
