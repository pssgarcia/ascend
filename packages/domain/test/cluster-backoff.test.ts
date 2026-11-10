import { describe, expect, it } from "vitest";
import {
  CLUSTER_REST_SECONDS,
  MAX_CLUSTER_BLOCKS,
  SET_TYPES,
  addClusterBlock,
  addExercise,
  addSet,
  clusterBlocksOf,
  completedWorkoutSchema,
  computeRecords,
  detectLivePRs,
  finishSession,
  placeholderFor,
  progressionSample,
  recordValue,
  removeLastClusterBlock,
  repGoalFor,
  sessionProgressionHint,
  setCompleted,
  setExerciseRest,
  setLabels,
  setPendingWeight,
  setPendingWeights,
  setProgressFor,
  setSetType,
  startEmptySession,
  startSessionFromRoutine,
  updateSetValues,
  workoutSetCount,
  workoutVolume,
  type ActiveSession,
  type CompletedExercise,
  type SessionContext,
  type SetType,
} from "../src";
import { bench, buildHistoryIndex, lift, makeCtx, pushup, workout } from "./helpers";

const DAY = 86_400_000;

/** An empty session with one bench exercise whose sets have the given types (rest 90 s from the default). */
function sessionWith(types: SetType[], history = buildHistoryIndex([])) {
  const { ctx, clock } = makeCtx({ history });
  let s = addExercise(startEmptySession(ctx), bench, ctx);
  s = setSetType(s, 0, 0, types[0]!);
  for (const t of types.slice(1)) s = addSet(s, 0, ctx, t);
  return { s, ctx, clock };
}

const clusterWithLoad = () => {
  const { s, ctx } = sessionWith(["cluster"]);
  return { s: updateSetValues(s, 0, 0, { weightKg: 70 }), ctx };
};

describe("set types", () => {
  it("adds back-off and cluster after the four existing types", () => {
    expect(SET_TYPES).toEqual(["normal", "warmup", "dropset", "failure", "backoff", "cluster"]);
  });

  it("labels them B and C and counts them in the running number (like failure)", () => {
    const types = ["warmup", "normal", "backoff", "cluster", "dropset", "normal"] as const;
    expect(setLabels(types.map((type) => ({ type })))).toEqual(["W", "1", "B", "C", "D", "4"]);
  });

  it("can be added and switched to, like any set type", () => {
    const { s, ctx } = sessionWith(["normal"]);
    const withTypes = addSet(addSet(s, 0, ctx, "backoff"), 0, ctx, "cluster");
    expect(withTypes.exercises[0]!.sets.map((x) => x.type)).toEqual(["normal", "backoff", "cluster"]);
    expect(setSetType(withTypes, 0, 0, "cluster").exercises[0]!.sets[0]!.type).toBe("cluster");
  });

  it("a new exercise copies the set types of the last workout, new ones included", () => {
    const history = buildHistoryIndex([workout({ id: "w1", endedAt: DAY, exercises: [lift(bench, [{ weightKg: 100, reps: 5 }, { type: "backoff", weightKg: 85, reps: 8 }, { type: "cluster", weightKg: 100, reps: 10 }])] })]);
    const { ctx } = makeCtx({ history });
    const s = addExercise(startEmptySession(ctx), bench, ctx);
    expect(s.exercises[0]!.sets.map((x) => x.type)).toEqual(["normal", "backoff", "cluster"]);
  });
});

