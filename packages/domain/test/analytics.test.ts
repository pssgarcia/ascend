import { describe, expect, it } from "vitest";
import {
  addExercise,
  computeRecords,
  detectLivePRs,
  estimateOneRepMax,
  exerciseProgress,
  exerciseVolume,
  muscleDistribution,
  setCompleted,
  startEmptySession,
  supportedPRTypes,
  updateSetValues,
  addSet,
  weeklyStreak,
  workoutVolume,
  workoutsPerWeek,
  formatClock,
  parseClock,
  kgToLb,
  lbToKg,
  type ActiveSession,
} from "../src";
import { bench, dbPress, lift, makeCtx, pushup, workout, squat, plank } from "./helpers";

const DAY = 86_400_000;
// 2024-01-01 was a Monday.
const MONDAY = Date.UTC(2024, 0, 1, 12);

describe("A1 one rep max table", () => {
  it("matches the observed table and edge rules", () => {
    expect(estimateOneRepMax(100, 1)).toBe(100);
    expect(estimateOneRepMax(75, 10)).toBeCloseTo(100);
    expect(estimateOneRepMax(60, 20)).toBeCloseTo(100);
    expect(estimateOneRepMax(50, 30)).toBeCloseTo(100);
    expect(estimateOneRepMax(50, 45)).toBeCloseTo(100); // reps above 30 use 0.50
    expect(estimateOneRepMax(80, 0)).toBe(0);
    expect(estimateOneRepMax(80, Number.NaN)).toBe(0);
  });
  it("is swappable", () => {
    expect(estimateOneRepMax(100, 5, { estimate: (w) => w * 2 })).toBe(200);
  });
});

describe("A2 volume", () => {
  const w = workout({
    id: "w",
    endedAt: 1,
    exercises: [
      lift(bench, [{ type: "warmup", weightKg: 40, reps: 10 }, { weightKg: 80, reps: 8 }, { type: "dropset", weightKg: 60, reps: 8 }, { type: "failure", weightKg: 60, reps: 5 }]),
      lift(dbPress, [{ weightKg: 30, reps: 10 }]),
      lift(pushup, [{ reps: 10 }]),
    ],
  });
  it("counts dropset/failure, excludes warmups by default", () => {
    expect(exerciseVolume(w.exercises[0]!)).toBe(80 * 8 + 60 * 8 + 60 * 5);
    expect(exerciseVolume(w.exercises[0]!, { includeWarmups: true })).toBe(80 * 8 + 60 * 8 + 60 * 5 + 400);
  });
  it("doubles dumbbell loads only when enabled and for dumbbell weight_reps", () => {
    expect(exerciseVolume(w.exercises[1]!)).toBe(300);
    expect(exerciseVolume(w.exercises[1]!, { doubleDumbbell: true })).toBe(600);
    expect(exerciseVolume(w.exercises[0]!, { doubleDumbbell: true })).toBe(80 * 8 + 60 * 8 + 60 * 5);
  });
  it("uses bodyweight for bodyweight kinds when known", () => {
    expect(exerciseVolume(w.exercises[2]!)).toBe(0);
    expect(exerciseVolume(w.exercises[2]!, { bodyweightKg: 80 })).toBe(800);
  });
  it("workout volume sums exercises", () => {
    expect(workoutVolume(w)).toBe(80 * 8 + 60 * 8 + 60 * 5 + 300);
  });
});

describe("A3 records", () => {
  it("support matrix", () => {
    expect(supportedPRTypes("weight_reps")).toEqual(["best_weight", "best_volume", "best_1rm"]);
    expect(supportedPRTypes("reps_only")).toEqual(["best_reps"]);
    expect(supportedPRTypes("duration")).toEqual(["best_duration"]);
    expect(supportedPRTypes("floors_duration")).toEqual(["best_duration", "most_floors"]);
  });
  const ws = [
    workout({ id: "a", endedAt: 100, exercises: [lift(bench, [{ weightKg: 80, reps: 8 }, { type: "warmup", weightKg: 120, reps: 1 }])] }),
    workout({ id: "b", endedAt: 200, exercises: [lift(bench, [{ weightKg: 85, reps: 5 }])] }),
    workout({ id: "c", endedAt: 300, deleted: true, exercises: [lift(bench, [{ weightKg: 200, reps: 1 }])] }),
  ];
  it("derives bests from history, skipping warmups and deleted workouts", () => {
    const r = computeRecords(ws, "bench");
    expect(r.best_weight).toMatchObject({ value: 85, workoutId: "b" });
    expect(r.best_volume).toMatchObject({ value: 640, workoutId: "a" });
    expect(r.best_1rm!.value).toBeCloseTo(Math.max(80 / 0.81, 85 / 0.89));
  });
  it("includes warmups when enabled", () => {
    expect(computeRecords(ws, "bench", { includeWarmups: true }).best_weight!.value).toBe(120);
  });
  it("returns nothing for other exercises", () => {
    expect(computeRecords(ws, "squat")).toEqual({});
  });
});

