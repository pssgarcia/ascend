import { describe, expect, it } from "vitest";
import {
  addExercise,
  addSet,
  addToSuperset,
  parseSession,
  placeholderFor,
  removeExercise,
  removeFromSuperset,
  removeSet,
  reorderExercises,
  replaceExercise,
  serializeSession,
  setCompleted,
  setLabels,
  setSetType,
  setTitle,
  startEmptySession,
  startSessionFromRoutine,
  updateSetValues,
  type RoutineSeed,
} from "../src";
import { bench, buildHistoryIndex, dbPress, lift, makeCtx, plank, pushup, squat, workout } from "./helpers";

describe("S1/S2 starting sessions", () => {
  it("starts empty with a client-generated id and the injected time", () => {
    const { ctx, clock } = makeCtx();
    const s = startEmptySession(ctx);
    expect(s.id).toBe("s-1");
    expect(s.startedAt).toBe(clock.now());
    expect(s.exercises).toEqual([]);
    expect(s.source).toBe("empty");
  });

  it("S2: starting from a routine copies targets as placeholders, never as recorded values", () => {
    const { ctx } = makeCtx();
    const seed: RoutineSeed = {
      routine: { id: "r1", version: 3, nameAtTime: "Push A" },
      exercises: [
        {
          exercise: bench,
          restSeconds: 120,
          sets: [
            { type: "warmup", target: { reps: 10, weightKg: 40 } },
            { type: "normal", target: { repRange: { min: 6, max: 8 }, weightKg: 80 } },
          ],
        },
      ],
    };
    const s = startSessionFromRoutine(seed, ctx);
    expect(s.title).toBe("Push A");
    expect(s.routineRef).toEqual({ id: "r1", version: 3, nameAtTime: "Push A" });
    const set = s.exercises[0]!.sets[1]!;
    expect(set.completed).toBe(false);
    expect(set.values).toEqual({});
    expect(placeholderFor(s, 0, 1, ctx.history)).toEqual({ reps: 6, weightKg: 80 });
  });
});

describe("S3 adding exercises", () => {
  it("uses the profile default rest and one blank normal set when never done before", () => {
    const { ctx } = makeCtx({ defaultRestSeconds: 75 });
    const s = addExercise(startEmptySession(ctx), bench, ctx);
    expect(s.exercises[0]!.restSeconds).toBe(75);
    expect(s.exercises[0]!.sets.map((x) => x.type)).toEqual(["normal"]);
  });

  it("copies the last set structure and rest, with empty values", () => {
    const history = buildHistoryIndex([
      workout({
        id: "w1",
        endedAt: 1000,
        exercises: [lift(bench, [{ type: "warmup", weightKg: 40, reps: 10 }, { weightKg: 80, reps: 8 }, { weightKg: 80, reps: 8 }], 150)],
      }),
    ]);
    const { ctx } = makeCtx({ history });
    const s = addExercise(startEmptySession(ctx), bench, ctx);
    expect(s.exercises[0]!.restSeconds).toBe(150);
    expect(s.exercises[0]!.sets.map((x) => x.type)).toEqual(["warmup", "normal", "normal"]);
    expect(s.exercises[0]!.sets.every((x) => !x.completed && Object.keys(x.values).length === 0)).toBe(true);
  });

  it("S15: rejects more than 50 exercises", () => {
    const { ctx } = makeCtx();
    let s = startEmptySession(ctx);
    for (let i = 0; i < 50; i++) s = addExercise(s, { ...bench, exerciseId: `e${i}` }, ctx);
    expect(() => addExercise(s, bench, ctx)).toThrowError(/limit/i);
  });

  it("S15: truncates the title to 100 characters", () => {
    const { ctx } = makeCtx();
    expect(setTitle(startEmptySession(ctx), "x".repeat(150)).title).toHaveLength(100);
  });

  it("does not mutate its input", () => {
    const { ctx } = makeCtx();
    const a = startEmptySession(ctx);
    const frozen = JSON.stringify(a);
    addExercise(a, bench, ctx);
    expect(JSON.stringify(a)).toBe(frozen);
  });
});

