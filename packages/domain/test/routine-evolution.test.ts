import { describe, expect, it } from "vitest";
import { routineEvolution, type CompletedWorkout, type ExerciseSnapshot } from "../src";
import { bench, pushup, squat } from "./helpers";

const DAY = 86_400_000;
const w = (day: number, sets: Array<[ExerciseSnapshot, number, number]>, routine = "r1"): CompletedWorkout => ({
  id: `${routine}-${day}`, title: "A", notes: "", startedAt: day * DAY - 1, endedAt: day * DAY, durationSeconds: 1, createdAt: 0, schemaVersion: 1,
  routineRef: { id: routine, version: 1, nameAtTime: "A" },
  exercises: sets.map(([exercise, weightKg, reps]) => ({ exercise, restSeconds: 0, notes: "", sets: [{ type: "normal", weightKg, reps }] })),
});

describe("routineEvolution", () => {
  it("averages how much each exercise's best estimated 1RM grew, and names the one that grew most", () => {
    const all = [w(100, [[bench, 60, 1], [squat, 100, 1]]), w(107, [[bench, 63, 1], [squat, 100, 1]]), w(114, [[bench, 66, 1], [squat, 100, 1]])];
    const e = routineEvolution(all, all[2]!)!;
    expect(e.points.map((p) => Math.round(p.value * 1000) / 1000)).toEqual([0, 0.025, 0.05]);
    expect(e).toMatchObject({ weeks: 2, top: { exerciseId: "bench" } });
    expect(e.top!.gain).toBeCloseTo(0.1);
  });
  it("does not fall when the reps drop after a load step", () => {
    const all = [w(100, [[bench, 60, 10]]), w(107, [[bench, 60, 12]]), w(114, [[bench, 62.5, 8]])];
    const [, before, now] = routineEvolution(all, all[2]!)!.points;
    expect(now!.value).toBe(before!.value);
  });
  it("is not raised by a lighter load, whatever the reps (D142)", () => {
    const lighter = [w(100, [[bench, 210, 6]]), w(107, [[bench, 210, 6]]), w(114, [[bench, 200, 10]])];
    const e = routineEvolution(lighter, lighter[2]!)!;
    expect(e.gain).toBe(0);
    expect(e.top).toBeUndefined();
  });
  it("is not raised by a lighter set done after the heaviest one of the same workout", () => {
    const all = [100, 107, 114].map((d) => w(d, [[bench, 100, 5]]));
    all[2]!.exercises[0]!.sets.push({ type: "normal", weightKg: 90, reps: 12 });
    expect(routineEvolution(all, all[2]!)!.gain).toBe(0);
  });
  it("goes up again with more reps once the load is back at its heaviest", () => {
    const all = [w(100, [[bench, 100, 6]]), w(107, [[bench, 90, 12]]), w(114, [[bench, 100, 8]])];
    const [, light, back] = routineEvolution(all, all[2]!)!.points;
    expect(light!.value).toBe(0);
    expect(back!.value).toBeGreaterThan(0);
  });
  it("says nothing before 3 workouts, across routines, after 12 weeks or without loaded exercises", () => {
    const two = [w(100, [[bench, 60, 10]]), w(107, [[bench, 60, 12]])];
    const now = w(114, [[bench, 60, 12]]);
    expect(routineEvolution(two, two[1]!)).toBeUndefined();
    expect(routineEvolution([w(100, [[bench, 60, 10]], "r2"), two[1]!, now], now)).toBeUndefined();
    expect(routineEvolution([w(10, [[bench, 60, 10]]), two[1]!, now], now)).toBeUndefined();
    const body = [100, 107, 114].map((d) => w(d, [[pushup, 0, 10]]));
    expect(routineEvolution(body, body[2]!)).toBeUndefined();
  });
  it("has no top exercise when nothing grew", () => {
    const flat = [100, 107, 114].map((d) => w(d, [[bench, 60, 10]]));
    const e = routineEvolution(flat, flat[2]!)!;
    expect(e.gain).toBe(0);
    expect(e.top).toBeUndefined();
  });
});
