import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createRateLimiter, handleTutorRequest, tutorStatus, type TutorEnv } from "@ascend/tutor/server";

const env: TutorEnv = {
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  TUTOR_MODEL: process.env.TUTOR_MODEL || undefined,
  APP_TOKEN: process.env.APP_TOKEN || undefined,
};
const port = Number(process.env.PORT ?? 8787);
const allow = createRateLimiter(30, 60_000);

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  // Local development: the Expo web preview runs on another origin. Native apps are not affected by CORS.
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type,x-app-token");
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1_000_000) throw new Error("too large");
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
    const token = req.headers["x-app-token"];
    const result = await handleTutorRequest(await readJson(req), env, undefined, { token: Array.isArray(token) ? token[0] : token });
    send(res, result.status, result.json);
  } catch {
    send(res, 400, { error: "bad_request", message: "Invalid request" });
  }
}).listen(port, () => {
  console.log(`Coach API listening on http://localhost:${port}/api/tutor (${env.ANTHROPIC_API_KEY ? "key configured" : "NO API KEY - coach disabled"})`);
});
