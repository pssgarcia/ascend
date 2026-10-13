import { buildHistoryIndex, emptyHistoryIndex, type CompletedWorkout, type ExerciseSnapshot, type HistoryIndex, type SessionContext } from "../src";

export class FakeClock {
  constructor(public t = 1_700_000_000_000) {}
  now() {
    return this.t;
  }
  advance(seconds: number) {
    this.t += seconds * 1000;
  }
}

export function seqIds(prefix = "id") {
  let n = 0;
  return { next: () => `${prefix}-${++n}` };
}

export const bench: ExerciseSnapshot = {
  exerciseId: "bench",
  name: "Bench Press (Barbell)",
  kind: "weight_reps",
  equipment: "barbell",
  primaryMuscle: "chest",
  secondaryMuscles: ["triceps", "shoulders"],
};
export const squat: ExerciseSnapshot = {
  exerciseId: "squat",
  name: "Squat (Barbell)",
  kind: "weight_reps",
  equipment: "barbell",
  primaryMuscle: "quadriceps",
  secondaryMuscles: ["glutes"],
};
export const pushup: ExerciseSnapshot = {
  exerciseId: "pushup",
  name: "Push Up",
  kind: "bodyweight_reps",
  equipment: "none",
  primaryMuscle: "chest",
  secondaryMuscles: ["triceps"],
};
export const plank: ExerciseSnapshot = {
  exerciseId: "plank",
  name: "Plank",
  kind: "duration",
  equipment: "none",
  primaryMuscle: "abdominals",
  secondaryMuscles: [],
};
export const dbPress: ExerciseSnapshot = {
  exerciseId: "db-press",
  name: "Dumbbell Press",
  kind: "weight_reps",
  equipment: "dumbbell",
  primaryMuscle: "chest",
  secondaryMuscles: ["triceps"],
};

export function makeCtx(opts: { clock?: FakeClock; history?: HistoryIndex; defaultRestSeconds?: number } = {}) {
  const clock = opts.clock ?? new FakeClock();
  const ctx: SessionContext = {
    clock,
    ids: seqIds("s"),
    defaultRestSeconds: opts.defaultRestSeconds ?? 90,
    history: opts.history ?? emptyHistoryIndex,
  };
  return { ctx, clock };
}

export function workout(partial: Partial<CompletedWorkout> & Pick<CompletedWorkout, "id" | "endedAt" | "exercises">): CompletedWorkout {
  return {
    title: "W",
    notes: "",
    startedAt: partial.endedAt - 3_600_000,
    durationSeconds: 3600,
    createdAt: partial.endedAt,
    schemaVersion: 1,
    ...partial,
  };
}

export function lift(exercise: ExerciseSnapshot, sets: Array<{ weightKg?: number; reps?: number; type?: "normal" | "warmup" | "dropset" | "failure"; durationSeconds?: number }>, restSeconds = 90) {
  return {
    exercise,
    restSeconds,
    notes: "",
    sets: sets.map((s) => ({ type: s.type ?? ("normal" as const), weightKg: s.weightKg, reps: s.reps, durationSeconds: s.durationSeconds })),
  };
}

export { buildHistoryIndex };
