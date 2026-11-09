import { z } from "zod";
import { CoachAnswerSchema } from "./contracts";

// Wire contract of the background coach generation endpoints (docs/superpowers/specs/2026-11-08-coach-background-generation-design.md).
// Independent of the database and of the mobile app: both sides validate against these schemas. No Node imports, so the
// app can use it. Paths: POST /api/tutor/generations, GET /api/tutor/generations/:id, POST /:id/ack, POST /:failedId/retry.

/** The wire shape the generation protocol carries; bumped only with a new answer shape. */
export const GENERATION_SCHEMA_VERSION = "coach.followup.v1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const UuidSchema = z.string().regex(UUID);

export const GENERATION_STATUSES = ["pending", "processing", "completed", "failed"] as const;
export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

/** Closed set of stored failure categories (the coach error codes plus the lease outcomes). Never free text. */
export const GENERATION_ERROR_CATEGORIES = [
  "provider_billing",
  "provider_bad_request",
  "provider_auth",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_policy",
  "timeout",
  "unparseable",
  "invalid_output",
  "internal",
  "api",
  "refusal",
  "truncated",
  "not_configured",
  "generation_expired",
  "interrupted",
] as const;
export type GenerationErrorCategory = (typeof GENERATION_ERROR_CATEGORIES)[number];

/** What a create or retry POST carries: the two anchors the client already owns and the same input the synchronous endpoint takes. */
export const GenerationEnvelopeSchema = z.object({
  chatId: UuidSchema,
  userMessageId: UuidSchema,
  input: z.object({}).loose(),
});
export type GenerationEnvelope = z.infer<typeof GenerationEnvelopeSchema>;

/** 202 answer of create and retry. */
export const GenerationAcceptedSchema = z.object({
  generationId: UuidSchema,
  chatId: UuidSchema,
  userMessageId: UuidSchema,
  status: z.enum(GENERATION_STATUSES),
  deadlineAt: z.string(),
});
export type GenerationAccepted = z.infer<typeof GenerationAcceptedSchema>;

/**
 * What GET returns. `result` is the validated wire answer ({output, flags, retried, model}), present only for a completed,
 * not yet delivered attempt within its safety TTL; after the app acknowledged it (delivered) or the TTL passed
 * (deliveryExpired) it is null and the status stays "completed": a delivery fact, never a model failure.
 */
export const GenerationViewSchema = z.object({
  generationId: UuidSchema,
  chatId: UuidSchema,
  userMessageId: UuidSchema,
  assistantMessageId: UuidSchema,
  swapRecommendationId: UuidSchema,
  status: z.enum(GENERATION_STATUSES),
  attemptNo: z.number().int().min(1),
  retryOfGenerationId: UuidSchema.nullable().optional(),
  deadlineAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  finishedAt: z.string().nullable(),
  errorCategory: z.enum(GENERATION_ERROR_CATEGORIES).nullable(),
  /** Fixed English source key for a failed attempt (translated by the app); never provider text. */
  error: z.object({ category: z.enum(GENERATION_ERROR_CATEGORIES), message: z.string() }).nullable().optional(),
  delivered: z.boolean(),
  deliveryExpired: z.boolean(),
  result: CoachAnswerSchema.nullable(),
  requestedModel: z.string().optional(),
  returnedModel: z.string().nullable().optional(),
  promptVersion: z.string().optional(),
  schemaVersion: z.string().optional(),
});
export type GenerationView = z.infer<typeof GenerationViewSchema>;

export const GenerationAckSchema = z.object({ assistantMessageId: UuidSchema });

export const isTerminalStatus = (s: GenerationStatus): boolean => s === "completed" || s === "failed";
