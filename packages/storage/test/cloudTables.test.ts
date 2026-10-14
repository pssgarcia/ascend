import { describe, expect, it } from "vitest";
import { CLOUD_KINDS, CLOUD_TABLES, cloudColumns, cloudConflict, docToRow, rowToDoc, type SyncDoc } from "../src";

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
