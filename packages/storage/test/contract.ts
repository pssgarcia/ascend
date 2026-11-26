import { beforeEach, describe, expect, it } from "vitest";
import {
  buildRevision,
  createCustomExercise,
  createFolder,
  createProgram,
  createRoutine,
  defaultProfile,
  deleteWorkout,
  reviseRoutine,
  reviseWorkout,
  type CompletedWorkout,
  type Recommendation,
  type Storage,
} from "@ascend/domain";

let n = 0;
const ids = { next: () => `id-${++n}` };
const clock = { now: () => 1_000 };

export function makeWorkout(id: string, endedAt: number, over: Partial<CompletedWorkout> = {}): CompletedWorkout {
  return {
    id,
    title: "W",
    notes: "",
    startedAt: endedAt - 1000,
    endedAt,
    durationSeconds: 1,
    exercises: [
      {
        exercise: { exerciseId: "bench", name: "Bench", kind: "weight_reps", equipment: "barbell", primaryMuscle: "chest", secondaryMuscles: [] },
        restSeconds: 90,
        notes: "",
        sets: [{ type: "normal", weightKg: 80, reps: 8 }],
      },
    ],
    createdAt: endedAt,
    schemaVersion: 1,
    ...over,
  };
}

export function storageContract(name: string, make: () => Promise<Storage>) {
  describe(`storage contract: ${name}`, () => {
    let s: Storage;
    beforeEach(async () => {
      s = await make();
    });

    it("exercises: stores and lists custom exercises", async () => {
      const e = createCustomExercise({ name: "Cable Pullover", kind: "weight_reps", equipment: "machine", primaryMuscle: "lats" }, ids);
      await s.exercises.save(e);
      expect(await s.exercises.list()).toEqual([e]);
      await s.exercises.save({ ...e, archived: true });
      expect((await s.exercises.list())[0]!.archived).toBe(true);
    });

    it("routines: current + every version retained, ordered, archived hidden by default", async () => {
      const r1 = createRoutine({ name: "A" }, { clock, ids }, 1);
      await s.routines.saveVersion(r1);
      const r2 = reviseRoutine(r1, (d) => void (d.name = "A2"), { clock, ids });
      await s.routines.saveVersion(r2);
      const b = createRoutine({ name: "B" }, { clock, ids }, 0);
      await s.routines.saveVersion(b);
      expect((await s.routines.get(r1.id))!.version).toBe(2);
      expect((await s.routines.getVersion(r1.id, 1))!.name).toBe("A");
      expect((await s.routines.listVersions(r1.id)).map((v) => v.version)).toEqual([1, 2]);
      expect((await s.routines.list()).map((r) => r.name)).toEqual(["B", "A2"]);
      await s.routines.saveMetadata({ ...b, archived: true });
      expect((await s.routines.list()).map((r) => r.name)).toEqual(["A2"]);
      expect(await s.routines.list({ includeArchived: true })).toHaveLength(2);
      expect((await s.routines.listVersions(b.id)).map((v) => v.version)).toEqual([1]);
    });

    it("routines: saveMetadata does not create a version", async () => {
      const r = createRoutine({ name: "A" }, { clock, ids });
      await s.routines.saveVersion(r);
      await s.routines.saveMetadata({ ...r, order: 5 });
      expect((await s.routines.listVersions(r.id)).map((v) => v.version)).toEqual([1]);
      expect((await s.routines.get(r.id))!.order).toBe(5);
    });

    it("routines: remove deletes the routine and every version, nothing else", async () => {
      const a = createRoutine({ name: "A" }, { clock, ids });
      await s.routines.saveVersion(a);
      await s.routines.saveVersion(reviseRoutine(a, (d) => void (d.name = "A2"), { clock, ids }));
      const b = createRoutine({ name: "B" }, { clock, ids });
      await s.routines.saveVersion(b);
      await s.history.append(makeWorkout("w1", 5_000, { routineRef: { id: a.id, version: 2, nameAtTime: "A2" } }));
      await s.routines.remove(a.id);
      expect(await s.routines.get(a.id)).toBeUndefined();
      expect(await s.routines.getVersion(a.id, 1)).toBeUndefined();
      expect(await s.routines.listVersions(a.id)).toEqual([]);
      expect((await s.routines.list({ includeArchived: true })).map((r) => r.id)).toEqual([b.id]);
      expect((await s.routines.listVersions(b.id)).map((v) => v.version)).toEqual([1]);
      expect((await s.history.getWorkout("w1"))!.routineRef).toEqual({ id: a.id, version: 2, nameAtTime: "A2" });
      await s.routines.remove("missing");
    });

    it("folders and programs: CRUD", async () => {
      const f = createFolder("Upper", { clock, ids });
      await s.routines.folders.save(f);
      expect(await s.routines.folders.list()).toEqual([f]);
      await s.routines.folders.remove(f.id);
      expect(await s.routines.folders.list()).toEqual([]);
      const p = createProgram({ name: "PPL", routineIds: ["a", "b"] }, { clock, ids });
      await s.programs.save(p);
      expect(await s.programs.get(p.id)).toEqual(p);
      expect(await s.programs.list()).toHaveLength(1);
      await s.programs.remove(p.id);
      expect(await s.programs.get(p.id)).toBeUndefined();
    });

    it("profile: round trip", async () => {
      expect(await s.profile.get()).toBeUndefined();
      const p = { ...defaultProfile(), goals: ["hypertrophy"] };
      await s.profile.save(p);
      expect(await s.profile.get()).toEqual(p);
    });

    it("session draft: single slot", async () => {
      expect(await s.session.load()).toBeUndefined();
      await s.session.save("{\"a\":1}");
      await s.session.save("{\"a\":2}");
      expect(await s.session.load()).toBe("{\"a\":2}");
      await s.session.clear();
      expect(await s.session.load()).toBeUndefined();
    });

    it("history: append is idempotent by id and never overwrites", async () => {
      const w = makeWorkout("w1", 100);
      expect(await s.history.append(w)).toBe(true);
      expect(await s.history.append({ ...w, title: "OVERWRITE" })).toBe(false);
      expect((await s.history.getWorkout("w1"))!.title).toBe("W");
    });

    it("history: query ordering, window, limit, deleted filtering", async () => {
      await s.history.append(makeWorkout("a", 100));
      await s.history.append(makeWorkout("b", 200));
      await s.history.append(makeWorkout("c", 300, { deleted: true }));
      expect((await s.history.listWorkouts()).map((w) => w.id)).toEqual(["b", "a"]);
      expect((await s.history.listWorkouts({ includeDeleted: true })).map((w) => w.id)).toEqual(["c", "b", "a"]);
      expect((await s.history.listWorkouts({ since: 150 })).map((w) => w.id)).toEqual(["b"]);
      expect((await s.history.listWorkouts({ until: 150 })).map((w) => w.id)).toEqual(["a"]);
      expect((await s.history.listWorkouts({ limit: 1 })).map((w) => w.id)).toEqual(["b"]);
    });

    it("history: stored values are copies, not references", async () => {
      const w = makeWorkout("w1", 100);
      await s.history.append(w);
      w.title = "mutated after save";
      const read = (await s.history.getWorkout("w1"))!;
      read.title = "mutated after read";
      expect((await s.history.getWorkout("w1"))!.title).toBe("W");
    });

    it("history: a user revision replaces the snapshot and is recorded atomically", async () => {
      const w = makeWorkout("w1", 100);
      await s.history.append(w);
      const rev = reviseWorkout({ actor: "user", revisionId: "r1", at: 500, before: w, change: (d) => void (d.exercises[0]!.sets[0]!.reps = 9), reason: "typo" });
      await s.history.applyRevision(rev);
      expect((await s.history.getWorkout("w1"))!.exercises[0]!.sets[0]!.reps).toBe(9);
      const revs = await s.history.listRevisions("w1");
      expect(revs).toHaveLength(1);
      expect(revs[0]!.before.exercises[0]!.sets[0]!.reps).toBe(8);
    });

    it("history: stale or fabricated revisions are rejected and change nothing", async () => {
      const w = makeWorkout("w1", 100);
      await s.history.append(w);
      const rev1 = reviseWorkout({ actor: "user", revisionId: "r1", at: 500, before: w, change: (d) => void (d.title = "T1") });
      const rev2 = reviseWorkout({ actor: "user", revisionId: "r2", at: 600, before: w, change: (d) => void (d.title = "T2") });
      await s.history.applyRevision(rev1);
      await expect(s.history.applyRevision(rev2)).rejects.toThrow(/changed since/);
      expect((await s.history.getWorkout("w1"))!.title).toBe("T1");
      expect(await s.history.listRevisions("w1")).toHaveLength(1);

      await expect(s.history.applyRevision(rev1)).rejects.toThrow();
      const ghost = makeWorkout("ghost", 1);
      await expect(s.history.applyRevision(buildRevision({ actor: "user", revisionId: "r3", at: 1, before: ghost, after: { ...ghost, title: "x" } }))).rejects.toThrow(/does not exist/);
      const forged = { ...rev2, actor: "ai" } as never;
      await expect(s.history.applyRevision(forged)).rejects.toThrow();
    });

    it("history: delete is a soft delete kept in the revision log", async () => {
      const w = makeWorkout("w1", 100);
      await s.history.append(w);
      await s.history.applyRevision(deleteWorkout({ actor: "user", revisionId: "d1", at: 10, before: w }));
      expect(await s.history.listWorkouts()).toEqual([]);
      expect((await s.history.getWorkout("w1"))!.deleted).toBe(true);
      expect((await s.history.listRevisions("w1"))[0]!.kind).toBe("delete");
    });

    it("recommendations: newest first", async () => {
      const mk = (id: string, createdAt: number): Recommendation => ({
        id, createdAt, kind: "note", title: id, summary: "", rationale: "", evidence: [], assumptions: [], confidence: "low", changes: [], basedOn: {}, status: "proposed",
      });
      await s.recommendations.save(mk("old", 1));
      await s.recommendations.save(mk("new", 2));
      expect((await s.recommendations.list()).map((r) => r.id)).toEqual(["new", "old"]);
      await s.recommendations.save({ ...mk("old", 1), status: "rejected" });
      expect((await s.recommendations.get("old"))!.status).toBe("rejected");
    });

    it("the owner is stored with the data and a wipe clears it", async () => {
      expect(await s.owner.get()).toBeUndefined();
      await s.owner.set("user-a");
      await s.owner.set("user-b");
      expect(await s.owner.get()).toBe("user-b");
      await s.wipe();
      expect(await s.owner.get()).toBeUndefined();
    });

    it("wipe deletes everything on the device", async () => {
      await s.history.append(makeWorkout("x1", 100));
      await s.routines.saveVersion(createRoutine({ name: "R" }, { clock, ids }));
      await s.profile.save(defaultProfile());
      await s.session.save("{}");
      await s.wipe();
      expect(await s.history.listWorkouts({ includeDeleted: true })).toEqual([]);
      expect(await s.routines.list({ includeArchived: true })).toEqual([]);
      expect(await s.profile.get()).toBeUndefined();
      expect(await s.session.load()).toBeUndefined();
    });

    it("diet: protocols oldest first, days by date with an inclusive range, wiped with the rest", async () => {
      const protocol = (id: string, createdAt: number) => ({
        id,
        name: id,
        targets: { kcal: 2000 },
        meals: [{ id: `${id}-m`, name: "Almoço", options: [], groups: [], fixed: ["Arroz"] }],
        supplements: [],
        equivalences: [],
        cookingLoss: [],
        startsOn: "2026-10-01",
        createdAt,
        source: "manual" as const,
      });
      await s.diet.protocols.save(protocol("new", 20));
      await s.diet.protocols.save(protocol("old", 10));
      await s.diet.protocols.save({ ...protocol("old", 10), archived: true });
      expect((await s.diet.protocols.list()).map((p) => [p.id, !!p.archived])).toEqual([["old", true], ["new", false]]);
      expect((await s.diet.protocols.get("new"))!.meals[0]!.fixed).toEqual(["Arroz"]);
      const day = (date: string) => ({ date, protocolId: "new", meals: { "new-m": { status: "done" as const, at: 1 } }, waterMl: 500, supplements: {}, freeMeal: false, updatedAt: 1 });
      for (const d of ["2026-10-14", "2026-10-12", "2026-10-13", "2026-10-20"]) await s.diet.days.save(day(d));
      await s.diet.days.save({ ...day("2026-10-13"), waterMl: 1000 });
      expect((await s.diet.days.get("2026-10-13"))!.waterMl).toBe(1000);
      expect((await s.diet.days.list({ from: "2026-10-12", to: "2026-10-14" })).map((d) => d.date)).toEqual(["2026-10-12", "2026-10-13", "2026-10-14"]);
      expect((await s.diet.days.list()).length).toBe(4);
      await s.diet.days.remove("2026-10-20");
      await s.diet.protocols.remove("old");
      expect((await s.diet.days.list()).map((d) => d.date)).toEqual(["2026-10-12", "2026-10-13", "2026-10-14"]);
      expect((await s.diet.protocols.list()).map((p) => p.id)).toEqual(["new"]);
      await s.wipe();
      expect(await s.diet.protocols.list()).toEqual([]);
      expect(await s.diet.days.list()).toEqual([]);
    });

    it("purges workouts with their revisions and removes custom exercises (undoing an import)", async () => {
      const w1 = makeWorkout("p1", 100);
      await s.history.append(w1);
      await s.history.append(makeWorkout("p2", 200));
      await s.history.applyRevision(reviseWorkout({ actor: "user", revisionId: "prv", at: 5, before: w1, change: (d) => void (d.title = "x") }));
      expect(await s.history.purge(["p1", "missing"])).toBe(1);
      expect(await s.history.getWorkout("p1")).toBeUndefined();
      expect(await s.history.listRevisions("p1")).toEqual([]);
      expect((await s.history.listWorkouts()).map((w) => w.id)).toEqual(["p2"]);
      const ex = { id: "c1", name: "Mine", kind: "weight_reps", equipment: "dumbbell", primaryMuscle: "biceps", secondaryMuscles: [], aliases: [], isCustom: true, archived: false } as const;
      await s.exercises.save({ ...ex, secondaryMuscles: [], aliases: [] });
      await s.exercises.remove("c1");
      expect(await s.exercises.list()).toEqual([]);
    });
  });
}
