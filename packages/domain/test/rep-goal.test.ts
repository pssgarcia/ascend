import { describe, expect, it } from "vitest";
import { nextRepGoal, placeholderFor, repGoalFor, setCompleted, setPendingWeight, setProgressFor, startSessionFromRoutine, updateSetValues, type HistoryIndex } from "../src";
import { bench, buildHistoryIndex, lift, makeCtx, workout } from "./helpers";

const range = { min: 6, max: 10 };

describe("nextRepGoal (D50)", () => {
  it("is one rep more than last time, inside the range", () => {
    expect(nextRepGoal({ range, previous: { reps: 7, weightKg: 18 }, weightKg: 18, loaded: true })).toBe(8);
    expect(nextRepGoal({ range, previous: { reps: 9, weightKg: 18 }, weightKg: 18, loaded: true })).toBe(10);
    expect(nextRepGoal({ range, previous: { reps: 10, weightKg: 18 }, weightKg: 18, loaded: true })).toBe(10);
    expect(nextRepGoal({ range, previous: { reps: 4, weightKg: 18 }, weightKg: 18, loaded: true })).toBe(6);
  });

  it("starts again at the bottom after a load increase, and needs a previous rep count", () => {
    expect(nextRepGoal({ range, previous: { reps: 10, weightKg: 18 }, weightKg: 20, loaded: true })).toBe(6);
    expect(nextRepGoal({ range, previous: { reps: 7 }, loaded: false })).toBe(8);
    expect(nextRepGoal({ range, previous: undefined, weightKg: 18, loaded: true })).toBeUndefined();
  });
});

function setup(lastReps: number[], weightKg = 18) {
  const history: HistoryIndex = buildHistoryIndex([workout({ id: "w", endedAt: 5, exercises: [lift(bench, lastReps.map((reps) => ({ weightKg, reps })))] })]);
  const { ctx } = makeCtx({ history });
  const s = startSessionFromRoutine(
    {
      routine: { id: "r", version: 1, nameAtTime: "R" },
      exercises: [{ exercise: bench, restSeconds: 90, sets: lastReps.map(() => ({ type: "normal" as const, target: { repRange: range, weightKg } })) }],
    },
    ctx,
  );
  return { s, history, ctx };
}

describe("rep goals in the active workout", () => {
  it("the reps placeholder is the goal, per set", () => {
    const { s, history } = setup([7, 9, 10]);
    expect([0, 1, 2].map((j) => placeholderFor(s, 0, j, history))).toEqual([
      { weightKg: 18, reps: 8 },
      { weightKg: 18, reps: 10 },
      { weightKg: 18, reps: 10 },
    ]);
    expect(repGoalFor(s, 0, 0, history)).toEqual({ reps: 8, previousReps: 7 });
  });

  it("after taking a heavier load the goal is the bottom of the range", () => {
    const { s, history } = setup([10, 10]);
    const heavier = setPendingWeight(s, 0, 20.5);
    expect(placeholderFor(heavier, 0, 0, history).reps).toBe(6);
  });

  it("a completed set reports how it beat the same set last time", () => {
    const { s, history, ctx } = setup([7, 7, 7, 7]);
    let d = s;
    const log = (j: number, weightKg: number, reps: number) => {
      d = updateSetValues(d, 0, j, { weightKg, reps });
      d = setCompleted(d, 0, j, true, ctx).session;
    };
    log(0, 18, 8);
    log(1, 20, 6);
    log(2, 18, 7);
    log(3, 17, 9);
    expect([0, 1, 2, 3].map((j) => setProgressFor(d, 0, j, history))).toEqual([{ reps: 1 }, { weightKg: 2 }, undefined, undefined]);
  });
});