describe("S4 replace, remove, reorder", () => {
  it("replace keeps superset group, rest and set types but resets values", () => {
    const { ctx } = makeCtx();
    let s = startEmptySession(ctx);
    s = addExercise(s, bench, ctx);
    s = addExercise(s, squat, ctx);
    s = addSet(s, 0, ctx, "warmup");
    s = addToSuperset(s, 0, 1);
    s = updateSetValues(s, 0, 0, { weightKg: 50, reps: 5 });
    s = replaceExercise(s, 0, dbPress, ctx);
    const ex = s.exercises[0]!;
    expect(ex.exercise.exerciseId).toBe("db-press");
    expect(ex.supersetGroup).toBe(s.exercises[1]!.supersetGroup);
    expect(ex.sets.map((x) => x.type)).toEqual(["normal", "warmup"]);
    expect(ex.sets.every((x) => Object.keys(x.values).length === 0)).toBe(true);
  });

  it("reorder permutes and validates", () => {
    const { ctx } = makeCtx();
    let s = startEmptySession(ctx);
    s = addExercise(s, bench, ctx);
    s = addExercise(s, squat, ctx);
    s = reorderExercises(s, [1, 0]);
    expect(s.exercises.map((e) => e.exercise.exerciseId)).toEqual(["squat", "bench"]);
    expect(() => reorderExercises(s, [0, 0])).toThrow();
    expect(() => reorderExercises(s, [0])).toThrow();
  });

  it("remove exercise fixes the last-completed pointer", () => {
    const { ctx } = makeCtx();
    let s = startEmptySession(ctx);
    s = addExercise(s, bench, ctx);
    s = addExercise(s, squat, ctx);
    s = setCompleted(s, 1, 0, true, ctx).session;
    expect(s.lastCompleted).toEqual({ exerciseIndex: 1, setIndex: 0 });
    s = removeExercise(s, 0);
    expect(s.lastCompleted).toEqual({ exerciseIndex: 0, setIndex: 0 });
  });
});

describe("S5/S6 sets and numbering", () => {
  it("warmup and dropset are not numbered; failure keeps its label but takes a position", () => {
    expect(
      setLabels([{ type: "warmup" }, { type: "normal" }, { type: "dropset" }, { type: "failure" }, { type: "normal" }]),
    ).toEqual(["W", "1", "D", "F", "3"]);
  });

  it("changing a set type and removing sets works", () => {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = addSet(s, 0, ctx);
    s = setSetType(s, 0, 0, "warmup");
    expect(s.exercises[0]!.sets.map((x) => x.type)).toEqual(["warmup", "normal"]);
    s = removeSet(s, 0, 0);
    expect(s.exercises[0]!.sets).toHaveLength(1);
  });

  it("S15: rejects more than 150 sets in a workout", () => {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    for (let i = 0; i < 149; i++) s = addSet(s, 0, ctx);
    expect(s.exercises[0]!.sets).toHaveLength(150);
    expect(() => addSet(s, 0, ctx)).toThrowError(/limit/i);
  });

  it("rejects negative or non-finite values", () => {
    const { ctx } = makeCtx();
    const s = addExercise(startEmptySession(ctx), bench, ctx);
    expect(() => updateSetValues(s, 0, 0, { reps: -1 })).toThrow();
    expect(() => updateSetValues(s, 0, 0, { weightKg: Number.NaN })).toThrow();
  });
});

