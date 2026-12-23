// Vercel handler of the background coach generation endpoints, deployed as api/tutor-generations.js (an esbuild bundle of this
// file, npm run bundle:vercel-tutor). vercel.json rewrites /api/tutor/generations/:path* to it (a bracket catch-all file matched
// one path segment only in production, PROD-1); the public paths are:
//   POST /api/tutor/generations          accept a send (202 { generationId, ... }), the model keeps running after the response
//   GET  /api/tutor/generations/:id      status, and the result once completed (never runs a model)
//   POST /api/tutor/generations/:id/ack  the app saved the answer locally: clear it from the mailbox
//   POST /api/tutor/generations/:id/retry explicit manual retry of a failed attempt
// The synchronous POST /api/tutor (api/tutor.js) keeps working for installed clients.
//
// The model run is an already-invoked promise registered with waitUntil BEFORE the 202 is sent. It never uses
// `request.signal`: a client that disconnects (or never reads the 202) cannot cancel it. Its only clock is this invocation's
// own deadline. The service-role key is read here and nowhere else: it is not in the app, the tutor package or the web bundle.
import { createGenerationRepository, createRateLimiter, generationRequestPath, handleGenerationRequest, parseGenerationRoute, postgrestRpc } from "@ascend/tutor/server";
import { waitUntil } from "@vercel/functions";
import { callerOf, openScope, platformDeadlineMs } from "./coachHttp";
import { tutorEnv } from "./tutorEnv";

// Sends are limited like the synchronous endpoint; polling (a few requests every few seconds per open chat) has its own, higher ceiling.
const allowSend = createRateLimiter(30, 60_000);
const allowPoll = createRateLimiter(240, 60_000);
const allowInstance = createRateLimiter(600, 60_000);

async function dispatch(request: Request): Promise<Response> {
  const scope = openScope(request);
  const { respond } = scope;
  const route = parseGenerationRoute(request.method, generationRequestPath(new URL(request.url)));
  if (!route) return respond(404, { error: "not_found", message: "Not found" }, { failedStage: "request_received", errorCategory: "not_found", attempts: 0 });
  const poll = route.kind === "get";
  if (!allowInstance("*") || !(poll ? allowPoll : allowSend)(callerOf(request))) return respond(429, { error: "rate_limited", message: "Too many requests; try again in a minute" }, { failedStage: "request_received", errorCategory: "rate_limited", attempts: 0 });

  const settings = tutorEnv();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || !settings.SUPABASE_URL) return respond(503, { error: "not_configured", message: "The coach is not configured on this server (missing generation store settings)." }, { failedStage: "request_validate", errorCategory: "not_configured", attempts: 0 });

  let body: unknown;
  if (route.kind !== "get") {
    try {
      const text = await request.text();
      if (text.length > 300_000) return respond(413, { error: "too_large", message: "Request is too large" }, { failedStage: "request_validate", errorCategory: "too_large", attempts: 0 });
      body = text ? JSON.parse(text) : undefined;
    } catch {
      return respond(400, { error: "bad_request", message: "Invalid JSON" }, { failedStage: "request_validate", errorCategory: "bad_request", attempts: 0 });
    }
  }

  const result = await handleGenerationRequest(route, body, request.headers.get("authorization"), {
    env: settings,
    repository: createGenerationRepository(postgrestRpc(settings.SUPABASE_URL, serviceKey)),
    observer: scope.observer,
    requestId: scope.requestId,
    startedAtMs: scope.startedAtMs,
    platformDeadlineMs: platformDeadlineMs(),
  });
  // Registered BEFORE the response is sent: the platform keeps this invocation alive for it, within the function's own deadline.
  if (result.background) waitUntil(result.background);
  return respond(result.status, result.json, result.diag);
}

export async function GET(request: Request) {
  return dispatch(request);
}

export async function POST(request: Request) {
  return dispatch(request);
}