function live(session: ActiveSession) {
  return session;
}

describe("A4 live PR detection", () => {
  const history = [workout({ id: "h", endedAt: 1, exercises: [lift(bench, [{ weightKg: 100, reps: 5 }]), lift(plank, [])].slice(0, 1) })];
  const stored = computeRecords(history, "bench");

  function build() {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = addSet(s, 0, ctx);
    s = addSet(s, 0, ctx);
    return { s, ctx };
  }

  it("no badge without a stored record (first-ever lift)", () => {
    const { s, ctx } = build();
    let t = updateSetValues(s, 0, 0, { weightKg: 200, reps: 5 });
    t = setCompleted(t, 0, 0, true, ctx).session;
    expect(detectLivePRs(live(t), 0, 0, {})).toEqual([]);
  });

  it("flags a set that beats the stored best by more than the margin", () => {
    const { s, ctx } = build();
    let t = updateSetValues(s, 0, 0, { weightKg: 102.5, reps: 5 });
    t = setCompleted(t, 0, 0, true, ctx).session;
    const hits = detectLivePRs(t, 0, 0, stored);
    expect(hits.map((h) => h.type).sort()).toEqual(["best_weight"]);
    expect(hits.find((h) => h.type === "best_weight")).toMatchObject({ newValue: 102.5, oldValue: 100 });
  });

  it("equal or within 0.0075 is not a record; incomplete sets never are", () => {
    const { s, ctx } = build();
    let t = updateSetValues(s, 0, 0, { weightKg: 100.005, reps: 5 });
    t = setCompleted(t, 0, 0, true, ctx).session;
    expect(detectLivePRs(t, 0, 0, stored).find((h) => h.type === "best_weight")).toBeUndefined();
    const u = updateSetValues(s, 0, 1, { weightKg: 150, reps: 5 });
    expect(detectLivePRs(u, 0, 1, stored)).toEqual([]);
  });

  it("only the best set of the session is flagged; ties go to the earliest", () => {
    const { s, ctx } = build();
    let t = updateSetValues(s, 0, 0, { weightKg: 105, reps: 5 });
    t = updateSetValues(t, 0, 1, { weightKg: 110, reps: 5 });
    t = updateSetValues(t, 0, 2, { weightKg: 110, reps: 5 });
    for (const j of [0, 1, 2]) t = setCompleted(t, 0, j, true, ctx).session;
    expect(detectLivePRs(t, 0, 0, stored).find((h) => h.type === "best_weight")).toBeUndefined();
    expect(detectLivePRs(t, 0, 1, stored).find((h) => h.type === "best_weight")).toBeDefined();
    expect(detectLivePRs(t, 0, 2, stored).find((h) => h.type === "best_weight")).toBeUndefined();
  });

  it("warmups never badge unless enabled", () => {
    const { s, ctx } = build();
    let t = updateSetValues(s, 0, 0, { weightKg: 150, reps: 1 });
    t = { ...t, exercises: [{ ...t.exercises[0]!, sets: t.exercises[0]!.sets.map((x, i) => (i === 0 ? { ...x, type: "warmup" as const } : x)) }] };
    t = setCompleted(t, 0, 0, true, ctx).session;
    expect(detectLivePRs(t, 0, 0, stored)).toEqual([]);
    expect(detectLivePRs(t, 0, 0, stored, { includeWarmups: true }).length).toBeGreaterThan(0);
  });
});

