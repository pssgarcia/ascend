import { describe, expect, it } from "vitest";
import { compareWithPrevious, previousOfRoutine, type CompletedSet, type CompletedWorkout, type ExerciseSnapshot } from "../src";
import { bench, plank, pushup, squat } from "./helpers";

const DAY = 86_400_000;
const set = (weightKg: number | undefined, reps: number, type: CompletedSet["type"] = "normal"): CompletedSet => ({ type, weightKg, reps });
const w = (id: string, day: number, exercises: Array<[ExerciseSnapshot, CompletedSet[]]>, routine: string | null = "r1"): CompletedWorkout => ({
  id,
  title: id,
  notes: "",
  startedAt: day * DAY - 3_600_000,
  endedAt: day * DAY,
  durationSeconds: 3600,
  routineRef: routine === null ? undefined : { id: routine, version: 1, nameAtTime: "A" },
  exercises: exercises.map(([exercise, sets]) => ({ exercise, sets, restSeconds: 90, notes: "" })),
  createdAt: day * DAY,
  schemaVersion: 1,
});
const one = (exercise: ExerciseSnapshot, before: CompletedSet[], now: CompletedSet[]) => compareWithPrevious(w("b", 2, [[exercise, now]]), w("a", 1, [[exercise, before]]))[0];

describe("previousOfRoutine", () => {
  it("takes the latest earlier workout of the same routine, skipping deleted ones", () => {
    const now = w("now", 10, []);
    const all = [w("old", 1, []), w("last", 5, []), { ...w("gone", 7, []), deleted: true }, w("other", 8, [], "r2"), now, w("later", 12, [])];
    expect(previousOfRoutine(all, now)?.id).toBe("last");
    expect(previousOfRoutine(all, w("free", 10, [], null))).toBeUndefined();
    expect(previousOfRoutine([now], now)).toBeUndefined();
  });
});

describe("compareWithPrevious", () => {
  it("more load is progress even with fewer reps", () => {
    expect(one(bench, [set(60, 10), set(60, 10)], [set(62.5, 7), set(62.5, 6)])).toEqual({ outcome: "more_load", weightKg: 2.5 });
  });
  it("one more rep at the same load is progress (D50)", () => {
    expect(one(bench, [set(60, 8), set(60, 8)], [set(60, 9), set(60, 8)])).toEqual({ outcome: "more_reps", reps: 1 });
  });
  it("tells the same from below, by load, reps and sets", () => {
    expect(one(bench, [set(60, 8)], [set(60, 8)])).toEqual({ outcome: "same" });
    expect(one(bench, [set(60, 8)], [set(60, 8), set(60, 8)])).toEqual({ outcome: "same" });
    expect(one(bench, [set(60, 8)], [set(60, 6)])).toEqual({ outcome: "below", reps: -2 });
    expect(one(bench, [set(60, 8)], [set(55, 12)])).toEqual({ outcome: "below", weightKg: -5 });
    expect(one(bench, [set(60, 8), set(60, 8)], [set(60, 8)])).toEqual({ outcome: "below", sets: -1 });
  });
  it("ignores warm-ups and pairs normal with failure sets", () => {
    expect(one(bench, [set(20, 15, "warmup"), set(60, 8)], [set(60, 9, "failure")])).toEqual({ outcome: "more_reps", reps: 1 });
    expect(one(bench, [set(60, 8), set(40, 12, "dropset")], [set(60, 8), set(45, 12, "dropset")])).toEqual({ outcome: "same" });
  });
  it("less help on an assisted exercise is progress", () => {
    const assisted: ExerciseSnapshot = { ...pushup, exerciseId: "assisted", kind: "bodyweight_assisted_reps" };
    expect(one(assisted, [set(20, 8)], [set(15, 8)])).toEqual({ outcome: "more_load", weightKg: -5 });
    expect(one(assisted, [set(20, 8)], [set(25, 8)])).toEqual({ outcome: "below", weightKg: 5 });
  });
  it("compares bodyweight reps and time, but not runs", () => {
    expect(one(pushup, [set(undefined, 10)], [set(undefined, 12)])).toEqual({ outcome: "more_reps", reps: 2 });
    expect(one(plank, [{ type: "normal", durationSeconds: 40 }], [{ type: "normal", durationSeconds: 55 }])).toEqual({ outcome: "more_reps", seconds: 15 });
    const run: ExerciseSnapshot = { ...plank, exerciseId: "run", kind: "distance_duration" };
    expect(one(run, [{ type: "normal", distanceMeters: 5000, durationSeconds: 1500 }], [{ type: "normal", distanceMeters: 5000, durationSeconds: 1400 }])).toBeUndefined();
  });
  it("matches repeated exercises by occurrence and leaves new ones without a comparison", () => {
    const before = w("a", 1, [[bench, [set(60, 8)]], [bench, [set(40, 12)]]]);
    const now = w("b", 2, [[bench, [set(60, 9)]], [squat, [set(80, 5)]], [bench, [set(40, 12)]]]);
    expect(compareWithPrevious(now, before)).toEqual([{ outcome: "more_reps", reps: 1 }, undefined, { outcome: "same" }]);
    expect(compareWithPrevious(now, undefined)).toEqual([undefined, undefined, undefined]);
  });
});
