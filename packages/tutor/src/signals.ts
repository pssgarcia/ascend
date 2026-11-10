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
 * - regressing: the two newest sessions are both more than 5% below the best of the last 6. One weak session alone
 *   is not a trend (D101): it is set aside and the sessions before it are judged
 * - stalled: over the last N sessions (4, or 2 for beginners) the newest score is not above the oldest
 *   (the plateau rule observed in the reference app's trainer logic, Medium confidence)
 * - never stalled when, at the same load, the comparable sets of the newest session total more reps than those of
 *   the oldest session of that window: one more rep is progress (D50), even while the best set, already at the
 *   top of the range, cannot raise the score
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
    const previous = scores[scores.length - 2]!;
    if (previous < best * 0.95) {
      return {
        kind: "regressing",
        reason: `The last two session scores (${round(previous)}, then ${round(newest)}) are both more than 5% below the recent best of ${round(best)}.`,
        sessionsConsidered: last6.length,
        detail: { newest, previous, best },
      };
    }
    // An isolated weak session says nothing about accumulated fatigue: judge the sessions before it.
    const scored = recent.filter((s) => sessionScore(s) !== undefined);
    const before = analyzeProgress(scored.slice(0, -1), experience);
    return { ...before, reason: `The latest session (${round(newest)}) was below the recent best of ${round(best)}, but one weak session alone is not a trend, so it is set aside. Before it: ${before.reason}` };
  }
  const n = experience === "beginner" ? 2 : 4;
  if (scores.length >= n) {
    const window = scores.slice(-n);
    const oldest = window[0]!;
    if (newest <= oldest) {
      const scored = recent.filter((s) => sessionScore(s) !== undefined);
      const reps = repGain(scored[scored.length - n]!, scored[scored.length - 1]!);
      if (reps) {
        return {
          kind: "progressing",
          reason: `At the same load, total reps over the same ${reps.sets} set(s) went from ${reps.from} to ${reps.to} across the last ${n} sessions (more reps at the same load is progress).`,
          sessionsConsidered: n,
          detail: { newest, oldest, n },
        };
      }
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

/**
 * Rep progress between two sessions at the same load: the total reps of the sets both sessions have (first with
 * first, second with second...) went up. Undefined when the load differs or the total did not rise.
 */
function repGain(older: SessionSummary, newer: SessionSummary): { sets: number; from: number; to: number } | undefined {
  if (older.minWeightKg !== newer.minWeightKg || older.topSet?.weightKg !== newer.topSet?.weightKg) return undefined;
  const sets = Math.min(older.repsPerSet.length, newer.repsPerSet.length);
  const total = (s: SessionSummary) => s.repsPerSet.slice(0, sets).reduce((a, b) => a + b, 0);
  const from = total(older);
  const to = total(newer);
  return sets > 0 && to > from ? { sets, from, to } : undefined;
}

const round = (n: number) => Math.round(n * 10) / 10;
