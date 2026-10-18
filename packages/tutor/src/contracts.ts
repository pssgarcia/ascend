import { z } from "zod";
import { EQUIPMENT, EXERCISE_KINDS, MUSCLES, SET_TYPES } from "@ascend/domain";

// ---------------------------------------------------------------------------
// Model output contract. Optional fields are `nullable` (explicit null) because structured outputs
// work best when every property is present. `normalizeProposal` converts nulls to undefined.
// ---------------------------------------------------------------------------

const num = z.number();
const nullableNum = z.number().nullable();

export const SetTypeSchema = z.enum(SET_TYPES);
export const PRTypeSchema = z.enum(["best_weight", "best_volume", "best_1rm", "best_reps", "best_distance", "best_duration", "most_floors", "most_steps"]);
export const MetricSchema = z.enum(["weight", "one_rm", "volume", "reps", "duration", "distance"]);

export const TargetPatchSchema = z.object({
  reps: nullableNum.describe("Target reps, or null"),
  repMin: nullableNum.describe("Lower end of a rep range, or null"),
  repMax: nullableNum.describe("Upper end of a rep range, or null"),
  weightKg: nullableNum.describe("Target weight in kilograms, or null"),
  durationSeconds: nullableNum,
  distanceMeters: nullableNum,
  rpe: nullableNum.describe("Target RPE 1-10, or null"),
});

export const PrescribedSetSchema = z.object({
  type: SetTypeSchema,
  target: TargetPatchSchema,
});

export const EvidenceRefSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workout"), workoutId: z.string() }),
  z.object({ type: z.literal("exercise_trend"), exerciseId: z.string(), metric: MetricSchema, fromMs: num, toMs: num }),
  z.object({ type: z.literal("record"), exerciseId: z.string(), prType: PRTypeSchema }),
  z.object({ type: z.literal("profile"), field: z.string() }),
]);

const NewRoutineExerciseSchema = z.object({
  exerciseId: z.string(),
  restSeconds: num,
  notes: z.string().nullable(),
  sets: z.array(PrescribedSetSchema),
});

export const RoutineChangeSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("create_routine"),
    name: z.string().describe("Short name for this day, e.g. \"Push\" or \"Upper A\""),
    folder: z.string().nullable().describe("Plan name shared by routines created together, e.g. \"Push/Pull/Legs 3x\"; null for a single routine"),
    notes: z.string().nullable(),
    exercises: z.array(NewRoutineExerciseSchema),
  }),
  z.object({ op: z.literal("set_set_target"), routineId: z.string(), rowId: z.string(), setIndex: num, target: TargetPatchSchema }),
  z.object({ op: z.literal("add_set"), routineId: z.string(), rowId: z.string(), set: PrescribedSetSchema, index: nullableNum }),
  z.object({ op: z.literal("remove_set"), routineId: z.string(), rowId: z.string(), setIndex: num }),
  z.object({ op: z.literal("set_rest"), routineId: z.string(), rowId: z.string(), restSeconds: num }),
  z.object({ op: z.literal("swap_exercise"), routineId: z.string(), rowId: z.string(), newExerciseId: z.string() }),
  z.object({ op: z.literal("add_exercise"), routineId: z.string(), exercise: NewRoutineExerciseSchema, index: nullableNum }),
  z.object({ op: z.literal("remove_exercise"), routineId: z.string(), rowId: z.string() }),
]);

export const ProposalSchema = z.object({
  kind: z.enum(["new_routine", "modify_routine", "progression", "deload", "swap_exercise", "note"]),
  title: z.string().describe("Short card title, under 70 characters"),
  summary: z.string().describe("One or two sentences for the card"),
  rationale: z.string().describe("Why, in terms of the user's recorded data; cite numbers that appear in the context"),
  confidence: z.enum(["low", "medium", "high"]),
  assumptions: z.array(z.string()).describe("Things you assumed that the data does not show"),
  evidence: z.array(EvidenceRefSchema).describe("Every id must come from the context"),
  changes: z.array(RoutineChangeSchema).describe("Empty for a note"),
});

