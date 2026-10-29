import { describe, expect, it } from "vitest";
import { CLOUD_KINDS, CLOUD_TABLES, cloudColumns, cloudConflict, docToRow, isRowFailure, rowToDoc, upsertWithFallback, type SyncDoc } from "../src";

const ids: Record<string, string> = {
  profile: "me",
  routine_version: "r-1:3",
  diet_day: "2026-10-14",
};

describe("cloud tables", () => {
  it("maps every document kind to its own table", () => {
    const tables = CLOUD_KINDS.map((k) => CLOUD_TABLES[k].table);
    expect(new Set(tables).size).toBe(CLOUD_KINDS.length);
    expect(CLOUD_TABLES.workout.table).toBe("workouts");
    expect(CLOUD_TABLES.diet_day.table).toBe("diet_days");
  });

  it("round-trips every kind through a row", () => {
    for (const kind of CLOUD_KINDS) {
      const doc: SyncDoc = { key: `${kind}:${ids[kind] ?? "id-1"}`, kind, data: { any: kind }, deleted: false, updatedAt: 123 };
      const row = docToRow(doc);
      for (const col of CLOUD_TABLES[kind].keys) expect(row[col]).toBeDefined();
      expect(rowToDoc(kind, row)).toEqual(doc);
    }
  });

  it("splits a routine version key on the last colon", () => {
    const row = docToRow({ key: "routine_version:a:b:12", kind: "routine_version", data: null, deleted: true, updatedAt: 1 });
    expect(row).toMatchObject({ routine_id: "a:b", version: 12, data: null, deleted: true });
    expect(rowToDoc("routine_version", row).key).toBe("routine_version:a:b:12");
  });

  it("keys the profile by user alone", () => {
    expect(docToRow({ key: "profile:me", kind: "profile", data: {}, deleted: false, updatedAt: 1 })).toEqual({ data: {}, deleted: false, updated_at: 1 });
    expect(cloudConflict("profile")).toBe("user_id");
    expect(cloudConflict("routine_version")).toBe("user_id,routine_id,version");
    expect(cloudColumns("diet_day")).toBe("date, data, deleted, updated_at");
  });

  it("reads updated_at back as a number (bigint comes as a string from some clients)", () => {
    const doc = rowToDoc("workout", { id: "w1", data: {}, deleted: false, updated_at: "1760000000000" as unknown as number });
    expect(doc.updatedAt).toBe(1760000000000);
  });
});

describe("upsertWithFallback", () => {
  const doc = (n: number): SyncDoc => ({ key: `folder:${n}`, kind: "folder", data: { n }, deleted: false, updatedAt: 1 });
  /** A table that raises `code` for any statement that contains a bad key, and stores the rest otherwise. */
  const table = (bad: string[], code = "22P02") => {
    const stored: string[] = [];
    const calls: number[] = [];
    const send = async (docs: SyncDoc[]) => {
      calls.push(docs.length);
      if (docs.some((d) => bad.includes(d.key))) return { code, message: "invalid input syntax" };
      stored.push(...docs.map((d) => d.key));
      return null;
    };
    return { stored, calls, send };
  };

  it("sends clean chunks once", async () => {
    const t = table([]);
    expect(await upsertWithFallback([1, 2, 3, 4, 5].map(doc), 2, t.send)).toEqual([]);
    expect(t.calls).toEqual([2, 2, 1]);
    expect(t.stored).toHaveLength(5);
  });

  it("retries a refused chunk row by row, stores the good rows and reports the bad one", async () => {
    const t = table(["folder:3"]);
    const rejected = await upsertWithFallback([1, 2, 3, 4, 5].map(doc), 3, t.send);
    expect(rejected).toEqual([{ key: "folder:3", message: "invalid input syntax" }]);
    expect(t.stored.sort()).toEqual(["folder:1", "folder:2", "folder:4", "folder:5"]);
  });

  it("throws for failures that are not about a document (network, permissions)", async () => {
    await expect(upsertWithFallback([doc(1), doc(2)], 2, async () => ({ message: "Failed to fetch" }))).rejects.toThrow("Failed to fetch");
    await expect(upsertWithFallback([doc(1)], 2, async () => ({ code: "42501", message: "permission denied" }))).rejects.toThrow("permission denied");
    expect(isRowFailure({ code: "22003", message: "" })).toBe(true);
    expect(isRowFailure({ message: "" })).toBe(false);
  });

  const quota = { code: "23514", message: "storage quota exceeded: at most 20000 documents and 50 MB per account" };

  it("fails the whole sync on the account quota, without retrying row by row", async () => {
    const calls: number[] = [];
    const send = async (docs: SyncDoc[]) => {
      calls.push(docs.length);
      return quota;
    };
    await expect(upsertWithFallback([1, 2, 3].map(doc), 3, send)).rejects.toThrow(/storage is full.*storage quota exceeded/);
    expect(calls).toEqual([3]);
    expect(isRowFailure(quota)).toBe(false);
  });

  it("still treats the per-document size check and NOT NULL as row refusals", async () => {
    const size = { code: "23514", message: 'new row for relation "folders" violates check constraint "folders_data_size"' };
    expect(isRowFailure(size)).toBe(true);
    expect(isRowFailure({ code: "23502", message: "null value" })).toBe(true);
    expect(isRowFailure({ code: "23505", message: "duplicate" })).toBe(false);
    const t = table(["folder:2"], "23514");
    const rejected = await upsertWithFallback([1, 2, 3].map(doc), 3, async (d) => {
      const f = await t.send(d);
      return f && { ...f, message: size.message };
    });
    expect(rejected.map((r) => r.key)).toEqual(["folder:2"]);
  });
});