describe("A5 streak and weekly counts", () => {
  const at = (days: number) => workout({ id: `w${days}`, endedAt: MONDAY + days * DAY, exercises: [] });
  it("counts consecutive previous weeks plus the current one", () => {
    const now = MONDAY + 15 * DAY; // Tuesday of week index 2
    expect(weeklyStreak([at(0), at(8), at(15)], now)).toBe(3);
  });
  it("a gap ends the run; an empty current week still counts earlier weeks", () => {
    // weeks: 0 (day 0), 1 (day 8), 2 (day 15); now is in week 3 which is empty
    expect(weeklyStreak([at(0), at(8), at(15)], MONDAY + 22 * DAY)).toBe(3);
    // week 1 is missing, so the run stops after week 2
    expect(weeklyStreak([at(0), at(15)], MONDAY + 22 * DAY)).toBe(1);
    expect(weeklyStreak([at(0), at(15)], MONDAY + 15 * DAY)).toBe(1);
  });
  it("honors the week start", () => {
    // Sunday Jan 7 belongs to the Monday-week of Jan 1 but to the next week if weeks start on Sunday.
    const sun = workout({ id: "s", endedAt: MONDAY + 6 * DAY, exercises: [] });
    const mon = workout({ id: "m", endedAt: MONDAY, exercises: [] });
    // Monday-start: both workouts are in the same week.
    expect(weeklyStreak([sun, mon], MONDAY + 6 * DAY, 1)).toBe(1);
    // Sunday-start: Sunday begins a new week, so Monday falls in the previous consecutive week.
    expect(weeklyStreak([sun, mon], MONDAY + 6 * DAY, 0)).toBe(2);
    expect(workoutsPerWeek([sun, mon], MONDAY + 6 * DAY, 2, 1)).toEqual([0, 2]);
    expect(workoutsPerWeek([sun, mon], MONDAY + 6 * DAY, 2, 0)).toEqual([1, 1]);
  });
  it("deleted workouts do not count", () => {
    expect(weeklyStreak([{ ...at(0), deleted: true }], MONDAY)).toBe(0);
  });
});

describe("A6 muscle distribution", () => {
  it("primary 1, secondary 0.5, full_body spreads evenly, warmups excluded", () => {
    const fullBody = { ...bench, exerciseId: "fb", primaryMuscle: "full_body" as const, secondaryMuscles: [] };
    const w = workout({
      id: "w",
      endedAt: 1,
      exercises: [lift(bench, [{ weightKg: 1, reps: 1 }, { weightKg: 1, reps: 1 }, { type: "warmup", weightKg: 1, reps: 1 }]), lift(fullBody, [{ reps: 1 }, { reps: 1 }, { reps: 1 }])],
    });
    const d = muscleDistribution([w]);
    // bench: 2 working sets (warmup excluded); full body: 3 sets spread 1/6 per group = 0.5 each
    expect(d.chest).toBe(2 + 0.5);
    expect(d.arms).toBe(1 + 0.5); // triceps secondary 2 sets * 0.5
    expect(d.shoulders).toBe(1 + 0.5);
    expect(d.legs).toBe(0.5);
    expect(d.core).toBe(0.5);
    expect(d.back).toBe(0.5);
  });
});

describe("A7 exercise progress", () => {
  const ws = [
    workout({ id: "a", endedAt: 100, exercises: [lift(bench, [{ weightKg: 80, reps: 5 }, { weightKg: 70, reps: 10 }])] }),
    workout({ id: "b", endedAt: 200, exercises: [lift(squat, [{ weightKg: 100, reps: 5 }])] }),
    workout({ id: "c", endedAt: 300, exercises: [lift(bench, [{ weightKg: 82.5, reps: 5 }])] }),
  ];
  it("one point per workout containing the exercise, oldest first", () => {
    const pts = exerciseProgress(ws, "bench", "weight");
    expect(pts.map((p) => [p.workoutId, p.value])).toEqual([["a", 80], ["c", 82.5]]);
    expect(exerciseProgress(ws, "bench", "volume")[0]!.value).toBe(80 * 5 + 700);
    expect(exerciseProgress(ws, "bench", "one_rm")[0]!.value).toBeCloseTo(Math.max(80 / 0.89, 70 / 0.75));
    expect(exerciseProgress(ws, "bench", "weight", { since: 250 })).toHaveLength(1);
  });
});

