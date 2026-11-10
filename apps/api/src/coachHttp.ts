// Shared by the Vercel coach entries (api/tutor.js and api/tutor-generations.js): caller address, platform deadline and the
// per-request scope (correlation id, observer, one terminal record, no-store responses).
import { createCoachObserver, sanitizeRequestMetadata, type CoachErrorCategory, type CoachObserver, type CoachStage, type ExceptionClass } from "@ascend/tutor/server";
import { getDeadline } from "@vercel/functions";

/** Client address set by the platform. x-real-ip is written by the proxy; otherwise use the last
 * x-forwarded-for entry (the one the proxy appended), never the first (the client can send any value). */
export function callerOf(request: Request): string {
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const chain = request.headers.get("x-forwarded-for")?.split(",").map((x) => x.trim()).filter(Boolean) ?? [];
  return chain[chain.length - 1] ?? "unknown";
}

/** The platform's own deadline for this invocation, when it reports one (ms since epoch). */
export function platformDeadlineMs(): number | undefined {
  try {
    return getDeadline()?.getTime();
  } catch {
    return undefined;
  }
}

export interface Diag {
  failedStage?: CoachStage;
  errorCategory?: CoachErrorCategory;
  attempts?: number;
  exceptionClass?: ExceptionClass;
}

export interface RequestScope {
  startedAtMs: number;
  requestId: string;
  observer: CoachObserver;
  /** Answers with the correlation id and no-store, and writes the single terminal record. `body` undefined sends no body (204). */
  respond(status: number, body: unknown, diag?: Diag): Response;
}

/** Timing starts here, before the body, the rate limit, auth and the quota (unlike the model-only latency of coach_call). */
export function openScope(request: Request): RequestScope {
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
  const respond = (status: number, body: unknown, diag?: Diag) => {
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
    // Every answer carries the correlation id and is never cached; the id is a header, never part of a cacheable body.
    const headers = { "cache-control": "no-store", "x-ascend-request-id": meta.requestId };
    if (body === undefined) return new Response(null, { status, headers });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  };
  return { startedAtMs, requestId: meta.requestId, observer, respond };
}
