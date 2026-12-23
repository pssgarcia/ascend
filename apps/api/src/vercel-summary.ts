// Vercel serverless handler of the weekly summary (docs/specs/pro.md 2.3).
// Deployed as api/summary.js, an esbuild bundle of this file (npm run bundle:vercel-tutor).
import { createRateLimiter, handleSummaryRequest, invocationDeadlineMs } from "@ascend/tutor/server";
import { callerOf, openScope, platformDeadlineMs } from "./coachHttp";
import { tutorEnv } from "./tutorEnv";

const allow = createRateLimiter(30, 60_000);
const allowInstance = createRateLimiter(120, 60_000);

export async function POST(request: Request) {
  const scope = openScope(request);
  const { respond } = scope;
  if (!allowInstance("*") || !allow(callerOf(request))) return respond(429, { error: "rate_limited", message: "Too many requests; try again in a minute" }, { failedStage: "request_received", errorCategory: "rate_limited", attempts: 0 });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 1000) return respond(413, { error: "too_large", message: "Request is too large" }, { failedStage: "request_validate", errorCategory: "too_large", attempts: 0 });
    body = JSON.parse(text);
  } catch {
    return respond(400, { error: "bad_request", message: "Invalid JSON" }, { failedStage: "request_validate", errorCategory: "bad_request", attempts: 0 });
  }
  const result = await handleSummaryRequest(body, tutorEnv(), {
    authorization: request.headers.get("authorization"),
    observer: scope.observer,
    deadlineMs: invocationDeadlineMs(scope.startedAtMs, platformDeadlineMs()),
  });
  return respond(result.status, result.json, result.diag);
}
