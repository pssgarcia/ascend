import { describe, expect, it } from "vitest";
import {
  doubleProgressionStep,
  perSetProgressionSteps,
  loadIncrementKg,
  sessionProgressionHint,
  setCompleted,
  setPendingWeight,
  setPendingWeights,
  addSet,
  removeSet,
  startSessionFromRoutine,
  updateSetValues,
  type ExerciseSnapshot,
  type SetTarget,
} from "../src";
import { bench, buildHistoryIndex, dbPress, lift, makeCtx, pushup, workout } from "./helpers";

const DAY = 86_400_000;
const range = (weightKg?: number): SetTarget => ({ repRange: { min: 8, max: 10 }, weightKg });

function start(exercise: ExerciseSnapshot, targets: SetTarget[], history: ReturnType<typeof buildHistoryIndex>, warmup = false) {
  const { ctx } = makeCtx({ history });
  const sets = [...(warmup ? [{ type: "warmup" as const, target: { reps: 10, weightKg: 40 } }] : []), ...targets.map((target) => ({ type: "normal" as const, target }))];
  return startSessionFromRoutine({ routine: { id: "r", version: 1, nameAtTime: "R" }, exercises: [{ exercise, restSeconds: 90, sets }] }, ctx);
}

/** One past workout from a routine with a warmup (plannedIndex 0) before the given sets (plannedIndex 1, 2, ...). */
function pastWithWarmup(exercise: ExerciseSnapshot, sets: Array<[number, number]>, extra: Array<[number, number]> = []) {
  const ex = lift(exercise, [{ type: "warmup" as const, weightKg: 40, reps: 10 }, ...[...sets, ...extra].map(([weightKg, reps]) => ({ weightKg, reps }))]);
  const planned = 1 + sets.length;
  return buildHistoryIndex([workout({ id: "w0", endedAt: DAY, exercises: [{ ...ex, sets: ex.sets.map((x, j) => (j < planned ? { ...x, plannedIndex: j } : x)) }] })]);
}

/** Past workouts done from a routine: the first `planned` sets (all by default) carry their `plannedIndex`, the rest were added on the day. */
function past(exercise: ExerciseSnapshot, sessions: Array<Array<[number, number]>>, planned = Infinity) {
  return buildHistoryIndex(
    sessions.map((sets, k) => {
      const ex = lift(exercise, sets.map(([weightKg, reps]) => ({ weightKg, reps })));
      return workout({ id: `w${k}`, endedAt: (k + 1) * DAY, exercises: [{ ...ex, sets: ex.sets.map((x, j) => (j < planned ? { ...x, plannedIndex: j } : x)) }] });
    }),
  );
}

describe("doubleProgressionStep", () => {
  const base = { topReps: 10, workingSets: 3, prescribedWeightKg: 60, incrementKg: 2.5 };

  it("adds one increment when every set hit the top in the last session", () => {
    expect(doubleProgressionStep({ ...base, last: { repsPerSet: [10, 10, 10], minWeightKg: 60 } })).toEqual({ fromKg: 60, toKg: 62.5 });
  });

  it("needs a session with every set at the top and the prescribed load", () => {
    expect(doubleProgressionStep({ ...base, last: undefined })).toBeUndefined();
    expect(doubleProgressionStep({ ...base, last: { repsPerSet: [10, 10, 9], minWeightKg: 60 } })).toBeUndefined();
    expect(doubleProgressionStep({ ...base, last: { repsPerSet: [10, 10], minWeightKg: 60 } })).toBeUndefined();
    expect(doubleProgressionStep({ ...base, last: { repsPerSet: [10, 10, 10], minWeightKg: 57.5 } })).toBeUndefined();
  });

  it("adds the increment to the load lifted, off the increment grid too", () => {
    expect(doubleProgressionStep({ ...base, prescribedWeightKg: 12, incrementKg: 1.25, last: { repsPerSet: [10, 10, 10], minWeightKg: 12 } })?.toKg).toBe(13.25);
    expect(doubleProgressionStep({ ...base, prescribedWeightKg: 12, last: { repsPerSet: [10, 10, 10], minWeightKg: 12 } })?.toKg).toBe(14.5);
  });
});

