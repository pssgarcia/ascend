import { describe, expect, it } from "vitest";
import {
  doubleProgressionStep,
  loadIncrementKg,
  sessionProgressionHint,
  setCompleted,
  setPendingWeight,
  startSessionFromRoutine,
  updateSetValues,
  type ExerciseSnapshot,
  type SetTarget,
} from "../src";
import { bench, buildHistoryIndex, dbPress, lift, makeCtx, pushup, workout } from "./helpers";

const DAY = 86_400_000;
const range = (weightKg?: number): SetTarget => ({ repRange: { min: 8, max: 10 }, weightKg });

function start(exercise: ExerciseSnapshot, targets: SetTarget[], history: ReturnType<typeof buildHistoryIndex>) {
  const { ctx } = makeCtx({ history });
  return startSessionFromRoutine(
    { routine: { id: "r", version: 1, nameAtTime: "R" }, exercises: [{ exercise, restSeconds: 90, sets: targets.map((target) => ({ type: "normal" as const, target })) }] },
    ctx,
  );
}

function past(exercise: ExerciseSnapshot, sessions: Array<Array<[number, number]>>) {
  return buildHistoryIndex(
    sessions.map((sets, k) => workout({ id: `w${k}`, endedAt: (k + 1) * DAY, exercises: [lift(exercise, sets.map(([weightKg, reps]) => ({ weightKg, reps })))] })),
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
    expect(sessionProgressionHint(s, 0, history)).toEqual({ fromKg: 60, toKg: 62.5, topReps: 10, sets: 3 });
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
});
