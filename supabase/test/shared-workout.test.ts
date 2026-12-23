import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, newUser, type Caller } from "./db";

// The link of a shared workout (0026, #72): anyone with it reads that workout and nothing else of the person.

let db: PGlite;
let owner: string;
beforeAll(async () => {
  db = await migratedDb();
  owner = await newUser(db, "secret@example.com");
  await as(db, { user: owner }, async (tx) => {
    await tx.query("insert into public.profiles (data, deleted, updated_at) values ($1, false, 1)", [
      JSON.stringify({ displayName: " Ana Souza", weightUnit: "lb", bodyweightKg: 61.5, injuries: "SECRET-knee" }),
    ]);
    for (const id of ["w1", "w2"]) await tx.query("insert into public.workouts (id, data, deleted, updated_at) values ($1, $2, false, 1)", [id, JSON.stringify(workout(id))]);
  });
}, 60_000);

const workout = (id: string) => ({
  id,
  title: `Push ${id}`,
  notes: "SECRET-note",
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_003_600_000,
  durationSeconds: 3600,
  routineRef: { id: "r1", version: 1, nameAtTime: "SECRET-routine" },
  exercises: [
    {
      exercise: { exerciseId: "lib:x", name: "Bench", kind: "weight_reps", equipment: "barbell", primaryMuscle: "chest", secondaryMuscles: [] },
      restSeconds: 90,
      notes: "SECRET-exercise",
      sets: [
        { type: "normal", weightKg: 60, reps: 8, rpe: 9 },
        { type: "normal", weightKg: 62.5, reps: 6 },
      ],
    },
  ],
});

const share = (caller: Caller, token: string, id = "w1") =>
  as(db, caller, (tx) => tx.query("select public.share_workout($1, $2, 855, array['lib:x'])", [token, id]));
const read = async (token: string, caller: Caller = "anon") =>
  (await as(db, caller, (tx) => tx.query<{ r: Record<string, unknown> | null }>("select public.shared_workout($1) as r", [token]))).rows[0]!.r;

describe("shared workout link", () => {
  it("shows the workout to anyone with the link, and nothing private", async () => {
    const token = crypto.randomUUID();
    expect(await read(token)).toBeNull();
    await share({ user: owner }, token);
    const seen = await read(token);
    expect(seen).toEqual({
      name: "Ana",
      unit: "lb",
      volume_kg: 855,
      records: ["lib:x"],
      workout: {
        title: "Push w1",
        startedAt: 1_700_000_000_000,
        endedAt: 1_700_003_600_000,
        durationSeconds: 3600,
        exercises: [
          { exercise: workout("w1").exercises[0]!.exercise, restSeconds: 90, sets: [{ type: "normal", weightKg: 60, reps: 8 }, { type: "normal", weightKg: 62.5, reps: 6 }] },
        ],
      },
    });
    expect(JSON.stringify(seen)).not.toMatch(/SECRET|Souza|secret@|61\.5/);
    expect(JSON.stringify(seen)).not.toContain(owner);
    expect(await read(token, { user: await newUser(db) })).toEqual(seen);
  });

  it("follows corrections and stops when the workout is deleted", async () => {
    const token = crypto.randomUUID();
    await share({ user: owner }, token, "w2");
    const update = (data: object) => as(db, { user: owner }, (tx) => tx.query("update public.workouts set data = $1, updated_at = updated_at + 1 where id = 'w2'", [JSON.stringify(data)]));
    await update({ ...workout("w2"), title: "Fixed" });
    expect((await read(token))!.workout).toMatchObject({ title: "Fixed" });
    await update({ ...workout("w2"), deleted: true });
    expect(await read(token)).toBeNull();
  });

  it("a link to a workout that is not the person's own opens nothing", async () => {
    const token = crypto.randomUUID();
    await share({ user: await newUser(db) }, token, "w1");
    expect(await read(token)).toBeNull();
  });

  it("a link already in use keeps pointing at the first workout", async () => {
    const token = crypto.randomUUID();
    await share({ user: owner }, token);
    await share({ user: await newUser(db) }, token, "other");
    expect((await read(token))!.workout).toMatchObject({ title: "Push w1" });
  });

  it("needs an account to share, a random token, and hides the list of links", async () => {
    expect(await errorCode(() => share("anon", crypto.randomUUID()))).toBe("42501");
    expect(await errorCode(() => share({ user: owner }, "push-day"))).toBe("23514");
    for (const caller of ["anon", { user: owner }] as Caller[]) {
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select * from public.shared_workouts")))).toBe("42501");
    }
  });
});