describe("perSetProgressionSteps", () => {
  const planned = [{ plannedIndex: 0, topReps: 10, weightKg: 60 }, { plannedIndex: 1, topReps: 8, weightKg: 62.5 }];

  it("steps each set up from its own load and needs every planned set at the top of its own range", () => {
    const last = { repsPerSet: [], sets: [{ plannedIndex: 0, reps: 10, weightKg: 60 }, { plannedIndex: 1, reps: 9, weightKg: 62.5 }] };
    expect(perSetProgressionSteps({ planned, incrementKg: 2.5, last })).toEqual([
      { plannedIndex: 0, fromKg: 60, toKg: 62.5 },
      { plannedIndex: 1, fromKg: 62.5, toKg: 65 },
    ]);
    expect(perSetProgressionSteps({ planned, incrementKg: 2.5, last: { repsPerSet: [], sets: [last.sets[0]!, { ...last.sets[1]!, reps: 7 }] } })).toBeUndefined();
    expect(perSetProgressionSteps({ planned, incrementKg: 2.5, last: { repsPerSet: [], sets: [last.sets[0]!] } })).toBeUndefined();
    expect(perSetProgressionSteps({ planned, incrementKg: 0, last })).toBeUndefined();
  });

  it("falls back to position when the last workout did not record the planned set", () => {
    const last = { repsPerSet: [], sets: [{ reps: 10, weightKg: 60 }, { reps: 8, weightKg: 62.5 }] };
    expect(perSetProgressionSteps({ planned, incrementKg: 2.5, last })?.map((p) => p.toKg)).toEqual([62.5, 65]);
  });
});

describe("loadIncrementKg", () => {
  it("uses smaller steps on cable exercises than on other machines", () => {
    expect(loadIncrementKg({ exerciseId: "lib:cable-curl", name: "Bicep Curl (Cable)", equipment: "machine" })).toBe(1.25);
    // Built-in without "cable" in the id or name: the Portuguese name says "polia".
    expect(loadIncrementKg({ exerciseId: "lib:lat-pulldown", name: "Lat Pulldown", equipment: "machine" })).toBe(1.25);
    expect(loadIncrementKg({ exerciseId: "custom:1", name: "Tríceps corda polia", equipment: "machine" })).toBe(1.25);
    expect(loadIncrementKg({ exerciseId: "lib:leg-press", name: "Leg Press", equipment: "machine" })).toBe(2.5);
    expect(loadIncrementKg({ exerciseId: "lib:barbell-bench-press", name: "Bench Press (Barbell)", equipment: "barbell" })).toBe(2.5);
  });
});

