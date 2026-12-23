import { placeholderFor, type ActiveSession, type CompletedWorkout, type ExerciseDefinition, type ExerciseSnapshot, type HistoryIndex, type Program, type Routine, type SetValues, type UserProfile } from "@ascend/domain";
import { buildTrainingContext } from "@ascend/tutor";

export interface NextExercise {
  exercise: ExerciseSnapshot;
  /** What each working set starts from when the routine is opened again (tracker S10, progression P2). */
  sets: SetValues[];
  /** The engine's load change, when it is not "keep going" (progression P1, P9 to P11). */
  change?: { kind: "up" | "stalled" | "regressing"; toKg: number };
}

/** The next workout of a routine as the engine sees it now, load changes first (docs/specs/pro.md 2.4). */
export function nextWorkout(
  { routine, session, history }: { routine: Routine; session: ActiveSession; history: HistoryIndex },
  data: { workouts: CompletedWorkout[]; programs: Program[]; exercises: ExerciseDefinition[]; profile: UserProfile; now: number },
): NextExercise[] {
  const context = buildTrainingContext({ ...data, routines: [routine] });
  const signals = new Map(context.exercises.map((e) => [e.exerciseId, e.signal.kind]));
  const decisions = [...context.deterministicProgression.recommendations];
  const next = session.exercises.map((e, i): NextExercise => {
    const id = e.exercise.exerciseId;
    const k = decisions.findIndex((d) => d.exerciseId === id);
    const decision = k >= 0 ? decisions.splice(k, 1)[0] : undefined;
    const sets = e.sets.flatMap((s, j) => (s.type === "warmup" ? [] : [placeholderFor(session, i, j, history)]));
    if (!decision || decision.kind === "hold" || decision.toKg === null) return { exercise: e.exercise, sets };
    const kind = decision.kind === "increase_load" ? "up" : signals.get(id) === "regressing" ? "regressing" : "stalled";
    return { exercise: e.exercise, sets, change: { kind, toKg: decision.toKg } };
  });
  return [...next.filter((n) => n.change), ...next.filter((n) => !n.change)];
}
