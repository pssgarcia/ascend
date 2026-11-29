import { describe, expect, it } from "vitest";
import {
  activeDurationSeconds,
  addExercise,
  addSet,
  addTime,
  addToSuperset,
  buildRevision,
  deleteWorkout,
  finishSession,
  isExpired,
  pauseSession,
  progress,
  remainingSeconds,
  resumeSession,
  retimeWorkout,
  setActiveDuration,
  setSessionStart,
  reviseWorkout,
  setCompleted,
  setTitle,
  startEmptySession,
  startRestTimer,
  subtractTime,
  updateSetValues,
} from "../src";
import { bench, FakeClock, lift, makeCtx, squat, workout } from "./helpers";

describe("T1 rest timer", () => {
  it("derives remaining time from an absolute end and adjusts by 15 s", () => {
    const t0 = 1_000_000;
    let t = startRestTimer(90, t0);
    expect(remainingSeconds(t, t0)).toBe(90);
    expect(remainingSeconds(t, t0 + 30_000)).toBe(60);
    t = addTime(t);
    expect(remainingSeconds(t, t0 + 30_000)).toBe(75);
    t = subtractTime(t, t0 + 30_000);
    expect(remainingSeconds(t, t0 + 30_000)).toBe(60);
    expect(isExpired(t, t0 + 90_000)).toBe(true);
    expect(progress(t, t0 + 45_000)).toBeCloseTo(0.5);
  });
  it("subtracting never goes before now", () => {
    const t = startRestTimer(10, 0);
    expect(subtractTime(t, 8_000).endAt).toBe(8_000);
    expect(remainingSeconds(subtractTime(t, 8_000), 8_000)).toBe(0);
  });
});

describe("S14 time model", () => {
  it("excludes paused time, including an open pause", () => {
    const { ctx, clock } = makeCtx();
    let s = startEmptySession(ctx);
    clock.advance(600);
    s = pauseSession(s, ctx);
    clock.advance(300);
    s = resumeSession(s, ctx);
    clock.advance(100);
    expect(activeDurationSeconds(s, clock.now())).toBe(700);
    s = pauseSession(s, ctx);
    clock.advance(1000);
    expect(activeDurationSeconds(s, clock.now())).toBe(700);
  });
  it("a corrected duration keeps running from the new value, or stays put while paused", () => {
    const { ctx, clock } = makeCtx();
    let s = startEmptySession(ctx);
    clock.advance(3 * 3600); // forgot to finish
    s = setActiveDuration(s, 70 * 60, ctx);
    expect(activeDurationSeconds(s, clock.now())).toBe(70 * 60);
    clock.advance(60);
    expect(activeDurationSeconds(s, clock.now())).toBe(71 * 60);
    s = pauseSession(s, ctx);
    s = setActiveDuration(s, 45 * 60, ctx);
    clock.advance(600);
    expect(activeDurationSeconds(s, clock.now())).toBe(45 * 60);
    expect(s.startedAt).toBe(1_700_000_000_000);
    expect(activeDurationSeconds(setActiveDuration(s, -5, ctx), clock.now())).toBe(0);
  });
  it("finishing after shortening the duration moves the end back too", () => {
    const clock = new FakeClock();
    const { s, ctx } = sessionWithWork(clock, 4 * 3600);
    const { workout: w } = finishSession(setActiveDuration(s, 3600, ctx), ctx);
    expect(w.durationSeconds).toBe(3600);
    expect(w.endedAt).toBe(clock.now() - 3 * 3600 * 1000);
    expect(w.endedAt).toBeGreaterThan(w.startedAt);
  });
  it("retiming a completed workout moves its end, never its start", () => {
    const w = { startedAt: 0, endedAt: 4 * 3600_000, durationSeconds: 4 * 3600 };
    expect(retimeWorkout(w, 3600)).toEqual({ durationSeconds: 3600, endedAt: 3600_000 });
    expect(retimeWorkout(w, 5 * 3600)).toEqual({ durationSeconds: 5 * 3600, endedAt: 5 * 3600_000 });
    expect(retimeWorkout({ startedAt: 0, endedAt: 1000, durationSeconds: 3600 }, 60).endedAt).toBe(0);
  });
  it("moving the start changes the duration; never into the future, after a pause or beyond 24 h", () => {
    const { ctx, clock } = makeCtx();
    let s = startEmptySession(ctx);
    clock.advance(600);
    s = setSessionStart(s, s.startedAt - 15 * 60_000, ctx);
    expect(activeDurationSeconds(s, clock.now())).toBe(25 * 60);
    expect(() => setSessionStart(s, clock.now() + 1000, ctx)).toThrow();
    expect(() => setSessionStart(s, clock.now() - 25 * 3600_000, ctx)).toThrow();
    const paused = pauseSession(s, ctx);
    clock.advance(60);
    expect(() => setSessionStart(paused, clock.now() - 30_000, ctx)).toThrow();
  });
  it("pause and resume are idempotent", () => {
    const { ctx } = makeCtx();
    const s = startEmptySession(ctx);
    expect(resumeSession(s, ctx)).toBe(s);
    const p = pauseSession(s, ctx);
    expect(pauseSession(p, ctx)).toBe(p);
  });
});

