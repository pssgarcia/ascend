// Vercel serverless function. The API key lives only in the server environment.
import { createRateLimiter, handleTutorRequest, tutorStatus } from "@ascend/tutor/server";

const env = () => ({
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  TUTOR_MODEL: process.env.TUTOR_MODEL || undefined,
  APP_TOKEN: process.env.APP_TOKEN || undefined,
});

// Per-instance limiter (best effort on serverless; use a shared store for strict limits).
const allow = createRateLimiter(30, 60_000);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function GET() {
  return json(200, tutorStatus(env()).json);
}

export async function POST(request: Request) {
  const caller = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!allow(caller)) return json(429, { error: "rate_limited", message: "Too many requests; try again in a minute" });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 1_000_000) return json(413, { error: "too_large", message: "Request is too large" });
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "bad_request", message: "Invalid JSON" });
  }
  const result = await handleTutorRequest(body, env(), undefined, { token: request.headers.get("x-app-token") });
  return json(result.status, result.json);
}
