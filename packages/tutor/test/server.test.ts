import { describe, expect, it } from "vitest";
import { GatewayError, RemoteCoach, contextEvidence, type CoachAnswer, type TrainingContext, type TutorOutput } from "../src";
import { ScriptedGateway, bearerToken, createRateLimiter, handleTutorRequest, supabaseCallLog, supabaseQuota, tutorStatus, type CallLog, type CoachCallRecord, type QuotaCheck, type TutorEnv } from "../src/server";
import { BENCH, OHP, pushRoutine, runSessions, setup, sets, world } from "./fixtures";

const output: TutorOutput = { message: "ok", followUpQuestions: [], proposals: [] };
const env: TutorEnv = { ANTHROPIC_API_KEY: "k", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_ANON_KEY: "anon" };
const allowAll: QuotaCheck = async () => ({ ticket: "ticket-1" });
const noLog: CallLog = async () => {};
const auth = "Bearer user-jwt";

async function body(over: Record<string, unknown> = {}) {
  return { request: "help me", context: await world().coach().buildContext(), ...over };
}

describe("tutor request handler", () => {
  it("reports only whether the coach can answer: no key, model or settings", () => {
    expect(tutorStatus({}).json).toEqual({ configured: false });
    expect(tutorStatus({ ANTHROPIC_API_KEY: "sk-secret" }).json).toEqual({ configured: false });
    const s = tutorStatus({ ...env, ANTHROPIC_API_KEY: "sk-secret", TUTOR_MODEL: "claude-sonnet-5-5" });
    expect(s.json).toEqual({ configured: true });
    expect(JSON.stringify(s)).not.toMatch(/sk-secret|sonnet|anon|supabase/);
  });

  it("503 when the key or the Supabase settings are missing", async () => {
    expect((await handleTutorRequest(await body(), {}, { authorization: auth })).status).toBe(503);
    expect((await handleTutorRequest(await body(), { ANTHROPIC_API_KEY: "k" }, { authorization: auth })).status).toBe(503);
  });

  it("validates the body", async () => {
    const opts = { authorization: auth, quota: allowAll, callLog: noLog, gatewayFactory: () => new ScriptedGateway([output]) };
    expect((await handleTutorRequest(null, env, opts)).status).toBe(400);
    expect((await handleTutorRequest(await body({ request: "" }), env, opts)).status).toBe(400);
    expect((await handleTutorRequest(await body({ request: "x".repeat(2001) }), env, opts)).status).toBe(400);
    expect((await handleTutorRequest({ request: "x" }, env, opts)).status).toBe(400);
    expect((await handleTutorRequest(await body({ context: { big: "x".repeat(700_000) } }), env, opts)).status).toBe(413);
  });

  it("rejects a context that is not shaped like a training context, before counting the question", async () => {
    let counted = 0;
    const quota = async () => {
      counted++;
      return { ticket: "t" };
    };
    const opts = { authorization: auth, quota, callLog: noLog, gatewayFactory: () => new ScriptedGateway([output]) };
    const real = (await body()).context as TrainingContext;
    const send = (context: unknown) => handleTutorRequest({ request: "help me", context }, env, opts);
    expect((await send({ anything: 1 })).status).toBe(400);
    expect((await send({ ...real, catalog: Array.from({ length: 301 }, (_, i) => ({ id: `e${i}` })) })).status).toBe(400);
    expect((await send({ ...real, profile: { ...real.profile, notes: "x".repeat(2001) } })).status).toBe(400);
    let deep: unknown = 1;
    for (let i = 0; i < 20; i++) deep = { deep };
    expect((await send({ ...real, setsPerMuscleGroup: {}, extra: deep })).status).toBe(400);
    expect(counted).toBe(0);
    expect((await send(real)).status).toBe(200);
    expect(counted).toBe(1);
  });

  it("returns the checked answer and maps gateway failures to HTTP statuses", async () => {
    const run = (g: ScriptedGateway) => handleTutorRequest(body0, env, { authorization: auth, quota: allowAll, callLog: noLog, gatewayFactory: () => g });
    const body0 = await body();
    const ok = await run(new ScriptedGateway([output]));
    expect(ok).toMatchObject({ status: 200, json: { output, rejected: [], retried: false, model: { provider: "scripted" } } });
    expect((await run(new ScriptedGateway([new GatewayError("refusal", "no")]))).status).toBe(422);
    expect((await run(new ScriptedGateway([new GatewayError("api", "down")]))).status).toBe(502);
    expect((await run(new ScriptedGateway([new Error("boom")]))).status).toBe(500);
    const leaked = await run(new ScriptedGateway([new Error("boom with k secret")]));
    expect(JSON.stringify(leaked.json)).not.toContain("secret");
  });
});

