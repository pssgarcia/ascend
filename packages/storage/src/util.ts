import type { HistoryQuery, CompletedWorkout, DietDay, WorkoutRevision } from "@ascend/domain";

export const copy = <T>(v: T): T => structuredClone(v);

/** Key-order independent serialization used for optimistic-concurrency comparisons. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
    }
    return v;
  });
}

export function sameSnapshot(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

export class ConflictError extends Error {
  readonly code = "Conflict";
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export function filterWorkouts(all: CompletedWorkout[], q: HistoryQuery = {}): CompletedWorkout[] {
  let list = all.filter((w) => (q.includeDeleted ? true : !w.deleted));
  if (q.since !== undefined) list = list.filter((w) => w.endedAt >= q.since!);
  if (q.until !== undefined) list = list.filter((w) => w.endedAt <= q.until!);
  list.sort((a, b) => b.endedAt - a.endedAt);
  return q.limit !== undefined ? list.slice(0, q.limit) : list;
}

export function filterDays(all: DietDay[], range: { from?: string; to?: string } = {}): DietDay[] {
  return all.filter((d) => (range.from === undefined || d.date >= range.from) && (range.to === undefined || d.date <= range.to)).sort((a, b) => a.date.localeCompare(b.date));
}

export function validateRevision(current: CompletedWorkout | undefined, rev: WorkoutRevision): void {
  if (!current) throw new ConflictError(`Workout ${rev.workoutId} does not exist`);
  if (rev.after.id !== rev.workoutId || rev.before.id !== rev.workoutId) throw new ConflictError("Revision changes the workout id");
  if (rev.actor !== "user") throw new ConflictError("Only user revisions may be stored");
  if (!sameSnapshot(current, rev.before)) throw new ConflictError("Workout changed since this revision was prepared");
}
