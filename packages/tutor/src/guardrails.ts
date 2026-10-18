import {
  unresolvedEvidence,
  type EvidenceRef,
  type HistoryReader,
  type NewRoutineExerciseSpec,
  type PrescribedSet,
  type RoutineChange,
  type SetTarget,
} from "@ascend/domain";
import type { ProposalOutput, TrainingContext } from "./contracts";
import type { RecommendationDraft } from "./rules";

// ---------------------------------------------------------------------------
// Normalization: model output (nullable fields) -> domain types
// ---------------------------------------------------------------------------

type TargetPatch = ProposalOutput["changes"][number] extends infer C ? (C extends { target: infer T } ? T : never) : never;

function toTarget(t: TargetPatch): SetTarget {
  const out: SetTarget = {};
  if (t.reps !== null) out.reps = t.reps;
  if (t.repMin !== null && t.repMax !== null) out.repRange = { min: t.repMin, max: t.repMax };
  if (t.weightKg !== null) out.weightKg = t.weightKg;
  if (t.durationSeconds !== null) out.durationSeconds = t.durationSeconds;
  if (t.distanceMeters !== null) out.distanceMeters = t.distanceMeters;
  if (t.rpe !== null) out.rpe = t.rpe;
  return out;
}

function toSet(s: { type: PrescribedSet["type"]; target: TargetPatch }): PrescribedSet {
  return { type: s.type, target: toTarget(s.target) };
}

function toSpec(e: { exerciseId: string; restSeconds: number; notes: string | null; sets: Array<{ type: PrescribedSet["type"]; target: TargetPatch }> }): NewRoutineExerciseSpec {
  return { exerciseId: e.exerciseId, restSeconds: e.restSeconds, notes: e.notes ?? undefined, sets: e.sets.map(toSet) };
}

function clean(text: string, max: number): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
}

export function normalizeProposal(p: ProposalOutput, ctx: TrainingContext): RecommendationDraft {
  const changes: RoutineChange[] = p.changes.map((c): RoutineChange => {
    switch (c.op) {
      case "create_routine":
        return { op: "create_routine", name: clean(c.name, 100), folder: clean(c.folder ?? "", 60) || undefined, notes: c.notes ?? undefined, exercises: c.exercises.map(toSpec) };
      case "set_set_target":
        return { op: "set_set_target", routineId: c.routineId, rowId: c.rowId, setIndex: c.setIndex, target: toTarget(c.target) };
      case "add_set":
        return { op: "add_set", routineId: c.routineId, rowId: c.rowId, set: toSet(c.set), index: c.index ?? undefined };
      case "remove_set":
        return { op: "remove_set", routineId: c.routineId, rowId: c.rowId, setIndex: c.setIndex };
      case "set_rest":
        return { op: "set_rest", routineId: c.routineId, rowId: c.rowId, restSeconds: c.restSeconds };
      case "swap_exercise":
        return { op: "swap_exercise", routineId: c.routineId, rowId: c.rowId, newExerciseId: c.newExerciseId };
      case "add_exercise":
        return { op: "add_exercise", routineId: c.routineId, exercise: toSpec(c.exercise), index: c.index ?? undefined };
      case "remove_exercise":
        return { op: "remove_exercise", routineId: c.routineId, rowId: c.rowId };
    }
  });
  const basedOn: Record<string, number> = {};
  for (const c of changes) {
    if (c.op === "create_routine") continue;
    const r = ctx.routines.find((x) => x.id === c.routineId);
    if (r) basedOn[r.id] = r.version;
  }
  return {
    kind: p.kind,
    title: clean(p.title, 100),
    summary: clean(p.summary, 400),
    rationale: clean(p.rationale, 2500),
    evidence: p.evidence,
    assumptions: p.assumptions.map((a) => clean(a, 300)).slice(0, 8),
    confidence: p.confidence,
    changes,
    basedOn,
  };
}

