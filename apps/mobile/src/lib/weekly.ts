import type { CompletedWorkout } from "@ascend/domain";

const DAY = 86_400_000;

/** Local midnight of the first day of the week containing `ms`. weekStartsOn: 0 = Sunday ... 6 = Saturday. */
export function weekStart(ms: number, weekStartsOn: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  const back = (d.getDay() - weekStartsOn + 7) % 7;
  d.setDate(d.getDate() - back);
  return d.getTime();
}

/** Sum of `value` per week for the last `weeks` weeks (oldest first, current week last). */
export function weeklyTotals(workouts: CompletedWorkout[], weeks: number, weekStartsOn: number, value: (w: CompletedWorkout) => number, now = Date.now()): Array<{ start: number; value: number }> {
  const current = weekStart(now, weekStartsOn);
  const out: Array<{ start: number; value: number }> = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(current);
    d.setDate(d.getDate() - 7 * i);
    out.push({ start: d.getTime(), value: 0 });
  }
  for (const w of workouts) {
    const ws = weekStart(w.endedAt, weekStartsOn);
    const slot = out.find((o) => Math.abs(o.start - ws) < DAY / 2);
    if (slot) slot.value += value(w);
  }
  return out;
}
