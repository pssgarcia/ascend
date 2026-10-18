import { cloudConfigured, supabase } from "./cloud";
import { telemetry } from "./telemetry";

/** Suggestions, problems and criticism sent from the app (D70, supabase/migrations/0010). */
export type FeedbackKind = "suggestion" | "problem" | "criticism" | "praise";

export type FeedbackError = "offline" | "limit" | "unavailable";

export class FeedbackFailed extends Error {
  constructor(readonly reason: FeedbackError) {
    super(`feedback failed: ${reason}`);
  }
}

/**
 * Sends one message. The Supabase client carries the session when signed in, so the server stores the account and its
 * e-mail itself; `contact` only matters for people without an account. Throws FeedbackFailed, never loses the text.
 */
export async function submitFeedback(input: { kind: FeedbackKind; message: string; contact?: string; language: string }): Promise<void> {
  if (!cloudConfigured()) throw new FeedbackFailed("unavailable");
  let result: { error: { message: string } | null };
  try {
    result = await supabase().rpc("app_submit_feedback", {
      p: { ...telemetry().origin(), kind: input.kind, message: input.message.trim(), contact: input.contact?.trim() || undefined, language: input.language },
    });
  } catch {
    throw new FeedbackFailed("offline");
  }
  if (!result.error) return;
  const m = result.error.message.toLowerCase();
  if (m.includes("feedback_limit")) throw new FeedbackFailed("limit");
  if (m.includes("fetch") || m.includes("network")) throw new FeedbackFailed("offline");
  throw new FeedbackFailed("unavailable");
}
