import type { ActiveSession } from "@ascend/domain";
import { workoutNotice } from "../src/core/workoutNotice";
import { setLang } from "../src/i18n";

const units = { weightUnit: "kg", distanceUnit: "km" } as Parameters<typeof workoutNotice>[1]["units"];

function session(sets: Array<{ completed: boolean; weightKg?: number; reps?: number }>): ActiveSession {
  return {
    title: "Push A",
    exercises: [
      {
        exercise: { exerciseId: "custom:manguito", name: "Manguito", kind: "weight_reps" },
        sets: sets.map(({ completed, ...values }) => ({ completed, values })),
      },
    ],
  } as unknown as ActiveSession;
}

describe("workout notification text", () => {
  beforeAll(() => setLang("en"));

  it("shows the next set with its logged values, or the routine target", () => {
    const s = session([{ completed: true, weightKg: 3.75, reps: 18 }, { completed: false, reps: 15 }, { completed: false }]);
    const n = workoutNotice(s, { placeholder: () => ({ weightKg: 3.75, reps: 12 }), units });
    expect(n.title).toBe("Manguito");
    expect(n.body).toBe("Set 2/3 - 3.75 kg x 15");
  });

  it("mentions the end of the rest", () => {
    const s = session([{ completed: false }]);
    const n = workoutNotice(s, { restEndsAt: new Date(2026, 9, 13, 22, 15).getTime(), placeholder: () => ({ weightKg: 5, reps: 10 }), units });
    expect(n.body).toMatch(/^Resting until \S*1[05]:15.* · next: Set 1\/1 - 5 kg x 10$/);
  });

  it("falls back to the workout name when every set is done", () => {
    const n = workoutNotice(session([{ completed: true, weightKg: 5, reps: 10 }]), { placeholder: () => ({}), units });
    expect(n).toEqual({ title: "Push A", body: "All sets done. Finish when you are ready." });
  });
});