describe("SECURITY: only signed-in users within their daily quota reach the model", () => {
  it("401 without a bearer token, before the model or the quota is touched", async () => {
    const gateway = new ScriptedGateway([output]);
    let quotaCalls = 0;
    const quota: QuotaCheck = async () => (quotaCalls++, { ticket: "t" });
    for (const authorization of [undefined, null, "", "user-jwt", "Basic abc", "Bearer "]) {
      expect((await handleTutorRequest(await body(), env, { authorization, quota, gatewayFactory: () => gateway })).status).toBe(401);
    }
    expect(quotaCalls).toBe(0);
    expect(gateway.requests).toHaveLength(0);
  });

  it("401 when Supabase rejects the token; 429 when today's quota is used up; the model is never called", async () => {
    const gateway = new ScriptedGateway([output]);
    const run = (quota: QuotaCheck) => body().then((b) => handleTutorRequest(b, env, { authorization: auth, quota, gatewayFactory: () => gateway }));
    expect(await run(async () => "unauthorized")).toMatchObject({ status: 401, json: { error: "unauthorized" } });
    expect(await run(async () => "over")).toMatchObject({ status: 429, json: { error: "quota_exceeded" } });
    expect(await run(async () => Promise.reject(new Error("supabase down")))).toMatchObject({ status: 502, json: { error: "auth_unavailable" } });
    expect(gateway.requests).toHaveLength(0);
  });

  it("the quota check passes the user's own token to Supabase (no service key) and reads the remaining count", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const reply = (status: number, json: unknown) =>
      (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return { ok: status < 300, status, json: async () => json } as Response;
      }) as unknown as typeof fetch;
    expect(await supabaseQuota({ ...env, COACH_DAILY_LIMIT: "5" }, reply(200, { left: 4, ticket: "tk" }))("user-jwt")).toEqual({ ticket: "tk" });
    expect(calls[0]!.url).toBe("https://proj.supabase.co/rest/v1/rpc/consume_coach_quota");
    expect(calls[0]!.init.headers).toMatchObject({ apikey: "anon", authorization: "Bearer user-jwt" });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ p_limit: 5 });
    expect(await supabaseQuota(env, reply(200, { left: 0, ticket: "tk" }))("t")).toEqual({ ticket: "tk" });
    expect(await supabaseQuota(env, reply(200, { left: -1, ticket: null }))("t")).toBe("over");
    await expect(supabaseQuota(env, reply(200, 4))("t")).rejects.toThrow(/unexpected answer/);
    await expect(supabaseQuota(env, reply(200, { left: 3, ticket: null }))("t")).rejects.toThrow(/no ticket/);
    expect(await supabaseQuota(env, reply(401, {}))("t")).toBe("unauthorized");
    expect(await supabaseQuota(env, reply(403, {}))("t")).toBe("unauthorized");
    await expect(supabaseQuota(env, reply(500, {}))("t")).rejects.toThrow(/Quota check failed/);
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ p_limit: 30 });
  });

  it("reads only a well-formed bearer header", () => {
    expect(bearerToken("Bearer abc.def")).toBe("abc.def");
    expect(bearerToken("bearer abc")).toBe("abc");
    expect(bearerToken("Bearer a b")).toBeUndefined();
    expect(bearerToken(undefined)).toBeUndefined();
  });

  it("limits requests per caller within a window", () => {
    let t = 0;
    const allow = createRateLimiter(2, 1000, () => t);
    expect([allow("a"), allow("a"), allow("a")]).toEqual([true, true, false]);
    expect(allow("b")).toBe(true);
    t = 1001;
    expect(allow("a")).toBe(true);
  });
});

describe("server-side checks run against the training context", () => {
  it("evidence resolves only to workouts and trained exercises in the context", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    const ids = await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10), [OHP]: sets(35, 10, 10, 10) }]);
    const ctx: TrainingContext = await w.coach().buildContext();
    const missing = await contextEvidence(ctx)([
      { type: "workout", workoutId: ids[0]! },
      { type: "workout", workoutId: "invented" },
      { type: "record", exerciseId: BENCH, prType: "best_weight" },
      { type: "exercise_trend", exerciseId: "lib:back-squat", metric: "one_rm", fromMs: 0, toMs: 1 },
      { type: "profile", field: "goals" },
    ]);
    expect(missing).toEqual([
      { type: "workout", workoutId: "invented" },
      { type: "exercise_trend", exerciseId: "lib:back-squat", metric: "one_rm", fromMs: 0, toMs: 1 },
    ]);
  });
});

function fakeFetch(res: { ok: boolean; status: number; json: unknown } | Error) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (res instanceof Error) throw res;
    return { ok: res.ok, status: res.status, json: async () => res.json } as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const answer: CoachAnswer = { output, rejected: [], retried: false, model: { provider: "anthropic", model: "m", promptVersion: "1" } };
