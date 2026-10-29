import { describe, expect, it } from "vitest";
import { createRoutine, defaultProfile, type Storage } from "@ascend/domain";
import { createMemoryStorage, exportBackup, importBackup, parseBackup, previewBackup, sanitizeBackup, totalInvalid, type BackupFile } from "../src";
import { makeWorkout } from "./contract";

const file = (data: Record<string, unknown>): BackupFile =>
  parseBackup(
    JSON.stringify({
      format: "ascend-backup",
      version: 1,
      exportedAt: 1,
      data: { customExercises: [], folders: [], routineVersions: [], currentRoutines: [], programs: [], workouts: [], revisions: [], recommendations: [], ...data },
    }),
  );

async function withProfile(): Promise<Storage> {
  const s = createMemoryStorage();
  await s.profile.save({ ...defaultProfile(), displayName: "Pedro", bodyweightKg: 82, goals: ["strength"], constraints: ["left shoulder"] });
  return s;
}

describe("backup import validation (ASC-06)", () => {
  it("skips a workout without exercises instead of storing it, and reports it", async () => {
    const s = createMemoryStorage();
    const good = makeWorkout("w-good", 100);
    const bad = { id: "w-bad", startedAt: 1, endedAt: 2 };
    const report = await importBackup(s, file({ workouts: [bad, good] }));
    expect(report.workoutsAdded).toBe(1);
    expect(report.invalid.workouts).toBe(1);
    expect(await s.history.getWorkout("w-bad")).toBeUndefined();
    expect((await s.history.listWorkouts()).map((w) => w.id)).toEqual(["w-good"]);
  });

  it("skips items of every kind that are not objects of that kind", async () => {
    const s = createMemoryStorage();
    const routine = createRoutine({ name: "Push" }, { clock: { now: () => 1 }, ids: { next: () => "r1" } });
    const report = await importBackup(
      s,
      file({
        customExercises: [{ id: "x" }, null],
        folders: [{ id: "f1", name: "Plan", order: 0 }, { name: "no id" }],
        routineVersions: [routine, { id: "r2", version: "1" }],
        currentRoutines: [routine, 5],
        programs: [{ id: "p" }],
        workouts: ["nope"],
        revisions: [{ id: "rv" }],
        recommendations: [{ id: "rec" }],
        dietProtocols: [{ id: "d" }],
        dietDays: [{ date: "yesterday" }],
      }),
    );
    expect(report.invalid).toMatchObject({ customExercises: 2, folders: 1, routineVersions: 1, currentRoutines: 1, programs: 1, workouts: 1, revisions: 1, recommendations: 1, dietProtocols: 1, dietDays: 1 });
    expect(await s.routines.list()).toHaveLength(1);
    expect(await s.routines.folders.list()).toHaveLength(1);
    expect(await s.programs.list()).toHaveLength(0);
  });

  it("does not touch the profile unless fields are confirmed, and then only those fields", async () => {
    const s = await withProfile();
    const incoming = { ...defaultProfile(), displayName: "Someone else", bodyweightKg: 60, goals: ["endurance"], language: "en" as const };

    const none = await importBackup(s, file({ profile: incoming }));
    expect(none.profileFieldsApplied).toEqual([]);
    expect(await s.profile.get()).toMatchObject({ displayName: "Pedro", bodyweightKg: 82, goals: ["strength"], language: "pt" });

    const some = await importBackup(s, file({ profile: incoming }), { profileFields: ["language"] });
    expect(some.profileFieldsApplied).toEqual(["language"]);
    expect(await s.profile.get()).toMatchObject({ displayName: "Pedro", bodyweightKg: 82, goals: ["strength"], constraints: ["left shoulder"], language: "en" });
  });

  it("a partial profile never wipes fields it does not mention", async () => {
    const s = await withProfile();
    const f = file({ profile: { language: "en" } });
    const preview = await previewBackup(s, f);
    expect(preview.profileChanges.map((c) => c.field)).toEqual(["language"]);
    await importBackup(s, f, { profileFields: preview.profileChanges.map((c) => c.field) });
    expect(await s.profile.get()).toMatchObject({ displayName: "Pedro", bodyweightKg: 82, goals: ["strength"], language: "en" });
  });

  it("ignores profile fields with the wrong type and reports them", async () => {
    const s = await withProfile();
    const f = file({ profile: { weekStartsOn: 9, bodyweightKg: "heavy", goals: ["ok"], hacked: true } });
    const { profile, invalid } = sanitizeBackup(f);
    expect(profile).toEqual({ goals: ["ok"] });
    expect(invalid.profileFields.sort()).toEqual(["bodyweightKg", "weekStartsOn"]);
    await importBackup(s, f, { profileFields: ["weekStartsOn", "bodyweightKg", "goals"] });
    expect(await s.profile.get()).toMatchObject({ weekStartsOn: 1, bodyweightKg: 82, goals: ["ok"] });
    expect(await s.profile.get()).not.toHaveProperty("hacked");
  });

  it("previews without writing anything", async () => {
    const s = await withProfile();
    await s.history.append(makeWorkout("w1", 100));
    const incoming = { ...defaultProfile(), displayName: "Other", goals: ["strength"] };
    const f = file({ profile: incoming, workouts: [makeWorkout("w1", 100), makeWorkout("w2", 200), { id: "bad" }] });
    const p = await previewBackup(s, f);
    expect(p).toMatchObject({ workoutsNew: 1, workoutsPresent: 1, routinesChanged: 0 });
    expect(totalInvalid(p.invalid)).toBe(1);
    const changed = p.profileChanges.map((c) => c.field);
    expect(changed).toContain("displayName");
    expect(changed).not.toContain("goals");
    expect(await s.history.getWorkout("w2")).toBeUndefined();
    expect((await s.profile.get())!.displayName).toBe("Pedro");
  });

  it("a real export is valid end to end", async () => {
    const a = await withProfile();
    await a.history.append(makeWorkout("w1", 100));
    const routine = createRoutine({ name: "Push" }, { clock: { now: () => 1 }, ids: { next: () => "r1" } });
    await a.routines.saveVersion(routine);
    const f = parseBackup(JSON.stringify(await exportBackup(a, 1)));
    const p = await previewBackup(createMemoryStorage(), f);
    expect(totalInvalid(p.invalid)).toBe(0);
    expect(p).toMatchObject({ workoutsNew: 1, routinesChanged: 1 });
  });

  it("rejects a backup whose data is not an object or whose diet lists are not arrays", () => {
    const wrap = (data: unknown) => JSON.stringify({ format: "ascend-backup", version: 1, exportedAt: 1, data });
    expect(() => parseBackup(wrap("x"))).toThrow(/supported/);
    expect(() => parseBackup(wrap({ customExercises: [], folders: [], routineVersions: [], currentRoutines: [], programs: [], workouts: [], revisions: [], recommendations: [], dietDays: {} }))).toThrow(/dietDays/);
  });
});
