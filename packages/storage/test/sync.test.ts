import { describe, expect, it } from "vitest";
import { createRoutine, defaultProfile, reviseRoutine, reviseWorkout, type Storage } from "@ascend/domain";
import { createMemoryStorage, emptySyncState, syncStorage, type SyncDoc, type SyncRemote, type SyncState } from "../src";
import { makeWorkout } from "./contract";

/** In-memory stand-in for the cloud table: one row per document key. */
function memoryRemote(): SyncRemote & { rows: Map<string, SyncDoc> } {
  const rows = new Map<string, SyncDoc>();
  return {
    rows,
    pull: async () => [...rows.values()].map((d) => structuredClone(d)),
    push: async (docs) => {
      for (const d of docs) rows.set(d.key, structuredClone(d));
    },
  };
}

/** A remote that stores every document except the keys in `refuse`, and says which ones it refused. */
function pickyRemote(refuse: Set<string>): ReturnType<typeof memoryRemote> & { pushes: string[][] } {
  const remote = memoryRemote();
  const pushes: string[][] = [];
  return {
    ...remote,
    pushes,
    push: async (docs) => {
      pushes.push(docs.map((d) => d.key));
      const rejected = docs.filter((d) => refuse.has(d.key)).map((d) => ({ key: d.key, message: "out of range" }));
      await remote.push(docs.filter((d) => !refuse.has(d.key)));
      return { rejected };
    },
  };
}

class Device {
  state: SyncState = emptySyncState();
  constructor(readonly storage: Storage, private readonly remote: SyncRemote) {}
  async sync(now = 1000, deletions: string[] = []) {
    const out = await syncStorage(this.storage, this.remote, this.state, now, { deletions });
    this.state = out.state;
    return out.report;
  }
}

const ids = () => ({ next: () => `id-${Math.random().toString(36).slice(2)}` });
const ctx = { clock: { now: () => 10 }, ids: ids() };

