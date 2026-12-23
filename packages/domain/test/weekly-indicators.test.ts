import { describe, expect, it } from "vitest";
import { defaultProfile, lastFullWeek, weeklyIndicators, workoutRecordCounts, type CompletedWorkout } from "../src";
import { bench, dbPress, lift, plank, pushup, squat, workout } from "./helpers";

const at = (local: string) => Date.parse(`${local}:00-03:00`);
const week = lastFullWeek(at("2026-12-23T10:00")); // Monday 14 to Sunday 20
const profile = defaultProfile();
let n = 0;
const on = (local: string, ...exercises: CompletedWorkout["exercises"]) => workout({ id: `w${++n}`, endedAt: at(local), exercises });
const benched = (weightKg: number, reps = 10) => lift(bench, [{ weightKg, reps }]);

describe("lastFullWeek", () => {
  it("is Monday to Sunday in São Paulo, and only changes when Monday starts there", () => {
    expect(week).toEqual({ start: "2026-12-14", from: at("2026-12-14T00:00"), to: at("2026-12-21T00:00") });
    expect(lastFullWeek(at("2026-12-20T23:59")).start).toBe("2026-12-07");
    expect(lastFullWeek(at("2026-12-21T00:00")).start).toBe("2026-12-14");
  });
  it("crosses the year", () => {
    expect(lastFullWeek(at("2027-01-05T10:00")).start).toBe("2026-12-28");
  });
});

describe("weeklyIndicators", () => {
  it("counts from Monday 00:00 to Sunday 23:59 and ignores later and deleted workouts", () => {
    const all = [
      on("2026-12-13T23:59", benched(60)),
      on("2026-12-14T00:00", benched(60)),
      on("2026-12-20T23:59", benched(60)),
      on("2026-12-21T00:00", benched(80)),
      { ...on("2026-12-16T10:00", benched(90)), deleted: true },
    ];
    const r = weeklyIndicators(all, week, profile);
    expect(r).toMatchObject({ start: "2026-12-14", workouts: 2, sets: 2, volumeKg: 1200, trainedDays: ["2026-12-14", "2026-12-20"], records: [] });
    expect(r).toEqual(weeklyIndicators(all.slice(0, 3), week, profile));
  });

  it("counts days, not workouts, against the goal", () => {
    const all = [on("2026-12-14T08:00", benched(60)), on("2026-12-14T19:00", benched(60)), on("2026-12-16T22:30", benched(60))];
    expect(weeklyIndicators(all, week, { ...profile, trainingDaysPerWeek: 4 })).toMatchObject({ workouts: 3, trainedDays: ["2026-12-14", "2026-12-16"], goalDays: 4 });
    expect(weeklyIndicators(all, week, { ...profile, trainingDaysPerWeek: undefined })).not.toHaveProperty("goalDays");
  });

  it("follows the profile for warm-ups, dumbbells and bodyweight", () => {
    const all = [on("2026-12-15T10:00", lift(dbPress, [{ weightKg: 10, reps: 10, type: "warmup" }, { weightKg: 20, reps: 10 }]), lift(pushup, [{ reps: 10 }]))];
    expect(weeklyIndicators(all, week, { ...profile, bodyweightKg: undefined })).toMatchObject({ sets: 2, volumeKg: 200 });
    expect(weeklyIndicators(all, week, { ...profile, warmupSetsCount: true, doubleDumbbellVolume: true, bodyweightKg: 80 })).toMatchObject({ sets: 3, volumeKg: 1400 });
  });

  it("compares with the 4 weeks before; a week off shows but does not lower the usual week", () => {
    const all = [
      on("2026-11-10T10:00", benched(500)),
      on("2026-11-17T10:00", benched(60)),
      on("2026-12-01T10:00", benched(60), benched(60)),
      on("2026-12-08T10:00", benched(60), benched(60), benched(60)),
      on("2026-12-15T10:00", benched(60)),
    ];
    const r = weeklyIndicators(all, week, profile);
    expect(r.previous.map((p) => [p.start, p.sets])).toEqual([["2026-11-16", 1], ["2026-11-23", 0], ["2026-11-30", 2], ["2026-12-07", 3]]);
    expect(r.usual).toEqual({ sets: 2, volumeKg: 1200 });
    expect(r.streakWeeks).toBe(3);
  });

  it("does not compare a new person with weeks before they started", () => {
    const all = [on("2026-12-09T10:00", benched(60)), on("2026-12-15T10:00", benched(60))];
    expect(weeklyIndicators(all, week, profile).previous.map((p) => p.start)).toEqual(["2026-12-07"]);
    const fresh = weeklyIndicators(all.slice(1), week, profile);
    expect(fresh.previous).toEqual([]);
    expect(fresh).not.toHaveProperty("usual");
  });

  it("a week without workouts has zeros, no streak and no records", () => {
    expect(weeklyIndicators([on("2026-12-09T10:00", benched(60))], week, profile)).toMatchObject({ workouts: 0, trainedDays: [], sets: 0, volumeKg: 0, streakWeeks: 0, records: [] });
    expect(weeklyIndicators([], week, profile)).toMatchObject({ workouts: 0, previous: [] });
  });

  it("lists one record per exercise, from the best before to the best of the week", () => {
    const all = [
      on("2026-10-01T10:00", benched(60), lift(plank, [{ durationSeconds: 60 }]), lift(pushup, [{ reps: 10 }])),
      on("2026-12-14T10:00", benched(62.5), lift(squat, [{ weightKg: 100, reps: 5 }])),
      on("2026-12-17T10:00", benched(65), lift(plank, [{ durationSeconds: 75 }]), lift(pushup, [{ reps: 12 }, { weightKg: 5, reps: 5 }])),
    ];
    expect(weeklyIndicators(all, week, profile).records).toEqual([
      { exerciseId: "bench", name: bench.name, type: "best_weight", from: 60, to: 65 },
      { exerciseId: "plank", name: plank.name, type: "best_duration", from: 60, to: 75 },
      { exerciseId: "pushup", name: pushup.name, type: "best_reps", from: 10, to: 12 },
    ]);
  });

  it("agrees with the workouts: one more rep is no record, an old best still counts", () => {
    const more = [on("2026-12-08T10:00", benched(60, 8)), on("2026-12-15T10:00", benched(60, 9))];
    expect(weeklyIndicators(more, week, profile).records).toEqual([]);
    const old = [on("2025-01-08T10:00", benched(80)), on("2026-12-08T10:00", benched(60)), on("2026-12-15T10:00", benched(70))];
    expect(weeklyIndicators(old, week, profile).records).toEqual([]);
    const started = [on("2026-12-14T10:00", benched(60)), on("2026-12-17T10:00", benched(62.5))];
    expect(workoutRecordCounts(started).get(started[1]!.id)).toBe(1);
    expect(weeklyIndicators(started, week, profile).records).toMatchObject([{ from: 60, to: 62.5 }]);
  });
});
