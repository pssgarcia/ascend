import {
  PR_TYPES,
  compareWithPrevious,
  previousOfRoutine,
  workoutSetRecords,
  type CompletedExercise,
  type CompletedWorkout,
  type ExerciseComparison,
  type PRType,
  type UserProfile,
} from "@ascend/domain";
import { t, tn } from "../i18n";
import { formatDuration, formatWeightUnit, setSummary } from "./format";
import { exerciseName } from "./names";
import { isBetter } from "./praise";

export interface WorkoutLine {
  exercise: CompletedExercise;
  comparison?: ExerciseComparison;
  record?: PRType;
}

/** Each exercise of a workout with what changed since the last workout of the routine and the record it set. */
export function workoutLines(all: CompletedWorkout[], workout: CompletedWorkout, profile: UserProfile): { previous?: CompletedWorkout; lines: WorkoutLine[] } {
  const previous = previousOfRoutine(all, workout);
  const comparisons = compareWithPrevious(workout, previous);
  const records = workoutSetRecords(all, workout.id, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg });
  const lines = workout.exercises.map((exercise, i): WorkoutLine => {
    const set = [...records.entries()].filter(([at]) => at.startsWith(`${i}:`)).flatMap(([, types]) => types);
    return { exercise, comparison: comparisons[i], record: PR_TYPES.find((r) => set.includes(r)) };
  });
  return { previous, lines };
}

/** The exercise lifted heavier than ever before, if there is one. */
export function heaviestRecord(lines: WorkoutLine[], profile: UserProfile): { exercise: CompletedExercise; weightKg: number } | undefined {
  const exercise = lines.find((l) => l.record === "best_weight" && l.exercise.exercise.kind === "weight_reps")?.exercise;
  const weightKg = exercise && Math.max(...exercise.sets.filter((s) => s.type !== "warmup" || profile.warmupSetsCount).map((s) => s.weightKg ?? 0));
  return exercise && weightKg ? { exercise, weightKg } : undefined;
}

export type PlateTone = "record" | "up" | "plain";

/** One exercise of the workout, drawn as a plate. */
export interface Plate {
  name: string;
  value: string;
  tone: PlateTone;
}

/** The most plates that stay readable; the exercises left out share the bottom one. */
export const MAX_PLATES = 10;

function delta(c: ExerciseComparison, profile: UserProfile): string {
  const sign = (n: number) => (n > 0 ? "+" : "-");
  if (c.weightKg !== undefined) return `${sign(c.weightKg)}${formatWeightUnit(Math.abs(c.weightKg), profile.weightUnit)}`;
  if (c.reps !== undefined) return `${sign(c.reps)}${tn(Math.abs(c.reps), "{n} rep", "{n} reps")}`;
  if (c.seconds !== undefined) return `${sign(c.seconds)}${formatDuration(Math.abs(c.seconds))}`;
  if (c.sets !== undefined) return `${sign(c.sets)}${tn(Math.abs(c.sets), "{n} set", "{n} sets")}`;
  return t("Same");
}

function bestSet(e: CompletedExercise, profile: UserProfile): string {
  const working = e.sets.filter((s) => s.type !== "warmup");
  // On assisted exercises the weight is help, so less of it is the better set.
  const load = (kg = 0) => (e.exercise.kind === "bodyweight_assisted_reps" ? -kg : kg);
  const [best] = [...(working.length ? working : e.sets)].sort(
    (a, b) => load(b.weightKg) - load(a.weightKg) || (b.reps ?? 0) - (a.reps ?? 0) || (b.distanceMeters ?? 0) - (a.distanceMeters ?? 0) || (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0),
  );
  return best ? setSummary(e.exercise.kind, best, profile) : "";
}

/** The equipment in brackets does not fit on a plate; it stays when two exercises would end up with the same name. */
export function plateNames(exercises: CompletedExercise[]): string[] {
  const full = exercises.map((e) => exerciseName(e.exercise.exerciseId, e.exercise.name));
  const short = full.map((n) => n.replace(/\s*\([^)]*\)$/, "") || n);
  return short.map((n, i) => (short.some((other, k) => other === n && full[k] !== full[i]) ? full[i]! : n));
}

const HEIGHT: Record<PlateTone, number> = { plain: 0, up: 1, record: 2 };

/**
 * The plates from the bottom of the pile to the top: what did not go up, what went up, then the records. The person
 * sees what went below last time; `shared` leaves it out and shows the best set instead. `all` joins none of them.
 */
export function platesOf(lines: WorkoutLine[], profile: UserProfile, { shared = false, all = false } = {}): Plate[] {
  const names = plateNames(lines.map((l) => l.exercise));
  const plates = lines
    .map(({ exercise, comparison: c, record }, i): Plate => ({
      name: names[i]!,
      value: c && !(shared && c.outcome === "below") ? delta(c, profile) : bestSet(exercise, profile),
      tone: record ? "record" : isBetter(c) ? "up" : "plain",
    }))
    .sort((a, b) => HEIGHT[a.tone] - HEIGHT[b.tone]);
  if (all || plates.length <= MAX_PLATES) return plates;
  const hidden = plates.length - (MAX_PLATES - 1);
  return [{ name: tn(hidden, "{n} more exercise", "{n} more exercises"), value: "", tone: "plain" }, ...plates.slice(hidden)];
}
