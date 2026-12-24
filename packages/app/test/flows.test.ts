import { describe, expect, it } from "vitest";
import { serializeSession, type CompletedWorkout, type IdGenerator, type Recommendation } from "@ascend/domain";
import { createMemoryStorage } from "@ascend/storage";
import { createAppServices } from "../src";

class Clock {
  constructor(public t = Date.UTC(2024, 0, 1, 12)) {}
  now() {
    return this.t;
  }
  advance(sec: number) {
    this.t += sec * 1000;
  }
}

function setup() {
  let n = 0;
  const ids: IdGenerator = { next: () => `id-${++n}` };
  const clock = new Clock();
  const storage = createMemoryStorage();
  const app = createAppServices({ storage, clock, ids });
  return { app, clock, storage };
}

const BENCH = "lib:barbell-bench-press";
const SQUAT = "lib:back-squat";

async function doSet(app: ReturnType<typeof setup>["app"], clock: Clock, i: number, j: number, weightKg: number, reps: number) {
  await app.session.updateValues(i, j, { weightKg, reps });
  clock.advance(60);
  return app.session.complete(i, j, true);
}

describe("a coach swap for one workout", () => {
  const DB_BENCH = "lib:dumbbell-bench-press";
  async function withSwap(newExerciseId = DB_BENCH) {
    const env = setup();
    await env.app.profile.save({ availableEquipment: ["barbell", "dumbbell"] });
    const target = { weightKg: 60, reps: 8 };
    const routine = await env.app.routines.create({ name: "Push", exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [0, 1].map(() => ({ type: "normal" as const, target })) }] });
    const rec: Recommendation = {
      id: "rec", createdAt: 1, kind: "swap_exercise", title: "Swap", summary: "", rationale: "", evidence: [], assumptions: [], confidence: "medium",
      changes: [{ op: "swap_exercise", routineId: routine.id, rowId: routine.exercises[0]!.id, newExerciseId }],
      basedOn: { [routine.id]: routine.version }, status: "proposed", model: { provider: "openrouter", model: "m", promptVersion: "1" },
    };
    await env.storage.recommendations.save(rec);
    return { ...env, routine };
  }

  it("changes the workout in progress and never the routine, also after finishing", async () => {
    const { app, clock, routine } = await withSwap();
    await app.session.start({ kind: "routine", routineId: routine.id });
    const { session, recommendation } = await app.recommendations.applyToWorkout("rec");
    expect(session.exercises.map((e) => [e.exercise.exerciseId, e.sets.length, e.restSeconds])).toEqual([[DB_BENCH, 2, 90]]);
    expect(recommendation).toMatchObject({ status: "applied", appliedTo: "workout" });
    expect((await app.recommendations.list())[0]).toEqual(recommendation);
    await doSet(app, clock, 0, 0, 24, 10);
    await doSet(app, clock, 0, 1, 24, 10);
    const { workout } = await app.session.finish();
    expect(workout.exercises[0]!.exercise.exerciseId).toBe(DB_BENCH);
    expect(await app.routines.get(routine.id)).toEqual(routine);
  });

  it("never replaces an exercise with a completed set", async () => {
    const { app, clock, routine } = await withSwap();
    await app.session.start({ kind: "routine", routineId: routine.id });
    await doSet(app, clock, 0, 0, 60, 8);
    await expect(app.recommendations.applyToWorkout("rec")).rejects.toThrow();
    expect((await app.session.current()).session!.exercises[0]!.sets[0]!.completed).toBe(true);
    expect((await app.recommendations.list())[0]!.status).toBe("proposed");
  });

  it("is refused without a workout, twice, or for another muscle", async () => {
    const { app, routine } = await withSwap();
    await expect(app.recommendations.applyToWorkout("rec")).rejects.toThrow();
    await app.session.start({ kind: "routine", routineId: routine.id });
    await app.recommendations.applyToWorkout("rec");
    await expect(app.recommendations.applyToWorkout("rec")).rejects.toThrow();
    const other = await withSwap(SQUAT);
    await other.app.session.start({ kind: "routine", routineId: other.routine.id });
    await expect(other.app.recommendations.applyToWorkout("rec")).rejects.toThrow();
  });
});

