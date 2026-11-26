import type { SupabaseClient } from "@supabase/supabase-js";
import type { SyncDoc } from "@ascend/storage";
import { supabaseRemote } from "../src/core/cloud";

const doc = (n: number): SyncDoc => ({ key: `folder:${n}`, kind: "folder", data: { id: String(n) }, deleted: false, updatedAt: 1 });

function fakeDb(fail: (rows: unknown[]) => { code: string; message: string } | null) {
  const calls: number[] = [];
  const db = {
    from: () => ({
      upsert: async (rows: unknown[]) => {
        calls.push(rows.length);
        return { error: fail(rows) };
      },
    }),
  } as unknown as SupabaseClient;
  return { db, calls };
}

describe("supabaseRemote.push", () => {
  it("fails the whole push on the account quota without retrying rows", async () => {
    const { db, calls } = fakeDb(() => ({ code: "23514", message: "storage quota exceeded: at most 20000 documents and 50 MB per account" }));
    await expect(supabaseRemote(db).push([doc(1), doc(2), doc(3)])).rejects.toThrow(/folders: .*storage is full/);
    expect(calls).toEqual([3]);
  });

  it("reports a document the database refuses and stores the others", async () => {
    const { db, calls } = fakeDb((rows) => ((rows as { id: string }[]).some((r) => r.id === "2") ? { code: "22P02", message: "invalid input syntax" } : null));
    const out = await supabaseRemote(db).push([doc(1), doc(2), doc(3)]);
    expect(out).toEqual({ rejected: [{ key: "folder:2", message: "invalid input syntax" }] });
    expect(calls).toEqual([3, 1, 1, 1]);
  });

  it("sends routines before their versions, whatever order they come in", async () => {
    const tables: string[] = [];
    const db = {
      from: (table: string) => ({
        upsert: async () => {
          tables.push(table);
          return { error: null };
        },
      }),
    } as unknown as SupabaseClient;
    const version: SyncDoc = { key: "routine_version:r1:1", kind: "routine_version", data: {}, deleted: false, updatedAt: 1 };
    const routine: SyncDoc = { key: "routine:r1", kind: "routine", data: { id: "r1" }, deleted: false, updatedAt: 1 };
    await supabaseRemote(db).push([version, routine]);
    expect(tables).toEqual(["routines", "routine_versions"]);
  });
});