function sessionWithWork(clock: FakeClock, seconds = 1800) {
  const { ctx } = makeCtx({ clock });
  let s = startEmptySession(ctx);
  s = addExercise(s, bench, ctx);
  s = updateSetValues(s, 0, 0, { weightKg: 80, reps: 8 });
  s = setCompleted(s, 0, 0, true, ctx).session;
  clock.advance(seconds);
  return { s, ctx };
}

describe("S11 finishing", () => {
  it("builds an immutable snapshot with copied values and routine reference", () => {
    const clock = new FakeClock();
    const { s, ctx } = sessionWithWork(clock);
    const { workout: w, warnings } = finishSession(setTitle(s, " Push "), ctx);
    expect(warnings).toEqual([]);
    expect(w.id).toBe(s.id);
    expect(w.title).toBe("Push");
    expect(w.durationSeconds).toBe(1800);
    expect(w.exercises[0]!.exercise.name).toBe("Bench Press (Barbell)");
    expect(w.exercises[0]!.sets[0]).toMatchObject({ type: "normal", weightKg: 80, reps: 8 });
    expect(w.schemaVersion).toBe(1);
  });

  it("drops uncompleted sets and empty exercises; fails when nothing remains", () => {
    const clock = new FakeClock();
    const { s, ctx } = sessionWithWork(clock);
    let t = addSet(s, 0, ctx);
    t = addExercise(t, squat, ctx);
    const { workout: w } = finishSession(t, ctx);
    expect(w.exercises).toHaveLength(1);
    expect(w.exercises[0]!.sets).toHaveLength(1);
    const empty = addExercise(startEmptySession(ctx), bench, ctx);
    expect(() => finishSession(empty, ctx)).toThrowError(/no completed sets/);
  });

  it("warns for workouts under 3 minutes; confirms once above 5 hours, however long", () => {
    const short = sessionWithWork(new FakeClock(), 60);
    expect(finishSession(short.s, short.ctx).warnings).toEqual(["too_short"]);

    const long = sessionWithWork(new FakeClock(), 6 * 3600);
    expect(() => finishSession(long.s, long.ctx)).toThrowError(/longer than 5 hours/);
    expect(finishSession(long.s, long.ctx, { acknowledgeLongWorkout: true }).warnings).toEqual([]);

    const veryLong = sessionWithWork(new FakeClock(), 8 * 3600);
    expect(() => finishSession(veryLong.s, veryLong.ctx)).toThrowError(/longer than 5 hours/);
    expect(finishSession(veryLong.s, veryLong.ctx, { acknowledgeLongWorkout: true }).warnings).toEqual([]);
  });

  it("dissolves supersets left with one member after dropping exercises", () => {
    const clock = new FakeClock();
    const { s, ctx } = sessionWithWork(clock);
    let t = addExercise(s, squat, ctx);
    t = addToSuperset(t, 0, 1);
    const { workout: w } = finishSession(t, ctx);
    expect(w.exercises[0]!.supersetGroup).toBeUndefined();
  });

  it("falls back to the routine name or 'Workout' for a blank title", () => {
    const clock = new FakeClock();
    const { s, ctx } = sessionWithWork(clock);
    expect(finishSession(s, ctx).workout.title).toBe("Workout");
  });
});

describe("H2/H4 history is immutable except by user revision", () => {
  const base = workout({ id: "w1", endedAt: 10_000, exercises: [lift(bench, [{ weightKg: 80, reps: 8 }])] });

  it("a user revision records before and after and leaves the input untouched", () => {
    const frozen = JSON.stringify(base);
    const rev = reviseWorkout({
      actor: "user",
      revisionId: "r1",
      at: 20_000,
      before: base,
      change: (d) => void (d.exercises[0]!.sets[0]!.reps = 9),
      reason: "typo",
    });
    expect(JSON.stringify(base)).toBe(frozen);
    expect(rev.before.exercises[0]!.sets[0]!.reps).toBe(8);
    expect(rev.after.exercises[0]!.sets[0]!.reps).toBe(9);
    expect(rev.actor).toBe("user");
  });

  it("rejects the ai and system actors for edit, delete and raw revisions", () => {
    for (const actor of ["ai", "system"] as const) {
      expect(() => reviseWorkout({ actor, revisionId: "r", at: 1, before: base, change: () => {} })).toThrowError(/may not/);
      expect(() => deleteWorkout({ actor, revisionId: "r", at: 1, before: base })).toThrowError(/may not/);
      expect(() => buildRevision({ actor, revisionId: "r", at: 1, before: base, after: base })).toThrowError(/may not/);
    }
  });

  it("a revision cannot change the workout id", () => {
    expect(() =>
      reviseWorkout({ actor: "user", revisionId: "r", at: 1, before: base, change: (d) => void (d.id = "other") }),
    ).toThrowError(/workout id/);
  });

  it("delete is a soft delete recorded as a revision", () => {
    const rev = deleteWorkout({ actor: "user", revisionId: "r", at: 5, before: base });
    expect(rev.kind).toBe("delete");
    expect(rev.after.deleted).toBe(true);
    expect(base.deleted).toBeUndefined();
  });
});