describe("keeping a shared workout", () => {
  const shared = (exercises: Array<{ exerciseId: string; name: string }>) =>
    ({
      id: "t", title: "Push", notes: "", startedAt: 1, endedAt: 2, createdAt: 2, durationSeconds: 1, schemaVersion: 1,
      exercises: exercises.map((e) => ({
        exercise: { ...e, kind: "weight_reps", equipment: "machine", primaryMuscle: "chest", secondaryMuscles: [] },
        restSeconds: 60, notes: "", sets: [{ type: "normal", weightKg: 80, reps: 8 }],
      })),
    }) as CompletedWorkout;

  it("keeps the exercises, sets and reps, never the other person's loads", async () => {
    const { app } = setup();
    const r = await app.routines.createFromShared(shared([{ exerciseId: BENCH, name: "Bench Press" }]), "Push");
    expect(r.exercises.map((e) => [e.exerciseId, e.restSeconds, e.sets.map((s) => s.target)])).toEqual([[BENCH, 60, [{ repRange: { min: 6, max: 10 } }]]]);
  });

  it("creates an exercise only the other person had, once", async () => {
    const { app, storage } = setup();
    const w = shared([{ exerciseId: "custom:theirs", name: "Chest Thing" }, { exerciseId: "custom:theirs", name: "Chest Thing" }]);
    const first = await app.routines.createFromShared(w, "A");
    const again = await app.routines.createFromShared(w, "B");
    const mine = await storage.exercises.list();
    expect(mine.map((e) => e.name)).toEqual(["Chest Thing"]);
    expect([...first.exercises, ...again.exercises].map((e) => e.exerciseId)).toEqual(Array(4).fill(mine[0]!.id));
  });

  it("leaves nothing behind when the routine is refused", async () => {
    const { app, storage } = setup();
    await expect(app.routines.createFromShared(shared([{ exerciseId: "custom:x", name: "Thing" }]), "  ")).rejects.toThrow();
    expect(await storage.exercises.list()).toEqual([]);
  });
});

