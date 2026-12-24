import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelAnswer, world } from "./fixtures";

// The real Vercel entry (apps/api/src/vercel-tutor.ts) with only the network mocked: correlation id from receipt, exactly
// one terminal record per request, redaction of what must never be logged, and isolation of concurrent requests.

const waited: Array<Promise<unknown>> = [];
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => void waited.push(p), getDeadline: () => undefined }));

const OWNER = "d41da888-43c0-481c-ad30-9eacd9388724";
const STRANGER = "11111111-2222-3333-4444-555555555555";
const GOOD_ID = "0b7d8c1e-5a44-4f0b-8f6a-3c1d2e9f7a21";
const SECRET_KEY = "synthetic-secret-key";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.c2ln";
const CANARIES = [SECRET_KEY, JWT, "private@example.invalid", "private training note", "https://account.example.invalid/hash0123456789", "Synthetic upstream credit admission failure"];

let logs: string[] = [];
let userId = OWNER;
let providerQueue: Array<() => Promise<Response>> = [];
let providerCalls = 0;
let finishCallStatus = 200;
let ipCounter = 0;

const jsonRes = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const responsesOk = (text: string, model = "deepseek/deepseek-v4.1-flash-1017") =>
  jsonRes(200, {
    id: "r",
    object: "response",
    created_at: 1,
    status: "completed",
    model,
    output: [{ type: "message", id: "m", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }],
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 1 } },
  });

