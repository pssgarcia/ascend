/** SPEC A1. Estimators are swappable; the default reproduces the observed lookup-table rule. */
export interface OneRepMaxEstimator {
  estimate(weightKg: number, reps: number): number;
}

const PERCENT_OF_1RM: Readonly<Record<number, number>> = {
  1: 1,
  2: 0.97,
  3: 0.94,
  4: 0.92,
  5: 0.89,
  6: 0.86,
  7: 0.83,
  8: 0.81,
  9: 0.78,
  10: 0.75,
  11: 0.73,
  12: 0.71,
  13: 0.7,
  14: 0.68,
  15: 0.67,
  16: 0.65,
  17: 0.64,
  18: 0.63,
  19: 0.61,
  20: 0.6,
  21: 0.59,
  22: 0.58,
  23: 0.57,
  24: 0.56,
  25: 0.55,
  26: 0.54,
  27: 0.53,
  28: 0.52,
  29: 0.51,
  30: 0.5,
};

export const tableEstimator: OneRepMaxEstimator = {
  estimate(weightKg, reps) {
    if (!Number.isFinite(weightKg) || !Number.isFinite(reps) || reps <= 0) return 0;
    const whole = Math.round(reps);
    const pct = whole <= 30 ? (PERCENT_OF_1RM[whole] ?? 0.5) : 0.5;
    return weightKg / pct;
  },
};

export function estimateOneRepMax(weightKg: number, reps: number, estimator: OneRepMaxEstimator = tableEstimator): number {
  return estimator.estimate(weightKg, reps);
}
