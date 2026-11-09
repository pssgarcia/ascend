// Vercel serverless handler. The API key lives only in the server environment.
// Deployed as api/tutor.js, an esbuild bundle of this file (npm run bundle:vercel-tutor).
import { createCoachObserver, createRateLimiter, handleTutorRequest, invocationDeadlineMs, sanitizeRequestMetadata, tutorStatus, type CoachErrorCategory, type CoachStage, type ExceptionClass } from "@ascend/tutor/server";
import { getDeadline, waitUntil } from "@vercel/functions";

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

/** The platform's own deadline for this invocation, when it reports one (ms since epoch). */
function platformDeadlineMs(): number | undefined {
  try {
    return getDeadline()?.getTime();
  } catch {
    return undefined;
  }
}

export async function POST(request: Request) {
  // Timing starts here, before the body, the rate limit, auth and the quota (unlike the model-only latency of coach_call).
  const startedAtMs = Date.now();
  const meta = sanitizeRequestMetadata(request.headers, () => crypto.randomUUID());
  const observer = createCoachObserver({
    requestId: meta.requestId,
    now: Date.now,
    startedAtMs,
    // Provider failures log at error level (a caught info line is not seen by runtime error views).
    sink: (line) => (line.includes('"level":"error"') ? console.error(line) : console.log(line)),
  });
  observer({ stage: "request_received", phase: "end", outcome: "ok", app_build: meta.appBuild, schema_version: meta.schemaVersion });

  // Every POST answer carries the correlation id and is never cached; the id is a header, never part of a cacheable body.
  const respond = (status: number, body: unknown, diag?: { failedStage?: CoachStage; errorCategory?: CoachErrorCategory; attempts?: number; exceptionClass?: ExceptionClass }) => {
    observer({
      stage: "response",
      phase: status < 400 ? "end" : "error",
      terminal: true,
      outcome: status < 400 ? "ok" : "error",
      public_http_status: status,
      app_build: meta.appBuild,
      schema_version: meta.schemaVersion,
      ...(diag?.errorCategory ? { error_category: diag.errorCategory } : {}),
      ...(diag?.failedStage ? { failed_stage: diag.failedStage } : {}),
      ...(diag?.attempts !== undefined ? { attempts: diag.attempts } : {}),
      ...(diag?.exceptionClass ? { exception_class: diag.exceptionClass } : {}),
    });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-ascend-request-id": meta.requestId } });
  };

  if (!allowInstance("*") || !allow(callerOf(request))) return respond(429, { error: "rate_limited", message: "Too many requests; try again in a minute" }, { failedStage: "request_received", errorCategory: "rate_limited", attempts: 0 });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 300_000) return respond(413, { error: "too_large", message: "Request is too large" }, { failedStage: "request_validate", errorCategory: "too_large", attempts: 0 });
    body = JSON.parse(text);
  } catch {
    return respond(400, { error: "bad_request", message: "Invalid JSON" }, { failedStage: "request_validate", errorCategory: "bad_request", attempts: 0 });
  }
  const result = await handleTutorRequest(body, env(), {
    authorization: request.headers.get("authorization"),
    observer,
    requestId: meta.requestId,
    // One budget for the whole invocation, counted from receipt (or the platform's earlier deadline), minus the reserve.
    deadlineMs: invocationDeadlineMs(startedAtMs, platformDeadlineMs()),
  });
  // The call record (and the refund of a failed answer) is written after the response, off the user's wait.
  if (result.after) waitUntil(result.after);
  return respond(result.status, result.json, result.diag);
}