beforeEach(() => {
  logs = [];
  waited.length = 0;
  userId = OWNER;
  providerQueue = [];
  providerCalls = 0;
  finishCallStatus = 200;
  vi.stubEnv("TUTOR_API_KEY", SECRET_KEY);
  vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
  vi.stubEnv("SUPABASE_ANON_KEY", "anon");
  vi.spyOn(console, "log").mockImplementation((l: unknown) => void logs.push(String(l)));
  vi.spyOn(console, "error").mockImplementation((l: unknown) => void logs.push(String(l)));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/auth/v1/user")) return jsonRes(200, { id: userId });
      if (u.endsWith("/rpc/consume_coach_quota")) {
        const renews = "2026-11-27T03:00:00+00:00";
        return userId === OWNER
          ? jsonRes(200, { status: "ok", left: 5, left_today: 5, left_30d: 120, bonus_left: 0, renews_at: renews, ticket: "t-1" })
          : jsonRes(200, { status: "plan_required", left: -1, left_today: 0, left_30d: 0, bonus_left: 0, renews_at: renews, ticket: null });
      }
      if (u.endsWith("/rpc/finish_coach_call")) return jsonRes(finishCallStatus, {});
      providerCalls++;
      const next = providerQueue.shift();
      if (!next) throw new Error("unexpected provider call");
      return next();
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function post(body: unknown, headers: Record<string, string> = {}, rawBody?: string) {
  const { POST } = await import("../../../apps/api/src/vercel-tutor");
  const request = new Request("https://app.example/api/tutor", {
    method: "POST",
    headers: { authorization: "Bearer user-jwt", "content-type": "application/json", "x-real-ip": `10.0.0.${++ipCounter}`, ...headers },
    body: rawBody ?? JSON.stringify(body),
  });
  return POST(request);
}
const events = () => logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => typeof e.event === "string" && String(e.event).startsWith("coach_"));
const terminals = (id?: string) => events().filter((e) => e.event === "coach_request_end" && (id === undefined || e.requestId === id));
const validBody = async () => ({ request: "help me", context: await world().coach().buildContext() });

describe("request correlation and the single terminal record", () => {
  it("echoes a valid UUIDv4 request id, sets no-store, and reports app build and schema", async () => {
    providerQueue.push(async () => responsesOk(JSON.stringify(modelAnswer())));
    const res = await post(await validBody(), { "x-ascend-request-id": GOOD_ID, "x-ascend-app-build": "1.2.3+45", "x-ascend-coach-schema": "coach.followup.v1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ascend-request-id")).toBe(GOOD_ID);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(terminals(GOOD_ID)).toHaveLength(1);
    expect(terminals(GOOD_ID)[0]).toMatchObject({ public_http_status: 200, outcome: "ok", app_build: "1.2.3+45", schema_version: "coach.followup.v1", attempts: 1 });
    expect(JSON.stringify(await res.json())).not.toContain(GOOD_ID);
  });

  it("replaces a malformed or oversized id and unknown labels with the server's own, never logging the raw value", async () => {
    const hostile = "not-a-uuid\\u2028{\"event\":\"forged\"}";
    providerQueue.push(async () => responsesOk(JSON.stringify(modelAnswer())));
    const res = await post(await validBody(), { "x-ascend-request-id": hostile, "x-ascend-app-build": "x".repeat(200), "x-ascend-coach-schema": "other" });
    const id = res.headers.get("x-ascend-request-id")!;
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id).not.toBe(hostile);
    expect(terminals(id)[0]).toMatchObject({ app_build: "unknown", schema_version: "unknown" });
    expect(logs.join("\n")).not.toContain("forged");
    // Missing headers entirely (an older client) work too.
    providerQueue.push(async () => responsesOk(JSON.stringify(modelAnswer())));
    expect((await post(await validBody())).headers.get("x-ascend-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  const early: Array<{ label: string; run: () => Promise<Response>; status: number; stage: string; category: string }> = [
    { label: "invalid JSON", run: () => post(null, {}, "{ nope"), status: 400, stage: "request_validate", category: "bad_request" },
    { label: "oversized body", run: () => post(null, {}, JSON.stringify({ pad: "x".repeat(300_001) })), status: 413, stage: "request_validate", category: "too_large" },
    { label: "missing token", run: async () => post(await validBody(), { authorization: "" }), status: 401, stage: "auth", category: "unauthorized" },
    { label: "invalid request fields", run: () => post({ request: "", context: {} }), status: 400, stage: "request_validate", category: "bad_request" },
    { label: "a signed-in user without the coach in their plan", run: async () => ((userId = STRANGER), post(await validBody())), status: 403, stage: "quota", category: "plan_required" },
  ];
  for (const row of early) {
    it(`${row.label}: ${row.status}, request id echoed, one terminal record at stage ${row.stage}, no provider call`, async () => {
      const res = await row.run();
      expect(res.status).toBe(row.status);
      expect(res.headers.get("x-ascend-request-id")).toMatch(/^[0-9a-f-]{36}$/);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const id = res.headers.get("x-ascend-request-id")!;
      expect(terminals(id)).toHaveLength(1);
      expect(terminals(id)[0]).toMatchObject({ public_http_status: row.status, failed_stage: row.stage, error_category: row.category, attempts: 0 });
      expect(providerCalls).toBe(0);
      expect(events().some((e) => e.stage === "provider_request" || e.stage === "provider_response")).toBe(false);
    });
  }

  it("the per-caller rate limit is a correlated 429 rate_limited that never reaches auth or the provider", async () => {
    let last: Response | undefined;
    for (let i = 0; i < 32; i++) last = await post(null, { "x-real-ip": "203.0.113.9" }, "{ nope");
    expect(last!.status).toBe(429);
    const id = last!.headers.get("x-ascend-request-id")!;
    expect(terminals(id)[0]).toMatchObject({ failed_stage: "request_received", error_category: "rate_limited" });
    expect(providerCalls).toBe(0);
  });
});

describe("upstream 402 versus 401 through the entry", () => {
  const credit = () => jsonRes(402, { error: { message: "Synthetic upstream credit admission failure https://account.example.invalid/hash0123456789", code: 402, metadata: { limit_source: "openrouter_credits" } } });

  it("402 is a 503 provider_billing with the upstream status only in the operator log; the app is not told to sign in", async () => {
    providerQueue.push(async () => credit());
    const res = await post(await validBody(), { "x-ascend-request-id": GOOD_ID });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "provider_billing", message: "The coach is temporarily unavailable; try again later" });
    const t = terminals(GOOD_ID);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ public_http_status: 503, error_category: "provider_billing", failed_stage: "provider_response", attempts: 1 });
    expect(events().find((e) => e.stage === "provider_response")).toMatchObject({ upstream_http_status: 402, limit_source: "openrouter_credits", requested_model: "deepseek/deepseek-v4.1-flash-1017", aggregator: "openrouter" });
  });

  it("401 from the provider is a 502 (not an app 401), distinguishable from 402 by upstream status", async () => {
    providerQueue.push(async () => jsonRes(401, { error: { message: "Invalid key", code: 401 } }));
    const res = await post(await validBody());
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("provider_auth");
    expect(events().find((e) => e.stage === "provider_response")).toMatchObject({ upstream_http_status: 401, error_category: "provider_auth" });
  });
});

