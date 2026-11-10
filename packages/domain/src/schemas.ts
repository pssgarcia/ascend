import { z } from "zod";
import type { UserProfile } from "./profile";
import { MAX_CLUSTER_BLOCK_REPS, MAX_CLUSTER_BLOCKS } from "./cluster";
import { EQUIPMENT, EXERCISE_KINDS, MUSCLES, SET_TYPES } from "./types";

// ---------------------------------------------------------------------------
// Runtime shape of every stored document. The TypeScript interfaces only hold at compile time; anything that
// arrives from outside (a backup file, the cloud) must pass through these before it is written. Unknown extra
// keys are tolerated (a newer app may add fields); missing or mistyped known ones are not.
// ---------------------------------------------------------------------------

// The cloud tables derive typed columns from these fields (supabase/migrations/0004): a number outside the range of
// its column makes Postgres refuse the whole upsert, so the limits here mirror those casts.
const INT32_MAX = 2147483647;
const EPOCH_MAX = 8.64e15; // the largest instant a JS Date holds (year 275760); to_timestamp stops at year 294276

const id = z.string().min(1);
const epoch = z.number().min(-EPOCH_MAX).max(EPOCH_MAX);
const count = z.number().min(0);
const text = z.string();
const strings = z.array(text);

const setType = z.enum(SET_TYPES);
const exerciseKind = z.enum(EXERCISE_KINDS);
const muscle = z.enum(MUSCLES);
const equipment = z.enum(EQUIPMENT);

const setTarget = z.object({
  reps: z.number().optional(),
  repRange: z.object({ min: z.number(), max: z.number() }).optional(),
  weightKg: z.number().optional(),
  distanceMeters: z.number().optional(),
  durationSeconds: z.number().optional(),
  customMetric: z.number().optional(),
  rpe: z.number().optional(),
});

const exerciseSnapshot = z.object({
  exerciseId: id,
  name: text,
  kind: exerciseKind,
  equipment,
  primaryMuscle: muscle,
  secondaryMuscles: z.array(muscle),
});

// -- profile ----------------------------------------------------------------

const profileShape = {
  displayName: text.optional(),
  language: z.enum(["pt", "en"]),
  weightUnit: z.enum(["kg", "lb"]),
  distanceUnit: z.enum(["km", "mi"]),
  defaultRestSeconds: count,
  weekStartsOn: z.number().int().min(0).max(6),
  warmupSetsCount: z.boolean(),
  doubleDumbbellVolume: z.boolean(),
  autoUpdateRoutine: z.boolean(),
  bodyweightKg: count.optional(),
  goals: strings,
  experience: z.enum(["beginner", "intermediate", "advanced"]),
  trainingDaysPerWeek: count.optional(),
  sessionMinutes: count.optional(),
  availableEquipment: z.array(equipment),
  constraints: strings,
  notes: text,
} satisfies Record<keyof UserProfile, z.ZodType>;

export const userProfileSchema = z.object(profileShape);

/**
 * Keeps the profile fields of `raw` that are valid on their own; reports the rest. A profile from a backup is a
 * patch, not a replacement: a field that is missing or broken never wipes the value the person already has.
 */
export function sanitizeProfilePatch(raw: unknown): { patch: Partial<UserProfile>; rejected: string[] } {
  const patch: Record<string, unknown> = {};
  const rejected: string[] = [];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { patch, rejected: raw === undefined ? [] : ["profile"] };
  for (const [key, schema] of Object.entries(profileShape)) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined) continue;
    const r = schema.safeParse(value);
    if (r.success) patch[key] = r.data;
    else rejected.push(key);
  }
  return { patch: patch as Partial<UserProfile>, rejected };
}

// -- catalog ----------------------------------------------------------------

export const exerciseDefinitionSchema = z.object({
  id,
  name: text,
  namePt: text.optional(),
  kind: exerciseKind,
  equipment,
  primaryMuscle: muscle,
  secondaryMuscles: z.array(muscle),
  aliases: strings,
  isCustom: z.boolean(),
  archived: z.boolean(),
});

// -- history ----------------------------------------------------------------

const completedSet = z.object({
  type: setType,
  weightKg: z.number().optional(),
  reps: z.number().optional(),
  distanceMeters: z.number().optional(),
  durationSeconds: z.number().optional(),
  customMetric: z.number().optional(),
  rpe: z.number().optional(),
  completedAt: epoch.optional(),
  blocks: z.array(z.number().int().min(1).max(MAX_CLUSTER_BLOCK_REPS)).max(MAX_CLUSTER_BLOCKS).optional(),
  plannedIndex: z.number().optional(),
});

const completedExercise = z.object({
  exercise: exerciseSnapshot,
  restSeconds: count,
  notes: text,
  supersetGroup: z.number().optional(),
  sets: z.array(completedSet),
  plannedIndex: z.number().optional(),
});

export const completedWorkoutSchema = z.object({
  id,
  title: text,
  notes: text,
  startedAt: epoch,
  endedAt: epoch,
  durationSeconds: count.max(INT32_MAX),
  routineRef: z.object({ id, version: z.number().int().min(0).max(INT32_MAX), nameAtTime: text }).optional(),
  programRef: z.object({ programId: id, slotIndex: z.number() }).optional(),
  exercises: z.array(completedExercise),
  createdAt: epoch,
  deleted: z.boolean().optional(),
  schemaVersion: z.literal(1),
});

export const workoutRevisionSchema = z.object({
  id,
  workoutId: id,
  at: epoch,
  actor: z.literal("user"),
  reason: text.optional(),
  kind: z.enum(["edit", "delete"]),
  before: completedWorkoutSchema,
  after: completedWorkoutSchema,
});

// -- planning ---------------------------------------------------------------