// ---------------------------------------------------------------------------
// Validation: numeric sanity, referential integrity, evidence resolution
// ---------------------------------------------------------------------------

export interface GuardrailIssue {
  code: string;
  message: string;
}

/** Returns the evidence references that do not point at recorded data. */
export type EvidenceCheck = (evidence: EvidenceRef[]) => Promise<EvidenceRef[]>;

/** Checks evidence against the full recorded history (the app, which holds the data). */
export const historyEvidence =
  (history: HistoryReader): EvidenceCheck =>
  (evidence) =>
    unresolvedEvidence({ evidence }, history);

/**
 * Checks evidence against the training context (the coach server, which only sees the context). The app checks
 * again against its history before anything is stored, so a forged context cannot produce a stored proposal.
 */
export function contextEvidence(ctx: TrainingContext): EvidenceCheck {
  const workouts = new Set([...ctx.recentWorkouts.map((w) => w.id), ...ctx.exercises.flatMap((e) => e.recent.map((s) => s.workoutId))]);
  const trained = new Set(ctx.exercises.filter((e) => e.sessions > 0).map((e) => e.exerciseId));
  return async (evidence) =>
    evidence.filter((ref) => (ref.type === "workout" ? !workouts.has(ref.workoutId) : ref.type === "exercise_trend" || ref.type === "record" ? !trained.has(ref.exerciseId) : false));
}

export interface GuardrailLimits {
  maxChanges: number;
  maxEvidence: number;
  maxSetsPerExercise: number;
  maxExercisesPerRoutine: number;
  /** A single proposal may raise a prescribed weight by at most this factor. */
  maxWeightIncreaseFactor: number;
  /** ...and lower it by at most this factor. */
  minWeightFactor: number;
  maxWeightKg: number;
  minRestSeconds: number;
  maxRestSeconds: number;
  maxReps: number;
}

export const DEFAULT_LIMITS: GuardrailLimits = {
  maxChanges: 40,
  maxEvidence: 30,
  maxSetsPerExercise: 10,
  maxExercisesPerRoutine: 15,
  maxWeightIncreaseFactor: 1.1,
  minWeightFactor: 0.5,
  maxWeightKg: 500,
  minRestSeconds: 15,
  maxRestSeconds: 600,
  maxReps: 50,
};

function checkTarget(t: SetTarget, where: string, issues: GuardrailIssue[], lim: GuardrailLimits): void {
  const bad = (m: string) => issues.push({ code: "bad_value", message: `${where}: ${m}` });
  if (t.reps !== undefined && (!Number.isInteger(t.reps) || t.reps < 1 || t.reps > lim.maxReps)) bad(`reps ${t.reps} must be a whole number from 1 to ${lim.maxReps}`);
  if (t.repRange) {
    const { min, max } = t.repRange;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > lim.maxReps || min > max) bad(`rep range ${min}-${max} is invalid`);
  }
  if (t.weightKg !== undefined && (!Number.isFinite(t.weightKg) || t.weightKg < 0 || t.weightKg > lim.maxWeightKg)) bad(`weight ${t.weightKg} kg is outside 0-${lim.maxWeightKg}`);
  if (t.rpe !== undefined && (t.rpe < 1 || t.rpe > 10)) bad(`RPE ${t.rpe} must be between 1 and 10`);
  if (t.durationSeconds !== undefined && (t.durationSeconds < 0 || t.durationSeconds > 3 * 3600)) bad("duration is out of range");
  if (t.distanceMeters !== undefined && (t.distanceMeters < 0 || t.distanceMeters > 100_000)) bad("distance is out of range");
}

