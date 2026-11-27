import { zodTextFormat } from "openai/helpers/zod";
import { describe, expect, it } from "vitest";
import { TutorModelOutputSchema, type TutorOutput } from "../src";
import { cacheSessionKey, createCoachObserver, handleTutorRequest, OpenAIGateway, renderUserTurn, SYSTEM_PROMPT, type CoachObserver, type TutorEnv } from "../src/server";
import { QUOTA, BENCH, coachOutput, world } from "./fixtures";

// The real OpenAI SDK parser and the real server handler, with ONLY the HTTP transport mocked: what the production path does
// with each upstream status and each kind of broken model output. Synthetic data only; never a paid call.

const env: TutorEnv = { TUTOR_API_KEY: "synthetic-secret-key", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_ANON_KEY: "anon" };
const REQUEST_ID = "6f1c0b3e-8a52-4d1e-9d63-2f4a7c9e1b10";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A Responses API success carrying `text` as the model's output_text. */
const responsesOk = (text: string, extra: Record<string, unknown> = {}) =>
  json(200, {
    id: "resp_synthetic",
    object: "response",
    created_at: 1,
    status: "completed",
    model: "deepseek/deepseek-v4.1-flash-1017",
    output: [{ type: "message", id: "msg_1", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }],
    usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 10 }, cost: 0.0004 },
    ...extra,
  });
const upstreamError = (status: number, message = "Synthetic upstream credit admission failure", metadata?: Record<string, unknown>) => json(status, { error: { message, code: status, ...(metadata ? { metadata } : {}) } });

interface Harness {
  calls: Array<{ url: string; body: Record<string, unknown> }>;
  lines: string[];
  events: Array<Record<string, unknown>>;
  run(opts?: { body?: Record<string, unknown>; timeoutMs?: number; deadlineMs?: number; now?: () => number }): ReturnType<typeof handleTutorRequest>;
}

function harness(responses: Array<Response | Error | ((init: RequestInit) => Promise<Response>)>): Harness {
  const calls: Harness["calls"] = [];
  const lines: string[] = [];
  const queue = [...responses];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const next = queue.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(init) : next;
  }) as unknown as typeof fetch;
  return {
    calls,
    lines,
    get events() {
      return lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    },
    async run(opts = {}) {
      const observer: CoachObserver = createCoachObserver({ requestId: REQUEST_ID, now: Date.now, startedAtMs: Date.now(), sink: (l) => lines.push(l) });
      const context = await world().coach().buildContext();
      return handleTutorRequest(opts.body ?? { request: "help me", context }, env, {
        authorization: "Bearer user-jwt",
        quota: async () => ({ ticket: "t-1", quota: QUOTA }),
        callLog: async () => {},
        log: () => {},
        observer,
        requestId: REQUEST_ID,
        ...(opts.deadlineMs !== undefined ? { deadlineMs: opts.deadlineMs } : {}),
        ...(opts.now ? { now: opts.now } : {}),
        gatewayFactory: () => new OpenAIGateway({ provider: "openrouter", apiKey: env.TUTOR_API_KEY, fetch: fetchImpl, timeoutMs: opts.timeoutMs ?? 5000 }),
      });
    },
  } as Harness;
}

const okText = (over: Partial<TutorOutput> = {}) => JSON.stringify(coachOutput(over));

