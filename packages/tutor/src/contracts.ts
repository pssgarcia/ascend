import { z } from "zod";
import { EQUIPMENT, EXERCISE_KINDS, MUSCLES } from "@ascend/domain";

// Coach Contract A (D95 in docs/DECISIONS.md).
//
// The deterministic engine (rules.ts, domain progression.ts) alone owns load, progression, sets, reps and deload.
// The AI coach analyzes the history, explains what the engine recommends and may propose ONE exercise swap that the
// user confirms. It writes short fields and cites facts (facts.ts) by id; the server writes every load and rep count.
//
// Optional fields are `nullable` (explicit null) because strict structured output (OpenAI / OpenRouter) needs every
// key to be present.

/** Most lines the list may have when the person asks for all of them; {@link MAX_ITEMS} otherwise. */
export const MAX_ITEMS_ON_REQUEST = 20;
export const MAX_ITEMS = 5;

export const SwapProposalSchema = z.object({
  routineId: z.string(),
  rowId: z.string(),
  currentExerciseId: z.string(),
  proposedExerciseId: z.string(),
  rationale: z.string(),
  assumptions: z.array(z.string()).max(3),
});

// The coach may ask the user ONE question, and only when the answer would change its guidance. It is either open (the
// user types a reply) or closed (2-4 short options, plus the free reply the app always allows). null = nothing to ask.
// The provider-facing shape stays plain (bounded strings and one bounded nullable array: no min bounds, no
// refinements, which strict structured output may not support); the cross-field rules below run on the server,
// on every attempt, and an inconsistent question is rejected rather than repaired into a different one.
const choiceKey = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export const FollowUpShapeSchema = z.object({
  question: z.string().max(160).describe("One question to the user, only if the answer would change your guidance"),
  kind: z.enum(["open", "closed"]).describe("closed: the user picks one of options; open: the user types an answer"),
  options: z.array(z.string().max(40)).max(4).nullable().describe("null for open; 2-4 distinct short answers for closed"),
});

export const FollowUpSchema = FollowUpShapeSchema.superRefine((q, ctx) => {
  const options = q.options;
  const invalid =
    !q.question.trim() ||
    (q.kind === "open" ? options !== null : options === null || options.length < 2 || options.length > 4) ||
    (options !== null && (options.some((s) => !s.trim()) || new Set(options.map(choiceKey)).size !== options.length));
  if (invalid) ctx.addIssue({ code: "custom", message: "Invalid follow-up question/options" });
});

const followUpDescription = "Null when you have enough information; never ask just to keep the conversation going";

/** What the provider is asked to produce: the plain shape (the server validates and renders it afterwards, answer.ts). */
export const TutorModelOutputSchema = z.object({
  conclusion: z.string().max(300).describe("One sentence that answers the question"),
  items: z.array(z.string().max(12)).max(MAX_ITEMS_ON_REQUEST).describe("Ids of facts, for example T1. Only when the question is about exercises, muscles or workouts; [] otherwise"),
  nextStep: z.string().max(300).nullable().describe("One sentence with what to do next; null when there is nothing to add or followUp asks something"),
  followUp: FollowUpShapeSchema.nullable().describe(followUpDescription),
  swapProposal: SwapProposalSchema.nullable().describe("Null unless the user asked for a swap or states a pain/equipment constraint"),
  evidenceIds: z.array(z.string()).max(30).describe("Ids of the training context behind claims that no cited fact covers; never invent an id. Internal, never shown"),
});
/** The model's answer with the follow-up consistency rules. */
export const TutorAnswerSchema = TutorModelOutputSchema.extend({ followUp: FollowUpSchema.nullable() });
export type ModelAnswer = z.infer<typeof TutorAnswerSchema>;

/** A line of the answer's list as the app draws it. Comparisons read "before → after". */
export const AnswerItemSchema = z.object({
  title: z.string(),
  value: z.string(),
  reason: z.string().nullable(),
  exerciseId: z.string().nullable(),
  /** The dates a comparison goes between, in the person's language ("De 02/12 a 22/12"); absent when nothing is compared. */
  period: z.string().optional(),
});
export const AnswerBodySchema = z.object({
  caution: z.string().nullable(),
  conclusion: z.string(),
  items: z.array(AnswerItemSchema),
  nextStep: z.string().nullable(),
});
export type AnswerBody = z.infer<typeof AnswerBodySchema>;

/** Installed apps from before the structured answer refuse a longer `message` and need an `analysis` with these keys. */
export const LEGACY_MESSAGE_MAX = 700;
const LegacyAnalysisSchema = z.object({ insights: z.array(z.unknown()), volumeFrequency: z.unknown().nullable(), potentialIssues: z.array(z.unknown()), recommendations: z.array(z.unknown()) });
export const EMPTY_LEGACY_ANALYSIS = { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] };

/** What the server sends: checked, with every number written by the server. `message` is the same answer as plain text. */
export const TutorOutputSchema = z.object({
  message: z.string().max(LEGACY_MESSAGE_MAX),
  /** Absent on results stored before the structured answer. */
  answer: AnswerBodySchema.optional(),
  followUp: FollowUpSchema.nullable(),
  /** Always empty now; kept on the wire for installed apps only. */
  analysis: LegacyAnalysisSchema.optional(),
  swapProposal: SwapProposalSchema.nullable(),
});

export type TutorOutput = z.infer<typeof TutorOutputSchema>;
export type FollowUp = TutorOutput["followUp"];

/**
 * Why the user's text is an answer to a coach question (input only: never authentication, authorization, profile data
 * or consent to a swap). `selectedOption` exists only for a closed question answered with one of its options, and
 * then equals the request text.
 */
export const ReplyContextSchema = z
  .object({
    question: z.string().trim().min(1).max(160),
    kind: z.enum(["open", "closed"]),
    selectedOption: z.string().trim().min(1).max(40).optional(),
  })
  .strict()
  .refine((r) => r.selectedOption === undefined || r.kind === "closed", { message: "selectedOption is only for a closed question" });

export type ReplyContext = z.infer<typeof ReplyContextSchema>;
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

// Training context (input to the model and to the rule engine). Plain JSON.

export type ProgressSignalKind = "insufficient_data" | "progressing" | "stalled" | "regressing";

export interface ProgressSignal {
  kind: ProgressSignalKind;
  /** Plain-language explanation of how the signal was derived. */
  reason: string;
  sessionsConsidered: number;
  /** Numbers behind the signal, used to render localized explanations. */
  detail?: { newest?: number; previous?: number; oldest?: number; best?: number; n?: number };
}

export interface SessionSummary {
  workoutId: string;
  date: string;
  topSet?: { weightKg?: number; reps?: number; durationSeconds?: number; distanceMeters?: number; rpe?: number };
  /** The set with the most load (least help on an assisted exercise), when it is not `topSet`, the one with the best estimated 1RM. */
  hardestSet?: { weightKg?: number; reps?: number };
  workingSets: number;
  /** Reps of each working set, in order (weight_reps / reps based kinds). */
  repsPerSet: number[];
  /** Lowest weight across working sets. */
  minWeightKg?: number;
  /** Highest weight across working sets, when they were not all done at `minWeightKg`. */
  maxWeightKg?: number;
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
  /** The person's calendar day, as every date here. */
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