describe("what must never be logged", () => {
  it("keeps secrets, tokens, personal data, upstream text and injected control characters out of every line", async () => {
    providerQueue.push(async () => jsonRes(402, { error: { message: `Synthetic upstream credit admission failure ${JWT} private@example.invalid\nfake {"event":"x"}`, code: 402, metadata: { note: "private training note", account: "https://account.example.invalid/hash0123456789" } } }));
    const context = await world().coach().buildContext();
    const res = await post({ request: "private training note private@example.invalid", context, unknownField: SECRET_KEY }, { "x-ascend-app-build": "private@example.invalid", "x-ascend-request-id": `${GOOD_ID}-private@example.invalid` });
    expect(res.status).toBe(503);
    await Promise.all(waited);
    const serialized = logs.join("\n");
    for (const forbidden of CANARIES) expect(serialized).not.toContain(forbidden);
    // Every line is exactly one JSON object (a newline in an upstream message cannot forge a second record).
    for (const line of logs) expect(() => JSON.parse(line)).not.toThrow();
    expect(events().some((e) => e.stage === "provider_response" && e.upstream_http_status === 402)).toBe(true);
  });

  it("invalid-output validation logs known issue paths and codes only, never the offending values", async () => {
    providerQueue.push(async () => responsesOk(JSON.stringify({ ...modelAnswer(), conclusion: "private training note " + "m".repeat(800), extraSecret: SECRET_KEY })));
    await post(await validBody());
    const serialized = logs.join("\n");
    expect(serialized).not.toContain("private training note");
    expect(serialized).not.toContain(SECRET_KEY);
    const parse = events().find((e) => e.stage === "parse" && e.phase === "error")!;
    expect(parse.issues).toEqual([{ path: "conclusion", code: "too_big" }]);
  });
});

describe("isolation and best effort", () => {
  it("two interleaved requests with different outcomes each keep their own request id, attempt and model metadata", async () => {
    let releaseA!: () => void;
    const gateA = new Promise<void>((r) => (releaseA = r));
    // A is slow and succeeds with model A; B fails fast with a 402. They overlap on one instance.
    providerQueue.push(async () => (await gateA, responsesOk(JSON.stringify(modelAnswer()), "model/a-returned")));
    providerQueue.push(async () => jsonRes(402, { error: { message: "x", code: 402 } }));
    const idA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const idB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const body = await validBody();
    const a = post(body, { "x-ascend-request-id": idA });
    await new Promise((r) => setTimeout(r, 30));
    const b = post(body, { "x-ascend-request-id": idB });
    const rb = await b;
    releaseA();
    const ra = await a;
    expect([ra.status, rb.status]).toEqual([200, 503]);
    const forA = events().filter((e) => e.requestId === idA);
    const forB = events().filter((e) => e.requestId === idB);
    expect(forA.some((e) => e.error_category !== undefined)).toBe(false);
    expect(forA.find((e) => e.stage === "parse" && e.phase === "end")).toMatchObject({ returned_model: "model/a-returned" });
    expect(forB.find((e) => e.stage === "provider_response")).toMatchObject({ upstream_http_status: 402 });
    expect(forB.some((e) => e.returned_model !== undefined)).toBe(false);
    expect(terminals(idA)).toHaveLength(1);
    expect(terminals(idB)).toHaveLength(1);
    expect(terminals(idA)[0]).toMatchObject({ public_http_status: 200 });
    expect(terminals(idB)[0]).toMatchObject({ public_http_status: 503, error_category: "provider_billing" });
  });

  it("a failing call-log write cannot turn a 200 into a failure (quota_finalize is best effort)", async () => {
    providerQueue.push(async () => responsesOk(JSON.stringify(modelAnswer())));
    finishCallStatus = 500;
    const res = await post(await validBody(), { "x-ascend-request-id": GOOD_ID });
    expect(res.status).toBe(200);
    await Promise.all(waited);
    expect(events().filter((e) => e.stage === "quota_finalize").at(-1)).toMatchObject({ phase: "error" });
    expect(terminals(GOOD_ID)[0]).toMatchObject({ public_http_status: 200, outcome: "ok" });
  });

  it("a throwing log sink cannot fail the answer", async () => {
    providerQueue.push(async () => responsesOk(JSON.stringify(modelAnswer())));
    (console.log as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("log pipe closed");
    });
    const res = await post(await validBody());
    expect(res.status).toBe(200);
  });
});
