// Vercel serverless handler. The API key lives only in the server environment.
// Deployed as api/tutor.js, an esbuild bundle of this file (npm run bundle:vercel-tutor).
import { createRateLimiter, handleTutorRequest, tutorStatus } from "@ascend/tutor/server";
import { waitUntil } from "@vercel/functions";

const env = () => ({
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

// Per-instance limiters in front of the per-user daily quota (which lives in Supabase): per caller, plus a
// ceiling for the whole instance so rotating addresses cannot hammer the auth check.
const allow = createRateLimiter(30, 60_000);
const allowInstance = createRateLimiter(120, 60_000);

/** Client address set by the platform. x-real-ip is written by the proxy; otherwise use the last
 * x-forwarded-for entry (the one the proxy appended), never the first (the client can send any value). */
function callerOf(request: Request): string {
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const chain = request.headers.get("x-forwarded-for")?.split(",").map((x) => x.trim()).filter(Boolean) ?? [];
  return chain[chain.length - 1] ?? "unknown";
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function GET() {
  return json(200, tutorStatus(env()).json);
}

export async function POST(request: Request) {
  if (!allowInstance("*") || !allow(callerOf(request))) return json(429, { error: "rate_limited", message: "Too many requests; try again in a minute" });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 300_000) return json(413, { error: "too_large", message: "Request is too large" });
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "bad_request", message: "Invalid JSON" });
  }
  const result = await handleTutorRequest(body, env(), { authorization: request.headers.get("authorization") });
  // The call record (and the refund of a failed answer) is written after the response, off the user's wait.
  if (result.after) waitUntil(result.after);
  return json(result.status, result.json);
}
