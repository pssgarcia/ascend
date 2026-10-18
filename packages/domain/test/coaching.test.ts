import { describe, expect, it } from "vitest";
import {
  addFeedback,
  applyRecommendation,
  createRoutine,
  markSuperseded,
  rejectRecommendation,
  reviseRoutine,
  unresolvedEvidence,
  type CompletedWorkout,
  type HistoryReader,
  type Recommendation,
  type Routine,
} from "../src";
import { bench, FakeClock, lift, seqIds, workout } from "./helpers";

const ctx = () => ({ clock: new FakeClock(5_000), ids: seqIds("x") });

function baseRoutine(): Routine {
  return createRoutine(
    {
      name: "Push",
      exercises: [{ id: "row-bench", exerciseId: "bench", restSeconds: 120, notes: "", sets: [{ type: "normal", target: { reps: 8, weightKg: 80 } }, { type: "normal", target: { reps: 8, weightKg: 80 } }] }],
    },
    ctx(),
  );
}

function rec(routine: Routine, over: Partial<Recommendation> = {}): Recommendation {
  return {
    id: "rec1",
    createdAt: 1,
    kind: "progression",
    title: "Add weight to bench",
    summary: "s",
    rationale: "You hit 8 reps on all sets two sessions in a row.",
    evidence: [{ type: "workout", workoutId: "w1" }],
    assumptions: [],
    confidence: "medium",
    changes: [
      { op: "set_set_target", routineId: routine.id, rowId: "row-bench", setIndex: 0, target: { weightKg: 82.5 } },
      { op: "set_set_target", routineId: routine.id, rowId: "row-bench", setIndex: 1, target: { weightKg: 82.5 } },
      { op: "set_rest", routineId: routine.id, rowId: "row-bench", restSeconds: 150 },
    ],
    basedOn: { [routine.id]: routine.version },
    status: "proposed",
    ...over,
  };
}