/** A proposed weight must stay within the allowed jump/drop of a reference (current target or best lift). */
function checkWeightChange(weightKg: number | undefined, reference: number | undefined, where: string, issues: GuardrailIssue[], lim: GuardrailLimits): void {
  if (weightKg === undefined || !reference || reference <= 0) return;
  if (weightKg > reference * lim.maxWeightIncreaseFactor + 1e-9) {
    issues.push({ code: "weight_jump", message: `${where}: ${weightKg} kg is more than ${Math.round((lim.maxWeightIncreaseFactor - 1) * 100)}% above the current reference of ${reference} kg` });
  }
  if (weightKg < reference * lim.minWeightFactor - 1e-9) {
    issues.push({ code: "weight_drop", message: `${where}: ${weightKg} kg is less than ${Math.round(lim.minWeightFactor * 100)}% of the current reference of ${reference} kg` });
  }
}

function checkSpec(spec: NewRoutineExerciseSpec, where: string, catalogIds: Set<string>, issues: GuardrailIssue[], lim: GuardrailLimits, bestWeight?: number): void {
  if (!catalogIds.has(spec.exerciseId)) issues.push({ code: "unknown_exercise", message: `${where}: exercise "${spec.exerciseId}" is not in the available catalog (unknown, archived, or needs equipment you do not have)` });
  if (spec.restSeconds < lim.minRestSeconds || spec.restSeconds > lim.maxRestSeconds) issues.push({ code: "bad_value", message: `${where}: rest ${spec.restSeconds}s is outside ${lim.minRestSeconds}-${lim.maxRestSeconds}` });
  if (spec.sets.length === 0 || spec.sets.length > lim.maxSetsPerExercise) issues.push({ code: "bad_value", message: `${where}: needs 1-${lim.maxSetsPerExercise} sets` });
  spec.sets.forEach((s, i) => {
    checkTarget(s.target, `${where} set ${i + 1}`, issues, lim);
    checkWeightChange(s.target.weightKg, bestWeight, `${where} set ${i + 1}`, issues, lim);
  });
}

/**
 * Validates a proposal against the context the model was given and against recorded data (`checkEvidence`).
 * Anything that fails never reaches the user as an actionable recommendation (SPEC AI2).
 */