describe("cluster blocks", () => {
  it("adds blocks, keeps the total in reps and asks for the short rest", () => {
    const { s } = clusterWithLoad();
    const one = addClusterBlock(s, 0, 0, 5);
    expect(one.startRestTimerSeconds).toBe(CLUSTER_REST_SECONDS);
    expect(CLUSTER_REST_SECONDS).toBe(20);
    expect(one.session.exercises[0]!.sets[0]).toMatchObject({ blocks: [5], values: { weightKg: 70, reps: 5 }, completed: false });
    const two = addClusterBlock(one.session, 0, 0, 3);
    expect(two.session.exercises[0]!.sets[0]).toMatchObject({ blocks: [5, 3], values: { weightKg: 70, reps: 8 } });
  });

  it("never mutates the session it is given", () => {
    const { s } = clusterWithLoad();
    const before = structuredClone(s);
    addClusterBlock(s, 0, 0, 4);
    expect(s).toEqual(before);
  });

  it("starts no timer when the exercise rest is off", () => {
    const { s } = clusterWithLoad();
    const off = setExerciseRest(s, 0, 0);
    const r = addClusterBlock(off, 0, 0, 4);
    expect(r.startRestTimerSeconds).toBeUndefined();
    expect(r.session.exercises[0]!.sets[0]!.blocks).toEqual([4]);
  });

  it("clears the set warning", () => {
    const { s } = clusterWithLoad();
    const warned = { ...s, exercises: [{ ...s.exercises[0]!, sets: [{ ...s.exercises[0]!.sets[0]!, warning: true }] }] } as ActiveSession;
    expect(addClusterBlock(warned, 0, 0, 3).session.exercises[0]!.sets[0]!.warning).toBe(false);
  });

  it("only works on a pending cluster set, with whole reps between 1 and 999", () => {
    const { s, ctx } = clusterWithLoad();
    const normal = setSetType(s, 0, 0, "normal");
    expect(() => addClusterBlock(normal, 0, 0, 3)).toThrow();
    const done = setCompleted(addClusterBlock(s, 0, 0, 3).session, 0, 0, true, ctx).session;
    expect(() => addClusterBlock(done, 0, 0, 3)).toThrow();
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1000]) expect(() => addClusterBlock(s, 0, 0, bad)).toThrow();
    expect(() => addClusterBlock(s, 4, 0, 3)).toThrow();
    expect(() => addClusterBlock(s, 0, 4, 3)).toThrow();
  });

  it(`takes at most ${MAX_CLUSTER_BLOCKS} blocks`, () => {
    let { s } = clusterWithLoad();
    for (let k = 0; k < MAX_CLUSTER_BLOCKS; k++) s = addClusterBlock(s, 0, 0, 1).session;
    expect(s.exercises[0]!.sets[0]!.values.reps).toBe(MAX_CLUSTER_BLOCKS);
    expect(() => addClusterBlock(s, 0, 0, 1)).toThrow();
  });

  it("undoes the last block, then clears the reps when none are left", () => {
    const { s } = clusterWithLoad();
    const two = addClusterBlock(addClusterBlock(s, 0, 0, 5).session, 0, 0, 3).session;
    const one = removeLastClusterBlock(two, 0, 0);
    expect(one.exercises[0]!.sets[0]).toMatchObject({ blocks: [5], values: { weightKg: 70, reps: 5 } });
    const none = removeLastClusterBlock(one, 0, 0).exercises[0]!.sets[0]!;
    expect(none.blocks).toBeUndefined();
    expect(none.values.reps).toBeUndefined();
    expect(none.values.weightKg).toBe(70);
    expect(removeLastClusterBlock(s, 0, 0)).toEqual(s);
  });

  it("drops the blocks when the reps are typed by hand, keeps them for other edits", () => {
    const { s } = clusterWithLoad();
    const blocked = addClusterBlock(addClusterBlock(s, 0, 0, 5).session, 0, 0, 3).session;
    const heavier = updateSetValues(blocked, 0, 0, { weightKg: 72.5 }).exercises[0]!.sets[0]!;
    expect(heavier.blocks).toEqual([5, 3]);
    const typed = updateSetValues(blocked, 0, 0, { reps: 10 }).exercises[0]!.sets[0]!;
    expect(typed.blocks).toBeUndefined();
    expect(typed.values.reps).toBe(10);
  });

  it("drops the blocks when the set stops being a cluster", () => {
    const { s } = clusterWithLoad();
    const blocked = addClusterBlock(s, 0, 0, 5).session;
    const normal = setSetType(blocked, 0, 0, "normal").exercises[0]!.sets[0]!;
    expect(normal.blocks).toBeUndefined();
    expect(normal.values.reps).toBe(5);
  });

  it("completing a cluster set starts the exercise's normal rest, with the total reps", () => {
    const { s, ctx } = clusterWithLoad();
    const blocked = addClusterBlock(addClusterBlock(s, 0, 0, 5).session, 0, 0, 3).session;
    const r = setCompleted(blocked, 0, 0, true, ctx);
    expect(r.startRestTimerSeconds).toBe(90);
    expect(r.session.exercises[0]!.sets[0]).toMatchObject({ completed: true, blocks: [5, 3], values: { reps: 8 } });
  });
});

