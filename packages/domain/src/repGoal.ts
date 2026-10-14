import type { RepRange } from "./types";

/**
 * Rep goal for one set under double progression (D50): one rep more than the same set last time, inside the rep
 * range. A heavier load than last time starts again at the bottom of the range. Undefined when there is no previous
 * rep count to beat. Pure.
 */
export function nextRepGoal(input: {
  range: RepRange;
  previous: { reps?: number; weightKg?: number } | undefined;
  /** Load planned for this set now; only compared when the exercise is load-progressed. */
  weightKg?: number;
  loaded: boolean;
}): number | undefined {
  const { range, previous, weightKg, loaded } = input;
  if (!previous || previous.reps === undefined) return undefined;
  if (loaded && weightKg !== undefined && previous.weightKg !== undefined && weightKg > previous.weightKg) return range.min;
  return Math.min(Math.max(previous.reps + 1, range.min), range.max);
}