describe("end-to-end workout flows", () => {
  it("empty workout: log, finish, appear in history, clear the draft", async () => {
    const { app, clock } = setup();
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(BENCH);
    clock.advance(30);
    const r = await doSet(app, clock, 0, 0, 80, 8);
    expect(r.startRestTimerSeconds).toBe(90);
    await app.session.title("Chest day");
    clock.advance(1800);
    const report = await app.session.finish();
    expect(report.alreadySaved).toBe(false);
    expect(report.workout.title).toBe("Chest day");
    expect((await app.session.current()).session).toBeUndefined();
    const list = await app.history.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.exercises[0]!.exercise.name).toBe("Bench Press (Barbell)");
    expect(list[0]!.exercises[0]!.sets[0]).toMatchObject({ weightKg: 80, reps: 8 });
  });

  it("S1: only one active workout; discard clears it", async () => {
    const { app } = setup();
    await app.session.start({ kind: "empty" });
    await expect(app.session.start({ kind: "empty" })).rejects.toThrow(/already in progress/);
    await app.session.discard();
    expect((await app.session.current()).session).toBeUndefined();
    await app.session.start({ kind: "empty" });
  });

  it("commands without a session fail cleanly", async () => {
    const { app } = setup();
    await expect(app.session.addExercise(BENCH)).rejects.toThrow(/no workout in progress/);
    await expect(app.session.finish()).rejects.toThrow(/no workout in progress/);
  });

  it("S13: the draft survives a 'restart' and a corrupt draft is discarded with a notice", async () => {
    const { app, storage } = setup();
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(BENCH);
    const reopened = createAppServices({ storage, clock: new Clock(), ids: { next: () => "z" } });
    expect((await reopened.session.current()).session!.exercises).toHaveLength(1);
    await storage.session.save("{broken");
    const after = await reopened.session.current();
    expect(after.session).toBeUndefined();
    expect(after.recovered).toMatch(/not valid JSON/);
    expect(await storage.session.load()).toBeUndefined();
    await reopened.session.start({ kind: "empty" });
  });

  it("routine flow: start from routine, targets are placeholders, finish writes back a new routine version and advances the program", async () => {
    const { app, clock } = setup();
    const routine = await app.routines.create({
      name: "Push A",
      exercises: [{ exerciseId: BENCH, restSeconds: 120, notes: "", sets: [{ type: "normal", target: { repRange: { min: 8, max: 10 }, weightKg: 60 } }, { type: "normal", target: { repRange: { min: 8, max: 10 }, weightKg: 60 } }] }],
    });
    const other = await app.routines.create({ name: "Legs", exercises: [{ exerciseId: SQUAT, restSeconds: 150, notes: "", sets: [{ type: "normal", target: { reps: 5, weightKg: 100 } }] }] });
    const program = await app.routines.createProgram({ name: "Split", routineIds: [routine.id, other.id] });

    const { session, fellBackToEmpty } = await app.session.start({ kind: "routine", routineId: routine.id, program: { programId: program.id, slotIndex: 0 } });
    expect(fellBackToEmpty).toBe(false);
    expect(session.title).toBe("Push A");
    expect(session.exercises[0]!.sets[0]!.values).toEqual({});

    // Complete without typing anything: placeholders from the routine fill the values (S8).
    const first = await app.session.complete(0, 0, true);
    expect(first.session.exercises[0]!.sets[0]!.values).toEqual({ weightKg: 60, reps: 8 });
    // Beat the target on set 2.
    await app.session.updateValues(0, 1, { weightKg: 62.5, reps: 8 });
    await app.session.complete(0, 1, true);
    clock.advance(2400);

    const report = await app.session.finish();
    expect(report.routineUpdated!.version).toBe(2);
    expect(report.routineUpdated!.exercises[0]!.sets.map((s) => s.target.weightKg)).toEqual([60, 62.5]);
    expect(report.programAdvanced!.nextIndex).toBe(1);

    // Routine edit did not change history, and history keeps the routine version it started from (R4).
    const w = (await app.history.list())[0]!;
    expect(w.routineRef).toEqual({ id: routine.id, version: 1, nameAtTime: "Push A" });
    expect(w.exercises[0]!.sets[1]).toMatchObject({ weightKg: 62.5 });
    expect((await app.routines.versions(routine.id)).map((v) => v.version)).toEqual([1, 2]);
    expect((await app.routines.nextInProgram(program.id)).routine!.name).toBe("Legs");
  });

  it("R5 can be turned off in the profile", async () => {
    const { app, clock } = setup();
    await app.profile.save({ autoUpdateRoutine: false });
    const r = await app.routines.create({ name: "R", exercises: [{ exerciseId: BENCH, restSeconds: 60, notes: "", sets: [{ type: "normal", target: { reps: 5, weightKg: 50 } }] }] });
    await app.session.start({ kind: "routine", routineId: r.id });
    await app.session.updateValues(0, 0, { weightKg: 70, reps: 5 });
    await app.session.complete(0, 0, true);
    clock.advance(1000);
    const report = await app.session.finish();
    expect(report.routineUpdated).toBeUndefined();
    expect((await app.routines.get(r.id))!.version).toBe(1);
  });

  it("skips the write-back when the routine changed while the workout was in progress", async () => {
    const { app, clock } = setup();
    const r = await app.routines.create({ name: "R", exercises: [{ exerciseId: BENCH, restSeconds: 60, notes: "", sets: [{ type: "normal", target: { reps: 5, weightKg: 50 } }] }] });
    await app.session.start({ kind: "routine", routineId: r.id });
    await app.session.updateValues(0, 0, { weightKg: 70, reps: 5 });
    await app.session.complete(0, 0, true);
    await app.routines.revise(r.id, (d) => void (d.name = "R2"));
    clock.advance(1000);
    const report = await app.session.finish();
    expect(report.routineUpdated).toBeUndefined();
    expect((await app.routines.get(r.id))!.version).toBe(2);
  });

  it("falls back to an empty workout when the routine is missing or archived", async () => {
    const { app } = setup();
    const missing = await app.session.start({ kind: "routine", routineId: "ghost" });
    expect(missing.fellBackToEmpty).toBe(true);
    await app.session.discard();
    const r = await app.routines.create({ name: "R" });
    await app.routines.archive(r.id);
    expect((await app.session.start({ kind: "routine", routineId: r.id })).fellBackToEmpty).toBe(true);
  });

  it("S10: the next workout shows the previous performance as placeholders", async () => {
    const { app, clock } = setup();
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(BENCH);
    await doSet(app, clock, 0, 0, 80, 6);
    clock.advance(600);
    await app.session.finish();

    clock.advance(86_400);
    await app.session.start({ kind: "empty" });
    const s = await app.session.addExercise(BENCH);
    expect(s.exercises[0]!.restSeconds).toBe(90);
    const done = await app.session.complete(0, 0, true);
    expect(done.session.exercises[0]!.sets[0]!.values).toEqual({ weightKg: 80, reps: 6 });
  });

  it("H3: a retried finish after a crash between save and clear does not duplicate or double-update", async () => {
    const { app, clock, storage } = setup();
    const r = await app.routines.create({ name: "R", exercises: [{ exerciseId: BENCH, restSeconds: 60, notes: "", sets: [{ type: "normal", target: { reps: 5, weightKg: 50 } }] }] });
    const { session } = await app.session.start({ kind: "routine", routineId: r.id });
    await app.session.updateValues(0, 0, { weightKg: 70, reps: 5 });
    const done = await app.session.complete(0, 0, true);
    clock.advance(1000);
    const saved = serializeSession(done.session);
    await app.session.finish();
    await storage.session.save(saved); // simulate the draft that was not cleared before the crash
    const retry = await app.session.finish();
    expect(retry.alreadySaved).toBe(true);
    expect(retry.routineUpdated).toBeUndefined();
    expect(await app.history.list()).toHaveLength(1);
    expect((await app.routines.get(r.id))!.version).toBe(2);
    expect(session.id).toBe((await app.history.list())[0]!.id);
  });

  it("finishing an empty workout fails and keeps the draft so nothing is lost", async () => {
    const { app } = setup();
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(BENCH);
    await expect(app.session.finish()).rejects.toThrow(/no completed sets/);
    expect((await app.session.current()).session).toBeDefined();
  });
});