describe("rest after a back-off set", () => {
  it("is the exercise's normal rest, and the next set is not special", () => {
    const { s, ctx } = sessionWith(["normal", "backoff", "normal"]);
    const r = setCompleted(updateSetValues(s, 0, 1, { weightKg: 60, reps: 10 }), 0, 1, true, ctx);
    expect(r.startRestTimerSeconds).toBe(90);
  });
});

describe("finishing", () => {
  function finished() {
    const { s, ctx } = sessionWith(["normal", "backoff", "cluster", "cluster"]);
    let t = updateSetValues(s, 0, 0, { weightKg: 100, reps: 5 });
    t = updateSetValues(t, 0, 1, { weightKg: 85, reps: 8 });
    t = updateSetValues(t, 0, 2, { weightKg: 100 });
    t = addClusterBlock(addClusterBlock(t, 0, 2, 5).session, 0, 2, 3).session;
    t = updateSetValues(t, 0, 3, { weightKg: 100, reps: 9 });
    for (const j of [0, 1, 2, 3]) t = setCompleted(t, 0, j, true, ctx).session;
    return finishSession(t, ctx as SessionContext).workout.exercises[0]!.sets;
  }

  it("saves the blocks of a cluster set and nothing extra on other sets", () => {
    const sets = finished();
    expect(sets.map((x) => x.type)).toEqual(["normal", "backoff", "cluster", "cluster"]);
    expect(sets[2]).toMatchObject({ weightKg: 100, reps: 8, blocks: [5, 3] });
    expect(sets[0]).not.toHaveProperty("blocks");
    expect(sets[1]).not.toHaveProperty("blocks");
    expect(sets[3]).not.toHaveProperty("blocks");
  });

  it("the saved workout passes its schema", () => {
    const { s, ctx } = sessionWith(["cluster"]);
    let t = addClusterBlock(updateSetValues(s, 0, 0, { weightKg: 70 }), 0, 0, 4).session;
    t = setCompleted(t, 0, 0, true, ctx).session;
    const w = finishSession(t, ctx as SessionContext).workout;
    expect(completedWorkoutSchema.safeParse(JSON.parse(JSON.stringify(w))).success).toBe(true);
  });
});

describe("comparison with last time (by set type)", () => {
  const history = buildHistoryIndex([
    workout({
      id: "w1",
      endedAt: DAY,
      exercises: [{ ...lift(bench, [{ weightKg: 100, reps: 5 }, { type: "backoff", weightKg: 85, reps: 8 }, { type: "cluster", weightKg: 100, reps: 10 }]), sets: [
        { type: "normal", weightKg: 100, reps: 5 },
        { type: "backoff", weightKg: 85, reps: 8 },
        { type: "cluster", weightKg: 100, reps: 10, blocks: [4, 3, 3] },
      ] }],
    }),
  ]);

  it("a back-off is compared with the last back-off and a cluster with the last cluster", () => {
    const { s } = sessionWith(["normal", "backoff", "cluster"], history);
    expect(placeholderFor(s, 0, 1, history)).toMatchObject({ weightKg: 85, reps: 8 });
    expect(placeholderFor(s, 0, 2, history)).toMatchObject({ weightKg: 100, reps: 10 });
  });

  it("one more rep than last time shows as progress, for both", () => {
    const { s, ctx } = sessionWith(["normal", "backoff", "cluster"], history);
    let t = updateSetValues(s, 0, 1, { weightKg: 85, reps: 9 });
    t = updateSetValues(t, 0, 2, { weightKg: 100, reps: 11 });
    t = setCompleted(setCompleted(t, 0, 1, true, ctx).session, 0, 2, true, ctx).session;
    expect(setProgressFor(t, 0, 1, history)).toEqual({ reps: 1 });
    expect(setProgressFor(t, 0, 2, history)).toEqual({ reps: 1 });
  });

  it("a back-off planned with a rep range gets the D50 goal from the last back-off", () => {
    const { ctx } = makeCtx({ history });
    const s = startSessionFromRoutine(
      { routine: { id: "r", version: 1, nameAtTime: "R" }, exercises: [{ exercise: bench, restSeconds: 90, sets: [{ type: "backoff", target: { repRange: { min: 8, max: 12 }, weightKg: 85 } }] }] },
      ctx,
    );
    expect(repGoalFor(s, 0, 0, history)).toEqual({ reps: 9, previousReps: 8 });
  });
});

