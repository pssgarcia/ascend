import { GenerationViewSchema, type GenerationView } from "./generationProtocol";
import type { GenerationRepository } from "./generations";
import { quotaOf } from "./server";

// Server-only. The mailbox repository over the service-role RPCs of supabase/migrations/0014_coach_generations.sql. It knows
// nothing about credentials: the host supplies `rpc`, a function that calls one RPC by name with named JSON parameters (the
// PostgREST shape) using the service-role key, which never leaves apps/api. Nothing here queries a table directly, and every
// call carries the verified user id: the service role bypasses RLS, so the functions' own predicates are the ownership proof.

export type GenerationRpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

const bad = (what: string) => new Error(`Unexpected ${what} from the generation store`);

function view(raw: unknown): GenerationView {
  const parsed = GenerationViewSchema.safeParse(raw);
  if (!parsed.success) throw bad("generation");
  return parsed.data;
}

export function createGenerationRepository(rpc: GenerationRpc): GenerationRepository {
  return {
    async accept(a) {
      const out = (await rpc("coach_gen_accept", {
        p_user_id: a.userId,
        p_chat_id: a.chatId,
        p_user_message_id: a.userMessageId,
        p_fingerprint: a.fingerprint,
        p_request_id: a.requestId,
        p_generation_id: a.generationId,
        p_assistant_message_id: a.assistantMessageId,
        p_swap_recommendation_id: a.swapRecommendationId,
        p_requested_model: a.requestedModel,
        p_prompt_version: a.promptVersion,
        p_schema_version: a.schemaVersion,
        p_deadline_at: a.deadlineAt,
        p_limit: a.dailyLimit,
      })) as { outcome?: string; generation?: unknown; quota?: unknown } | null;
      switch (out?.outcome) {
        case "created":
          return { outcome: out.outcome, generation: view(out.generation), quota: quotaOf(out.quota) };
        case "existing":
          return { outcome: out.outcome, generation: view(out.generation) };
        case "plan_required":
        case "over_quota":
          return { outcome: out.outcome, quota: quotaOf(out.quota) };
        case "fingerprint_conflict":
        case "active_conflict":
          return { outcome: out.outcome };
        default:
          throw bad("accept outcome");
      }
    },

    async claim(generationId, userId, claimToken) {
      const out = await rpc("coach_gen_claim", { p_generation_id: generationId, p_user_id: userId, p_claim_token: claimToken });
      if (typeof out !== "boolean") throw bad("claim answer");
      return out;
    },

    async finish(a) {
      const out = await rpc("coach_gen_finish", {
        p_generation_id: a.generationId,
        p_user_id: a.userId,
        p_claim_token: a.claimToken,
        p_result: a.result,
        p_error_category: a.errorCategory,
        p_returned_model: a.returnedModel ?? null,
        p_metrics: a.metrics,
      });
      if (out !== "committed" && out !== "ignored") throw bad("finish answer");
      return out;
    },

    async retry(a) {
      const out = (await rpc("coach_gen_retry", {
        p_failed_generation_id: a.failedGenerationId,
        p_user_id: a.userId,
        p_new_fingerprint: a.fingerprint,
        p_generation_id: a.generationId,
        p_assistant_message_id: a.assistantMessageId,
        p_swap_recommendation_id: a.swapRecommendationId,
        p_requested_model: a.requestedModel,
        p_prompt_version: a.promptVersion,
        p_schema_version: a.schemaVersion,
        p_deadline_at: a.deadlineAt,
        p_limit: a.dailyLimit,
      })) as { outcome?: string; generation?: unknown; quota?: unknown } | null;
      switch (out?.outcome) {
        case "created":
          return { outcome: out.outcome, generation: view(out.generation), quota: quotaOf(out.quota) };
        case "existing":
        case "stale":
        case "not_failed":
          return { outcome: out.outcome, generation: view(out.generation) };
        case "plan_required":
        case "over_quota":
          return { outcome: out.outcome, quota: quotaOf(out.quota) };
        case "not_found":
        case "active_conflict":
          return { outcome: out.outcome };
        default:
          throw bad("retry outcome");
      }
    },

    async get(generationId, userId) {
      const out = await rpc("coach_gen_get", { p_generation_id: generationId, p_user_id: userId });
      return out === null || out === undefined ? null : view(out);
    },

    async ack(generationId, userId, assistantMessageId) {
      const out = await rpc("coach_gen_ack", { p_generation_id: generationId, p_user_id: userId, p_assistant_message_id: assistantMessageId });
      if (out !== "ok" && out !== "not_found") throw bad("ack answer");
      return out;
    },
  };
}

/**
 * PostgREST `rpc` over fetch with the service-role key. The key is read by the host (apps/api) from its own environment and
 * passed in here; it is only ever sent to the project's own REST endpoint.
 */
export function postgrestRpc(supabaseUrl: string, serviceKey: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): GenerationRpc {
  const base = supabaseUrl.replace(/\/+$/, "");
  return async (fn, args) => {
    const res = await fetchImpl(`${base}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    // Never include the response body in the error: it can echo parameters.
    if (!res.ok) throw new Error(`Generation store call failed (${res.status})`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
}