const signedIn = async () => "user-jwt";

describe("RemoteCoach", () => {
  it("posts the request with the user's token and re-validates the response", async () => {
    const { impl, calls } = fakeFetch({ ok: true, status: 200, json: answer });
    const ctx = (await body()).context;
    expect(await new RemoteCoach({ endpoint: "/api/tutor", accessToken: signedIn }, impl).ask({ request: "x", context: ctx })).toEqual(answer);
    expect(calls[0]!.url).toBe("/api/tutor");
    expect(JSON.parse(String(calls[0]!.init!.body)).request).toBe("x");
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toBe("Bearer user-jwt");
  });

  it("does not call the server when signed out", async () => {
    const { impl, calls } = fakeFetch({ ok: true, status: 200, json: answer });
    await expect(new RemoteCoach({ endpoint: "/x", accessToken: async () => undefined }, impl).ask({ request: "x", context: (await body()).context })).rejects.toMatchObject({ code: "unauthorized" });
    expect(calls).toHaveLength(0);
  });

  it("rejects malformed responses and maps errors", async () => {
    const ctx = (await body()).context;
    const ask = (r: Parameters<typeof fakeFetch>[0]) => new RemoteCoach({ endpoint: "/x", accessToken: signedIn }, fakeFetch(r).impl).ask({ request: "x", context: ctx });
    await expect(ask({ ok: true, status: 200, json: { output: { message: 1 } } })).rejects.toMatchObject({ code: "unparseable" });
    await expect(ask({ ok: true, status: 200, json: { output } })).rejects.toMatchObject({ code: "unparseable" });
    await expect(ask({ ok: false, status: 401, json: { error: "unauthorized" } })).rejects.toMatchObject({ code: "unauthorized" });
    await expect(ask({ ok: false, status: 429, json: { error: "quota_exceeded" } })).rejects.toMatchObject({ code: "rate_limited", message: expect.stringMatching(/today's limit/) });
    await expect(ask({ ok: false, status: 429, json: { error: "rate_limited" } })).rejects.toMatchObject({ code: "rate_limited", message: expect.stringMatching(/a minute/) });
    await expect(ask({ ok: false, status: 422, json: { error: "refusal", message: "declined" } })).rejects.toMatchObject({ code: "refusal" });
    await expect(ask({ ok: false, status: 503, json: { error: "not_configured", message: "no key" } })).rejects.toMatchObject({ code: "api", message: "no key" });
    await expect(ask(new Error("offline"))).rejects.toMatchObject({ code: "api" });
  });

  it("status() is false when the server is unreachable or unconfigured", async () => {
    const status = (r: Parameters<typeof fakeFetch>[0]) => new RemoteCoach({ endpoint: "/x", accessToken: signedIn }, fakeFetch(r).impl).status();
    expect(await status({ ok: true, status: 200, json: { configured: true } })).toEqual({ configured: true });
    expect(await status(new Error("down"))).toEqual({ configured: false });
    expect(await status({ ok: false, status: 404, json: {} })).toEqual({ configured: false });
  });
});

describe("conversation history", () => {
  it("passes earlier turns to the model and rejects malformed or oversized history", async () => {
    const gateway = new ScriptedGateway([output]);
    const opts = { authorization: auth, quota: allowAll, callLog: noLog, gatewayFactory: () => gateway };
    const history = [{ role: "user", text: "Monte um treino" }, { role: "coach", text: "Quantos dias por semana?" }];
    expect((await handleTutorRequest(await body({ history }), env, opts)).status).toBe(200);
    expect(gateway.requests[0]!.history).toEqual(history);
    for (const bad of ["nope", [{ role: "system", text: "x" }], [{ role: "user" }], Array.from({ length: 13 }, () => ({ role: "user", text: "x" })), [{ role: "user", text: "x".repeat(4001) }]]) {
      expect((await handleTutorRequest(await body({ history: bad }), env, opts)).status).toBe(400);
    }
  });

  it("RemoteCoach sends only the most recent turns, each cut to the accepted length", async () => {
    const { impl, calls } = fakeFetch({ ok: true, status: 200, json: answer });
    const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? ("coach" as const) : ("user" as const), text: `${i}`.padEnd(5000, "x") }));
    await new RemoteCoach({ endpoint: "/x", accessToken: signedIn }, impl).ask({ request: "x", context: (await body()).context, history });
    const sent = JSON.parse(String(calls[0]!.init!.body)).history as Array<{ role: string; text: string }>;
    expect(sent).toHaveLength(12);
    expect(sent[0]!.text.startsWith("8")).toBe(true);
    expect(sent.every((h) => h.text.length === 4000)).toBe(true);
  });
});

