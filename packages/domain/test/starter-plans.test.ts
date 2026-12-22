import { describe, expect, it } from "vitest";
import { BUILTIN_EXERCISES, createRoutine, STARTER_PLANS, starterRoutineInput } from "../src";

describe("starter plans (F3)", () => {
  it("offers 2, 3 and 4 days, with one routine per day", () => {
    expect(STARTER_PLANS.map((p) => p.daysPerWeek)).toEqual([2, 3, 4]);
    for (const p of STARTER_PLANS) expect(p.routines).toHaveLength(p.daysPerWeek);
  });

  it("uses only built-in exercises, each once per routine", () => {
    const known = new Set(BUILTIN_EXERCISES.map((e) => e.id));
    for (const r of STARTER_PLANS.flatMap((p) => p.routines)) {
      const ids = r.exercises.map((e) => e.exerciseId);
      expect(ids.filter((id) => !known.has(id))).toEqual([]);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("makes a valid routine with rep ranges and no loads", () => {
    for (const r of STARTER_PLANS.flatMap((p) => p.routines)) {
      let n = 0;
      const routine = createRoutine(starterRoutineInput(r, "Workout"), { clock: { now: () => 1 }, ids: { next: () => `id${n++}` } });
      expect(routine.exercises.map((e) => e.sets.length)).toEqual(r.exercises.map((e) => e.sets));
      for (const s of routine.exercises.flatMap((e) => e.sets)) {
        expect(s.target.repRange).toBeDefined();
        expect(s.target.weightKg).toBeUndefined();
      }
    }
  });
});