describe("S8 completing sets", () => {
  it("fills blanks from placeholders and uses the first number of a rep range", () => {
    const { ctx, clock } = makeCtx();
    const seed: RoutineSeed = {
      routine: { id: "r", version: 1, nameAtTime: "R" },
      exercises: [{ exercise: bench, restSeconds: 90, sets: [{ type: "normal", target: { repRange: { min: 8, max: 12 }, weightKg: 60 } }] }],
    };
    let s = startSessionFromRoutine(seed, ctx);
    clock.advance(30);
    const r = setCompleted(s, 0, 0, true, ctx);
    s = r.session;
    expect(s.exercises[0]!.sets[0]!.values).toEqual({ weightKg: 60, reps: 8 });
    expect(s.exercises[0]!.sets[0]!.completedAt).toBe(clock.now());
    expect(r.startRestTimerSeconds).toBe(90);
  });

  it("keeps explicit zero values instead of overwriting them", () => {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = updateSetValues(s, 0, 0, { weightKg: 0, reps: 12 });
    s = setCompleted(s, 0, 0, true, ctx).session;
    expect(s.exercises[0]!.sets[0]!.values).toEqual({ weightKg: 0, reps: 12 });
  });

  it("no rest timer when rest is 0 or the next set is a dropset", () => {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = addSet(s, 0, ctx, "dropset");
    expect(setCompleted(s, 0, 0, true, ctx).startRestTimerSeconds).toBeUndefined();
    expect(setCompleted(s, 0, 1, true, ctx).startRestTimerSeconds).toBe(90);
    const zero = { ...s, exercises: [{ ...s.exercises[0]!, restSeconds: 0 }] };
    expect(setCompleted(zero, 0, 1, true, ctx).startRestTimerSeconds).toBeUndefined();
  });

  it("un-completing moves the last-completed pointer back and starts no timer", () => {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = addSet(s, 0, ctx);
    s = setCompleted(s, 0, 0, true, ctx).session;
    s = setCompleted(s, 0, 1, true, ctx).session;
    const r = setCompleted(s, 0, 1, false, ctx);
    expect(r.startRestTimerSeconds).toBeUndefined();
    expect(r.session.lastCompleted).toEqual({ exerciseIndex: 0, setIndex: 0 });
    expect(r.session.exercises[0]!.sets[1]!.completedAt).toBeUndefined();
  });

  it("S16: editing a saved workout keeps completedAt and starts no timer", () => {
    const { ctx, clock } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = setCompleted(s, 0, 0, true, ctx).session;
    const original = s.exercises[0]!.sets[0]!.completedAt;
    clock.advance(500);
    s = setCompleted(s, 0, 0, false, ctx, { editingSavedWorkout: true }).session;
    const r = setCompleted(s, 0, 0, true, ctx, { editingSavedWorkout: true });
    expect(r.session.exercises[0]!.sets[0]!.completedAt).toBe(original);
    expect(r.startRestTimerSeconds).toBeUndefined();
  });

  it("fills only the fields required by the exercise kind", () => {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), plank, ctx);
    s = updateSetValues(s, 0, 0, { durationSeconds: 45 });
    s = setCompleted(s, 0, 0, true, ctx).session;
    expect(s.exercises[0]!.sets[0]!.values).toEqual({ durationSeconds: 45 });
    let p = addExercise(startEmptySession(ctx), pushup, ctx);
    p = setCompleted(p, 0, 0, true, ctx).session;
    expect(p.exercises[0]!.sets[0]!.values).toEqual({ reps: 0 });
  });

  it("rejects an invalid index", () => {
    const { ctx } = makeCtx();
    const s = addExercise(startEmptySession(ctx), bench, ctx);
    expect(() => setCompleted(s, 3, 0, true, ctx)).toThrowError(/Invalid/);
  });
});

describe("S9 supersets", () => {
  function three() {
    const { ctx } = makeCtx();
    let s = startEmptySession(ctx);
    for (const e of [bench, squat, dbPress]) s = addExercise(s, e, ctx);
    return s;
  }
  it("allocates max+1 and joins an existing group", () => {
    let s = three();
    s = addToSuperset(s, 0, 1);
    expect(s.exercises.map((e) => e.supersetGroup)).toEqual([0, 0, undefined]);
    s = addToSuperset(s, 2, 0);
    expect(s.exercises.map((e) => e.supersetGroup)).toEqual([0, 0, 0]);
  });
  it("a pair dissolves when one member leaves; a trio only loses the leaver", () => {
    let s = three();
    s = addToSuperset(s, 0, 1);
    expect(removeFromSuperset(s, 0).exercises.map((e) => e.supersetGroup)).toEqual([undefined, undefined, undefined]);
    s = addToSuperset(s, 2, 0);
    expect(removeFromSuperset(s, 0).exercises.map((e) => e.supersetGroup)).toEqual([undefined, 0, 0]);
  });
  it("a new group gets a fresh id above existing ones", () => {
    const { ctx } = makeCtx();
    let s = startEmptySession(ctx);
    for (const e of [bench, squat, dbPress, plank]) s = addExercise(s, e, ctx);
    s = addToSuperset(s, 0, 1);
    s = addToSuperset(s, 2, 3);
    expect(s.exercises.map((e) => e.supersetGroup)).toEqual([0, 0, 1, 1]);
  });
});