const prescribedSet = z.object({ type: setType, target: setTarget });

const routineExercise = z.object({
  id,
  exerciseId: id,
  restSeconds: count,
  notes: text,
  supersetGroup: z.number().optional(),
  sets: z.array(prescribedSet),
});

export const routineSchema = z.object({
  id,
  name: text,
  notes: text,
  folderId: text.optional(),
  order: z.number(),
  version: z.number().int().min(1).max(INT32_MAX),
  exercises: z.array(routineExercise),
  createdAt: epoch,
  updatedAt: epoch,
  lastVersionSource: z.enum(["user", "auto_update", "tutor_approved", "import"]),
  archived: z.boolean(),
});

export const routineFolderSchema = z.object({ id, name: text, order: z.number() });

export const programSchema = z.object({
  id,
  name: text,
  notes: text,
  slots: z.array(z.object({ id, label: text, routineId: text })),
  nextIndex: z.number(),
  createdAt: epoch,
  updatedAt: epoch,
});

// -- coaching ---------------------------------------------------------------

const newRoutineExercise = z.object({
  exerciseId: id,
  restSeconds: count,
  notes: text.optional(),
  supersetGroup: z.number().optional(),
  sets: z.array(prescribedSet),
});

const routineChange = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create_routine"), name: text, notes: text.optional(), folder: text.optional(), exercises: z.array(newRoutineExercise) }),
  z.object({ op: z.literal("set_set_target"), routineId: id, rowId: id, setIndex: z.number(), target: setTarget.partial() }),
  z.object({ op: z.literal("add_set"), routineId: id, rowId: id, set: prescribedSet, index: z.number().optional() }),
  z.object({ op: z.literal("remove_set"), routineId: id, rowId: id, setIndex: z.number() }),
  z.object({ op: z.literal("set_rest"), routineId: id, rowId: id, restSeconds: count }),
  z.object({ op: z.literal("swap_exercise"), routineId: id, rowId: id, newExerciseId: id }),
  z.object({ op: z.literal("add_exercise"), routineId: id, exercise: newRoutineExercise, index: z.number().optional() }),
  z.object({ op: z.literal("remove_exercise"), routineId: id, rowId: id }),
]);

const evidenceRef = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workout"), workoutId: id }),
  z.object({ type: z.literal("exercise_trend"), exerciseId: id, metric: z.enum(["weight", "one_rm", "volume", "reps", "duration", "distance"]), fromMs: epoch, toMs: epoch }),
  z.object({
    type: z.literal("record"),
    exerciseId: id,
    prType: z.enum(["best_weight", "best_volume", "best_1rm", "best_reps", "best_distance", "best_duration", "most_floors", "most_steps"]),
  }),
  z.object({ type: z.literal("profile"), field: text }),
]);

export const recommendationSchema = z.object({
  id,
  createdAt: epoch,
  kind: z.enum(["new_routine", "modify_routine", "progression", "deload", "swap_exercise", "note"]),
  title: text,
  summary: text,
  rationale: text,
  evidence: z.array(evidenceRef),
  assumptions: strings,
  confidence: z.enum(["low", "medium", "high"]),
  changes: z.array(routineChange),
  basedOn: z.record(text, z.number()),
  status: z.enum(["proposed", "accepted", "rejected", "applied", "superseded"]),
  model: z.object({ provider: text, model: text, promptVersion: text }).optional(),
  decidedAt: epoch.optional(),
  feedback: text.optional(),
  appliedVersions: z.record(text, z.number()).optional(),
});

// -- diet -------------------------------------------------------------------

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const dietProtocolSchema = z.object({
  id,
  name: text,
  phase: z.enum(["cut", "maintenance", "bulk"]).optional(),
  targets: z.object({ kcal: z.number().optional(), carbsG: z.number().optional(), proteinG: z.number().optional(), fatG: z.number().optional(), fiberG: z.number().optional() }),
  waterMl: z.number().optional(),
  meals: z.array(
    z.object({
      id,
      name: text,
      time: text.optional(),
      options: z.array(z.object({ label: text, title: text.optional(), items: strings })),
      groups: z.array(z.object({ label: text, choices: strings })),
      fixed: strings,
    }),
  ),
  supplements: z.array(
    z.object({
      id,
      name: text,
      dose: text,
      timing: text.optional(),
      perKg: z.object({ amount: z.number(), perKg: z.number(), unit: text }).optional(),
    }),
  ),
  freeMeal: z.object({ perWeek: z.number(), replacesLastMeals: z.number(), lostIfOffPlan: z.boolean() }).optional(),
  equivalences: z.array(z.object({ label: text, items: z.array(z.object({ food: text, amount: z.number(), unit: text, note: text.optional() })) })),
  cookingLoss: z.array(z.object({ method: text, lossPct: z.number() })),
  startsOn: date,
  createdAt: epoch,
  source: z.enum(["pdf", "manual"]),
  archived: z.boolean().optional(),
});

const mealLog = z.object({
  status: z.enum(["done", "skipped", "off"]),
  option: z.number().optional(),
  picks: z.array(z.number()).optional(),
  at: epoch,
});

export const dietDaySchema = z.object({
  date,
  protocolId: id,
  meals: z.record(text, mealLog),
  waterMl: count,
  supplements: z.record(text, z.boolean()),
  freeMeal: z.boolean(),
  updatedAt: epoch,
});

/** Splits untrusted items into those that match `schema` (kept exactly as received) and a count of those that do not. */
export function partitionValid<T>(schema: z.ZodType, items: readonly unknown[]): { valid: T[]; invalid: number } {
  const valid: T[] = [];
  let invalid = 0;
  for (const item of items) {
    if (schema.safeParse(item).success) valid.push(item as T);
    else invalid += 1;
  }
  return { valid, invalid };
}
