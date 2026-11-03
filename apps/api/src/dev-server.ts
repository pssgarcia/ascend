import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createGateway, createRateLimiter, handleTutorRequest, tutorStatus, type ModelGateway, type TutorEnv } from "@ascend/tutor/server";

const env: TutorEnv = {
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
};
const port = Number(process.env.PORT ?? 8787);

/** Local development only: logs why a first attempt was sent back (the problems the retry receives). */
function loggingGateway(e: TutorEnv): ModelGateway {
  const inner = createGateway(e);
  return {
    info: inner.info,
    generate(req) {
      for (const p of req.priorIssues ?? []) console.log(`[coach]   retry because: ${p}`);
      return inner.generate(req);
    },
  };
}
const allow = createRateLimiter(30, 60_000);

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  // Local development: the Expo web preview runs on another origin. Native apps are not affected by CORS.
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type,authorization");
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 300_000) throw new Error("too large");
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

createServer(async (req, res) => {
  if (!req.url?.startsWith("/api/tutor")) return send(res, 404, { error: "not_found" });
  if (req.method === "OPTIONS") return send(res, 204, {});
  if (req.method === "GET") return send(res, 200, tutorStatus(env).json);
  if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" });
  const caller = req.socket.remoteAddress ?? "unknown";
  if (!allow(caller)) return send(res, 429, { error: "rate_limited", message: "Too many requests; try again in a minute" });
  try {
    const result = await handleTutorRequest(await readJson(req), env, { authorization: req.headers.authorization, gatewayFactory: loggingGateway });
    const answer = result.json as { flags?: string[]; retried?: boolean; output?: { swapProposal: unknown } };
    console.log(`[coach] ${result.status} swap=${answer.output ? answer.output.swapProposal !== null : "-"} retried=${answer.retried ?? "-"} flags=${answer.flags?.join(",") || "-"}`);
    send(res, result.status, result.json);
  } catch {
    send(res, 400, { error: "bad_request", message: "Invalid request" });
  }
}).listen(port, () => {
  const missing = [!env.TUTOR_API_KEY && "TUTOR_API_KEY", !env.SUPABASE_URL && "SUPABASE_URL", !env.SUPABASE_ANON_KEY && "SUPABASE_ANON_KEY"].filter(Boolean);
  console.log(`Coach API listening on http://localhost:${port}/api/tutor (${missing.length ? `coach disabled, missing ${missing.join(", ")}` : "configured"})`);
});