describe("history, records and stats through the services", () => {
  async function seed() {
    const ctx = setup();
    const { app, clock } = ctx;
    for (const [w, reps] of [[80, 8], [82.5, 8], [85, 6]] as const) {
      await app.session.start({ kind: "empty" });
      await app.session.addExercise(BENCH);
      await doSet(app, clock, 0, 0, w, reps);
      clock.advance(1200);
      await app.session.finish();
      clock.advance(3 * 86_400);
    }
    return ctx;
  }

  it("records and progress come from history", async () => {
    const { app } = await seed();
    const rec = await app.history.records(BENCH);
    expect(rec.best_weight!.value).toBe(85);
    const prog = await app.history.progress(BENCH);
    expect(prog.metric).toBe("one_rm");
    expect(prog.points).toHaveLength(3);
    expect(prog.points[2]!.value).toBeGreaterThan(prog.points[0]!.value);
  });

  it("stats: totals, streak and distribution", async () => {
    const { app } = await seed();
    const stats = await app.history.stats();
    expect(stats.totalWorkouts).toBe(3);
    expect(stats.streakWeeks).toBeGreaterThanOrEqual(1);
    expect(stats.muscleDistribution.chest).toBeGreaterThan(0);
  });

  it("H2: a user revision is auditable; deleting is a soft delete; the draft index is refreshed", async () => {
    const { app } = await seed();
    const w = (await app.history.list())[0]!;
    const edited = await app.history.revise(w.id, (d) => void (d.exercises[0]!.sets[0]!.reps = 7), "typo");
    expect(edited.exercises[0]!.sets[0]!.reps).toBe(7);
    const revs = await app.deps.storage.history.listRevisions(w.id);
    expect(revs).toHaveLength(1);
    expect(revs[0]).toMatchObject({ actor: "user", reason: "typo", kind: "edit" });
    await expect(app.history.revise(w.id, (d) => void (d.exercises = []))).rejects.toThrow(/at least one exercise/);
    await expect(app.history.revise(w.id, (d) => void (d.exercises[0]!.sets[0]!.reps = -1))).rejects.toThrow(/non-negative/);
    await app.history.remove(w.id, "duplicate");
    expect(await app.history.list()).toHaveLength(2);
    expect((await app.history.get(w.id))!.deleted).toBe(true);
    await expect(app.history.remove(w.id)).rejects.toThrow(/not found/i);
  });
});

