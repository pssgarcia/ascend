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

  describe("the picture of the link (0027)", () => {
    const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, n]).toString("base64");
    const send = (caller: Caller, token: string, preview: string, id = "w1") =>
      as(db, caller, (tx) => tx.query("select public.share_workout(p_token => $1, p_workout_id => $2, p_volume_kg => 1, p_records => '{}', p_preview => $3)", [token, id, preview]));
    const see = async (token: string) => (await as(db, "anon", (tx) => tx.query<{ r: unknown }>("select public.shared_workout_preview($1) as r", [token]))).rows[0]?.r ?? null;

    it("is read by anyone with the link, with the first name only, until the workout is deleted", async () => {
      const [token, early, none] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
      await as(db, { user: owner }, (tx) => tx.query("insert into public.workouts (id, data, deleted, updated_at) values ('w3', $1, false, 1)", [JSON.stringify(workout("w3"))]));
      await send({ user: owner }, token, jpeg(1), "w3");
      expect(await see(token)).toEqual({ name: "Ana", preview: jpeg(1) });
      await as(db, { user: owner }, (tx) => tx.query("update public.workouts set data = $1, updated_at = 2 where id = 'w3'", [JSON.stringify({ ...workout("w3"), deleted: true })]));
      expect(await see(token)).toBeNull();
      await send({ user: owner }, early, jpeg(2), "not-synced-yet");
      expect(await see(early)).toEqual({ name: "Ana", preview: jpeg(2) });
      await share({ user: owner }, none);
      expect(await see(none)).toEqual({ name: "Ana", preview: null });
      expect(await see(crypto.randomUUID())).toBeNull();
    });

    it("takes only a small JPEG, from someone signed in", async () => {
      expect(await errorCode(() => send({ user: owner }, crypto.randomUUID(), Buffer.from("<svg>").toString("base64")))).toBe("23514");
      expect(await errorCode(() => send({ user: owner }, crypto.randomUUID(), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(250_000)]).toString("base64")))).toBe("23514");
      expect(await errorCode(() => send("anon", crypto.randomUUID(), jpeg(1)))).toBe("42501");
    });

    it("keeps the newest 50 of a person; older links stay", async () => {
      const user = await newUser(db);
      const tokens = Array.from({ length: 52 }, () => crypto.randomUUID());
      for (const token of tokens) await send({ user }, token, jpeg(3));
      expect(await see(tokens[0]!)).toEqual({ name: null, preview: null });
      expect(await see(tokens[51]!)).toEqual({ name: null, preview: jpeg(3) });
    });
  });

  it("needs an account to share, a random token, and hides the list of links", async () => {
    expect(await errorCode(() => share("anon", crypto.randomUUID()))).toBe("42501");
    expect(await errorCode(() => share({ user: owner }, "push-day"))).toBe("23514");
    for (const caller of ["anon", { user: owner }] as Caller[]) {
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("select * from public.shared_workouts")))).toBe("42501");
    }
  });
});
