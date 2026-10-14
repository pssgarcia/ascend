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
});