describe("exercise and routine management", () => {
  it("custom exercises appear in search and can be archived; built-ins cannot", async () => {
    const { app } = setup();
    const c = await app.exercises.createCustom({ name: "Jefferson Squat", kind: "weight_reps", equipment: "barbell", primaryMuscle: "quadriceps" });
    expect((await app.exercises.search({ query: "jefferson" }))[0]!.id).toBe(c.id);
    await app.exercises.archive(c.id);
    expect(await app.exercises.search({ query: "jefferson" })).toHaveLength(0);
    await expect(app.exercises.archive(BENCH)).rejects.toThrow(/Built-in/);
  });

  it("folders, reorder and duplicate", async () => {
    const { app } = setup();
    const a = await app.routines.create({ name: "A" });
    const b = await app.routines.create({ name: "B" });
    const c = await app.routines.create({ name: "C" });
    expect((await app.routines.list()).map((r) => r.name)).toEqual(["A", "B", "C"]);
    await app.routines.reorder(c.id, 0);
    expect((await app.routines.list()).map((r) => r.name)).toEqual(["C", "A", "B"]);
    const f = await app.routines.createFolder("Upper");
    await app.routines.moveToFolder(a.id, f.id);
    expect((await app.routines.get(a.id))!.folderId).toBe(f.id);
    await expect(app.routines.moveToFolder(a.id, "ghost")).rejects.toThrow(/not found/i);
    await app.routines.deleteFolder(f.id);
    expect((await app.routines.get(a.id))!.folderId).toBeUndefined();
    const copy = await app.routines.duplicate(b.id);
    expect(copy.name).toBe("B (copy)");
  });

  it("delete a routine: versions go, workouts stay untouched, programs drop its slots, folders stay", async () => {
    const { app, clock, storage } = setup();
    const f = await app.routines.createFolder("Upper");
    const push = await app.routines.create({ name: "Push", folderId: f.id, exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8, weightKg: 60 } }] }] });
    const legs = await app.routines.create({ name: "Legs" });
    const split = await app.routines.createProgram({ name: "Split", routineIds: [push.id, legs.id] });
    const solo = await app.routines.createProgram({ name: "Push only", routineIds: [push.id] });
    await app.session.start({ kind: "routine", routineId: push.id });
    await doSet(app, clock, 0, 0, 62.5, 9);
    clock.advance(900);
    const { workout } = await app.session.finish();
    const before = JSON.stringify(await storage.history.listWorkouts());

    const { keys } = await app.routines.delete(push.id);
    expect(keys).toEqual([`routine:${push.id}`, `routine_version:${push.id}:1`, `routine_version:${push.id}:2`]);
    expect(await app.routines.get(push.id)).toBeUndefined();
    expect(await app.routines.versions(push.id)).toEqual([]);
    expect(JSON.stringify(await storage.history.listWorkouts())).toBe(before);
    expect((await app.history.get(workout.id))!.routineRef?.id).toBe(push.id);
    expect((await app.routines.programs()).map((p) => [p.id, p.slots.map((s) => s.routineId)])).toEqual([[split.id, [legs.id]]]);
    expect(await storage.programs.get(solo.id)).toBeUndefined();
    expect((await app.routines.folders()).map((x) => x.name)).toEqual(["Upper"]);
    await expect(app.routines.delete(push.id)).rejects.toThrow(/not found/i);
  });

  it("refuses to delete the routine of the workout in progress, or one in its program", async () => {
    const { app } = setup();
    const push = await app.routines.create({ name: "Push", exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8 } }] }] });
    const legs = await app.routines.create({ name: "Legs" });
    const other = await app.routines.create({ name: "Other" });
    const program = await app.routines.createProgram({ name: "Split", routineIds: [push.id, legs.id] });
    await app.session.start({ kind: "routine", routineId: push.id, program: { programId: program.id, slotIndex: 0 } });
    await expect(app.routines.delete(push.id)).rejects.toThrow(/workout in progress/);
    await expect(app.routines.delete(legs.id)).rejects.toThrow(/workout in progress/);
    expect(await app.routines.get(push.id)).toBeDefined();
    expect((await app.routines.programs())[0]!.slots).toHaveLength(2);
    await app.routines.delete(other.id);
    await app.session.discard();
    await app.routines.delete(push.id);
    expect((await app.routines.list()).map((r) => r.name)).toEqual(["Legs"]);
  });

  it("save a completed workout as a routine", async () => {
    const { app, clock } = setup();
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(BENCH);
    await doSet(app, clock, 0, 0, 80, 8);
    clock.advance(900);
    const { workout } = await app.session.finish();
    const r = await app.routines.createFromWorkout(workout, "Bench day");
    expect(r.exercises[0]!.sets[0]!.target).toMatchObject({ repRange: { min: 6, max: 10 }, weightKg: 80 });
  });

  it("a routine stored with a single number of reps is read with a range, and saved so with its next version (R9)", async () => {
    const { app, storage } = setup();
    const r = await app.routines.create({ name: "Old", exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: {} }] }] });
    const old = structuredClone(r);
    old.version = 2;
    old.exercises[0]!.sets[0]!.target = { reps: 10, weightKg: 60 };
    await storage.routines.saveVersion(old);
    const range = { repRange: { min: 8, max: 12 }, weightKg: 60 };
    expect((await app.routines.get(r.id))!.exercises[0]!.sets[0]!.target).toEqual(range);
    expect((await app.routines.list())[0]!.exercises[0]!.sets[0]!.target).toEqual(range);
    expect((await storage.routines.get(r.id))!.exercises[0]!.sets[0]!.target.reps).toBe(10);
    await app.routines.revise(r.id, (d) => void (d.name = "New"));
    expect((await storage.routines.get(r.id))!.exercises[0]!.sets[0]!.target).toEqual(range);
  });

  it("profile validation", async () => {
    const { app } = setup();
    await expect(app.profile.save({ weekStartsOn: 9 })).rejects.toThrow();
    await expect(app.profile.save({ bodyweightKg: -1 })).rejects.toThrow();
    expect((await app.profile.save({ weightUnit: "lb" })).weightUnit).toBe("lb");
  });

  it("display name is cleaned on save and cleared when blank", async () => {
    const { app } = setup();
    expect((await app.profile.save({ displayName: "  Ana ​  Lima " })).displayName).toBe("Ana Lima");
    expect((await app.profile.get()).displayName).toBe("Ana Lima");
    expect((await app.profile.save({ weightUnit: "lb" })).displayName).toBe("Ana Lima");
    const cleared = await app.profile.save({ displayName: "   " });
    expect(cleared.displayName).toBeUndefined();
    expect("displayName" in (await app.profile.get())).toBe(false);
  });
});