describe("AI3 applying recommendations", () => {
  it("only the user can apply; ai and system actors are rejected", () => {
    const r = baseRoutine();
    for (const actor of ["ai", "system"] as const) {
      expect(() => applyRecommendation({ actor, recommendation: rec(r), routines: [r], ctx: ctx() })).toThrowError(/may not/);
    }
  });

  it("creates a new routine version attributed to the approved tutor and leaves the old one intact", () => {
    const r = baseRoutine();
    const frozen = JSON.stringify(r);
    const out = applyRecommendation({ actor: "user", recommendation: rec(r), routines: [r], ctx: ctx() });
    expect(JSON.stringify(r)).toBe(frozen);
    const next = out.routines[0]!;
    expect(next.version).toBe(2);
    expect(next.lastVersionSource).toBe("tutor_approved");
    expect(next.exercises[0]!.sets.map((s) => s.target.weightKg)).toEqual([82.5, 82.5]);
    expect(next.exercises[0]!.restSeconds).toBe(150);
    expect(out.recommendation.status).toBe("applied");
    expect(out.recommendation.appliedVersions).toEqual({ [r.id]: 2 });
  });

  it("rejects stale proposals instead of merging", () => {
    const r = baseRoutine();
    const edited = reviseRoutine(r, (d) => void (d.name = "Push v2"), ctx());
    expect(() => applyRecommendation({ actor: "user", recommendation: rec(r), routines: [edited], ctx: ctx() })).toThrowError(/changed after this proposal/);
  });

  it("cannot apply rejected, applied or superseded proposals", () => {
    const r = baseRoutine();
    for (const status of ["rejected", "applied", "superseded"] as const) {
      expect(() => applyRecommendation({ actor: "user", recommendation: rec(r, { status }), routines: [r], ctx: ctx() })).toThrow();
    }
  });

  it("supports structural edits and creating a new routine", () => {
    const r = baseRoutine();
    const rec2 = rec(r, {
      kind: "modify_routine",
      changes: [
        { op: "add_set", routineId: r.id, rowId: "row-bench", set: { type: "normal", target: { reps: 8, weightKg: 80 } } },
        { op: "add_exercise", routineId: r.id, exercise: { exerciseId: "squat", restSeconds: 150, sets: [{ type: "normal", target: { reps: 5 } }] } },
        { op: "swap_exercise", routineId: r.id, rowId: "row-bench", newExerciseId: "db-press" },
        { op: "create_routine", name: "Pull", exercises: [{ exerciseId: "row", restSeconds: 90, sets: [{ type: "normal", target: { reps: 10 } }] }] },
      ],
    });
    const out = applyRecommendation({ actor: "user", recommendation: rec2, routines: [r], ctx: ctx() });
    const revised = out.routines.find((x) => x.id === r.id)!;
    expect(revised.exercises).toHaveLength(2);
    expect(revised.exercises[0]!.sets).toHaveLength(3);
    expect(revised.exercises[0]!.exerciseId).toBe("db-press");
    const created = out.routines.find((x) => x.name === "Pull")!;
    expect(created.version).toBe(1);
    expect(created.lastVersionSource).toBe("tutor_approved");
  });

  it("routines of one plan go into one folder, named once; an existing folder of that name is reused", () => {
    const day = (name: string, folder?: string) => ({ op: "create_routine" as const, name, folder, exercises: [{ exerciseId: "row", restSeconds: 90, sets: [{ type: "normal" as const, target: { reps: 10 } }] }] });
    const plan = rec(baseRoutine(), { kind: "new_routine", basedOn: {}, changes: [day("Push", "Push/Pull/Legs 3x"), day("Pull", "Push/Pull/Legs 3x"), day("Legs", "push/pull/legs 3X "), day("Mobility")] });
    const out = applyRecommendation({ actor: "user", recommendation: plan, routines: [], ctx: ctx() });
    expect(out.folders).toHaveLength(1);
    expect(out.folders[0]!.name).toBe("Push/Pull/Legs 3x");
    const inFolder = out.routines.filter((r) => r.folderId === out.folders[0]!.id);
    expect(inFolder.map((r) => [r.name, r.order])).toEqual([["Push", 0], ["Pull", 1], ["Legs", 2]]);
    expect(out.routines.find((r) => r.name === "Mobility")!.folderId).toBeUndefined();

    const existing = { id: "f1", name: "Push/Pull/Legs 3x", order: 0 };
    const again = applyRecommendation({ actor: "user", recommendation: plan, routines: [], folders: [existing], ctx: ctx() });
    expect(again.folders).toEqual([]);
    expect(again.routines.filter((r) => r.folderId === "f1")).toHaveLength(3);

    // A synced root routine comes back with folderId: null; new root routines still go after it.
    const synced = { ...baseRoutine(), folderId: null as unknown as undefined, order: 4 };
    const afterSynced = applyRecommendation({ actor: "user", recommendation: plan, routines: [synced], ctx: ctx() });
    expect(afterSynced.routines.find((r) => r.name === "Mobility")!.order).toBe(5);
  });

  it("an invalid change aborts the whole application (no partial result)", () => {
    const r = baseRoutine();
    const bad = rec(r, { changes: [{ op: "set_set_target", routineId: r.id, rowId: "row-bench", setIndex: 0, target: { weightKg: 90 } }, { op: "remove_set", routineId: r.id, rowId: "nope", setIndex: 0 }] });
    expect(() => applyRecommendation({ actor: "user", recommendation: bad, routines: [r], ctx: ctx() })).toThrow();
    const negative = rec(r, { changes: [{ op: "set_set_target", routineId: r.id, rowId: "row-bench", setIndex: 0, target: { weightKg: -5 } }] });
    expect(() => applyRecommendation({ actor: "user", recommendation: negative, routines: [r], ctx: ctx() })).toThrow();
  });

  it("reject stores feedback; supersede only affects proposed", () => {
    const r = baseRoutine();
    const rejected = rejectRecommendation(rec(r), ctx(), "too heavy");
    expect(rejected).toMatchObject({ status: "rejected", feedback: "too heavy" });
    expect(markSuperseded(rec(r)).status).toBe("superseded");
    expect(markSuperseded(rejected).status).toBe("rejected");
    expect(addFeedback(rec(r), "great").feedback).toBe("great");
  });
});

describe("AI2 evidence must resolve against recorded facts", () => {
  const w: CompletedWorkout = workout({ id: "w1", endedAt: 10, exercises: [lift(bench, [{ weightKg: 80, reps: 8 }])] });
  const reader: HistoryReader = {
    listWorkouts: async () => [w, workout({ id: "w2", endedAt: 11, deleted: true, exercises: [] })],
    getWorkout: async (id) => (id === "w1" ? w : id === "w2" ? { ...w, id: "w2", deleted: true } : undefined),
    listRevisions: async () => [],
  };

  it("flags missing workouts, deleted workouts and unknown exercises", async () => {
    const missing = await unresolvedEvidence(
      {
        evidence: [
          { type: "workout", workoutId: "w1" },
          { type: "workout", workoutId: "ghost" },
          { type: "workout", workoutId: "w2" },
          { type: "record", exerciseId: "bench", prType: "best_weight" },
          { type: "exercise_trend", exerciseId: "unicorn", metric: "weight", fromMs: 0, toMs: 1 },
          { type: "profile", field: "goals" },
        ],
      },
      reader,
    );
    expect(missing.map((m) => (m.type === "workout" ? m.workoutId : m.type === "exercise_trend" ? m.exerciseId : m.type))).toEqual(["ghost", "w2", "unicorn"]);
  });
});