describe("double progression ignores both types", () => {
  const planned = (e: CompletedExercise): CompletedExercise => ({ ...e, sets: e.sets.map((x, j) => ({ ...x, plannedIndex: j })) });
  const last = planned(lift(bench, [{ weightKg: 60, reps: 10 }, { weightKg: 60, reps: 10 }, { weightKg: 60, reps: 10 }, { type: "backoff", weightKg: 40, reps: 15 }, { type: "cluster", weightKg: 60, reps: 6 }]));
  const history = buildHistoryIndex([workout({ id: "w0", endedAt: DAY, exercises: [last] })]);
  const range = { repRange: { min: 8, max: 10 }, weightKg: 60 };

  it("the progression sample holds only the normal and failure sets", () => {
    expect(progressionSample(last).repsPerSet).toEqual([10, 10, 10]);
    expect(progressionSample(last).minWeightKg).toBe(60);
  });

  it("a planned back-off and cluster do not hide the hint and are not raised by it", () => {
    const { ctx } = makeCtx({ history });
    const s = startSessionFromRoutine(
      {
        routine: { id: "r", version: 1, nameAtTime: "R" },
        exercises: [
          {
            exercise: bench,
            restSeconds: 90,
            sets: [
              { type: "normal", target: range },
              { type: "normal", target: range },
              { type: "normal", target: range },
              { type: "backoff", target: { repRange: { min: 12, max: 15 }, weightKg: 40 } },
              { type: "cluster", target: { weightKg: 60 } },
            ],
          },
        ],
      },
      ctx,
    );
    const hint = sessionProgressionHint(s, 0, history);
    expect(hint).toMatchObject({ fromKg: 60, toKg: 62.5, sets: 3, topReps: 10, uniform: true });
    const applied = setPendingWeights(s, 0, hint!.perSet).exercises[0]!.sets.map((x) => x.values.weightKg);
    expect(applied).toEqual([62.5, 62.5, 62.5, undefined, undefined]);
    expect(setPendingWeight(s, 0, 62.5).exercises[0]!.sets.map((x) => x.values.weightKg)).toEqual([62.5, 62.5, 62.5, undefined, undefined]);
  });

  it("a back-off or cluster added on the day changes nothing either", () => {
    const { ctx } = makeCtx({ history });
    const base = startSessionFromRoutine(
      { routine: { id: "r", version: 1, nameAtTime: "R" }, exercises: [{ exercise: bench, restSeconds: 90, sets: [range, range, range].map((target) => ({ type: "normal" as const, target })) }] },
      ctx,
    );
    const extra = addSet(addSet(base, 0, ctx, "backoff"), 0, ctx, "cluster");
    expect(sessionProgressionHint(extra, 0, history)).toEqual(sessionProgressionHint(base, 0, history));
  });
});

