import type { TutorEnv } from "@ascend/tutor/server";

/** The coach settings of the server environment (see TutorEnv). Read per request; an empty value counts as unset. */
export const tutorEnv = (): TutorEnv => ({
  TUTOR_PROVIDER: process.env.TUTOR_PROVIDER || undefined,
  TUTOR_API_KEY: process.env.TUTOR_API_KEY,
  TUTOR_BASE_URL: process.env.TUTOR_BASE_URL || undefined,
  TUTOR_MODEL: process.env.TUTOR_MODEL || undefined,
  TUTOR_TIMEOUT_MS: process.env.TUTOR_TIMEOUT_MS || undefined,
  TUTOR_MAX_OUTPUT_TOKENS: process.env.TUTOR_MAX_OUTPUT_TOKENS || undefined,
  TUTOR_HTTP_REFERER: process.env.TUTOR_HTTP_REFERER || undefined,
  TUTOR_APP_TITLE: process.env.TUTOR_APP_TITLE || undefined,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  COACH_DAILY_LIMIT: process.env.COACH_DAILY_LIMIT || undefined,
});
