import type { ExerciseDefinition } from "./catalog";
import { err } from "./errors";
import type { Recommendation } from "./coaching";
import type { Routine } from "./planning";
import type { ActiveSession } from "./session";

// Exercise swaps proposed by the AI coach (Contract A). The coach may only suggest replacing one exercise of a
// routine by a compatible one; it never sets loads, sets or reps (the deterministic engine does). A swap is a
// proposal until the user applies it. Compatibility is checked here, from recorded data, and the model gets no
// chance to repair a rejected swap.

export type SwapIssueCode =
  | "unknown_routine"
  | "unknown_row"
  | "current_mismatch"
  | "same_exercise"
  | "unknown_exercise"
  | "archived_exercise"
  | "kind_mismatch"
  | "muscle_mismatch"
  | "equipment_unavailable";

export interface SwapIssue {
  code: SwapIssueCode;
  message: string;
}

type Compat = Pick<ExerciseDefinition, "id" | "kind" | "primaryMuscle">;

/**
 * Exercise-level compatibility: same kind of logging (weight_reps etc.), same primary muscle, not the same
 * exercise, not archived, and equipment the person has (or an exercise they already log or have in a routine).
 */
export function checkSwapCompatibility(input: {
  current: Compat;
  proposed: Compat & Pick<ExerciseDefinition, "equipment" | "archived">;
  availableEquipment: readonly string[];
  /** Exercises already logged or in a routine: usable whatever their equipment (custom and imported ones are often "other"). */
  usedExerciseIds?: ReadonlySet<string>;
}): SwapIssue[] {
  const { current, proposed } = input;
  const issues: SwapIssue[] = [];
  if (current.id === proposed.id) issues.push({ code: "same_exercise", message: "The proposed exercise is the one already in the routine" });
  if (proposed.archived) issues.push({ code: "archived_exercise", message: `Exercise "${proposed.id}" is archived` });
  if (current.kind !== proposed.kind) issues.push({ code: "kind_mismatch", message: `Exercise kind ${proposed.kind} does not match ${current.kind}` });
  if (current.primaryMuscle !== proposed.primaryMuscle) {
    issues.push({ code: "muscle_mismatch", message: `Primary muscle ${proposed.primaryMuscle} does not match ${current.primaryMuscle}` });
  }
  const available = new Set<string>([...input.availableEquipment, "none"]);
  if (!available.has(proposed.equipment) && !input.usedExerciseIds?.has(proposed.id)) {
    issues.push({ code: "equipment_unavailable", message: `Equipment ${proposed.equipment} is not available` });
  }
  return issues;
}

/** What a swap names: where it goes, what leaves and what comes in. */
export interface SwapRef {
  routineId: string;
  rowId: string;
  currentExerciseId: string;
  proposedExerciseId: string;
}

/** Full check of one swap against the user's routines and exercise catalog. Empty = acceptable. */
export function validateSwap(
  swap: SwapRef,
  data: { routines: readonly Routine[]; exercises: readonly ExerciseDefinition[]; availableEquipment: readonly string[]; usedExerciseIds?: ReadonlySet<string> },
): SwapIssue[] {
  const routine = data.routines.find((r) => r.id === swap.routineId && !r.archived);
  if (!routine) return [{ code: "unknown_routine", message: `Routine "${swap.routineId}" does not exist` }];
  const row = routine.exercises.find((e) => e.id === swap.rowId);
  if (!row) return [{ code: "unknown_row", message: `Row "${swap.rowId}" is not in routine "${routine.name}"` }];
  if (row.exerciseId !== swap.currentExerciseId) {
    return [{ code: "current_mismatch", message: `Row "${swap.rowId}" holds "${row.exerciseId}", not "${swap.currentExerciseId}"` }];
  }
  const byId = new Map(data.exercises.map((e) => [e.id, e]));
  const current = byId.get(row.exerciseId);
  const proposed = byId.get(swap.proposedExerciseId);
  if (!proposed) return [{ code: "unknown_exercise", message: `Exercise "${swap.proposedExerciseId}" is not in the catalog` }];
  if (!current) return [{ code: "unknown_exercise", message: `Exercise "${row.exerciseId}" is not in the catalog` }];
  return checkSwapCompatibility({ current, proposed, availableEquipment: data.availableEquipment, usedExerciseIds: data.usedExerciseIds });
}

/**
 * Gate for applying a recommendation that did not come from the rule engine (the AI coach): it may only contain
 * exercise swaps, and each one must pass {@link validateSwap} against current data. Throws when it does not.
 * Recommendations from the deterministic engine are not subject to this (they own loads and progression).
 */
export function assertCoachRecommendationApplicable(
  rec: Pick<Recommendation, "model" | "changes">,
  data: { routines: readonly Routine[]; exercises: readonly ExerciseDefinition[]; availableEquipment: readonly string[]; usedExerciseIds?: ReadonlySet<string> },
): void {
  if (!rec.model || rec.model.provider === "rules") return;
  if (rec.changes.length === 0) return; // an analysis note changes nothing
  for (const c of rec.changes) {
    if (c.op !== "swap_exercise") throw err.invalid(`The coach may only propose exercise swaps (got "${c.op}")`);
    const routine = data.routines.find((r) => r.id === c.routineId);
    const row = routine?.exercises.find((e) => e.id === c.rowId);
    if (!routine || !row) throw err.invalid("The swap refers to a routine exercise that no longer exists");
    const issues = validateSwap({ routineId: c.routineId, rowId: c.rowId, currentExerciseId: row.exerciseId, proposedExerciseId: c.newExerciseId }, data);
    if (issues.length > 0) throw err.invalid(`This swap is not compatible: ${issues.map((i) => i.message).join("; ")}`);
  }
}

/**
 * Where a proposed swap lands in the workout in progress. "logged": every place it could go already has a completed set,
 * and replacing the exercise would lose it. Undefined when the workout does not have the exercise.
 */
export function swapInWorkout(rec: Pick<Recommendation, "changes">, routines: readonly Routine[], session: ActiveSession | undefined): { index: number; newExerciseId: string } | "logged" | undefined {
  const change = rec.changes.length === 1 ? rec.changes[0]! : undefined;
  if (!session || change?.op !== "swap_exercise") return undefined;
  const current = routines.find((r) => r.id === change.routineId)?.exercises.find((e) => e.id === change.rowId)?.exerciseId;
  const places = session.exercises.flatMap((e, index) => (e.exercise.exerciseId === current ? [{ index, logged: e.sets.some((x) => x.completed) }] : []));
  if (places.length === 0) return undefined;
  const free = places.find((p) => !p.logged);
  return free ? { index: free.index, newExerciseId: change.newExerciseId } : "logged";
}