describe("session edits", () => {
  it("never loses a value when a cell commit and a checkbox tap run at the same time", async () => {
    const { app } = setup();
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(BENCH);
    // Fired together, as on blur + tap: both must land.
    await Promise.all([app.session.updateValues(0, 0, { weightKg: 100, reps: 5 }), app.session.complete(0, 0, true)]);
    const { session } = await app.session.current();
    expect(session!.exercises[0]!.sets[0]).toMatchObject({ completed: true, values: { weightKg: 100, reps: 5 } });
  });
});

describe("routine write-back", () => {
  it("matches sets by their routine position, so a skipped warm-up keeps its weight", async () => {
    const { app } = setup();
    const r = await app.routines.create({
      name: "Bench day",
      exercises: [
        {
          exerciseId: BENCH,
          restSeconds: 90,
          notes: "",
          sets: [
            { type: "warmup", target: { reps: 10, weightKg: 20 } },
            { type: "normal", target: { reps: 5, weightKg: 100 } },
            { type: "normal", target: { reps: 5, weightKg: 100 } },
          ],
        },
      ],
    });
    await app.session.start({ kind: "routine", routineId: r.id });
    // warm-up (set 0) skipped
    await app.session.updateValues(0, 1, { weightKg: 110, reps: 5 });
    await app.session.complete(0, 1, true);
    await app.session.updateValues(0, 2, { weightKg: 110, reps: 4 });
    await app.session.complete(0, 2, true);
    const report = await app.session.finish({ acknowledgeLongWorkout: true });
    expect(report.routineUpdated).toBeDefined();
    const sets = (await app.routines.get(r.id))!.exercises[0]!.sets.map((s) => s.target);
    expect(sets).toEqual([{ reps: 10, weightKg: 20 }, { repRange: { min: 4, max: 6 }, weightKg: 110 }, { repRange: { min: 4, max: 6 }, weightKg: 110 }]);
  });
});

