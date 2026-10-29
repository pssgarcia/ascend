import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { isRowFailure } from "@ascend/storage";
import { as, migratedDb, newUser } from "./db";

// ASC-05: the typed columns the database derives from a workout's JSON refuse values they cannot hold, and one such
// value fails the whole multi-row statement. The app's push (apps/mobile/src/core/cloud.ts) relies on these failures
// being SQLSTATE class 22 so it can retry the rows one by one and quarantine only the bad one.

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, 60_000);

const workout = (id: string, over: Record<string, unknown> = {}) => ({ id, title: "W", startedAt: 1_700_000_000_000, endedAt: 1_700_000_003_600, durationSeconds: 3600, ...over });

const insert = (tx: { query: PGlite["query"] }, id: string, data: unknown) =>
  tx.query("insert into public.workouts (id, data, updated_at) values ($1, $2, 1)", [id, JSON.stringify(data)]);

const bad: Array<[string, Record<string, unknown>]> = [
  ["a fractional routine version", { routineRef: { id: "r", version: 1.5 } }],
  ["a duration over 2^31", { durationSeconds: 2 ** 31 }],
  ["a start beyond year 294276", { startedAt: 1e16 }],
  ["a start written as an ISO string", { startedAt: "2026-10-29T10:00:00Z" }],
];

describe.each(bad)("workout with %s", (_name, over) => {
  it("fails the batch it is in with a row-level error, and only that row fails alone", async () => {
    const user = await newUser(db);
    const code = async (rows: string[]): Promise<string | null> => {
      try {
        await as(db, { user }, async (tx) => {
          for (const id of rows) await insert(tx, id, id === "bad" ? workout(id, over) : workout(id));
        });
        return null;
      } catch (e) {
        return (e as { code?: string }).code ?? "unknown";
      }
    };
    const batch = await code(["good", "bad"]);
    expect(batch).not.toBeNull();
    expect(isRowFailure({ code: batch ?? undefined, message: "" })).toBe(true);
    // The good row alone is stored; the bad one alone fails the same way.
    expect(await code(["good"])).toBeNull();
    expect(await code(["bad"])).toBe(batch);
  });
});