describe("upstream HTTP failures reach the app as distinct, safe categories (real SDK, mocked transport)", () => {
  const matrix: Array<{ upstream: number; publicStatus: number; error: string; category: string }> = [
    { upstream: 400, publicStatus: 502, error: "provider_bad_request", category: "provider_bad_request" },
    { upstream: 401, publicStatus: 502, error: "provider_auth", category: "provider_auth" },
    { upstream: 402, publicStatus: 503, error: "provider_billing", category: "provider_billing" },
    { upstream: 403, publicStatus: 502, error: "provider_auth", category: "provider_auth" },
    { upstream: 429, publicStatus: 429, error: "provider_rate_limited", category: "provider_rate_limited" },
    { upstream: 500, publicStatus: 502, error: "provider_unavailable", category: "provider_unavailable" },
    { upstream: 502, publicStatus: 502, error: "provider_unavailable", category: "provider_unavailable" },
    { upstream: 503, publicStatus: 502, error: "provider_unavailable", category: "provider_unavailable" },
  ];

  for (const row of matrix) {
    it(`upstream ${row.upstream} -> ${row.publicStatus} ${row.error}, one transport call, no upstream text`, async () => {
      const h = harness([upstreamError(row.upstream, "Synthetic upstream credit admission failure https://openrouter.ai/settings/credits")]);
      const res = await h.run();
      expect(res.status).toBe(row.publicStatus);
      expect(res.json).toMatchObject({ error: row.error });
      const text = JSON.stringify(res.json);
      expect(text).not.toMatch(/Synthetic upstream|openrouter|credits|synthetic-secret-key|deepseek/i);
      // maxRetries is 0: a failed call is never repeated by the SDK, and the ticket still closes with the failure.
      expect(h.calls).toHaveLength(1);
      const terminal = res.diag;
      expect(terminal).toMatchObject({ errorCategory: row.category, attempts: 1 });
      // The operator sees the upstream status that the public answer hides, in the stage that received it.
      expect(h.events).toEqual(expect.arrayContaining([expect.objectContaining({ stage: "provider_response", phase: "error", upstream_http_status: row.upstream, error_category: row.category })]));
    });
  }

  it("upstream 401 and 403 share provider_auth but stay distinguishable by upstream status; neither is a sign-out", async () => {
    const a = harness([upstreamError(401)]);
    const b = harness([upstreamError(403)]);
    const [ra, rb] = [await a.run(), await b.run()];
    expect(ra.status).toBe(502);
    expect(rb.status).toBe(502);
    expect(a.events.find((e) => e.stage === "provider_response")).toMatchObject({ upstream_http_status: 401 });
    expect(b.events.find((e) => e.stage === "provider_response")).toMatchObject({ upstream_http_status: 403 });
  });

  it("a recognized private-endpoint policy 404 stays provider_policy (503)", async () => {
    const h = harness([upstreamError(404, "No endpoints found matching your data policy (Zero data retention)")]);
    const res = await h.run();
    expect(res).toMatchObject({ status: 503, json: { error: "provider_policy" } });
    expect(h.calls).toHaveLength(1);
  });

  it("an unrecognized 404 is provider_unavailable", async () => {
    const res = await harness([upstreamError(404, "Model not found")]).run();
    expect(res).toMatchObject({ status: 502, json: { error: "provider_unavailable" } });
  });

  it("records the safe numeric upstream code and known limit source, never the upstream message", async () => {
    const h = harness([upstreamError(402, "Synthetic upstream credit admission failure", { limit_source: "openrouter_credits", account_url: "https://openrouter.ai/a/hash123" })]);
    await h.run();
    const e = h.events.find((x) => x.stage === "provider_response")!;
    expect(e).toMatchObject({ upstream_http_status: 402, upstream_code: 402, limit_source: "openrouter_credits", aggregator: "openrouter", requested_model: "deepseek/deepseek-v4.1-flash-1017" });
    expect(h.lines.join("\n")).not.toMatch(/Synthetic upstream|hash123|account_url/);
  });

  it("a network failure is provider_unavailable with no fictitious upstream status, and is not retried", async () => {
    const h = harness([new TypeError("fetch failed")]);
    const res = await h.run();
    expect(res).toMatchObject({ status: 502, json: { error: "provider_unavailable" } });
    expect(h.calls).toHaveLength(1);
    expect(h.events.find((e) => e.stage === "provider_request" && e.phase === "error")).toMatchObject({ upstream_http_status: null });
  });

  it("the SDK timeout is a 504 timeout, not retried", async () => {
    const never = (init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    const h = harness([never]);
    const res = await h.run({ timeoutMs: 40 });
    expect(res).toMatchObject({ status: 504, json: { error: "timeout" } });
    expect(h.calls).toHaveLength(1);
  });
});

describe("structured-output failures are output failures, never a generic 500 (real SDK parser)", () => {
  it("malformed model JSON -> 502 unparseable", async () => {
    const h = harness([responsesOk("{ this is not json")]);
    const res = await h.run();
    expect(res).toMatchObject({ status: 502, json: { error: "unparseable" } });
    expect(JSON.stringify(res.json)).not.toContain("not json");
    expect(h.calls).toHaveLength(1);
    expect(h.events.find((e) => e.stage === "parse" && e.phase === "error")).toMatchObject({ error_category: "unparseable", exception_class: "SyntaxError" });
  });

  const tooLongMessage = okText({ message: "m".repeat(701) });
  // Shape and bounds fail inside the SDK parse; the follow-up consistency rules (refine) fail in the runtime validation right after.
  const bad: Array<[string, string]> = [
    ["message of 701 characters", tooLongMessage],
        ["a question over 160 characters", okText({ followUp: { question: "q".repeat(161), kind: "open", options: null } })],
    ["more than 4 options", okText({ followUp: { question: "Q?", kind: "closed", options: ["a", "b", "c", "d", "e"] } })],
    ["a missing required field", JSON.stringify({ message: "ok" })],
    ["a wrong type", JSON.stringify({ ...coachOutput(), message: 5 })],
  ];
  it("a closed question with one option, or duplicate options, fails the runtime validation as invalid_output", async () => {
    for (const options of [["A"], ["A", "a"], ["", "B"]]) {
      const h = harness([responsesOk(okText({ followUp: { question: "Qual?", kind: "closed", options } }))]);
      const res = await h.run();
      expect(res).toMatchObject({ status: 422, json: { error: "invalid_output" } });
      expect(h.calls).toHaveLength(1);
      expect(h.events.find((e) => e.stage === "runtime_validate" && e.phase === "error")).toMatchObject({ error_category: "invalid_output", issues: [{ path: "followUp", code: "custom" }] });
    }
  });

  for (const [label, text] of bad) {
    it(`${label} -> 422 invalid_output with only known issue codes logged`, async () => {
      const h = harness([responsesOk(text)]);
      const res = await h.run();
      expect(res).toMatchObject({ status: 422, json: { error: "invalid_output" } });
      expect(h.calls).toHaveLength(1);
      const failure = h.events.find((e) => e.stage === "parse" && e.phase === "error")!;
      expect(failure).toMatchObject({ error_category: "invalid_output", exception_class: "ZodError" });
      expect(Array.isArray(failure.issues)).toBe(true);
      for (const issue of failure.issues as Array<{ path: string; code: string }>) expect(issue.path).toMatch(/^[A-Za-z.#_]+$/);
      expect(h.lines.join("\n")).not.toContain("mmmmmmmmmm");
    });
  }

  it("a refusal and a truncated response keep their explicit categories (never called valid)", async () => {
    const refusal = harness([json(200, { id: "r", object: "response", created_at: 1, status: "completed", model: "m", output: [{ type: "message", id: "m1", status: "completed", role: "assistant", content: [{ type: "refusal", refusal: "no" }] }] })]);
    expect(await refusal.run()).toMatchObject({ status: 422, json: { error: "refusal" } });
    const truncated = harness([json(200, { id: "r", object: "response", created_at: 1, status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, model: "m", output: [] })]);
    expect(await truncated.run()).toMatchObject({ status: 502, json: { error: "truncated" } });
    const empty = harness([json(200, { id: "r", object: "response", created_at: 1, status: "completed", model: "m", output: [] })]);
    expect(await empty.run()).toMatchObject({ status: 502, json: { error: "unparseable" } });
  });

  it("an unexpected programming error stays 500 internal and logs only a closed exception class", async () => {
    const context = await world().coach().buildContext();
    const lines: string[] = [];
    const observer = createCoachObserver({ requestId: REQUEST_ID, now: Date.now, startedAtMs: Date.now(), sink: (l) => lines.push(l) });
    const res = await handleTutorRequest({ request: "x", context }, env, {
      authorization: "Bearer t",
      quota: async () => ({ ticket: "t", quota: QUOTA }),
      callLog: async () => {},
      log: () => {},
      observer,
      gatewayFactory: () => ({
        info: { provider: "scripted", model: "m", promptVersion: "1" },
        generate: async () => {
          throw new TypeError("secret detail: synthetic-secret-key");
        },
      }),
    });
    expect(res).toMatchObject({ status: 500, json: { error: "internal" }, diag: { exceptionClass: "TypeError", errorCategory: "internal" } });
    expect(lines.join("\n")).not.toContain("secret detail");
  });

  it("the existing semantic repair is the only second transport call, and it is attempt 2 of the same request", async () => {
    const fabricated = okText({ analysis: { insights: [{ text: "x", evidenceIds: ["not-an-id"] }], volumeFrequency: null, potentialIssues: [], recommendations: [] } });
    const h = harness([responsesOk(fabricated), responsesOk(okText({ analysis: { insights: [{ text: "x", evidenceIds: [BENCH] }], volumeFrequency: null, potentialIssues: [], recommendations: [] } }))]);
    const res = await h.run();
    expect(res.status).toBe(200);
    expect(h.calls).toHaveLength(2);
    expect(h.events.filter((e) => e.stage === "provider_request" && e.phase === "start").map((e) => e.attempt)).toEqual([1, 2]);
    // No third call, ever: a second failure fails closed.
    const again = harness([responsesOk(fabricated), responsesOk(fabricated), responsesOk(okText())]);
    expect(await again.run()).toMatchObject({ status: 422, json: { error: "invalid_output" } });
    expect(again.calls).toHaveLength(2);
  });

  it("the request leaves with the pinned model, the 16000 cap and the full privacy policy on every attempt", async () => {
    const fabricated = okText({ analysis: { insights: [{ text: "x", evidenceIds: ["nope"] }], volumeFrequency: null, potentialIssues: [], recommendations: [] } });
    const h = harness([responsesOk(fabricated), responsesOk(okText())]);
    await h.run();
    for (const c of h.calls) {
      expect(c.body).toMatchObject({ model: "deepseek/deepseek-v4.1-flash-1017", max_output_tokens: 16000, provider: { zdr: true, data_collection: "deny", require_parameters: true } });
      expect(c.body).not.toHaveProperty("models");
      // Tracing metadata (request id, attempt, deadline) never enters the provider request.
      expect(Object.keys(c.body).sort()).toEqual(["input", "instructions", "max_output_tokens", "model", "provider", "session_id", "text"]);
      expect(JSON.stringify(c.body)).not.toMatch(new RegExp(REQUEST_ID));
    }
    // The repair goes where the first attempt's prefix is cached.
    expect(new Set(h.calls.map((c) => c.body.session_id)).size).toBe(1);
  });

  it("the outgoing request body equals buildParams on the real schema (no schema mirror), with strict structured output", async () => {
    const context = await world().coach().buildContext();
    const gateway = new OpenAIGateway({ provider: "openrouter", apiKey: "k" });
    const params = gateway.buildParams({ request: "help me", context });
    expect(params).toEqual({
      model: "deepseek/deepseek-v4.1-flash-1017",
      max_output_tokens: 16000,
      instructions: SYSTEM_PROMPT,
      input: renderUserTurn(context, "help me"),
      text: { format: zodTextFormat(TutorModelOutputSchema, "coach_reply") },
      provider: { zdr: true, data_collection: "deny", require_parameters: true },
      session_id: cacheSessionKey(context),
    });
    expect(params.text.format.strict).toBe(true);
    // The requested model and the one that answered are recorded separately.
    const h = harness([responsesOk(okText(), { model: "deepseek/deepseek-v4.1-flash-1017-returned" })]);
    await h.run();
    expect(h.events.find((e) => e.stage === "provider_request" && e.phase === "start")).toMatchObject({ requested_model: "deepseek/deepseek-v4.1-flash-1017" });
    expect(h.events.find((e) => e.stage === "parse" && e.phase === "end")).toMatchObject({ requested_model: "deepseek/deepseek-v4.1-flash-1017", returned_model: "deepseek/deepseek-v4.1-flash-1017-returned", endpoint_provider: null });
  });
});

describe("one shared deadline covers auth, quota, the first call and the repair (fake clock)", () => {
  const ctxPromise = world().coach().buildContext();
  const asOwner = { authorization: "Bearer t", callLog: async () => {}, log: () => {} };

  it("no attempt starts when the deadline is already behind us, and the ticket still closes as a timeout", async () => {
    let t = 1_000_000;
    let closed: string | undefined;
    const calls: unknown[] = [];
    const res = await handleTutorRequest({ request: "x", context: await ctxPromise }, env, {
      ...asOwner,
      // Auth and quota "took" the whole budget.
      quota: async () => ((t += 70_000), { ticket: "t", quota: QUOTA }),
      callLog: async (_a, _t, record) => void (closed = record.status),
      now: () => t,
      deadlineMs: 1_000_000 + 57_000,
      gatewayFactory: () => ({ info: { provider: "s", model: "m", promptVersion: "1" }, generate: async (...a: unknown[]) => (calls.push(a), { output: coachOutput() }) }),
    });
    expect(res).toMatchObject({ status: 504, json: { error: "timeout" } });
    expect(calls).toHaveLength(0);
    await res.after;
    expect(closed).toBe("timeout");
  });

  it("the first attempt gets min(configured timeout, what is left); the repair gets only the remainder", async () => {
    let t = 0;
    const seen: Array<{ attempt: number; left: number }> = [];
    const fabricated = coachOutput({ analysis: { insights: [{ text: "x", evidenceIds: ["nope"] }], volumeFrequency: null, potentialIssues: [], recommendations: [] } });
    const gateway = {
      info: { provider: "s", model: "m", promptVersion: "1" },
      generate: async (_req: unknown, ex?: { attempt: number; deadlineMs?: number; now?: () => number }) => {
        seen.push({ attempt: ex!.attempt, left: ex!.deadlineMs! - ex!.now!() });
        t += ex!.attempt === 1 ? 29_000 : 10_000;
        return { output: ex!.attempt === 1 ? fabricated : coachOutput() };
      },
    };
    const res = await handleTutorRequest({ request: "x", context: await ctxPromise }, env, { ...asOwner, quota: async () => ({ ticket: "t", quota: QUOTA }), now: () => t, deadlineMs: 57_000, gatewayFactory: () => gateway });
    expect(res.status).toBe(200);
    expect(seen).toEqual([
      { attempt: 1, left: 57_000 },
      { attempt: 2, left: 28_000 },
    ]);
  });

  it("a repair is not started when the shared deadline passed during the first call (timeout, no second call)", async () => {
    let t = 0;
    const fabricated = coachOutput({ analysis: { insights: [{ text: "x", evidenceIds: ["nope"] }], volumeFrequency: null, potentialIssues: [], recommendations: [] } });
    let calls = 0;
    const gateway = {
      info: { provider: "s", model: "m", promptVersion: "1" },
      generate: async () => ((calls += 1), (t += 29_000), { output: fabricated }),
    };
    // 29s elapsed: inside the 30s repair gate, but only 1s of a 30s invocation budget would remain... and it is spent here.
    const res = await handleTutorRequest({ request: "x", context: await ctxPromise }, env, { ...asOwner, quota: async () => ({ ticket: "t", quota: QUOTA }), now: () => t, deadlineMs: 28_000, gatewayFactory: () => gateway });
    expect(res).toMatchObject({ status: 504, json: { error: "timeout" } });
    expect(calls).toBe(1);
  });

  it("a platform deadline earlier than the configured budget wins", async () => {
    const { invocationDeadlineMs, TUTOR_FUNCTION_BUDGET_MS, DEADLINE_RESERVE_MS } = await import("../src/server");
    expect(invocationDeadlineMs(1000)).toBe(1000 + TUTOR_FUNCTION_BUDGET_MS - DEADLINE_RESERVE_MS);
    expect(invocationDeadlineMs(1000, 1000 + 20_000)).toBe(1000 + 20_000 - DEADLINE_RESERVE_MS);
    expect(invocationDeadlineMs(1000, 1000 + 200_000)).toBe(1000 + TUTOR_FUNCTION_BUDGET_MS - DEADLINE_RESERVE_MS);
  });

  it("the fallback budget matches vercel.json's maxDuration for api/tutor.js", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const { TUTOR_FUNCTION_BUDGET_MS } = await import("../src/server");
    const vercel = JSON.parse(readFileSync(resolve(__dirname, "../../../vercel.json"), "utf8"));
    expect(vercel.functions["api/tutor.js"].maxDuration * 1000).toBe(TUTOR_FUNCTION_BUDGET_MS);
  });
});
