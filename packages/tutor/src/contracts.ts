import { z } from "zod";
import { EQUIPMENT, EXERCISE_KINDS, MUSCLES } from "@ascend/domain";

// ---------------------------------------------------------------------------
// Coach Contract A (docs/superpowers/specs/2026-11-03-coach-contract-a-design.md).
//
// The deterministic engine (rules.ts, domain progression.ts) alone owns load, progression, sets, reps and deload.
// The AI coach analyzes the history, explains what the engine recommends and may propose ONE exercise swap that the
// user confirms. Its output therefore has no field that can carry a load, a set count, a rep target or a rest time.
//
// Optional fields are `nullable` (explicit null) because strict structured output (OpenAI / OpenRouter) needs every
// key to be present.
// ---------------------------------------------------------------------------

/** A statement and the ids in the training context it relies on (workout, exercise, routine or routine-row ids). */
export const EvidencedTextSchema = z.object({
  text: z.string().max(240),
  evidenceIds: z.array(z.string()).describe("Ids that appear in the training context; never invent or paraphrase an id"),
});

// The analysis is supporting detail behind an optional "see analysis" view: `message` is the conclusion (there is no
// separate summary). The bounds are about twice the size of a good concise answer, so one never hits them; a reply
// that does fails validation and the app shows the usual "try again" (no silent truncation of model output).
export const CoachAnalysisSchema = z.object({
  insights: z.array(EvidencedTextSchema).max(3).describe("Only what this question needs; [] is fine"),
  volumeFrequency: z
    .object({
      observations: z.array(EvidencedTextSchema).max(4).describe("Weekly sets and sessions per muscle group, with the numbers from the context"),
      imbalances: z.array(z.string().max(160)).max(3),
    })
    .nullable()
    .describe("Null unless the question concerns volume, frequency or balance"),
  potentialIssues: z.array(EvidencedTextSchema).max(2),
  recommendations: z
    .array(
      z.object({
        text: z.string().max(240),
        explainsEngineRecommendation: z.boolean().describe("True when this explains an item of deterministicProgression"),
        evidenceIds: z.array(z.string()),
      }),
    )
    .max(3),
});

export const SwapProposalSchema = z.object({
  routineId: z.string(),
  rowId: z.string(),
  currentExerciseId: z.string(),
  proposedExerciseId: z.string(),
  rationale: z.string(),
  assumptions: z.array(z.string()).max(3),
});

export const TutorOutputSchema = z.object({
  message: z.string().max(700).describe("Plain text, conclusion first, ideally 30-100 words, grounded in the data"),
  followUpQuestions: z.array(z.string().max(160)).max(3),
  analysis: CoachAnalysisSchema,
  swapProposal: SwapProposalSchema.nullable().describe("Null unless the user asked for a swap or states a pain/equipment constraint"),
});

export type TutorOutput = z.infer<typeof TutorOutputSchema>;
export type CoachAnalysis = z.infer<typeof CoachAnalysisSchema>;
export type SwapProposalOutput = z.infer<typeof SwapProposalSchema>;

/** One earlier message of a coach conversation, sent with a new question so the coach can follow the thread. */
export interface ChatTurn {
  role: "user" | "coach";
  text: string;
}

/** Earlier turns sent with a question: the most recent ones, each cut to a fixed length. */
export const MAX_HISTORY_TURNS = 12;
export const MAX_TURN_CHARS = 4000;

/**
 * What the coach server returns: the output that passed its checks (a swap that failed them is already removed)
 * and the codes of what the server dropped or flagged (never text from the model).
 */
export const CoachAnswerSchema = z.object({
  output: TutorOutputSchema,
  flags: z.array(z.string()),
  retried: z.boolean(),
  model: z.object({ provider: z.string(), model: z.string(), promptVersion: z.string() }),
});

export type CoachAnswer = z.infer<typeof CoachAnswerSchema>;

/** Tokens billed for one model call, as the provider reports them. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  /** Part of the input read from the provider's prompt cache (billed cheaper). */
  cachedInputTokens: number;
  /** Part of the input written to the provider's prompt cache (billed dearer on providers that charge for it). */
  cacheWriteTokens: number;
  /** Part of the output spent on reasoning, when the provider reports it (already inside outputTokens). */
  reasoningTokens: number;
}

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

/** The rules of the deterministic engine, as named in {@link EngineProgressionRow}. */
export type EngineRule = "double_progression" | "plateau_deload" | "hold" | "ease_back";
export type EngineKind = "increase_load" | "hold" | "deload";

/**
 * What the deterministic engine recommends for one routine row. The coach explains it ("same toKg") and never
 * changes it. For `hold`, fromKg and toKg are the load to keep (null when the row has no prescribed weight).
 */
export interface EngineProgressionRow {
  routineId: string;
  rowId: string;
  exerciseId: string;
  rule: EngineRule;
  kind: EngineKind;
  fromKg: number | null;
  toKg: number | null;
  reason: string;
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
  /** The engine's recommendation per routine row. The server recomputes it from this context; a sent value is ignored. */
  deterministicProgression: { recommendations: EngineProgressionRow[] };
}

export const EXERCISE_KIND_LIST = EXERCISE_KINDS;
export const MUSCLE_LIST = MUSCLES;
export const EQUIPMENT_LIST = EQUIPMENT;
