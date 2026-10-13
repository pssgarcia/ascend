import type { EpochMs } from "./types";

/** SPEC T1: an absolute end time; remaining time is derived from the clock. */
export interface RestTimer {
  startedAt: EpochMs;
  endAt: EpochMs;
}

export const REST_ADJUST_SECONDS = 15;

export function startRestTimer(seconds: number, now: EpochMs): RestTimer {
  return { startedAt: now, endAt: now + Math.max(0, Math.round(seconds)) * 1000 };
}

export function remainingSeconds(timer: RestTimer, now: EpochMs): number {
  return Math.max(0, Math.ceil((timer.endAt - now) / 1000));
}

export function isExpired(timer: RestTimer, now: EpochMs): boolean {
  return now >= timer.endAt;
}

export function addTime(timer: RestTimer): RestTimer {
  return { ...timer, endAt: timer.endAt + REST_ADJUST_SECONDS * 1000 };
}

/** Subtracting never moves the end before `now`. */
export function subtractTime(timer: RestTimer, now: EpochMs): RestTimer {
  return { ...timer, endAt: Math.max(now, timer.endAt - REST_ADJUST_SECONDS * 1000) };
}

/** Progress 0..1 for UI rings. */
export function progress(timer: RestTimer, now: EpochMs): number {
  const total = timer.endAt - timer.startedAt;
  if (total <= 0) return 1;
  return Math.min(1, Math.max(0, (now - timer.startedAt) / total));
}