describe("sessionProgressionHint", () => {
  it("suggests the next load after one workout at the top (earlier workouts do not matter)", () => {
    const history = past(bench, [[[60, 8], [60, 7], [60, 6]], [[60, 10], [60, 11], [60, 10]]]);
    const s = start(bench, [range(60), range(60), range(60)], history);
    expect(sessionProgressionHint(s, 0, history)).toMatchObject({ fromKg: 60, toKg: 62.5, topReps: 10, sets: 3, uniform: true });
  });

  it("uses the equipment increment (dumbbells go up 2 kg)", () => {
    const history = past(dbPress, [[[20, 10], [20, 10]], [[20, 10], [20, 10]]]);
    expect(sessionProgressionHint(start(dbPress, [range(20), range(20)], history), 0, history)?.toKg).toBe(22);
  });

  it("is silent when the top was not reached, without a rep range, or for bodyweight work", () => {
    const short = past(bench, [[[60, 10], [60, 10]], [[60, 10], [60, 9]]]);
    expect(sessionProgressionHint(start(bench, [range(60), range(60)], short), 0, short)).toBeUndefined();

    const hit = past(bench, [[[60, 10], [60, 10]], [[60, 10], [60, 10]]]);
    expect(sessionProgressionHint(start(bench, [{ reps: 10, weightKg: 60 }, { reps: 10, weightKg: 60 }], hit), 0, hit)).toBeUndefined();

    const bw = buildHistoryIndex([1, 2].map((k) => workout({ id: `w${k}`, endedAt: k * DAY, exercises: [lift(pushup, [{ reps: 10 }])] })));
    expect(sessionProgressionHint(start(pushup, [range()], bw), 0, bw)).toBeUndefined();
  });

  it("disappears once the pending sets already use the new load, and accepting fills only pending normal sets", () => {
    const history = past(bench, [[[60, 10], [60, 10]], [[60, 10], [60, 10]]]);
    const { ctx } = makeCtx({ history });
    let s = start(bench, [range(60), range(60)], history);
    s = updateSetValues(s, 0, 0, { reps: 10 });
    s = setCompleted(s, 0, 0, true, ctx).session;
    expect(sessionProgressionHint(s, 0, history)?.toKg).toBe(62.5);

    s = setPendingWeight(s, 0, 62.5);
    expect(s.exercises[0]!.sets.map((x) => x.values.weightKg)).toEqual([60, 62.5]);
    expect(sessionProgressionHint(s, 0, history)).toBeUndefined();
  });

  // ASC-08: the rule is per planned set, not over aggregates.
  it("fires when each set has its own rep range (10-12, 8-10, 6-8) and every set hit its own top", () => {
    const history = past(bench, [[[60, 12], [60, 10], [60, 8]]]);
    const targets: SetTarget[] = [{ repRange: { min: 8, max: 12 }, weightKg: 60 }, { repRange: { min: 6, max: 10 }, weightKg: 60 }, { repRange: { min: 4, max: 8 }, weightKg: 60 }];
    const hint = sessionProgressionHint(start(bench, targets, history), 0, history);
    expect(hint?.perSet.map((p) => p.toKg)).toEqual([62.5, 62.5, 62.5]);
    expect(hint).toMatchObject({ fromKg: 60, toKg: 62.5, topReps: 12, sets: 3, uniform: false });

    const short = past(bench, [[[60, 12], [60, 9], [60, 8]]]);
    expect(sessionProgressionHint(start(bench, targets, short), 0, short)).toBeUndefined();
  });

  it("fires for a pyramid (60, 62.5, 65 × 10 of 8-10) and raises each set by one step", () => {
    const history = past(bench, [[[60, 10], [62.5, 10], [65, 10]]]);
    const s = start(bench, [range(60), range(62.5), range(65)], history);
    const hint = sessionProgressionHint(s, 0, history);
    expect(hint?.perSet.map((p) => [p.fromKg, p.toKg])).toEqual([[60, 62.5], [62.5, 65], [65, 67.5]]);
    expect(hint).toMatchObject({ fromKg: 60, toKg: 62.5, uniform: false });

    const applied = setPendingWeights(s, 0, hint!.perSet);
    expect(applied.exercises[0]!.sets.map((x) => x.values.weightKg)).toEqual([62.5, 65, 67.5]);
    expect(sessionProgressionHint(applied, 0, history)).toBeUndefined();
  });

  it("ignores a set added on the day (a 40 × 15 back-off after 3 planned 60 × 10)", () => {
    const history = past(bench, [[[60, 10], [60, 10], [60, 10], [40, 15]]], 3);
    const s = start(bench, [range(60), range(60), range(60)], history);
    expect(sessionProgressionHint(s, 0, history)).toMatchObject({ fromKg: 60, toKg: 62.5, topReps: 10, sets: 3, uniform: true });
  });

  it("does not raise the loads of sets added during the workout when accepting", () => {
    const history = past(bench, [[[60, 10], [60, 10]]]);
    const s = start(bench, [range(60), range(60)], history);
    const withExtra = { ...s, exercises: [{ ...s.exercises[0]!, sets: [...s.exercises[0]!.sets, { ...s.exercises[0]!.sets[1]!, id: "extra", plannedIndex: undefined, target: undefined, values: { weightKg: 40 } }] }] };
    const hint = sessionProgressionHint(withExtra, 0, history)!;
    const applied = setPendingWeights(withExtra, 0, hint.perSet);
    expect(applied.exercises[0]!.sets.map((x) => x.values.weightKg)).toEqual([62.5, 62.5, 40]);
  });

  it("does not raise a set added during the workout after a planned set was removed", () => {
    const history = pastWithWarmup(bench, [[60, 10], [60, 10], [60, 10]]);
    const { ctx } = makeCtx({ history });
    let s = removeSet(start(bench, [range(60), range(60), range(60)], history, true), 0, 0);
    s = addSet(s, 0, ctx);
    s = updateSetValues(s, 0, 3, { weightKg: 40 });
    const hint = sessionProgressionHint(s, 0, history)!;
    expect(hint.perSet.map((p) => p.plannedIndex)).toEqual([1, 2, 3]);
    const applied = setPendingWeights(s, 0, hint.perSet);
    expect(applied.exercises[0]!.sets.map((x) => x.values.weightKg)).toEqual([62.5, 62.5, 62.5, 40]);
  });

  it("fires both ways when two routines plan the lift with and without a warmup", () => {
    const afterA = past(bench, [[[60, 10], [62.5, 10], [65, 10]]]);
    const inB = sessionProgressionHint(start(bench, [range(60), range(62.5), range(65)], afterA, true), 0, afterA);
    expect(inB?.perSet.map((p) => [p.plannedIndex, p.toKg])).toEqual([[1, 62.5], [2, 65], [3, 67.5]]);

    const afterB = pastWithWarmup(bench, [[60, 10], [62.5, 10], [65, 10]], [[40, 15]]);
    const inA = sessionProgressionHint(start(bench, [range(60), range(62.5), range(65)], afterB), 0, afterB);
    expect(inA?.perSet.map((p) => [p.plannedIndex, p.toKg])).toEqual([[0, 62.5], [1, 65], [2, 67.5]]);

    const shortB = pastWithWarmup(bench, [[60, 10], [62.5, 9], [65, 10]]);
    expect(sessionProgressionHint(start(bench, [range(60), range(62.5), range(65)], shortB), 0, shortB)).toBeUndefined();
  });

  it("still fires after one session when the routine gained a warmup set at index 0", () => {
    const history = past(bench, [[[60, 10], [60, 10], [60, 10]]]);
    const hint = sessionProgressionHint(start(bench, [range(60), range(60), range(60)], history, true), 0, history);
    expect(hint).toMatchObject({ fromKg: 60, toKg: 62.5, sets: 3, uniform: true });
  });
});
