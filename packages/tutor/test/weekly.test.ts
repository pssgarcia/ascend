import { defaultProfile, lastFullWeek, type CompletedWorkout } from "@ascend/domain";
import { describe, expect, it } from "vitest";
import { weeklyFacts } from "../src";

const at = (day: string) => Date.parse(`${day}T10:00:00-03:00`);
const week = lastFullWeek(at("2026-12-23")); // Monday 14 to Sunday 20
const lifts = (day: string, sets: Record<string, [number, number]>): CompletedWorkout => ({
  id: day, title: "A", notes: "", startedAt: at(day) - 1, endedAt: at(day), durationSeconds: 1, createdAt: 0, schemaVersion: 1,
  exercises: Object.entries(sets).map(([id, [weightKg, reps]]) => ({
    exercise: { exerciseId: id, name: id, kind: "weight_reps", equipment: "barbell", primaryMuscle: "chest", secondaryMuscles: [] },
    restSeconds: 0, notes: "", sets: [{ type: "normal", weightKg, reps }],
  })),
});

describe("weeklyFacts", () => {
  const history = [
    lifts("2026-12-01", { up: [60, 8], stuck: [60, 8], down: [60, 12], away: [60, 8] }),
    lifts("2026-12-08", { up: [60, 9], stuck: [60, 8], down: [60, 12], away: [60, 8] }),
    lifts("2026-12-11", { away: [60, 8], down: [60, 6] }),
    lifts("2026-12-15", { up: [60, 10], stuck: [60, 8], down: [60, 6], fresh: [20, 10] }),
  ];

  it("adds the engine's signal of each exercise trained in the week, when there is enough data", () => {
    const facts = weeklyFacts(history, week, defaultProfile());
    expect(facts).toMatchObject({ start: "2026-12-14", workouts: 1, sets: 4 });
    expect(facts.signals).toEqual([
      { exerciseId: "up", name: "up", kind: "progressing" },
      { exerciseId: "stuck", name: "stuck", kind: "stalled" },
      { exerciseId: "down", name: "down", kind: "regressing" },
    ]);
  });

  it("judges the week as it ended, whatever was trained later", () => {
    const later = lifts("2026-12-22", { stuck: [60, 12], down: [60, 14] });
    expect(weeklyFacts([...history, later], week, defaultProfile())).toEqual(weeklyFacts(history, week, defaultProfile()));
  });

  it("covers every exercise of a week with more than the coach's usual limit", () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`e${i}`, [60, 8] as [number, number]]));
    const all = ["2026-12-14", "2026-12-16", "2026-12-18"].map((d) => lifts(d, many));
    expect(weeklyFacts(all, week, defaultProfile()).signals).toHaveLength(40);
  });

  it("has no signals in a week without workouts", () => {
    expect(weeklyFacts(history.slice(0, 2), week, defaultProfile())).toMatchObject({ workouts: 0, signals: [] });
  });
});