describe("S10 placeholders", () => {
  it("uses the last matching set from history by type and index within type", () => {
    const history = buildHistoryIndex([
      workout({ id: "old", endedAt: 1, exercises: [lift(bench, [{ weightKg: 70, reps: 10 }])] }),
      workout({
        id: "new",
        endedAt: 2,
        exercises: [lift(bench, [{ type: "warmup", weightKg: 40, reps: 10 }, { weightKg: 80, reps: 6 }, { weightKg: 82.5, reps: 5 }])],
      }),
    ]);
    const { ctx } = makeCtx({ history });
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    expect(placeholderFor(s, 0, 0, history)).toEqual({ weightKg: 40, reps: 10 });
    expect(placeholderFor(s, 0, 1, history)).toEqual({ weightKg: 80, reps: 6 });
    expect(placeholderFor(s, 0, 2, history)).toEqual({ weightKg: 82.5, reps: 5 });
    s = addSet(s, 0, ctx);
    expect(placeholderFor(s, 0, 3, history)).toEqual({ weightKg: 82.5, reps: 5 });
  });

  it("falls back to the previous set in the same exercise, then to nothing", () => {
    const { ctx } = makeCtx();
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = addSet(s, 0, ctx);
    expect(placeholderFor(s, 0, 1, ctx.history)).toEqual({});
    s = updateSetValues(s, 0, 0, { weightKg: 60, reps: 10 });
    expect(placeholderFor(s, 0, 1, ctx.history)).toEqual({ weightKg: 60, reps: 10 });
  });

  it("matches repeated exercises by occurrence index", () => {
    const history = buildHistoryIndex([
      workout({ id: "w", endedAt: 5, exercises: [lift(bench, [{ weightKg: 100, reps: 5 }]), lift(bench, [{ weightKg: 60, reps: 12 }])] }),
    ]);
    const { ctx } = makeCtx({ history });
    let s = addExercise(startEmptySession(ctx), bench, ctx);
    s = addExercise(s, bench, ctx);
    expect(placeholderFor(s, 0, 0, history)).toEqual({ weightKg: 100, reps: 5 });
    expect(placeholderFor(s, 1, 0, history)).toEqual({ weightKg: 60, reps: 12 });
  });

  it("a routine target overrides the history placeholder", () => {
    const history = buildHistoryIndex([workout({ id: "w", endedAt: 5, exercises: [lift(bench, [{ weightKg: 100, reps: 5 }])] })]);
    const { ctx } = makeCtx({ history });
    const s = startSessionFromRoutine(
      { routine: { id: "r", version: 1, nameAtTime: "R" }, exercises: [{ exercise: bench, restSeconds: 90, sets: [{ type: "normal", target: { reps: 8 } }] }] },
      ctx,
    );
    expect(placeholderFor(s, 0, 0, history)).toEqual({ weightKg: 100, reps: 8 });
  });

  it("ignores deleted workouts", () => {
    const history = buildHistoryIndex([workout({ id: "w", endedAt: 5, deleted: true, exercises: [lift(bench, [{ weightKg: 100, reps: 5 }])] })]);
    const { ctx } = makeCtx({ history });
    const s = addExercise(startEmptySession(ctx), bench, ctx);
    expect(placeholderFor(s, 0, 0, history)).toEqual({});
  });
});

describe("S13 draft serialization", () => {
  it("round-trips", () => {
    const { ctx } = makeCtx();
    const s = setCompleted(addExercise(startEmptySession(ctx), bench, ctx), 0, 0, true, ctx).session;
    expect(parseSession(serializeSession(s))).toEqual(s);
  });
  it("throws CorruptDraft for invalid JSON, wrong version or bad shape", () => {
    expect(() => parseSession("{nope")).toThrowError(/not valid JSON/);
    expect(() => parseSession(JSON.stringify({ schemaVersion: 2 }))).toThrowError(/unexpected shape/);
    expect(() => parseSession(JSON.stringify({ schemaVersion: 1, id: "x", startedAt: 1, timeEvents: [], exercises: [{ id: "e", exercise: { exerciseId: "b" }, sets: [{ type: 1 }] }] }))).toThrow();
    try {
      parseSession("null");
    } catch (e) {
      expect((e as { code: string }).code).toBe("CorruptDraft");
    }
  });
});