export const TutorOutputSchema = z.object({
  message: z.string().describe("Direct, conversational reply to the user, grounded in the data"),
  followUpQuestions: z.array(z.string()).describe("Questions to ask when information needed for a safe plan is missing"),
  proposals: z.array(ProposalSchema).describe("At most 3 proposals; empty if you need more information first"),
});

export type TutorOutput = z.infer<typeof TutorOutputSchema>;
export type ProposalOutput = z.infer<typeof ProposalSchema>;

/** One earlier message of a coach conversation, sent with a new question so the coach can follow the thread. */
export interface ChatTurn {
  role: "user" | "coach";
  text: string;
}

/** Earlier turns sent with a question: the most recent ones, each cut to a fixed length. */
export const MAX_HISTORY_TURNS = 12;
export const MAX_TURN_CHARS = 4000;

/** What the coach server returns: the proposals that passed its checks, and what it discarded. */
export const CoachAnswerSchema = z.object({
  output: TutorOutputSchema,
  rejected: z.array(z.object({ title: z.string(), issues: z.array(z.object({ code: z.string(), message: z.string() })) })),
  retried: z.boolean(),
  model: z.object({ provider: z.string(), model: z.string(), promptVersion: z.string() }),
});

export type CoachAnswer = z.infer<typeof CoachAnswerSchema>;

// ---------------------------------------------------------------------------
// Training context (input to the model and to the rule engine). Plain JSON.
// ---------------------------------------------------------------------------

export type ProgressSignalKind = "insufficient_data" | "progressing" | "stalled" | "regressing";

export interface ProgressSignal {
  kind: ProgressSignalKind;
  /** Plain-language explanation of how the signal was derived. */
  reason: string;
  sessionsConsidered: number;
  /** Numbers behind the signal, used to render localized explanations. */
  detail?: { newest?: number; oldest?: number; best?: number; n?: number };
}

export interface SessionSummary {
  workoutId: string;
  date: string;
  topSet?: { weightKg?: number; reps?: number; durationSeconds?: number; distanceMeters?: number; rpe?: number };
  workingSets: number;
  /** Reps of each working set, in order (weight_reps / reps based kinds). */
  repsPerSet: number[];
  /** Lowest weight across working sets. */
  minWeightKg?: number;
  volumeKg: number;
  e1rmKg?: number;
}

export interface ExerciseSummary {
  exerciseId: string;
  name: string;
  kind: string;
  equipment: string;
  primaryMuscle: string;
  sessions: number;
  lastPerformed?: string;
  recent: SessionSummary[];
  records: Partial<Record<string, { value: number; date: string }>>;
  signal: ProgressSignal;
}

export interface RoutineSummary {
  id: string;
  name: string;
  version: number;
  exercises: Array<{
    rowId: string;
    exerciseId: string;
    name: string;
    kind: string;
    equipment: string;
    restSeconds: number;
    sets: Array<{ type: string; target: Record<string, unknown> }>;
  }>;
}

export interface TrainingContext {
  generatedAt: string;
  generatedAtMs: number;
  windowWeeks: number;
  /** Recorded or user-provided facts. */
  profile: {
    language: string;
    experience: string;
    goals: string[];
    weightUnit: string;
    trainingDaysPerWeek?: number;
    sessionMinutes?: number;
    availableEquipment: string[];
    constraints: string[];
    notes: string;
    bodyweightKg?: number;
  };
  adherence: {
    totalWorkouts: number;
    workoutsPerWeek: number[];
    averagePerWeek: number;
    streakWeeks: number;
    daysSinceLastWorkout?: number;
  };
  routines: RoutineSummary[];
  programs: Array<{ id: string; name: string; nextIndex: number; slots: Array<{ label: string; routineId: string }> }>;
  recentWorkouts: Array<{ id: string; date: string; title: string; durationMinutes: number; exerciseCount: number; volumeKg: number }>;
  exercises: ExerciseSummary[];
  setsPerMuscleGroup: Record<string, number>;
  /** Valid exercise ids the model may use, filtered by the user's equipment. */
  catalog: Array<{ id: string; name: string; kind: string; equipment: string; primaryMuscle: string }>;
}

export const EXERCISE_KIND_LIST = EXERCISE_KINDS;
export const MUSCLE_LIST = MUSCLES;
export const EQUIPMENT_LIST = EQUIPMENT;
