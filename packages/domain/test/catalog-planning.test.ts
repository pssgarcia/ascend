import { describe, expect, it } from "vitest";
import {
  BUILTIN_EXERCISES,
  advanceProgram,
  removeRoutineFromProgram,
  archiveRoutine,
  createCustomExercise,
  createFolder,
  createProgram,
  createRoutine,
  duplicateRoutine,
  moveItem,
  nextProgramSlot,
  normalizeText,
  recentExerciseIds,
  refreshRoutineFromWorkout,
  removeFolder,
  renameFolder,
  reviseRoutine,
  routineToSeed,
  groupMuscles,
  searchExercises,
  simplifiedGroup,
  startSessionFromRoutine,
  suggestKind,
  toSnapshot,
  updateCustomExercise,
  withRepRanges,
  type PrescribedSet,
  type Routine,
} from "../src";
import { bench, FakeClock, lift, makeCtx, seqIds, squat, workout } from "./helpers";

const plan = () => ({ clock: new FakeClock(), ids: seqIds("p") });

describe("catalog C1-C5", () => {
  it("the starter library is internally consistent and uses only known kinds", () => {
    const ids = new Set(BUILTIN_EXERCISES.map((e) => e.id));
    expect(ids.size).toBe(BUILTIN_EXERCISES.length);
    expect(BUILTIN_EXERCISES.length).toBeGreaterThan(50);
    expect(BUILTIN_EXERCISES.every((e) => !e.isCustom && !e.archived)).toBe(true);
  });

  it("C4: custom exercise validation", () => {
    const ids = seqIds("c");
    const ok = createCustomExercise({ name: "  Cable Pullover ", kind: "weight_reps", equipment: "machine", primaryMuscle: "lats", secondaryMuscles: ["lats", "chest"] }, ids);
    expect(ok.name).toBe("Cable Pullover");
    expect(ok.secondaryMuscles).toEqual(["chest"]);
    expect(ok.isCustom).toBe(true);
    expect(() => createCustomExercise({ name: "", kind: "weight_reps", equipment: "machine", primaryMuscle: "lats" }, ids)).toThrow();
    expect(() => createCustomExercise({ name: "x".repeat(101), kind: "weight_reps", equipment: "machine", primaryMuscle: "lats" }, ids)).toThrow();
    expect(() => createCustomExercise({ name: "Stairs", kind: "floors_duration", equipment: "machine", primaryMuscle: "cardio" }, ids)).toThrow();
  });

  it("C3: kind is immutable and built-ins cannot be edited", () => {
    const ids = seqIds("c");
    const c = createCustomExercise({ name: "A", kind: "reps_only", equipment: "none", primaryMuscle: "chest" }, ids);
    const u = updateCustomExercise(c, { name: "B" });
    expect(u.kind).toBe("reps_only");
    expect(() => updateCustomExercise(BUILTIN_EXERCISES[0]!, { name: "Hack" })).toThrow();
  });

  it("suggests kinds from equipment and muscle", () => {
    expect(suggestKind("barbell", "chest")).toBe("weight_reps");
    expect(suggestKind("none", "chest")).toBe("reps_only");
    expect(suggestKind("none", "cardio")).toBe("weight_reps");
  });

  it("C5: search is accent/case/plural insensitive and ranks prefixes first", () => {
    expect(normalizeText("  Tríceps  Extensión ")).toBe("triceps extension");
    const r = searchExercises(BUILTIN_EXERCISES, { query: "squats" });
    expect(r[0]!.name).toMatch(/squat/i);
    expect(r.every((e) => /squat/i.test(e.name))).toBe(true);
    const bp = searchExercises(BUILTIN_EXERCISES, { query: "bench press" });
    expect(bp[0]!.name).toMatch(/^Bench Press/);
  });

  it("C5: filters by muscle and equipment and honors aliases and archived", () => {
    const chestBarbell = searchExercises(BUILTIN_EXERCISES, { muscles: ["chest"], equipment: ["barbell"] });
    expect(chestBarbell.length).toBeGreaterThan(0);
    expect(chestBarbell.every((e) => e.equipment === "barbell")).toBe(true);
    expect(searchExercises(BUILTIN_EXERCISES, { query: "military" })[0]!.name).toMatch(/Overhead Press/);
    const archived = [{ ...BUILTIN_EXERCISES[0]!, archived: true }];
    expect(searchExercises(archived, { query: "bench" })).toHaveLength(0);
    expect(searchExercises(archived, { query: "bench", includeArchived: true })).toHaveLength(1);
  });

  it("C5: muscle filters match the primary muscle only", () => {
    const shoulders = searchExercises(BUILTIN_EXERCISES, { muscles: groupMuscles("shoulders") });
    expect(shoulders.length).toBeGreaterThan(0);
    expect(shoulders.every((e) => simplifiedGroup(e.primaryMuscle) === "shoulders")).toBe(true);
    expect(shoulders.some((e) => e.id === "lib:barbell-bench-press")).toBe(false);
    expect(groupMuscles("back")).toContain("lower_back");
  });

  it("recent exercises are unique and capped", () => {
    const ws = [{ exercises: [{ exercise: { exerciseId: "a" } }, { exercise: { exerciseId: "b" } }] }, { exercises: [{ exercise: { exerciseId: "a" } }, { exercise: { exerciseId: "c" } }] }];
    expect(recentExerciseIds(ws)).toEqual(["a", "b", "c"]);
    expect(recentExerciseIds(ws, 10, 2)).toEqual(["a", "b"]);
  });
});

