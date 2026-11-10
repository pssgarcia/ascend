import type { ProgressSignal, SessionSummary } from "./contracts";

/** Sessions in a row at the same load, none of them beating the oldest, that make a stall (D102). */
export const STALL_SESSIONS = 3;

/** Single comparable number per session: estimated 1RM when loaded, else the best reps/duration/distance. */
export function sessionScore(s: SessionSummary): number | undefined {
  if (s.e1rmKg !== undefined && s.e1rmKg > 0) return s.e1rmKg;
  const t = s.topSet;
  if (!t) return undefined;
  return t.reps ?? t.durationSeconds ?? t.distanceMeters;
}

/** Load of a session: the top set's weight (0 for unloaded sessions, which then all count as the same load). */
const loadOf = (s: SessionSummary) => s.topSet?.weightKg ?? 0;
const sameLoad = (a: SessionSummary, b: SessionSummary) => a.minWeightKg === b.minWeightKg && a.topSet?.weightKg === b.topSet?.weightKg;

/**
 * Deterministic progress signal from recent sessions (oldest first). Sessions are only compared at comparable loads:
 * the estimated 1RM of 12 reps at a lighter load is higher than that of 6 reps one load step up, so comparing them
 * would call every load increase a regression (D102).
 * - needs at least 3 scored sessions
 * - regressing: the two newest sessions are both more than 5% below the best of the last 6 done at the newest load or
 *   heavier, and the newest load is not above the previous one. One weak session alone is not a trend (D101): it is
 *   set aside and the sessions before it are judged
 * - right after a load increase (fewer than 3 sessions at the new load) the signal is progressing: fewer reps after a
 *   load step is expected and is progress (D49/D50)
 * - stalled: the last 3 sessions are at the same load and the newest neither scores above the oldest of them nor
 *   totals more reps over the sets both have: one more rep is progress (D50)
 * - otherwise progressing
 */
export function analyzeProgress(recent: SessionSummary[]): ProgressSignal {
  const scored = recent.filter((s) => sessionScore(s) !== undefined);
  if (scored.length < 3) {
    return { kind: "insufficient_data", reason: `Only ${scored.length} scored session(s); at least 3 are needed.`, sessionsConsidered: scored.length };
  }
  const score = (s: SessionSummary) => sessionScore(s)!;
  const newestSession = scored[scored.length - 1]!;
  const previousSession = scored[scored.length - 2]!;
  const newest = score(newestSession);

  // --- regression: judged only against sessions at the newest load or heavier ---
  const comparable = scored.slice(-6).filter((s) => loadOf(s) >= loadOf(newestSession));
  const best = Math.max(...comparable.map(score));
  if (newest < best * 0.95) {
    const previous = score(previousSession);
    if (loadOf(previousSession) >= loadOf(newestSession) && previous < best * 0.95) {
      return {
        kind: "regressing",
        reason: `The last two session scores (${round(previous)}, then ${round(newest)}) are both more than 5% below the recent best of ${round(best)} at this load or heavier.`,
        sessionsConsidered: comparable.length,
        detail: { newest, previous, best },
      };
    }
    // An isolated weak session says nothing about accumulated fatigue: judge the sessions before it.
    const before = analyzeProgress(scored.slice(0, -1));
    return { ...before, reason: `The latest session (${round(newest)}) was below the recent best of ${round(best)}, but one weak session alone is not a trend, so it is set aside. Before it: ${before.reason}` };
  }

  // --- the sessions in a row at the newest load ---
  let atLoad = 1;
  while (atLoad < scored.length && sameLoad(scored[scored.length - 1 - atLoad]!, newestSession)) atLoad++;
  if (atLoad < STALL_SESSIONS) {
    const prior = scored[scored.length - 1 - atLoad]!;
    if (loadOf(newestSession) > loadOf(prior)) {
      return {
        kind: "progressing",
        reason: `The load went up from ${round(loadOf(prior))} to ${round(loadOf(newestSession))} kg ${atLoad} session(s) ago: fewer reps right after a load step is expected and is progress. A stall needs ${STALL_SESSIONS} sessions in a row at the same load without improvement.`,
        sessionsConsidered: atLoad,
      };
    }
    return {
      kind: "insufficient_data",
      reason: `Only ${atLoad} session(s) at the current load; a stall is judged over ${STALL_SESSIONS} sessions in a row at the same load.`,
      sessionsConsidered: atLoad,
    };
  }

  // --- stall: the last STALL_SESSIONS sessions, all at the same load ---
  const n = STALL_SESSIONS;
  const oldestSession = scored[scored.length - n]!;
  const oldest = score(oldestSession);
  if (newest <= oldest) {
    const reps = repGain(oldestSession, newestSession);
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
      reason: `Over the last ${n} sessions at the same load the score went from ${round(oldest)} to ${round(newest)} (no increase).`,
      sessionsConsidered: n,
      detail: { newest, oldest, n },
    };
  }
  return { kind: "progressing", reason: `Latest score ${round(newest)} is above the start of the recent window.`, sessionsConsidered: n };
}

/**
 * Rep progress between two sessions at the same load: the total reps of the sets both sessions have (first with
 * first, second with second...) went up. Undefined when the load differs or the total did not rise.
 */
function repGain(older: SessionSummary, newer: SessionSummary): { sets: number; from: number; to: number } | undefined {
  if (!sameLoad(older, newer)) return undefined;
  const sets = Math.min(older.repsPerSet.length, newer.repsPerSet.length);
  const total = (s: SessionSummary) => s.repsPerSet.slice(0, sets).reduce((a, b) => a + b, 0);
  const from = total(older);
  const to = total(newer);
  return sets > 0 && to > from ? { sets, from, to } : undefined;
}

const round = (n: number) => Math.round(n * 10) / 10;
