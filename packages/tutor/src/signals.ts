import type { Experience } from "@ascend/domain";
import type { ProgressSignal, SessionSummary } from "./contracts";

/** Single comparable number per session: estimated 1RM when loaded, else the best reps/duration/distance. */
export function sessionScore(s: SessionSummary): number | undefined {
  if (s.e1rmKg !== undefined && s.e1rmKg > 0) return s.e1rmKg;
  const t = s.topSet;
  if (!t) return undefined;
  return t.reps ?? t.durationSeconds ?? t.distanceMeters;
}

/**
 * Deterministic progress signal from recent sessions (oldest first).
 * - needs at least 3 scored sessions
 * - regressing: newest is more than 5% below the best of the last 6
 * - stalled: over the last N sessions (4, or 2 for beginners) the newest score is not above the oldest
 *   (the plateau rule observed in the reference app's trainer logic, Medium confidence)
 * - otherwise progressing
 */
export function analyzeProgress(recent: SessionSummary[], experience: Experience): ProgressSignal {
  const scores = recent.map(sessionScore).filter((x): x is number => x !== undefined);
  if (scores.length < 3) {
    return { kind: "insufficient_data", reason: `Only ${scores.length} scored session(s); at least 3 are needed.`, sessionsConsidered: scores.length };
  }
  const last6 = scores.slice(-6);
  const newest = scores[scores.length - 1]!;
  const best = Math.max(...last6);
  if (newest < best * 0.95) {
    return {
      kind: "regressing",
      reason: `Latest session score ${round(newest)} is more than 5% below the recent best of ${round(best)}.`,
      sessionsConsidered: last6.length,
      detail: { newest, best },
    };
  }
  const n = experience === "beginner" ? 2 : 4;
  if (scores.length >= n) {
    const window = scores.slice(-n);
    const oldest = window[0]!;
    if (newest <= oldest) {
      return {
        kind: "stalled",
        reason: `Over the last ${n} sessions the score went from ${round(oldest)} to ${round(newest)} (no increase).`,
        sessionsConsidered: n,
        detail: { newest, oldest, n },
      };
    }
  }
  return { kind: "progressing", reason: `Latest score ${round(newest)} is above the start of the recent window.`, sessionsConsidered: Math.min(scores.length, n) };
}

const round = (n: number) => Math.round(n * 10) / 10;