describe("cluster and back-off sets", () => {
  it("cluster blocks persist in the draft, start the short rest and are saved with the workout", async () => {
    const { app, clock } = setup();
    await app.session.start({ kind: "empty" });
    await app.session.addExercise(BENCH);
    await app.session.setType(0, 0, "cluster");
    await app.session.updateValues(0, 0, { weightKg: 70 });
    const a = await app.session.clusterBlock(0, 0, 5);
    expect(a.startRestTimerSeconds).toBe(20);
    clock.advance(25);
    await app.session.clusterBlock(0, 0, 3);
    clock.advance(25);
    await app.session.clusterBlock(0, 0, 2);
    await app.session.removeClusterBlock(0, 0);
    const draft = (await app.session.current()).session!;
    expect(draft.exercises[0]!.sets[0]).toMatchObject({ type: "cluster", blocks: [5, 3], values: { weightKg: 70, reps: 8 } });

    const done = await app.session.complete(0, 0, true);
    expect(done.startRestTimerSeconds).toBe(90);
    clock.advance(1800);
    await app.session.finish();
    const saved = (await app.history.list())[0]!.exercises[0]!.sets[0]!;
    expect(saved).toMatchObject({ type: "cluster", weightKg: 70, reps: 8, blocks: [5, 3] });
  });

  it("a routine with a back-off and a cluster set starts, logs and writes the loads back by position", async () => {
    const { app, clock } = setup();
    const r = await app.routines.create({
      name: "Push",
      exercises: [
        {
          exerciseId: BENCH,
          restSeconds: 120,
          notes: "",
          sets: [
            { type: "normal", target: { repRange: { min: 6, max: 8 }, weightKg: 80 } },
            { type: "backoff", target: { repRange: { min: 8, max: 12 }, weightKg: 65 } },
            { type: "cluster", target: { weightKg: 70 } },
          ],
        },
      ],
    });
    await app.session.start({ kind: "routine", routineId: r.id });
    const s = (await app.session.current()).session!;
    expect(s.exercises[0]!.sets.map((x) => x.type)).toEqual(["normal", "backoff", "cluster"]);
    await doSet(app, clock, 0, 0, 82.5, 6);
    await doSet(app, clock, 0, 1, 67.5, 9);
    await app.session.updateValues(0, 2, { weightKg: 72.5 });
    await app.session.clusterBlock(0, 2, 4);
    await app.session.clusterBlock(0, 2, 3);
    await app.session.complete(0, 2, true);
    clock.advance(1800);
    const report = await app.session.finish();
    expect(report.routineUpdated).toBeDefined();
    const next = (await app.routines.get(r.id))!;
    expect(next.exercises[0]!.sets.map((x) => [x.type, x.target.weightKg])).toEqual([["normal", 82.5], ["backoff", 67.5], ["cluster", 72.5]]);
    expect(next.exercises[0]!.sets[2]!.target.repRange).toEqual({ min: 6, max: 8 });
  });
});