describe("sync", () => {
  it("copies everything to a new device (the reinstall case)", async () => {
    const remote = memoryRemote();
    const a = new Device(createMemoryStorage(), remote);
    await a.storage.profile.save({ ...defaultProfile(), goals: ["strength"] });
    const r = createRoutine({ name: "Push" }, ctx);
    await a.storage.routines.saveVersion(r);
    const w = makeWorkout("w1", 100);
    await a.storage.history.append(w);
    await a.storage.history.applyRevision(reviseWorkout({ actor: "user", revisionId: "rv1", at: 5, before: w, change: (d) => void (d.title = "Edited") }));
    const pushed = await a.sync();
    expect(pushed.pushed).toBeGreaterThan(0);

    const b = new Device(createMemoryStorage(), remote);
    await b.sync();
    expect((await b.storage.profile.get())!.goals).toEqual(["strength"]);
    expect((await b.storage.routines.list()).map((x) => x.name)).toEqual(["Push"]);
    expect((await b.storage.history.getWorkout("w1"))!.title).toBe("Edited");
    expect(await b.storage.history.listRevisions("w1")).toHaveLength(1);

    // Nothing left to do on either side.
    expect((await a.sync()).pushed).toBe(0);
    expect((await b.sync()).pushed).toBe(0);
  });

  it("propagates routine edits, new versions and workout edits between devices", async () => {
    const remote = memoryRemote();
    const a = new Device(createMemoryStorage(), remote);
    const b = new Device(createMemoryStorage(), remote);
    const r1 = createRoutine({ name: "Legs" }, ctx);
    await a.storage.routines.saveVersion(r1);
    const w = makeWorkout("w1", 100);
    await a.storage.history.append(w);
    await a.sync();
    await b.sync();

    const r2 = reviseRoutine(r1, (d) => void (d.name = "Leg day"), ctx);
    await b.storage.routines.saveVersion(r2);
    await b.storage.history.applyRevision(reviseWorkout({ actor: "user", revisionId: "rv-b", at: 7, before: w, change: (d) => void (d.title = "From B") }));
    await b.sync();
    await a.sync();

    expect((await a.storage.routines.get(r1.id))!.name).toBe("Leg day");
    expect((await a.storage.routines.listVersions(r1.id)).map((v) => v.version)).toEqual([1, 2]);
    expect((await a.storage.history.getWorkout("w1"))!.title).toBe("From B");
    expect(await a.storage.history.listRevisions("w1")).toHaveLength(1);
  });

  it("never rewrites recorded history when both devices edited the same workout", async () => {
    const remote = memoryRemote();
    const a = new Device(createMemoryStorage(), remote);
    const b = new Device(createMemoryStorage(), remote);
    const w = makeWorkout("w1", 100);
    await a.storage.history.append(w);
    await a.sync();
    await b.sync();
    await a.storage.history.applyRevision(reviseWorkout({ actor: "user", revisionId: "rv-a", at: 7, before: w, change: (d) => void (d.title = "A") }));
    await b.storage.history.applyRevision(reviseWorkout({ actor: "user", revisionId: "rv-b", at: 8, before: w, change: (d) => void (d.title = "B") }));
    await a.sync();
    const report = await b.sync();
    expect(report.historyConflicts).toBe(1);
    expect((await b.storage.history.getWorkout("w1"))!.title).toBe("B");
    // Both edits stay in the cloud as auditable revisions.
    expect(remote.rows.has("revision:rv-a")).toBe(true);
    expect(remote.rows.has("revision:rv-b")).toBe(true);
    // and the two devices do not keep overwriting each other
    for (let k = 0; k < 3; k++) {
      expect((await a.sync()).pushed).toBe(0);
      expect((await b.sync()).pushed).toBe(0);
    }
    expect((remote.rows.get("workout:w1")!.data as { title: string }).title).toBe("A");
    expect((await a.storage.history.getWorkout("w1"))!.title).toBe("A");
    expect((await b.storage.history.getWorkout("w1"))!.title).toBe("B");
  });

  it("deletes folders on other devices and keeps local wins for concurrent profile edits", async () => {
    const remote = memoryRemote();
    const a = new Device(createMemoryStorage(), remote);
    const b = new Device(createMemoryStorage(), remote);
    await a.storage.routines.folders.save({ id: "f1", name: "PPL", order: 0 } as never);
    await a.storage.profile.save({ ...defaultProfile(), notes: "start" });
    await a.sync();
    await b.sync();
    expect(await b.storage.routines.folders.list()).toHaveLength(1);

    await a.storage.routines.folders.remove("f1");
    await a.storage.profile.save({ ...defaultProfile(), notes: "from A" });
    await b.storage.profile.save({ ...defaultProfile(), notes: "from B" });
    await a.sync();
    await b.sync();
    expect(await b.storage.routines.folders.list()).toHaveLength(0);
    expect((await b.storage.profile.get())!.notes).toBe("from B");
    await a.sync();
    expect((await a.storage.profile.get())!.notes).toBe("from B");
  });

  it("removes purged workouts everywhere only when asked, never because they are missing", async () => {
    const remote = memoryRemote();
    const a = new Device(createMemoryStorage(), remote);
    const b = new Device(createMemoryStorage(), remote);
    await a.storage.history.append(makeWorkout("csv-1", 100));
    await a.storage.history.append(makeWorkout("csv-2", 200));
    await a.storage.exercises.save({ id: "c1", name: "Mine", kind: "weight_reps", equipment: "dumbbell", primaryMuscle: "biceps", secondaryMuscles: [], aliases: [], isCustom: true, archived: false });
    await a.sync();
    await b.sync();

    // a fresh, empty database on device A must not delete anything in the cloud
    const reset = new Device(createMemoryStorage(), remote);
    reset.state = a.state;
    await reset.sync();
    expect(remote.rows.get("workout:csv-1")!.deleted).toBe(false);
    // ...and it gets everything back
    expect((await reset.storage.history.listWorkouts()).map((w) => w.id).sort()).toEqual(["csv-1", "csv-2"]);

    await a.storage.history.purge(["csv-1"]);
    await a.storage.exercises.remove("c1");
    await a.sync(2000, ["workout:csv-1", "exercise:c1"]);
    expect(remote.rows.get("workout:csv-1")).toMatchObject({ deleted: true, data: null });
    expect(remote.rows.get("workout:csv-2")!.deleted).toBe(false);

    await b.sync();
    expect((await b.storage.history.listWorkouts()).map((w) => w.id)).toEqual(["csv-2"]);
    expect(await b.storage.exercises.list()).toEqual([]);
    // and nothing comes back on A
    await a.sync();
    expect((await a.storage.history.listWorkouts()).map((w) => w.id)).toEqual(["csv-2"]);
  });

  it("ignores a remote tombstone for a workout the user logged (only imports can be removed)", async () => {
    const remote = memoryRemote();
    const a = new Device(createMemoryStorage(), remote);
    await a.storage.history.append(makeWorkout("w1", 100));
    await a.sync();
    remote.rows.set("workout:w1", { key: "workout:w1", kind: "workout", data: null, deleted: true, updatedAt: 5 });
    await a.sync();
    expect(await a.storage.history.getWorkout("w1")).toBeDefined();
  });
  it("removes a deleted diet everywhere, and a diet missing from the cloud is pushed back", async () => {
    const remote = memoryRemote();
    const a = new Device(createMemoryStorage(), remote);
    const b = new Device(createMemoryStorage(), remote);
    const protocol = { id: "p1", name: "Plano", targets: {}, meals: [{ id: "m1", name: "Almoço", options: [], groups: [], fixed: ["Arroz"] }], supplements: [], equivalences: [], cookingLoss: [], startsOn: "2026-10-01", createdAt: 1, source: "pdf" as const };
    const day = (date: string, waterMl: number) => ({ date, protocolId: "p1", meals: {}, waterMl, supplements: {}, freeMeal: false, updatedAt: 1 });
    await a.storage.diet.protocols.save(protocol);
    await a.storage.diet.days.save(day("2026-10-13", 500));
    await a.sync();
    await b.sync();
    expect(await b.storage.diet.protocols.get("p1")).toBeDefined();

    // B logs water while A deletes the diet: the deletion wins on both.
    await b.storage.diet.days.save(day("2026-10-13", 750));
    await a.storage.diet.days.remove("2026-10-13");
    await a.storage.diet.protocols.remove("p1");
    await a.sync(2000, ["diet_protocol:p1", "diet_day:2026-10-13"]);
    await b.sync(3000);
    expect(await b.storage.diet.protocols.get("p1")).toBeUndefined();
    expect(await b.storage.diet.days.list()).toEqual([]);
    expect(remote.rows.get("diet_protocol:p1")!.deleted).toBe(true);

    // Rows removed straight from the cloud are not a deletion: the phone pushes its copy back.
    await a.storage.diet.protocols.save({ ...protocol, id: "p2" });
    await a.sync(4000);
    remote.rows.delete("diet_protocol:p2");
    await a.sync(5000);
    expect(remote.rows.get("diet_protocol:p2")!.deleted).toBe(false);
  });

  describe("a deleted routine", () => {
    async function twoDevices() {
      const remote = memoryRemote();
      const a = new Device(createMemoryStorage(), remote);
      const b = new Device(createMemoryStorage(), remote);
      const r1 = createRoutine({ name: "Push" }, ctx);
      const r2 = reviseRoutine(r1, (d) => void (d.name = "Push B"), ctx);
      await a.storage.routines.saveVersion(r1);
      await a.storage.routines.saveVersion(r2);
      await a.storage.history.append(makeWorkout("w1", 100, { routineRef: { id: r1.id, version: 2, nameAtTime: "Push B" } }));
      await a.sync();
      await b.sync();
      const keys = [`routine:${r1.id}`, `routine_version:${r1.id}:1`, `routine_version:${r1.id}:2`];
      return { remote, a, b, routine: r2, keys };
    }

    it("becomes tombstones in the cloud and is removed with its versions on other devices; workouts stay", async () => {
      const { remote, a, b, routine, keys } = await twoDevices();
      expect(await b.storage.routines.get(routine.id)).toBeDefined();

      await a.storage.routines.remove(routine.id);
      const fresh = createRoutine({ name: "Pull" }, ctx);
      await a.storage.routines.saveVersion(fresh);
      const pushes: string[][] = [];
      const push = remote.push;
      remote.push = async (docs) => {
        pushes.push(docs.map((d) => d.key));
        return push(docs);
      };
      await a.sync(2000, keys);
      for (const key of keys) expect(remote.rows.get(key)!.deleted).toBe(true);
      // The tombstone goes out before the new routine, so the cloud frees the place first.
      expect(pushes[0]!.indexOf(keys[0]!)).toBeLessThan(pushes[0]!.indexOf(`routine:${fresh.id}`));

      await b.sync(3000);
      expect(await b.storage.routines.get(routine.id)).toBeUndefined();
      expect(await b.storage.routines.listVersions(routine.id)).toEqual([]);
      expect((await b.storage.routines.list()).map((r) => r.name)).toEqual(["Pull"]);
      expect((await b.storage.history.getWorkout("w1"))!.routineRef?.id).toBe(routine.id);

      // Nothing comes back on later syncs, on either device.
      await a.sync(4000);
      await b.sync(5000);
      expect(await a.storage.routines.get(routine.id)).toBeUndefined();
      expect(await b.storage.routines.get(routine.id)).toBeUndefined();
      expect(remote.rows.get(keys[0]!)!.deleted).toBe(true);
    });

    it("is restored from the cloud when it is only missing here (never deleted on purpose)", async () => {
      const { remote, a, routine } = await twoDevices();
      await a.storage.routines.remove(routine.id);
      await a.sync(2000);
      expect(remote.rows.get(`routine:${routine.id}`)!.deleted).toBe(false);
      expect((await a.storage.routines.get(routine.id))!.name).toBe("Push B");
    });

    it("is kept and sent back by a device that edited it meanwhile", async () => {
      const { remote, a, b, routine, keys } = await twoDevices();
      await b.storage.routines.saveVersion(reviseRoutine(routine, (d) => void (d.name = "Push C"), ctx));
      await a.storage.routines.remove(routine.id);
      await a.sync(2000, keys);
      await b.sync(3000);
      expect((await b.storage.routines.get(routine.id))!.name).toBe("Push C");
      expect((await b.storage.routines.listVersions(routine.id)).map((v) => v.version)).toEqual([1, 2, 3]);
      expect(remote.rows.get(`routine:${routine.id}`)!.deleted).toBe(false);
      expect(remote.rows.get(`routine_version:${routine.id}:1`)!.deleted).toBe(false);
    });

    it("is not brought back by versions still in the cloud", async () => {
      const { remote, b, routine } = await twoDevices();
      // Only the routine row was deleted (e.g. by an older app): its versions must not recreate it.
      remote.rows.set(`routine:${routine.id}`, { key: `routine:${routine.id}`, kind: "routine", data: null, deleted: true, updatedAt: 2000 });
      remote.rows.set(`routine_version:${routine.id}:3`, {
        key: `routine_version:${routine.id}:3`,
        kind: "routine_version",
        data: reviseRoutine(routine, (d) => void (d.name = "Push D"), ctx),
        deleted: false,
        updatedAt: 2000,
      });
      await b.sync(3000);
      expect(await b.storage.routines.get(routine.id)).toBeUndefined();
    });
  });

  describe("one malformed document", () => {
    it("is quarantined when the cloud refuses it; the rest syncs, and it is offered again only after an edit", async () => {
      const remote = pickyRemote(new Set(["workout:bad"]));
      const a = new Device(createMemoryStorage(), remote);
      await a.storage.history.append(makeWorkout("good", 100));
      await a.storage.history.append(makeWorkout("bad", 200));
      await a.storage.routines.folders.save({ id: "f1", name: "PPL", order: 0 } as never);

      const first = await a.sync();
      expect(first.skipped).toEqual([{ key: "workout:bad", direction: "push", reason: "refused", message: "out of range" }]);
      expect(first.pushed).toBe(2);
      expect([...remote.rows.keys()].sort()).toEqual(["folder:f1", "workout:good"]);

      // Later syncs keep going, do not send it again, and keep reporting it.
      await a.storage.routines.folders.save({ id: "f2", name: "Upper", order: 1 } as never);
      remote.pushes.length = 0;
      const second = await a.sync();
      expect(second.skipped.map((x) => x.key)).toEqual(["workout:bad"]);
      expect(remote.pushes).toEqual([["folder:f2"]]);
      expect(remote.rows.has("folder:f2")).toBe(true);

      // An edit (a revision changes the workout) makes it eligible again.
      await a.storage.history.applyRevision(reviseWorkout({ actor: "user", revisionId: "rv1", at: 5, before: makeWorkout("bad", 200), change: (d) => void (d.title = "Fixed") }));
      remote.pushes.length = 0;
      await a.sync();
      expect(remote.pushes[0]).toContain("workout:bad");
    });

    it("over the Free routine limit, is offered again on every sync until the cloud takes it", async () => {
      const remote = memoryRemote();
      let full = true;
      const pushes: string[][] = [];
      const a = new Device(createMemoryStorage(), {
        pull: remote.pull,
        push: async (docs) => {
          pushes.push(docs.map((d) => d.key));
          const over = (d: SyncDoc) => full && (d.key.startsWith("routine:") || d.key.startsWith("routine_version:"));
          await remote.push(docs.filter((d) => !over(d)));
          return {
            rejected: docs.filter(over).map((d) => ({
              key: d.key,
              message: d.kind === "routine" ? "routine limit exceeded (5 of 5)" : "routine missing for version r:1",
            })),
          };
        },
      });
      const r = createRoutine({ name: "Sixth" }, ctx);
      await a.storage.routines.saveVersion(r);
      const first = await a.sync();
      expect(first.skipped.map((x) => x.message)).toEqual(expect.arrayContaining(["routine limit exceeded (5 of 5)"]));
      expect(a.state.quarantined ?? {}).toEqual({});

      // Unchanged, but sent again: after an upgrade (or a deletion) the cloud takes it.
      full = false;
      pushes.length = 0;
      const second = await a.sync();
      expect(pushes[0]).toEqual(expect.arrayContaining([`routine:${r.id}`]));
      expect(second.skipped).toEqual([]);
      expect(remote.rows.has(`routine:${r.id}`)).toBe(true);
    });

    it("is not quarantined when the whole sync fails (account quota); the same documents are offered again", async () => {
      const remote = memoryRemote();
      let full = true;
      const a = new Device(createMemoryStorage(), {
        pull: remote.pull,
        push: async (docs) => {
          if (full) throw new Error("Cloud storage is full");
          return remote.push(docs);
        },
      });
      await a.storage.history.append(makeWorkout("w1", 100));
      await a.storage.routines.folders.save({ id: "f1", name: "PPL", order: 0 } as never);
      await expect(a.sync()).rejects.toThrow("Cloud storage is full");
      expect(a.state.quarantined ?? {}).toEqual({});
      full = false;
      const report = await a.sync();
      expect(report.skipped).toEqual([]);
      expect([...remote.rows.keys()].sort()).toEqual(["folder:f1", "workout:w1"]);
    });

    it("is never sent when it does not match its schema, and the others still are", async () => {
      const remote = memoryRemote();
      const a = new Device(createMemoryStorage(), remote);
      await a.storage.history.append(makeWorkout("good", 100));
      await a.storage.history.append(makeWorkout("frac", 200, { routineRef: { id: "r", version: 1.5, nameAtTime: "R" } }));
      await a.storage.history.append(makeWorkout("huge", 300, { durationSeconds: 2 ** 31 }));
      await a.storage.history.append(makeWorkout("iso", 400, { startedAt: "2026-10-29T10:00:00Z" as never }));
      const report = await a.sync();
      expect(report.skipped.map((x) => `${x.key}:${x.reason}`).sort()).toEqual(["workout:frac:invalid", "workout:huge:invalid", "workout:iso:invalid"]);
      expect([...remote.rows.keys()]).toEqual(["workout:good"]);
      expect(report.pushed).toBe(1);
    });

    it("is not stored when it arrives from the cloud, and this device's valid copy replaces it", async () => {
      const remote = memoryRemote();
      const a = new Device(createMemoryStorage(), remote);
      const bad = { id: "w9", startedAt: 1, endedAt: 2 };
      remote.rows.set("workout:w9", { key: "workout:w9", kind: "workout", data: bad, deleted: false, updatedAt: 1 });
      remote.rows.set("folder:ok", { key: "folder:ok", kind: "folder", data: { id: "ok", name: "A", order: 0 }, deleted: false, updatedAt: 1 });
      remote.rows.set("diet_day:2026-10-01", { key: "diet_day:2026-10-01", kind: "diet_day", data: { date: "2026-10-01" }, deleted: false, updatedAt: 1 });
      const report = await a.sync();
      expect(report.skipped.map((x) => x.key).sort()).toEqual(["diet_day:2026-10-01", "workout:w9"]);
      expect(report.skipped.every((x) => x.direction === "pull" && x.reason === "invalid")).toBe(true);
      expect(await a.storage.history.listWorkouts()).toEqual([]);
      expect((await a.storage.routines.folders.list()).map((f) => f.id)).toEqual(["ok"]);

      // The same id logged here (valid) takes the place of the broken cloud copy.
      const b = new Device(createMemoryStorage(), remote);
      await b.storage.history.append(makeWorkout("w9", 100));
      await b.sync();
      expect((remote.rows.get("workout:w9")!.data as { title: string }).title).toBe("W");
    });
  });
});