describe("records and totals", () => {
  const clusterSet = { type: "cluster" as const, weightKg: 100, reps: 10, blocks: [4, 3, 3] };
  const repsOnly = { ...pushup, kind: "reps_only" as const };

  it("a cluster set yields no rep-derived record, but still a heaviest-weight record", () => {
    expect(recordValue("best_weight", bench, clusterSet)).toBe(100);
    expect(recordValue("best_1rm", bench, clusterSet)).toBeUndefined();
    expect(recordValue("best_volume", bench, clusterSet)).toBeUndefined();
    expect(recordValue("best_reps", repsOnly, { type: "cluster", reps: 20 })).toBeUndefined();
    expect(recordValue("best_reps", repsOnly, { type: "normal", reps: 20 })).toBe(20);
  });

  it("a back-off set counts like a normal set", () => {
    const set = { type: "backoff" as const, weightKg: 85, reps: 8 };
    expect(recordValue("best_1rm", bench, set)).toBe(recordValue("best_1rm", bench, { ...set, type: "normal" }));
    expect(recordValue("best_volume", bench, set)).toBe(680);
  });

  it("history records come from the straight sets, except weight", () => {
    const ws = [
      workout({ id: "a", endedAt: DAY, exercises: [lift(bench, [{ weightKg: 80, reps: 5 }])] }),
      workout({ id: "b", endedAt: 2 * DAY, exercises: [{ ...lift(bench, [{ weightKg: 100, reps: 10 }]), sets: [clusterSet] }] }),
    ];
    const r = computeRecords(ws, "bench");
    expect(r.best_weight).toMatchObject({ value: 100, workoutId: "b" });
    expect(r.best_1rm).toMatchObject({ workoutId: "a" });
    expect(r.best_volume).toMatchObject({ value: 400, workoutId: "a" });
  });

  it("a cluster set does not raise a live 1RM or volume badge", () => {
    const stored = computeRecords([workout({ id: "a", endedAt: DAY, exercises: [lift(bench, [{ weightKg: 80, reps: 5 }])] })], "bench");
    const { s, ctx } = sessionWith(["cluster"]);
    let t = addClusterBlock(updateSetValues(s, 0, 0, { weightKg: 82 }), 0, 0, 6).session;
    t = addClusterBlock(t, 0, 0, 6).session;
    t = setCompleted(t, 0, 0, true, ctx).session;
    expect(detectLivePRs(t, 0, 0, stored).map((p) => p.type)).toEqual(["best_weight"]);
  });

  it("volume and set counts include both types", () => {
    const w = workout({ id: "a", endedAt: DAY, exercises: [lift(bench, [{ weightKg: 100, reps: 5 }, { type: "backoff", weightKg: 50, reps: 10 }, { type: "cluster", weightKg: 70, reps: 8 }, { type: "warmup", weightKg: 20, reps: 10 }])] });
    expect(workoutVolume(w)).toBe(500 + 500 + 560);
    expect(workoutSetCount(w)).toBe(3);
  });
});

describe("clusterBlocksOf", () => {
  it("returns the blocks only while they add up to the reps", () => {
    expect(clusterBlocksOf({ blocks: [5, 3], reps: 8 })).toEqual([5, 3]);
    expect(clusterBlocksOf({ blocks: [5, 3], reps: 10 })).toBeUndefined();
    expect(clusterBlocksOf({ blocks: [5, 3] })).toBeUndefined();
    expect(clusterBlocksOf({ blocks: [], reps: 0 })).toBeUndefined();
    expect(clusterBlocksOf({ reps: 8 })).toBeUndefined();
  });
});

describe("completed workout schema", () => {
  const base = () => workout({ id: "w", endedAt: DAY, exercises: [lift(bench, [{ weightKg: 100, reps: 5 }])] });
  const withSet = (set: Record<string, unknown>) => {
    const w = base();
    return { ...w, exercises: [{ ...w.exercises[0]!, sets: [set] }] };
  };
  const ok = (v: unknown) => completedWorkoutSchema.safeParse(JSON.parse(JSON.stringify(v))).success;

  it("still accepts stored workouts", () => {
    expect(ok(base())).toBe(true);
    expect(ok(withSet({ type: "dropset", weightKg: 50, reps: 12 }))).toBe(true);
  });

  it("accepts the new types and blocks", () => {
    expect(ok(withSet({ type: "backoff", weightKg: 85, reps: 8 }))).toBe(true);
    expect(ok(withSet({ type: "cluster", weightKg: 100, reps: 10, blocks: [4, 3, 3] }))).toBe(true);
  });

  it("rejects an unknown type and malformed blocks", () => {
    expect(ok(withSet({ type: "pyramid", reps: 5 }))).toBe(false);
    expect(ok(withSet({ type: "cluster", reps: 5, blocks: [0] }))).toBe(false);
    expect(ok(withSet({ type: "cluster", reps: 5, blocks: [1.5] }))).toBe(false);
    expect(ok(withSet({ type: "cluster", reps: 5, blocks: ["5"] }))).toBe(false);
    expect(ok(withSet({ type: "cluster", reps: 31, blocks: Array.from({ length: MAX_CLUSTER_BLOCKS + 1 }, () => 1) }))).toBe(false);
  });
});