export async function validateDraft(
  draft: RecommendationDraft,
  ctx: TrainingContext,
  checkEvidence: EvidenceCheck,
  limits: GuardrailLimits = DEFAULT_LIMITS,
): Promise<GuardrailIssue[]> {
  const issues: GuardrailIssue[] = [];
  if (!draft.title.trim() || !draft.rationale.trim()) issues.push({ code: "empty_text", message: "Title and rationale are required" });
  if (draft.kind !== "note" && draft.changes.length === 0) issues.push({ code: "no_changes", message: "A non-note proposal needs at least one change" });
  if (draft.changes.length > limits.maxChanges) issues.push({ code: "too_many_changes", message: `More than ${limits.maxChanges} changes` });
  if (draft.evidence.length === 0) issues.push({ code: "no_evidence", message: "Every proposal must cite evidence" });
  if (draft.evidence.length > limits.maxEvidence) issues.push({ code: "too_much_evidence", message: `More than ${limits.maxEvidence} evidence references` });

  for (const ref of await checkEvidence(draft.evidence)) {
    issues.push({ code: "unresolved_evidence", message: `Evidence does not resolve against recorded history: ${JSON.stringify(ref)}` });
  }

  const catalogIds = new Set(ctx.catalog.map((c) => c.id));
  const routines = new Map(ctx.routines.map((r) => [r.id, r]));
  const setCounts = new Map<string, number>(); // `${routine}:${row}` -> projected set count
  const exerciseCounts = new Map<string, number>();
  const best = (exerciseId: string) => ctx.exercises.find((e) => e.exerciseId === exerciseId)?.records.best_weight?.value;

  draft.changes.forEach((c, i) => {
    const where = `change ${i + 1} (${c.op})`;
    if (c.op === "create_routine") {
      if (!c.name.trim()) issues.push({ code: "bad_value", message: `${where}: routine name is required` });
      if (c.exercises.length === 0 || c.exercises.length > limits.maxExercisesPerRoutine) issues.push({ code: "bad_value", message: `${where}: needs 1-${limits.maxExercisesPerRoutine} exercises` });
      c.exercises.forEach((e, k) => checkSpec(e, `${where} exercise ${k + 1}`, catalogIds, issues, limits, best(e.exerciseId)));
      return;
    }
    const routine = routines.get(c.routineId);
    if (!routine) {
      issues.push({ code: "unknown_routine", message: `${where}: routine "${c.routineId}" is not in the context` });
      return;
    }
    if (c.op === "add_exercise") {
      checkSpec(c.exercise, `${where} exercise`, catalogIds, issues, limits, best(c.exercise.exerciseId));
      const n = (exerciseCounts.get(routine.id) ?? routine.exercises.length) + 1;
      exerciseCounts.set(routine.id, n);
      if (n > limits.maxExercisesPerRoutine) issues.push({ code: "too_many_exercises", message: `${where}: routine would exceed ${limits.maxExercisesPerRoutine} exercises` });
      return;
    }
    const row = routine.exercises.find((r) => r.rowId === c.rowId);
    if (!row) {
      issues.push({ code: "unknown_row", message: `${where}: exercise row "${c.rowId}" is not in routine "${routine.name}"` });
      return;
    }
    const key = `${routine.id}:${row.rowId}`;
    const projected = setCounts.get(key) ?? row.sets.length;
    switch (c.op) {
      case "set_set_target": {
        // Earlier changes in the same proposal may have added or removed sets: check against that count.
        if (c.setIndex < 0 || c.setIndex >= projected) {
          issues.push({ code: "bad_index", message: `${where}: set ${c.setIndex} does not exist` });
          break;
        }
        checkTarget(c.target, where, issues, limits);
        const prior = projected === row.sets.length ? row.sets[c.setIndex] : undefined;
        const was = prior?.target.weightKg as number | undefined;
        checkWeightChange(c.target.weightKg, was && was > 0 ? was : rowReference(row) ?? best(row.exerciseId), where, issues, limits);
        break;
      }
      case "add_set":
        checkTarget(c.set.target, where, issues, limits);
        checkWeightChange(c.set.target.weightKg, rowReference(row) ?? best(row.exerciseId), where, issues, limits);
        setCounts.set(key, projected + 1);
        if (projected + 1 > limits.maxSetsPerExercise) issues.push({ code: "too_many_sets", message: `${where}: more than ${limits.maxSetsPerExercise} sets for ${row.name}` });
        break;
      case "remove_set":
        if (c.setIndex < 0 || c.setIndex >= projected) issues.push({ code: "bad_index", message: `${where}: set ${c.setIndex} does not exist` });
        setCounts.set(key, projected - 1);
        if (projected - 1 < 1) issues.push({ code: "bad_value", message: `${where}: would remove the last set of ${row.name}` });
        break;
      case "set_rest":
        if (c.restSeconds < limits.minRestSeconds || c.restSeconds > limits.maxRestSeconds) issues.push({ code: "bad_value", message: `${where}: rest ${c.restSeconds}s is outside ${limits.minRestSeconds}-${limits.maxRestSeconds}` });
        break;
      case "swap_exercise":
        if (!catalogIds.has(c.newExerciseId)) issues.push({ code: "unknown_exercise", message: `${where}: exercise "${c.newExerciseId}" is not in the available catalog` });
        break;
      case "remove_exercise":
        break;
    }
  });
  return issues;
}

/** Heaviest weight currently prescribed for a routine row (the natural reference for new or moved sets). */
function rowReference(row: { sets: Array<{ target: { weightKg?: unknown } }> }): number | undefined {
  const ws = row.sets.map((x) => x.target.weightKg).filter((w): w is number => typeof w === "number" && w > 0);
  return ws.length ? Math.max(...ws) : undefined;
}
