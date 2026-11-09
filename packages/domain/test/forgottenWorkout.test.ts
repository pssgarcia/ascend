import { describe, expect, it } from "vitest";
import {
  FORGOTTEN_WORKOUT_PROMPT_SECONDS,
  FORGOTTEN_WORKOUT_SNOOZE_SECONDS,
  activeDurationSeconds,
  forgottenPromptFireAt,
  addExercise,
  nextForgottenPromptSeconds,
  pauseSession,
  resumeSession,
  setCompleted,
  startEmptySession,
  suggestedForgottenDurationSeconds,
  updateSetValues,
} from "../src";
import { bench, makeCtx } from "./helpers";

describe("forgotten workout", () => {
  it("has the 3 h threshold and 1 h snooze", () => {
    expect(FORGOTTEN_WORKOUT_PROMPT_SECONDS).toBe(10800);
    expect(FORGOTTEN_WORKOUT_SNOOZE_SECONDS).toBe(3600);
  });

  it("asks at 3 h, once more at 4 h, then never", () => {
    expect(nextForgottenPromptSeconds(0)).toBe(10800);
    expect(nextForgottenPromptSeconds(1)).toBe(14400);
    expect(nextForgottenPromptSeconds(2)).toBeNull();
  });

  function withSet() {
    const { ctx, clock } = makeCtx();
    let s = startEmptySession(ctx);
    s = addExercise(s, bench, ctx);
    clock.advance(1200);
    s = updateSetValues(s, 0, 0, { weightKg: 80, reps: 8 });
    s = setCompleted(s, 0, 0, true, ctx).session;
    return { s, ctx, clock };
  }

  it("suggests the last completed set plus two minutes", () => {
    const { s, clock } = withSet();
    clock.advance(4 * 3600);
    expect(suggestedForgottenDurationSeconds(s, clock.now())).toBe(1200 + 120);
  });

  it("excludes pauses and ignores pauses after the suggested end", () => {
    const { s: s0, ctx, clock } = withSet();
    clock.advance(30);
    let s = pauseSession(s0, ctx);
    clock.advance(600);
    s = resumeSession(s, ctx);
    clock.advance(3 * 3600);
    s = pauseSession(s, ctx);
    clock.advance(100);
    // end = set + 120 s; the pause began 30 s after the set, so 90 s of it is inside the window.
    expect(suggestedForgottenDurationSeconds(s, clock.now())).toBe(1230);
  });

  it("returns null without a completed set time", () => {
    const { ctx, clock } = makeCtx();
    let s = startEmptySession(ctx);
    s = addExercise(s, bench, ctx);
    clock.advance(4 * 3600);
    expect(suggestedForgottenDurationSeconds(s, clock.now())).toBeNull();
  });

  it("is never negative and never beyond now", () => {
    const { s, clock } = withSet();
    clock.advance(10); // now is before set + 2 min
    const d = suggestedForgottenDurationSeconds(s, clock.now())!;
    expect(d).toBeGreaterThanOrEqual(0);
    expect(d).toBe(activeDurationSeconds(s, clock.now()));
  });

  it("schedules the prompt for when the active clock reaches the threshold", () => {
    const { s, clock } = withSet();
    clock.advance(600); // 1800 s active
    expect(forgottenPromptFireAt(s, clock.now(), 10800)).toBe(clock.now() + (10800 - 1800) * 1000);
  });

  it("does not schedule while paused, when past, or with no next prompt", () => {
    const { s, ctx, clock } = withSet();
    expect(forgottenPromptFireAt(s, clock.now(), null)).toBeNull();
    expect(forgottenPromptFireAt(s, clock.now(), 600)).toBeNull();
    expect(forgottenPromptFireAt(pauseSession(s, ctx), clock.now(), 10800)).toBeNull();
  });
});
