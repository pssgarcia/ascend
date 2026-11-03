import { describe, expect, it } from "vitest";
import { BUILTIN_EXERCISES, assertCoachRecommendationApplicable, createRoutine, validateSwap, type Recommendation, type Routine } from "../src";
import { FakeClock, seqIds } from "./helpers";

const ctx = () => ({ clock: new FakeClock(5_000), ids: seqIds("x") });
const ids = {
  ohp: "lib:overhead-press-barbell",
  dbPress: "lib:overhead-press-dumbbell",
  fly: "lib:dumbbell-fly",
  lateral: "lib:lateral-raise-dumbbell",
  cableFly: "lib:low-cable-fly",
  benchDb: "lib:dumbbell-bench-press",
};

function routine(exerciseId: string): Routine {
  return createRoutine({ name: "Day", exercises: [{ id: "row1", exerciseId, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { repRange: { min: 6, max: 10 }, weightKg: 50 } }] }] }, ctx());
}

const data = (r: Routine, equipment: string[] = ["barbell", "dumbbell", "machine"]) => ({ routines: [r], exercises: BUILTIN_EXERCISES, availableEquipment: equipment });
const swap = (r: Routine, from: string, to: string) => ({ routineId: r.id, rowId: "row1", currentExerciseId: from, proposedExerciseId: to });

describe("validateSwap (Contract A)", () => {
  it("accepts a same-muscle, same-kind swap with equipment at hand", () => {
    const r = routine(ids.ohp);
    expect(validateSwap(swap(r, ids.ohp, ids.dbPress), data(r))).toEqual([]);
  });

  it("rejects the cross-muscle swap seen in the benchmark (chest fly -> lateral raise)", () => {
    const r = routine(ids.fly);
    const issues = validateSwap(swap(r, ids.fly, ids.lateral), data(r));
    expect(issues.map((i) => i.code)).toContain("muscle_mismatch");
  });

  it("rejects wrong kind, same exercise, unknown exercise and missing equipment", () => {
    const r = routine(ids.ohp);
    expect(validateSwap(swap(r, ids.ohp, "lib:plank"), data(r)).map((i) => i.code)).toEqual(expect.arrayContaining(["kind_mismatch", "muscle_mismatch"]));
    expect(validateSwap(swap(r, ids.ohp, ids.ohp), data(r)).map((i) => i.code)).toContain("same_exercise");
    expect(validateSwap(swap(r, ids.ohp, "lib:does-not-exist"), data(r)).map((i) => i.code)).toEqual(["unknown_exercise"]);
    expect(validateSwap(swap(r, ids.ohp, ids.dbPress), data(r, ["barbell"])).map((i) => i.code)).toEqual(["equipment_unavailable"]);
  });

  it("allows equipment the person lacks only for exercises they already use", () => {
    const r = routine(ids.ohp);
    const used = new Set([ids.dbPress]);
    expect(validateSwap(swap(r, ids.ohp, ids.dbPress), { ...data(r, ["barbell"]), usedExerciseIds: used })).toEqual([]);
  });

  it("rejects a swap whose row, routine or current exercise does not match", () => {
    const r = routine(ids.ohp);
    expect(validateSwap({ ...swap(r, ids.ohp, ids.dbPress), routineId: "nope" }, data(r))[0]?.code).toBe("unknown_routine");
    expect(validateSwap({ ...swap(r, ids.ohp, ids.dbPress), rowId: "nope" }, data(r))[0]?.code).toBe("unknown_row");
    expect(validateSwap(swap(r, ids.fly, ids.dbPress), data(r))[0]?.code).toBe("current_mismatch");
  });
});

describe("assertCoachRecommendationApplicable", () => {
  const model = { provider: "openrouter", model: "m", promptVersion: "p" };
  const base = (r: Routine, changes: Recommendation["changes"], provider = model): Pick<Recommendation, "model" | "changes"> => ({ model: provider, changes });

  it("lets rule-engine recommendations through (they own loads)", () => {
    const r = routine(ids.ohp);
    const changes: Recommendation["changes"] = [{ op: "set_set_target", routineId: r.id, rowId: "row1", setIndex: 0, target: { weightKg: 52.5 } }];
    expect(() => assertCoachRecommendationApplicable(base(r, changes, { provider: "rules", model: "double-progression", promptVersion: "1" }), data(r))).not.toThrow();
  });

  it("refuses any coach change that is not a swap", () => {
    const r = routine(ids.ohp);
    for (const c of [
      { op: "set_set_target", routineId: r.id, rowId: "row1", setIndex: 0, target: { weightKg: 60 } },
      { op: "add_set", routineId: r.id, rowId: "row1", set: { type: "normal", target: {} } },
      { op: "remove_exercise", routineId: r.id, rowId: "row1" },
      { op: "set_rest", routineId: r.id, rowId: "row1", restSeconds: 30 },
    ] as Recommendation["changes"]) {
      expect(() => assertCoachRecommendationApplicable(base(r, [c]), data(r))).toThrow(/only propose exercise swaps/);
    }
  });

  it("refuses an incompatible coach swap and accepts a compatible one", () => {
    const r = routine(ids.fly);
    expect(() => assertCoachRecommendationApplicable(base(r, [{ op: "swap_exercise", routineId: r.id, rowId: "row1", newExerciseId: ids.lateral }]), data(r))).toThrow(/not compatible/);
    expect(() => assertCoachRecommendationApplicable(base(r, [{ op: "swap_exercise", routineId: r.id, rowId: "row1", newExerciseId: ids.cableFly }]), data(r, ["barbell", "dumbbell", "machine"]))).not.toThrow();
  });
});
