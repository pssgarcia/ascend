// Vercel serverless handler. The API key lives only in the server environment.
// Deployed as api/tutor.js, an esbuild bundle of this file (npm run bundle:vercel-tutor).
import { createRateLimiter, handleTutorRequest, invocationDeadlineMs, tutorStatus } from "@ascend/tutor/server";
import { waitUntil } from "@vercel/functions";
import { callerOf, openScope, platformDeadlineMs } from "./coachHttp";
import { tutorEnv } from "./tutorEnv";

// Per-instance limiters in front of the per-user daily quota (which lives in Supabase): per caller, plus a
// ceiling for the whole instance so rotating addresses cannot hammer the auth check.
const allow = createRateLimiter(30, 60_000);
const allowInstance = createRateLimiter(120, 60_000);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function GET() {
  // "generations": the operator has switched the mailbox on (COACH_GENERATIONS=1, a plain flag set only after the migration,
  // the service credential and api/tutor-generations.js are in place; this function never sees that credential). The app picks
  // its transport from this BEFORE its first send and never falls back to the synchronous endpoint after an ambiguous acceptance.
  return json(200, { ...(tutorStatus(tutorEnv()).json as object), generations: process.env.COACH_GENERATIONS === "1" });
}

export async function POST(request: Request) {
  const scope = openScope(request);
  const { respond } = scope;
  if (!allowInstance("*") || !allow(callerOf(request))) return respond(429, { error: "rate_limited", message: "Too many requests; try again in a minute" }, { failedStage: "request_received", errorCategory: "rate_limited", attempts: 0 });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 300_000) return respond(413, { error: "too_large", message: "Request is too large" }, { failedStage: "request_validate", errorCategory: "too_large", attempts: 0 });
    body = JSON.parse(text);
  } catch {
    return respond(400, { error: "bad_request", message: "Invalid JSON" }, { failedStage: "request_validate", errorCategory: "bad_request", attempts: 0 });
  }
  const result = await handleTutorRequest(body, tutorEnv(), {
    authorization: request.headers.get("authorization"),
    observer: scope.observer,
    requestId: scope.requestId,
    // One budget for the whole invocation, counted from receipt (or the platform's earlier deadline), minus the reserve.
    deadlineMs: invocationDeadlineMs(scope.startedAtMs, platformDeadlineMs()),
  });
  // The call record (and the refund of a failed answer) is written after the response, off the user's wait.
  if (result.after) waitUntil(result.after);
  return respond(result.status, result.json, result.diag);
}