describe("usage and quality metrics (one record per question)", () => {
  const usage = { inputTokens: 1000, outputTokens: 400, cachedInputTokens: 100, cacheWriteTokens: 30, reasoningTokens: 50 };

  async function trainedBody(request = "Build me a routine") {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10), [OHP]: sets(35, 10, 10, 10) }]);
    return { request, context: await w.coach().buildContext() };
  }

  const invented = (title: string) => ({
    kind: "new_routine" as const,
    title,
    summary: "s",
    rationale: "r",
    confidence: "low" as const,
    assumptions: [],
    evidence: [{ type: "profile" as const, field: "goals" }],
    changes: [{ op: "create_routine" as const, name: "X", folder: null, notes: null, exercises: [{ exerciseId: "lib:made-up", restSeconds: 90, notes: null, sets: [{ type: "normal" as const, target: { reps: 10, repMin: null, repMax: null, weightKg: null, durationSeconds: null, distanceMeters: null, rpe: null } }] }] }],
  });

  it("records tokens summed across the retry, the guardrail codes and the outcome, and no text of the conversation", async () => {
    const records: Array<{ token: string; ticket: string; record: CoachCallRecord }> = [];
    const callLog: CallLog = async (token, ticket, record) => void records.push({ token, ticket, record });
    const gateway = new ScriptedGateway([{ ...output, proposals: [invented("First")] }, { ...output, proposals: [invented("Second")] }], usage);
    const res = await handleTutorRequest({ ...(await trainedBody("my secret question")), history: [{ role: "user", text: "earlier" }] }, env, { authorization: auth, quota: allowAll, callLog, gatewayFactory: () => gateway });
    expect(res.status).toBe(200);
    await res.after;
    expect(res.json).not.toHaveProperty("usage");
    expect(res.json).not.toHaveProperty("issueCodes");
    expect(records).toHaveLength(1);
    expect(records[0]!.token).toBe("user-jwt");
    expect(records[0]!.ticket).toBe("ticket-1");
    expect(records[0]!.record).toMatchObject({
      provider: "scripted",
      status: "ok",
      attempts: 2,
      input_tokens: 2000,
      output_tokens: 800,
      cached_input_tokens: 200,
      cache_write_input_tokens: 60,
      reasoning_tokens: 100,
      proposals: 0,
      rejected: 1,
      issue_codes: ["unknown_exercise", "unknown_exercise"],
      history_turns: 1,
    });
    expect(JSON.stringify(records)).not.toMatch(/secret|earlier|First|Second/);
  });

  it("records failures too, and a failing log never fails the answer", async () => {
    const records: CoachCallRecord[] = [];
    const run = (g: ScriptedGateway, callLog: CallLog) => trainedBody().then((b) => handleTutorRequest(b, env, { authorization: auth, quota: allowAll, callLog, gatewayFactory: () => g }));
    const refused = await run(new ScriptedGateway([new GatewayError("refusal", "no")]), async (_t, _k, r) => void records.push(r));
    expect(refused.status).toBe(422);
    await refused.after;
    expect(records[0]).toMatchObject({ status: "refusal", attempts: 1, input_tokens: 0 });
    const failingLog = await run(new ScriptedGateway([output]), async () => Promise.reject(new Error("db down")));
    expect(failingLog.status).toBe(200);
    await expect(failingLog.after).resolves.toBeUndefined();
  });

  it("answers without waiting for the record to be written", async () => {
    let written = false;
    const slowLog: CallLog = () => new Promise((resolve) => setTimeout(() => resolve(void (written = true)), 50));
    const res = await handleTutorRequest(await trainedBody(), env, { authorization: auth, quota: allowAll, callLog: slowLog, gatewayFactory: () => new ScriptedGateway([output]) });
    expect(res.status).toBe(200);
    expect(written).toBe(false);
    await res.after;
    expect(written).toBe(true);
  });

  it("closes the ticket through finish_coach_call as the user", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const impl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return { ok: true, status: 204 } as Response;
    }) as unknown as typeof fetch;
    const record = { provider: "openai", model: "m", prompt_version: "1", status: "ok", duration_ms: 1, attempts: 1, input_tokens: 1, output_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_tokens: 0, proposals: 0, rejected: 0, issue_codes: [], history_turns: 0 };
    await supabaseCallLog(env, impl)("user-jwt", "tk", record);
    expect(calls[0]!.url).toBe("https://proj.supabase.co/rest/v1/rpc/finish_coach_call");
    expect(calls[0]!.init.headers).toMatchObject({ apikey: "anon", authorization: "Bearer user-jwt" });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ p_ticket: "tk", p: record });
    const failing = (async () => ({ ok: false, status: 401 }) as Response) as unknown as typeof fetch;
    await expect(supabaseCallLog(env, failing)("t", "tk", record)).rejects.toThrow(/Call log failed/);
  });
});
