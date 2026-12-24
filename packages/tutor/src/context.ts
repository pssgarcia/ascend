import {
  builtinNamePt,
  computeRecords,
  estimateOneRepMax,
  muscleDistribution,
  supportedPRTypes,
  weeklyStreak,
  workoutsPerWeek,
  workoutVolume,
  type CompletedExercise,
  type CompletedWorkout,
  type ExerciseDefinition,
  type EpochMs,
  type Program,
  type Routine,
  type UserProfile,
} from "@ascend/domain";
import type { ExerciseSummary, RoutineSummary, SessionSummary, TrainingContext } from "./contracts";
import { deterministicProgression } from "./rules";
import { analyzeProgress } from "./signals";

const DAY = 86_400_000;
/** Most exercise summaries a context carries; the coach server accepts no more (`contextShape` in server.ts). */
export const MAX_ROUTINE_EXERCISES = 60;

export interface ContextInput {
  workouts: readonly CompletedWorkout[];
  routines: readonly Routine[];
  programs: readonly Program[];
  profile: UserProfile;
  exercises: readonly ExerciseDefinition[];
  now: EpochMs;
  windowWeeks?: number;
  maxExercises?: number;
  recentSessionsPerExercise?: number;
  tzOffsetMinutes?: number;
}

/** The calendar day it was for the person, not in UTC: a workout at 10 pm in Brasilia is not of the next day. */
const localDay = (ms: number, tzOffsetMinutes = 0) => new Date(ms + tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
const r1 = (n: number) => Math.round(n * 10) / 10;

/** The set with the most load, and of those the one with most reps. On an assisted exercise the weight is help: the least of it. */
function hardestSetOf(sets: CompletedExercise["sets"], assisted: boolean): CompletedExercise["sets"][number] | undefined {
  const load = (s: CompletedExercise["sets"][number]) => (s.weightKg ?? 0) * (assisted ? -1 : 1);
  return sets.filter((s) => s.reps !== undefined).reduce<CompletedExercise["sets"][number] | undefined>((a, s) => (!a || load(s) > load(a) || (load(s) === load(a) && s.reps! > a.reps!) ? s : a), undefined);
}

function summarizeSession(w: CompletedWorkout, e: CompletedExercise, tzOffsetMinutes?: number): SessionSummary {
  const working = e.sets.filter((s) => s.type !== "warmup");
  const progressive = working.filter((s) => s.type === "normal" || s.type === "failure");
  let top = progressive[0] ?? working[0];
  let best = -1;
  let e1rm: number | undefined;
  for (const s of working) {
    const est = s.weightKg !== undefined && s.reps !== undefined && e.exercise.kind === "weight_reps" ? estimateOneRepMax(s.weightKg, s.reps) : undefined;
    const score = est ?? s.reps ?? s.durationSeconds ?? s.distanceMeters ?? 0;
    if (score > best) {
      best = score;
      top = s;
    }
    if (est !== undefined && (e1rm === undefined || est > e1rm)) e1rm = est;
  }
  const weights = progressive.map((s) => s.weightKg).filter((x): x is number => x !== undefined);
  const hardest = hardestSetOf(working, e.exercise.kind === "bodyweight_assisted_reps");
  const volume = working.reduce((sum, s) => sum + (s.weightKg ?? 0) * (s.reps ?? 0), 0);
  return {
    workoutId: w.id,
    date: localDay(w.endedAt, tzOffsetMinutes),
    topSet: top
      ? { weightKg: top.weightKg, reps: top.reps, durationSeconds: top.durationSeconds, distanceMeters: top.distanceMeters, rpe: top.rpe }
      : undefined,
    ...(hardest && (hardest.weightKg !== top?.weightKg || hardest.reps !== top?.reps) ? { hardestSet: { weightKg: hardest.weightKg, reps: hardest.reps } } : {}),
    workingSets: working.length,
    repsPerSet: progressive.map((s) => s.reps ?? 0),
    minWeightKg: weights.length ? Math.min(...weights) : undefined,
    ...(new Set(weights).size > 1 ? { maxWeightKg: Math.max(...weights) } : {}),
    volumeKg: r1(volume),
    e1rmKg: e1rm === undefined ? undefined : r1(e1rm),
  };
}

/** Pure: builds the bounded, JSON-serializable snapshot the tutor reasons over (SPEC AI1). */
export function buildTrainingContext(input: ContextInput): TrainingContext {
  const base = buildBaseContext(input);
  // Contract A: the engine's recommendation per routine row travels with the context, for the coach to explain.
  return { ...base, deterministicProgression: { recommendations: deterministicProgression(base) } };
}

function buildBaseContext(input: ContextInput): Omit<TrainingContext, "deterministicProgression"> {
  const { profile, now } = input;
  const windowWeeks = input.windowWeeks ?? 12;
  const from = now - windowWeeks * 7 * DAY;
  const all = input.workouts.filter((w) => !w.deleted).sort((a, b) => a.endedAt - b.endedAt);
  const inWindow = all.filter((w) => w.endedAt >= from);
  const defs = new Map(input.exercises.map((e) => [e.id, e]));
  /** Exercise name in the user's language (built-in exercises have Portuguese names). */
  const label = (id: string, fallback: string) =>
    profile.language === "pt" ? (builtinNamePt(id) ?? defs.get(id)?.name ?? fallback) : (defs.get(id)?.name ?? fallback);
  const perSession = input.recentSessionsPerExercise ?? 6;

  // Exercises ordered by how often they were done recently.
  const freq = new Map<string, { count: number; sample: CompletedExercise }>();
  for (const w of inWindow) {
    for (const e of w.exercises) {
      const cur = freq.get(e.exercise.exerciseId);
      freq.set(e.exercise.exerciseId, { count: (cur?.count ?? 0) + 1, sample: e });
    }
  }
  // Every exercise of a routine gets a summary, so the engine decides every routine row (the cap used to leave the
  // rows of the least-trained routine without a decision, silently). The cap only limits exercises outside routines.
  const inRoutine = new Set(input.routines.filter((r) => !r.archived).flatMap((r) => r.exercises.map((e) => e.exerciseId)));
  const byFrequency = [...freq.entries()].sort((a, b) => b[1].count - a[1].count);
  const planned = byFrequency.filter(([id]) => inRoutine.has(id)).slice(0, MAX_ROUTINE_EXERCISES);
  const others = byFrequency.filter(([id]) => !inRoutine.has(id)).slice(0, Math.max(0, (input.maxExercises ?? 25) - planned.length));
  const keep = new Set([...planned, ...others].map(([id]) => id));
  const ranked = byFrequency.filter(([id]) => keep.has(id));

  const exercises: ExerciseSummary[] = ranked.map(([exerciseId, { sample }]) => {
    const sessions: SessionSummary[] = [];
    for (const w of inWindow) {
      const performed = w.exercises.filter((e) => e.exercise.exerciseId === exerciseId);
      if (performed.length === 0) continue;
      // Merge repeated occurrences by taking the first (rare; keeps the summary small).
      sessions.push(summarizeSession(w, performed[0]!, input.tzOffsetMinutes));
    }
    const recent = sessions.slice(-perSession);
    const records = computeRecords(all, exerciseId, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg });
    const recOut: ExerciseSummary["records"] = {};
    for (const t of supportedPRTypes(sample.exercise.kind)) {
      const rec = records[t];
      if (rec) recOut[t] = { value: r1(rec.value), date: localDay(rec.achievedAt, input.tzOffsetMinutes) };
    }
    return {
      exerciseId,
      name: label(exerciseId, sample.exercise.name),
      kind: sample.exercise.kind,
      equipment: sample.exercise.equipment,
      primaryMuscle: sample.exercise.primaryMuscle,
      sessions: sessions.length,
      lastPerformed: sessions.length ? sessions[sessions.length - 1]!.date : undefined,
      recent,
      records: recOut,
      signal: analyzeProgress(recent),
    };
  });

  const routines: RoutineSummary[] = input.routines
    .filter((r) => !r.archived)
    .map((r) => ({
      id: r.id,
      name: r.name,
      version: r.version,
      exercises: r.exercises.map((e) => ({
        rowId: e.id,
        exerciseId: e.exerciseId,
        name: label(e.exerciseId, e.exerciseId),
        kind: defs.get(e.exerciseId)?.kind ?? "unknown",
        equipment: defs.get(e.exerciseId)?.equipment ?? "other",
        restSeconds: e.restSeconds,
        sets: e.sets.map((s) => ({ type: s.type, target: { ...s.target } })),
      })),
    }));

  // Exercises the user already logs or has in a routine count as available whatever their equipment (custom and
  // imported exercises are often "other"), and come first so the cap never drops them.
  const used = new Set<string>([...all.flatMap((w) => w.exercises.map((e) => e.exercise.exerciseId)), ...routines.flatMap((r) => r.exercises.map((e) => e.exerciseId))]);
  const available = new Set<string>([...profile.availableEquipment, "none"]);
  const catalog = input.exercises
    .filter((e) => !e.archived && (used.has(e.id) || available.has(e.equipment)))
    .sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)))
    .slice(0, 150)
    .map((e) => ({ id: e.id, name: label(e.id, e.name), kind: e.kind, equipment: e.equipment, primaryMuscle: e.primaryMuscle }));

  const windowed = workoutsPerWeek(all, now, windowWeeks, profile.weekStartsOn, input.tzOffsetMinutes ?? 0);
  // Weeks before the first recorded workout are not weeks the person missed: they only count for who trained before them.
  const trainedBefore = all.length > windowed.reduce((a, b) => a + b, 0);
  const firstWeek = windowed.findIndex((n) => n > 0);
  const perWeek = trainedBefore ? windowed : firstWeek < 0 ? [] : windowed.slice(firstWeek);
  const last = all[all.length - 1];

  return {
    generatedAt: localDay(now, input.tzOffsetMinutes),
    generatedAtMs: now,
    windowWeeks,
    profile: {
      language: profile.language,
      experience: profile.experience,
      goals: profile.goals.slice(0, 10),
      weightUnit: profile.weightUnit,
      trainingDaysPerWeek: profile.trainingDaysPerWeek,
      sessionMinutes: profile.sessionMinutes,
      availableEquipment: [...profile.availableEquipment],
      constraints: profile.constraints.slice(0, 10).map((c) => c.slice(0, 300)),
      notes: profile.notes.slice(0, 600),
      bodyweightKg: profile.bodyweightKg,
    },
    adherence: {
      totalWorkouts: all.length,
      workoutsPerWeek: perWeek,
      averagePerWeek: r1(perWeek.reduce((a, b) => a + b, 0) / Math.max(1, perWeek.length)),
      streakWeeks: weeklyStreak(all, now, profile.weekStartsOn, input.tzOffsetMinutes ?? 0),
      daysSinceLastWorkout: last ? Math.floor((now - last.endedAt) / DAY) : undefined,
    },
    routines,
    programs: input.programs.map((p) => ({ id: p.id, name: p.name, nextIndex: p.nextIndex, slots: p.slots.map((s) => ({ label: s.label, routineId: s.routineId })) })),
    recentWorkouts: all.slice(-12).map((w) => ({
      id: w.id,
      date: localDay(w.endedAt, input.tzOffsetMinutes),
      title: w.title,
      durationMinutes: Math.round(w.durationSeconds / 60),
      exerciseCount: w.exercises.length,
      volumeKg: r1(workoutVolume(w, { includeWarmups: profile.warmupSetsCount })),
    })),
    exercises,
    setsPerMuscleGroup: Object.fromEntries(
      Object.entries(muscleDistribution(all.filter((w) => w.endedAt >= now - 28 * DAY), { includeWarmups: profile.warmupSetsCount })).map(([k, v]) => [k, r1(v)]),
    ),
    catalog,
  };
}