function routine(): Routine {
  return createRoutine(
    {
      name: "Push A",
      exercises: [
        { exerciseId: "bench", restSeconds: 120, notes: "", sets: [{ type: "normal", target: { repRange: { min: 6, max: 8 }, weightKg: 80 } }, { type: "normal", target: { reps: 8, weightKg: 80 } }] },
        { exerciseId: "squat", restSeconds: 150, notes: "", sets: [{ type: "normal", target: { reps: 5, weightKg: 100 } }] },
      ],
    },
    plan(),
  );
}

describe("planning R1-R7", () => {
  it("R1: editing creates a new version and leaves the old object untouched", () => {
    const r1 = routine();
    const frozen = JSON.stringify(r1);
    const r2 = reviseRoutine(r1, (d) => void (d.exercises[0]!.restSeconds = 90), plan());
    expect(JSON.stringify(r1)).toBe(frozen);
    expect(r2.version).toBe(2);
    expect(r2.id).toBe(r1.id);
    expect(r2.exercises[0]!.restSeconds).toBe(90);
  });

  it("validates names, caps and targets", () => {
    expect(() => createRoutine({ name: "  " }, plan())).toThrow();
    const many = Array.from({ length: 51 }, () => ({ exerciseId: "bench", restSeconds: 60, notes: "", sets: [] }));
    expect(() => createRoutine({ name: "big", exercises: many }, plan())).toThrowError(/limit/i);
    expect(() => createRoutine({ name: "x", exercises: [{ exerciseId: "b", restSeconds: 60, notes: "", sets: [{ type: "normal", target: { repRange: { min: 8, max: 6 } } }] }] }, plan())).toThrow();
  });

  it("R2: duplicate appends (copy), resets version and creates fresh ids", () => {
    const r = routine();
    const shared = { clock: new FakeClock(), ids: seqIds("dup") };
    const d = duplicateRoutine(r, shared);
    expect(d.name).toBe("Push A (copy)");
    expect(d.version).toBe(1);
    expect(d.id).not.toBe(r.id);
    expect(d.exercises[0]!.id).not.toBe(r.exercises[0]!.id);
  });

  it("R3: folders and ordering", () => {
    const f = createFolder(" Upper ", plan());
    expect(renameFolder(f, "Lower").name).toBe("Lower");
    const r = { ...routine(), folderId: f.id };
    expect(removeFolder(f.id, [r])[0]!.folderId).toBeUndefined();
    const items = [{ order: 0, n: "a" }, { order: 1, n: "b" }, { order: 2, n: "c" }];
    expect(moveItem(items, 0, 2).map((i) => i.n)).toEqual(["b", "c", "a"]);
    expect(moveItem(items, 0, 2).map((i) => i.order)).toEqual([0, 1, 2]);
    expect(() => moveItem(items, 0, 5)).toThrow();
  });

  it("archive keeps data", () => {
    expect(archiveRoutine(routine(), plan()).archived).toBe(true);
  });

  it("R4: a workout started from a routine copies values and later edits do not touch history", () => {
    const r1 = routine();
    const { ctx } = makeCtx();
    const resolve = (id: string) => (id === "bench" ? bench : id === "squat" ? squat : undefined);
    const seed = routineToSeed(r1, resolve);
    expect(seed.routine).toEqual({ id: r1.id, version: 1, nameAtTime: "Push A" });
    const s = startSessionFromRoutine(seed, ctx);
    const r2 = reviseRoutine(r1, (d) => void (d.name = "Renamed"), plan());
    expect(r2.name).toBe("Renamed");
    expect(s.routineRef!.nameAtTime).toBe("Push A");
    expect(s.exercises[0]!.sets[0]!.target).toEqual({ repRange: { min: 6, max: 8 }, weightKg: 80 });
  });

  it("skips exercises that no longer exist in the catalog", () => {
    const seed = routineToSeed(routine(), (id) => (id === "bench" ? bench : undefined));
    expect(seed.exercises).toHaveLength(1);
  });

  it("R5: refresh updates weights/reps by position, keeps rep ranges and structure, skips no-ops", () => {
    const r = routine();
    const w = workout({
      id: "w",
      endedAt: 1,
      routineRef: { id: r.id, version: 1, nameAtTime: "Push A" },
      exercises: [lift(bench, [{ weightKg: 82.5, reps: 7 }, { weightKg: 82.5, reps: 6 }]), lift(squat, [{ weightKg: 100, reps: 5 }])],
    });
    const next = refreshRoutineFromWorkout(r, w, plan())!;
    expect(next.version).toBe(2);
    expect(next.lastVersionSource).toBe("auto_update");
    expect(next.exercises[0]!.sets[0]!.target).toEqual({ repRange: { min: 6, max: 8 }, weightKg: 82.5 });
    expect(next.exercises[0]!.sets[1]!.target).toEqual({ repRange: { min: 6, max: 10 }, weightKg: 82.5 });
    expect(next.exercises[0]!.sets).toHaveLength(2);
    expect(next.exercises[1]!.sets[0]!.target).toEqual({ repRange: { min: 4, max: 6 }, weightKg: 100 });
    const same = workout({ id: "w2", endedAt: 2, exercises: [lift(squat, [{ weightKg: 100, reps: 5 }])] });
    expect(refreshRoutineFromWorkout(r, same, plan())).toBeUndefined();
  });

  describe("R9: working sets always carry a rep range", () => {
    const at = (reps: number | undefined, weightKg?: number, type: PrescribedSet["type"] = "normal"): PrescribedSet => ({ type, target: { ...(reps === undefined ? {} : { reps }), ...(weightKg === undefined ? {} : { weightKg }) } });
    const ranges = (sets: PrescribedSet[]) => withRepRanges(sets).map(({ target: t }) => (t.repRange ? `${t.repRange.min}-${t.repRange.max}` : t.reps));

    it("a single number becomes the range around it", () => {
      expect(ranges([1, 5, 8, 10, 12, 15, 20].map((n) => at(n)))).toEqual(["1-2", "4-6", "6-10", "8-12", "10-14", "12-18", "16-24"]);
    });

    it("sets at the same load share one range; other loads and pyramids without loads keep their own", () => {
      expect(ranges([at(10, 60), at(9, 60), at(7, 60), at(6, 70)])).toEqual(["7-12", "7-12", "7-12", "5-7"]);
      expect(ranges([at(12), at(10), at(8)])).toEqual(["10-14", "8-12", "6-10"]);
    });

    it("keeps warm-ups, ranges and sets without reps as they are", () => {
      const sets: PrescribedSet[] = [at(10, 20, "warmup"), { type: "normal", target: { repRange: { min: 6, max: 8 }, weightKg: 60 } }, at(undefined, 60)];
      expect(withRepRanges(sets)).toEqual(sets);
      expect(ranges([at(0, 60)])).toEqual([undefined]);
    });

    it("applies to a new routine, to an edit, and to a set without reps after its first workout", () => {
      const r = createRoutine({ name: "A", exercises: [{ exerciseId: "bench", restSeconds: 90, notes: "", sets: [at(10, 60), at(undefined)] }] }, plan());
      expect(r.exercises[0]!.sets[0]!.target).toEqual({ repRange: { min: 8, max: 12 }, weightKg: 60 });
      const edited = reviseRoutine(r, (d) => void (d.exercises[0]!.sets[0]!.target = { reps: 5, weightKg: 60 }), plan());
      expect(edited.exercises[0]!.sets[0]!.target).toEqual({ repRange: { min: 4, max: 6 }, weightKg: 60 });
      const done = workout({ id: "w", endedAt: 1, exercises: [lift(bench, [{ weightKg: 60, reps: 11 }, { weightKg: 60, reps: 8 }])] });
      expect(refreshRoutineFromWorkout(r, done, plan())!.exercises[0]!.sets.map((s) => s.target)).toEqual([
        { repRange: { min: 8, max: 12 }, weightKg: 60 },
        { repRange: { min: 6, max: 10 }, weightKg: 60 },
      ]);
    });
  });

  it("R6: programs cycle through slots", () => {
    const p = createProgram({ name: "PPL", routineIds: ["a", "b", "c"] }, plan());
    expect(nextProgramSlot(p).slot.label).toBe("Day 1");
    const p2 = advanceProgram(p, 0, plan());
    expect(nextProgramSlot(p2).slot.routineId).toBe("b");
    const p3 = advanceProgram(p2, 2, plan());
    expect(p3.nextIndex).toBe(0);
    expect(() => createProgram({ name: "x", routineIds: [] }, plan())).toThrow();
    expect(() => advanceProgram(p, 9, plan())).toThrow();
  });

  it("R6: deleting a routine removes its slots and keeps the next suggestion", () => {
    const p = createProgram({ name: "PPL", routineIds: ["a", "b", "a", "c"] }, plan());
    expect(removeRoutineFromProgram(p, "x", plan())).toBe(p);
    const atB = { ...p, nextIndex: 1 };
    const noA = removeRoutineFromProgram(atB, "a", plan())!;
    expect(noA.slots.map((s) => s.routineId)).toEqual(["b", "c"]);
    expect(nextProgramSlot(noA).slot.routineId).toBe("b");
    // The next slot is the deleted routine: the one after it is suggested.
    const atA = removeRoutineFromProgram({ ...p, nextIndex: 2 }, "a", plan())!;
    expect(nextProgramSlot(atA).slot.routineId).toBe("c");
    const wraps = removeRoutineFromProgram({ ...p, nextIndex: 3 }, "c", plan())!;
    expect(nextProgramSlot(wraps).slot.label).toBe("Day 1");
    expect(p.slots).toHaveLength(4);
    expect(removeRoutineFromProgram(createProgram({ name: "One", routineIds: ["a", "a"] }, plan()), "a", plan())).toBeUndefined();
  });

  it("snapshots copy muscles so history is self-contained", () => {
    const snap = toSnapshot(BUILTIN_EXERCISES[0]!);
    expect(snap.exerciseId).toBe(BUILTIN_EXERCISES[0]!.id);
    snap.secondaryMuscles.push("neck");
    expect(BUILTIN_EXERCISES[0]!.secondaryMuscles).not.toContain("neck");
  });
});

describe("Portuguese names", () => {
  it("every built-in exercise has a Portuguese name and search finds it", () => {
    expect(BUILTIN_EXERCISES.every((e) => !!e.namePt)).toBe(true);
    expect(searchExercises(BUILTIN_EXERCISES, { query: "agachamento" }).length).toBeGreaterThan(2);
    expect(searchExercises(BUILTIN_EXERCISES, { query: "supino" })[0]!.namePt).toMatch(/^Supino/);
    expect(searchExercises(BUILTIN_EXERCISES, { query: "rosca" }).every((e) => /rosca/i.test(e.namePt ?? ""))).toBe(true);
  });
});
