import { activeDurationSeconds, type ActiveSession } from "./session";

/** Active duration at which the app asks whether a workout was forgotten. */
export const FORGOTTEN_WORKOUT_PROMPT_SECONDS = 3 * 3600;
/** After "keep going", the prompt returns once, this much later. */
export const FORGOTTEN_WORKOUT_SNOOZE_SECONDS = 3600;
/** Buffer after the last completed set used as the suggested end of a forgotten workout. */
export const FORGOTTEN_WORKOUT_END_BUFFER_MS = 120_000;

/**
 * Active duration at which the next prompt is due: 3 h, then 4 h after one "keep going", then never.
 * `promptsAnswered` is how many times the user already chose "keep going" in this workout.
 */
export function nextForgottenPromptSeconds(promptsAnswered: number): number | null {
  if (promptsAnswered <= 0) return FORGOTTEN_WORKOUT_PROMPT_SECONDS;
  if (promptsAnswered === 1) return FORGOTTEN_WORKOUT_PROMPT_SECONDS + FORGOTTEN_WORKOUT_SNOOZE_SECONDS;
  return null;
}

/**
 * Duration to apply when the user says the workout was already over: the active duration as of the last completed set
 * plus two minutes. Null when no completed set has a time (the caller then keeps the current duration).
 * Never negative, and the end is clamped between the start and `now`.
 */
export function suggestedForgottenDurationSeconds(session: ActiveSession, now: number): number | null {
  let last: number | undefined;
  for (const e of session.exercises) for (const s of e.sets) if (s.completed && s.completedAt !== undefined && (last === undefined || s.completedAt > last)) last = s.completedAt;
  if (last === undefined) return null;
  const end = Math.min(now, Math.max(session.startedAt, last + FORGOTTEN_WORKOUT_END_BUFFER_MS));
  // Pauses that start or end after the suggested end do not belong to the shortened workout.
  const truncated: ActiveSession = { ...session, timeEvents: session.timeEvents.filter((ev) => ev.at <= end) };
  return Math.max(0, activeDurationSeconds(truncated, end));
}

/**
 * Wall-clock time at which the active duration reaches `nextPromptSeconds` if the workout keeps running from `now`.
 * Null when there is nothing to schedule: no next prompt, the workout is paused (the clock is stopped) or it is already past.
 */
export function forgottenPromptFireAt(session: ActiveSession, now: number, nextPromptSeconds: number | null): number | null {
  if (nextPromptSeconds === null || session.timeEvents.at(-1)?.type === "pause") return null;
  const remaining = nextPromptSeconds - activeDurationSeconds(session, now);
  return remaining > 0 ? now + remaining * 1000 : null;
}