describe("units", () => {
  it("round-trips kg and lb and formats clocks", () => {
    expect(lbToKg(kgToLb(80))).toBeCloseTo(80);
    expect(formatClock(75)).toBe("1:15");
    expect(formatClock(3725)).toBe("1:02:05");
    expect(parseClock("1:15")).toBe(75);
    expect(parseClock("1:02:05")).toBe(3725);
    expect(parseClock("1:75")).toBeUndefined();
    expect(parseClock("abc")).toBeUndefined();
  });
});

import { workoutRecordCounts } from "../src";

describe("workoutRecordCounts", () => {
  it("counts new bests per exercise and type; the first logging never counts", () => {
    const ws = [
      workout({ id: "a", endedAt: 100, exercises: [lift(bench, [{ weightKg: 80, reps: 5 }])] }),
      workout({ id: "b", endedAt: 200, exercises: [lift(bench, [{ weightKg: 80, reps: 5 }])] }), // equal: no record
      workout({ id: "c", endedAt: 300, exercises: [lift(bench, [{ weightKg: 85, reps: 5 }]), lift(squat, [{ weightKg: 100, reps: 5 }])] }), // bench: weight
      workout({ id: "d", endedAt: 400, deleted: true, exercises: [lift(bench, [{ weightKg: 200, reps: 5 }])] }),
    ];
    const counts = workoutRecordCounts(ws);
    expect(counts.get("a")).toBe(0);
    expect(counts.get("b")).toBe(0);
    expect(counts.get("c")).toBe(1);
    expect(counts.has("d")).toBe(false);
  });
});

import { workoutSetRecords } from "../src";

describe("workoutSetRecords", () => {
  it("marks the set that beat earlier workouts, using the same rule as the counts", () => {
    const ws = [
      workout({ id: "a", endedAt: 100, exercises: [lift(bench, [{ weightKg: 80, reps: 5 }])] }),
      workout({ id: "c", endedAt: 300, exercises: [lift(bench, [{ weightKg: 60, reps: 10 }, { weightKg: 85, reps: 5 }]), lift(squat, [{ weightKg: 100, reps: 5 }])] }),
    ];
    const marks = workoutSetRecords(ws, "c");
    expect(marks.has("0:0")).toBe(false); // more volume (600 beats 400) is not a record
    expect(marks.get("0:1")).toEqual(["best_weight"]);
    expect(marks.has("1:0")).toBe(false); // first time squat is logged
    expect(workoutSetRecords(ws, "a").size).toBe(0);
    const total = [...marks.values()].reduce((n, v) => n + v.length, 0);
    expect(total).toBe(workoutRecordCounts(ws).get("c"));
  });
});

describe("celebrated records", () => {
  const before = (exercise: typeof bench, set: { weightKg?: number; reps: number }) => workout({ id: "a", endedAt: 100, exercises: [lift(exercise, [set])] });
  const after = (exercise: typeof bench, set: { weightKg?: number; reps: number }) => workout({ id: "b", endedAt: 200, exercises: [lift(exercise, [set])] });

  it("one more rep at the same load is not a record, though the estimated 1RM for the charts goes up", () => {
    const ws = [before(bench, { weightKg: 20, reps: 8 }), after(bench, { weightKg: 20, reps: 9 })];
    expect(workoutSetRecords(ws, "b").size).toBe(0);
    expect(workoutRecordCounts(ws).get("b")).toBe(0);
    expect(computeRecords(ws, "bench").best_1rm).toMatchObject({ workoutId: "b" });
  });

  it("more reps without added weight is a record on a bodyweight exercise; reps with weight are not compared", () => {
    const pullup = { ...bench, exerciseId: "pullup", kind: "bodyweight_reps" as const };
    expect(workoutSetRecords([before(pullup, { reps: 10 }), after(pullup, { reps: 12 })], "b").get("0:0")).toEqual(["best_reps"]);
    expect(workoutSetRecords([before(pullup, { weightKg: 10, reps: 5 }), after(pullup, { weightKg: 10, reps: 6 })], "b").size).toBe(0);
  });
});
