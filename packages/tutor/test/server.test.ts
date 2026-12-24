import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CoachAnswerSchema, GatewayError, RemoteCoach, SwapProposalSchema, contextEvidence, type CoachAnswer, type ModelAnswer, type TrainingContext, type TutorOutput } from "../src";
import { ScriptedGateway, bearerToken, createRateLimiter, handleTutorRequest, supabaseCallLog, supabaseQuota, supabaseUser, tutorStatus, type CallLog, type CoachCallRecord, type CoachLogEntry, type QuotaCheck, type TutorEnv } from "../src/server";
import { QUOTA, BENCH, OHP, coachOutput, modelAnswer, pushRoutine, runSessions, setup, sets, world } from "./fixtures";

const OWNER = "d41da888-43c0-481c-ad30-9eacd9388724";
const output: ModelAnswer = modelAnswer({ conclusion: "ok" });
const env: TutorEnv = { TUTOR_API_KEY: "k", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_ANON_KEY: "anon" };
const allowAll: QuotaCheck = async () => ({ ticket: "ticket-1", quota: QUOTA });
const noLog: CallLog = async () => {};
const quiet = () => {};
const auth = "Bearer user-jwt";
/** The usual handler options for a Pro account within its quota: only the model and Supabase are replaced. */
const ownerOpts = (extra: Record<string, unknown> = {}) => ({ authorization: auth, quota: allowAll, callLog: noLog, log: quiet, ...extra });

async function body(over: Record<string, unknown> = {}) {
  return { request: "help me", context: await world().coach().buildContext(), ...over };
}

describe("tutor request handler", () => {
  it("reports only whether the coach can answer: no key, model or settings", () => {
    expect(tutorStatus({}).json).toEqual({ configured: false });
    expect(tutorStatus({ TUTOR_API_KEY: "sk-secret" }).json).toEqual({ configured: false });
    const s = tutorStatus({ ...env, TUTOR_API_KEY: "sk-secret", TUTOR_MODEL: "deepseek/deepseek-v4.1-flash" });
    expect(s.json).toEqual({ configured: true });
    expect(JSON.stringify(s)).not.toMatch(/sk-secret|deepseek|anon|supabase/);
    // The old provider variables no longer count, and an unknown provider fails closed.
    expect(tutorStatus({ ...env, TUTOR_API_KEY: undefined, ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "y" } as TutorEnv).json).toEqual({ configured: false });
    expect(tutorStatus({ ...env, TUTOR_PROVIDER: "mystery" }).json).toEqual({ configured: false });
  });

  it("503 when the key or the Supabase settings are missing", async () => {
    expect((await handleTutorRequest(await body(), {}, { authorization: auth })).status).toBe(503);
    expect((await handleTutorRequest(await body(), { TUTOR_API_KEY: "k" }, { authorization: auth })).status).toBe(503);
  });

  it("validates the body", async () => {
    const opts = ownerOpts({ gatewayFactory: () => new ScriptedGateway([output]) });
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
    const opts = ownerOpts({ quota, gatewayFactory: () => new ScriptedGateway([output]) });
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

  it("returns the checked answer and maps gateway failures to HTTP statuses with fixed, safe messages", async () => {
    const body0 = await body();
    const run = (g: ScriptedGateway) => handleTutorRequest(body0, env, ownerOpts({ gatewayFactory: () => g }));
    const ok = await run(new ScriptedGateway([output]));
    expect(ok).toMatchObject({ status: 200, json: { output: { ...coachOutput({ message: "Ok" }), followUpQuestions: [] }, flags: [], retried: false, model: { provider: "scripted" } } });
    const failure = async (code: ConstructorParameters<typeof GatewayError>[0]) => run(new ScriptedGateway([new GatewayError(code, "Model request failed (429): upstream said sk-LEAKED and https://provider.internal/x")]));
    expect((await failure("refusal")).status).toBe(422);
    expect((await failure("api")).status).toBe(502);
    expect(await failure("rate_limited")).toMatchObject({ status: 429, json: { error: "provider_rate_limited" } });
    expect(await failure("timeout")).toMatchObject({ status: 504, json: { error: "timeout" } });
    expect(await failure("provider_unavailable")).toMatchObject({ status: 502, json: { error: "provider_unavailable" } });
    expect(await failure("provider_policy")).toMatchObject({ status: 503, json: { error: "provider_policy" } });
    for (const code of ["refusal", "api", "rate_limited", "timeout", "provider_unavailable", "provider_policy"] as const) {
      expect(JSON.stringify((await failure(code)).json)).not.toMatch(/LEAKED|provider\.internal|upstream/);
    }
    expect((await run(new ScriptedGateway([new Error("boom")]))).status).toBe(500);
    const leaked = await run(new ScriptedGateway([new Error("boom with k secret")]));
    expect(JSON.stringify(leaked.json)).not.toContain("secret");
  });

  it("the server recomputes the engine's recommendations: a value sent in the context is ignored", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10), [OHP]: sets(35, 10, 10, 10) }]);
    const real = await w.coach().buildContext();
    const forged = { ...real, deterministicProgression: { recommendations: [{ routineId: routine.id, rowId: routine.exercises[0]!.id, exerciseId: BENCH, rule: "double_progression", kind: "increase_load", fromKg: 60, toKg: 999, reason: "forged" }] } };
    const gateway = new ScriptedGateway([output]);
    const res = await handleTutorRequest({ request: "hi", context: forged }, env, ownerOpts({ gatewayFactory: () => gateway }));
    expect(res.status).toBe(200);
    const sent = gateway.requests[0]!.context.deterministicProgression.recommendations;
    expect(sent.find((r) => r.exerciseId === BENCH)).toMatchObject({ kind: "increase_load", fromKg: 60, toKg: 62.5 });
    expect(JSON.stringify(sent)).not.toMatch(/999|forged/);
  });
});

describe("SECURITY: the coach by plan (server side, 0017)", () => {
  it("401 for anonymous callers (no token, or a token Supabase rejects): model untouched", async () => {
    const gateway = new ScriptedGateway([output]);
    let quotaCalls = 0;
    const quota: QuotaCheck = async () => (quotaCalls++, { ticket: "t", quota: QUOTA });
    for (const authorization of [undefined, null, "", "user-jwt", "Basic abc", "Bearer "]) {
      expect((await handleTutorRequest(await body(), env, ownerOpts({ authorization, quota, gatewayFactory: () => gateway }))).status).toBe(401);
    }
    expect(quotaCalls).toBe(0);
    const rejected = await handleTutorRequest(await body(), env, ownerOpts({ quota: async () => "unauthorized", gatewayFactory: () => gateway }));
    expect(rejected).toMatchObject({ status: 401, json: { error: "unauthorized" } });
    expect(gateway.requests).toHaveLength(0);
  });

  it("403 plan_required for an account without the coach in its plan: no model call, no call record", async () => {
    const gateway = new ScriptedGateway([output]);
    let logCalls = 0;
    const callLog: CallLog = async () => void logCalls++;
    const refused = { left: 0, left_30d: 0, bonus_left: 0, renews_at: QUOTA.renews_at };
    const res = await handleTutorRequest(await body(), env, ownerOpts({ quota: async () => ({ refused: "plan_required", quota: refused }), callLog, gatewayFactory: () => gateway }));
    expect(res).toMatchObject({ status: 403, json: { error: "plan_required", message: "The AI coach is part of Ascend Pro" } });
    expect(res.after).toBeUndefined();
    expect(logCalls).toBe(0);
    expect(gateway.requests).toHaveLength(0);
  });

  it("identity and plan come only from the token: a user id in the body never grants access", async () => {
    const spoofed = { userId: OWNER, user_id: OWNER, user: { id: OWNER }, sub: OWNER };
    const gateway = new ScriptedGateway([output]);
    const denied = await handleTutorRequest(await body(spoofed), env, ownerOpts({ quota: async () => ({ refused: "plan_required", quota: QUOTA }), gatewayFactory: () => gateway }));
    expect(denied.status).toBe(403);
    expect(gateway.requests).toHaveLength(0);
  });

  it("a Pro answer carries what is left today, in 30 days, in the bonus, and when the quota renews", async () => {
    const res = await handleTutorRequest(await body(), env, ownerOpts({ gatewayFactory: () => new ScriptedGateway([output]) }));
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ left: 9, left_30d: 149, bonus_left: 0, renews_at: "2026-11-27T03:00:00.000Z" });
    expect(CoachAnswerSchema.safeParse(res.json).success).toBe(true);
  });

  it("verifies a token with Supabase Auth as the user (anon key, no service key) and reads only the id", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const reply = (status: number, json: unknown) =>
      (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return { ok: status < 300, status, json: async () => json } as Response;
      }) as unknown as typeof fetch;
    expect(await supabaseUser(env, reply(200, { id: OWNER, email: "someone@example.com" }))("user-jwt")).toEqual({ id: OWNER });
    expect(calls[0]!.url).toBe("https://proj.supabase.co/auth/v1/user");
    expect(calls[0]!.init.method).toBe("GET");
    expect(calls[0]!.init.headers).toMatchObject({ apikey: "anon", authorization: "Bearer user-jwt" });
    expect(await supabaseUser(env, reply(401, {}))("t")).toBe("unauthorized");
    expect(await supabaseUser(env, reply(403, {}))("t")).toBe("unauthorized");
    expect(await supabaseUser(env, reply(200, {}))("t")).toBe("unauthorized");
    expect(await supabaseUser(env, reply(200, { id: 5 }))("t")).toBe("unauthorized");
    await expect(supabaseUser(env, reply(500, {}))("t")).rejects.toThrow(/Auth check failed/);
  });
});

describe("SECURITY: only signed-in Pro users within their quota reach the model", () => {
  it("429 with the renewal time when the quota and the bonus are used up, 401 when the quota RPC rejects the token; the model is never called", async () => {
    const gateway = new ScriptedGateway([output]);
    const run = (quota: QuotaCheck) => body().then((b) => handleTutorRequest(b, env, ownerOpts({ quota, gatewayFactory: () => gateway })));
    expect(await run(async () => "unauthorized")).toMatchObject({ status: 401, json: { error: "unauthorized" } });
    const empty = { left: 0, left_30d: 140, bonus_left: 0, renews_at: QUOTA.renews_at };
    expect(await run(async () => ({ refused: "over_quota", quota: empty }))).toMatchObject({ status: 429, json: { error: "quota_exceeded", ...empty } });
    expect(await run(async () => Promise.reject(new Error("supabase down")))).toMatchObject({ status: 502, json: { error: "auth_unavailable" } });
    expect(gateway.requests).toHaveLength(0);
  });

  it("the quota check passes the user's own token to Supabase (no service key), the emergency cap, and reads the plan's answer", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const reply = (status: number, json: unknown) =>
      (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return { ok: status < 300, status, json: async () => json } as Response;
      }) as unknown as typeof fetch;
    const renews = "2026-11-27T03:00:00+00:00";
    const ok = { status: "ok", left: 4, left_today: 4, left_30d: 100, bonus_left: 3, renews_at: renews, ticket: "tk" };
    expect(await supabaseQuota({ ...env, COACH_DAILY_LIMIT: "5" }, reply(200, ok))("user-jwt")).toEqual({
      ticket: "tk",
      quota: { left: 4, left_30d: 100, bonus_left: 3, renews_at: "2026-11-27T03:00:00.000Z" },
    });
    expect(calls[0]!.url).toBe("https://proj.supabase.co/rest/v1/rpc/consume_coach_quota");
    expect(calls[0]!.init.headers).toMatchObject({ apikey: "anon", authorization: "Bearer user-jwt" });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ p_limit: 5 });
    expect(await supabaseQuota(env, reply(200, { status: "plan_required", left: -1, left_today: 0, left_30d: 0, bonus_left: 0, renews_at: renews, ticket: null }))("t")).toMatchObject({ refused: "plan_required" });
    expect(await supabaseQuota(env, reply(200, { status: "over_quota", left: -1, left_today: 0, left_30d: 7, bonus_left: 0, renews_at: renews, ticket: null }))("t")).toEqual({
      refused: "over_quota",
      quota: { left: 0, left_30d: 7, bonus_left: 0, renews_at: "2026-11-27T03:00:00.000Z" },
    });
    // The answer of a database before 0017 (no status): -1 is still over the limit.
    expect(await supabaseQuota(env, reply(200, { left: -1, ticket: null }))("t")).toMatchObject({ refused: "over_quota" });
    await expect(supabaseQuota(env, reply(200, 4))("t")).rejects.toThrow(/unexpected answer/);
    await expect(supabaseQuota(env, reply(200, { left: 3, ticket: null }))("t")).rejects.toThrow(/no ticket/);
    expect(await supabaseQuota(env, reply(401, {}))("t")).toBe("unauthorized");
    expect(await supabaseQuota(env, reply(403, {}))("t")).toBe("unauthorized");
    await expect(supabaseQuota(env, reply(500, {}))("t")).rejects.toThrow(/Quota check failed/);
    // No COACH_DAILY_LIMIT: no cap, the plan's limit applies.
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ p_limit: null });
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

const answer: CoachAnswer = { output: coachOutput({ message: "ok" }), flags: [], retried: false, model: { provider: "openrouter", model: "m", promptVersion: "1" } };
const signedIn = async () => "user-jwt";

describe("RemoteCoach", () => {
  it("posts the request with the user's token and re-validates the response", async () => {
    const { impl, calls } = fakeFetch({ ok: true, status: 200, json: answer });
    const ctx = (await body()).context;
    expect(await new RemoteCoach({ endpoint: "/api/tutor", accessToken: signedIn }, impl).ask({ request: "x", context: ctx })).toEqual(answer);
    expect(calls[0]!.url).toBe("/api/tutor");
    expect(JSON.parse(String(calls[0]!.init!.body)).request).toBe("x");
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toBe("Bearer user-jwt");
    // Only the question, the context and the history are sent: no user id.
    expect(Object.keys(JSON.parse(String(calls[0]!.init!.body))).sort()).toEqual(["context", "history", "request"]);
  });

  it("does not call the server when signed out", async () => {
    const { impl, calls } = fakeFetch({ ok: true, status: 200, json: answer });
    await expect(new RemoteCoach({ endpoint: "/x", accessToken: async () => undefined }, impl).ask({ request: "x", context: (await body()).context })).rejects.toMatchObject({ code: "unauthorized" });
    expect(calls).toHaveLength(0);
  });

  it("rejects malformed responses (including the legacy proposals contract) and maps errors, 403 included", async () => {
    const ctx = (await body()).context;
    const ask = (r: Parameters<typeof fakeFetch>[0]) => new RemoteCoach({ endpoint: "/x", accessToken: signedIn }, fakeFetch(r).impl).ask({ request: "x", context: ctx });
    await expect(ask({ ok: true, status: 200, json: { output: { message: 1 } } })).rejects.toMatchObject({ code: "unparseable" });
    await expect(ask({ ok: true, status: 200, json: { output: answer.output } })).rejects.toMatchObject({ code: "unparseable" });
    await expect(ask({ ok: true, status: 200, json: { ...answer, output: { message: "m", followUpQuestions: [], proposals: [] } } })).rejects.toMatchObject({ code: "unparseable" });
    await expect(ask({ ok: false, status: 401, json: { error: "unauthorized" } })).rejects.toMatchObject({ code: "unauthorized" });
    await expect(ask({ ok: false, status: 403, json: { error: "forbidden" } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(ask({ ok: false, status: 403, json: { error: "plan_required" } })).rejects.toMatchObject({ code: "plan_required", message: "The AI coach is part of Ascend Pro" });
    await expect(ask({ ok: false, status: 429, json: { error: "quota_exceeded" } })).rejects.toMatchObject({ code: "rate_limited", message: expect.stringMatching(/today's limit/) });
    await expect(ask({ ok: false, status: 429, json: { error: "rate_limited" } })).rejects.toMatchObject({ code: "rate_limited", message: expect.stringMatching(/a minute/) });
    await expect(ask({ ok: false, status: 422, json: { error: "refusal", message: "declined" } })).rejects.toMatchObject({ code: "refusal" });
    await expect(ask({ ok: false, status: 504, json: { error: "timeout", message: "slow" } })).rejects.toMatchObject({ code: "timeout" });
    await expect(ask({ ok: false, status: 503, json: { error: "provider_policy", message: "no private endpoint" } })).rejects.toMatchObject({ code: "provider_policy" });
    await expect(ask({ ok: false, status: 503, json: { error: "not_configured", message: "no key" } })).rejects.toMatchObject({ code: "api", message: "no key" });
    await expect(ask(new Error("offline"))).rejects.toMatchObject({ code: "api" });
  });

  it("status() is false when the server is unreachable or unconfigured", async () => {
    const status = (r: Parameters<typeof fakeFetch>[0]) => new RemoteCoach({ endpoint: "/x", accessToken: signedIn }, fakeFetch(r).impl).status();
    expect(await status({ ok: true, status: 200, json: { configured: true } })).toEqual({ configured: true, generations: false });
    // The mailbox capability is reported only when the server says so explicitly.
    expect(await status({ ok: true, status: 200, json: { configured: true, generations: true } })).toEqual({ configured: true, generations: true });
    expect(await status({ ok: true, status: 200, json: { configured: true, generations: "yes" } })).toEqual({ configured: true, generations: false });
    expect(await status(new Error("down"))).toEqual({ configured: false, generations: false });
    expect(await status({ ok: false, status: 404, json: {} })).toEqual({ configured: false, generations: false });
  });
});

describe("conversation history", () => {
  it("passes earlier turns to the model and rejects malformed or oversized history", async () => {
    const gateway = new ScriptedGateway([output]);
    const opts = ownerOpts({ gatewayFactory: () => gateway });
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

  async function trainedBody(request = "How is my training?") {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10), [OHP]: sets(35, 10, 10, 10) }]);
    return { request, context: await w.coach().buildContext() };
  }

  const withEvidence = (ids: string[]) => modelAnswer({ evidenceIds: ids });

  it("records tokens summed across the repair, the check codes and the outcome, and no text of the conversation", async () => {
    const records: Array<{ token: string; ticket: string; record: CoachCallRecord }> = [];
    const callLog: CallLog = async (token, ticket, record) => void records.push({ token, ticket, record });
    const gateway = new ScriptedGateway([withEvidence(["training_context"]), withEvidence([BENCH])], usage);
    const res = await handleTutorRequest({ ...(await trainedBody("my secret question")), history: [{ role: "user", text: "earlier" }] }, env, ownerOpts({ callLog, gatewayFactory: () => gateway }));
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
      rejected: 0,
      issue_codes: ["unknown_evidence_id"],
      history_turns: 1,
    });
    expect(JSON.stringify(records)).not.toMatch(/secret|earlier|training_context/);
  });

  it("fails closed when the repair is still invalid, and still records the call", async () => {
    const records: CoachCallRecord[] = [];
    const callLog: CallLog = async (_t, _k, r) => void records.push(r);
    const gateway = new ScriptedGateway([withEvidence(["x"]), withEvidence(["y"])], usage);
    const res = await handleTutorRequest(await trainedBody(), env, ownerOpts({ callLog, gatewayFactory: () => gateway }));
    expect(res).toMatchObject({ status: 422, json: { error: "invalid_output" } });
    await res.after;
    // A run that failed closed still cost two calls; the record keeps their tokens and the check codes.
    expect(records[0]).toMatchObject({ status: "invalid_output", attempts: 2, input_tokens: 2000, output_tokens: 800, issue_codes: ["unknown_evidence_id", "unknown_evidence_id"] });
  });

  it("records failures too, and a failing log never fails the answer", async () => {
    const records: CoachCallRecord[] = [];
    const run = (g: ScriptedGateway, callLog: CallLog) => trainedBody().then((b) => handleTutorRequest(b, env, ownerOpts({ callLog, gatewayFactory: () => g })));
    const refused = await run(new ScriptedGateway([new GatewayError("refusal", "no")]), async (_t, _k, r) => void records.push(r));
    expect(refused.status).toBe(422);
    await refused.after;
    expect(records[0]).toMatchObject({ status: "refusal", attempts: 1, input_tokens: 0 });
    const failingLog = await run(new ScriptedGateway([output]), async () => Promise.reject(new Error("db down")));
    expect(failingLog.status).toBe(200);
    await expect(failingLog.after).resolves.toBeUndefined();
  });

  it("a provider that reports no usage still completes; the record carries zeros", async () => {
    const records: CoachCallRecord[] = [];
    const res = await handleTutorRequest(await trainedBody(), env, ownerOpts({ callLog: async (_t: string, _k: string, r: CoachCallRecord) => void records.push(r), gatewayFactory: () => new ScriptedGateway([output]) }));
    expect(res.status).toBe(200);
    await res.after;
    expect(records[0]).toMatchObject({ status: "ok", input_tokens: 0, output_tokens: 0, reasoning_tokens: 0 });
  });

  it("logs one structured line per question: latency, model, tokens, outcome; never the key, token, question or answer", async () => {
    const logs: CoachLogEntry[] = [];
    const gateway = new ScriptedGateway([modelAnswer({ conclusion: "PRIVATE ANSWER TEXT" })], usage);
    const res = await handleTutorRequest(await trainedBody("PRIVATE QUESTION TEXT"), env, ownerOpts({ log: (e: CoachLogEntry) => void logs.push(e), gatewayFactory: () => gateway }));
    await res.after;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ event: "coach_call", provider: "scripted", outcome: "ok", attempts: 1, input_tokens: 1000, output_tokens: 400, reasoning_tokens: 50, cost_usd: null, swap: false });
    expect(typeof logs[0]!.latency_ms).toBe("number");
    expect(JSON.stringify(logs)).not.toMatch(/PRIVATE|user-jwt|"k"|anon/);
  });

  it("answers without waiting for the record to be written", async () => {
    let written = false;
    const slowLog: CallLog = () => new Promise((resolve) => setTimeout(() => resolve(void (written = true)), 50));
    const res = await handleTutorRequest(await trainedBody(), env, ownerOpts({ callLog: slowLog, gatewayFactory: () => new ScriptedGateway([output]) }));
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
    const record = { provider: "openrouter", model: "m", prompt_version: "1", status: "ok", duration_ms: 1, attempts: 1, input_tokens: 1, output_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_tokens: 0, proposals: 0, rejected: 0, issue_codes: [], history_turns: 0 };
    await supabaseCallLog(env, impl)("user-jwt", "tk", record);
    expect(calls[0]!.url).toBe("https://proj.supabase.co/rest/v1/rpc/finish_coach_call");
    expect(calls[0]!.init.headers).toMatchObject({ apikey: "anon", authorization: "Bearer user-jwt" });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ p_ticket: "tk", p: record });
    const failing = (async () => ({ ok: false, status: 401 }) as Response) as unknown as typeof fetch;
    await expect(supabaseCallLog(env, failing)("t", "tk", record)).rejects.toThrow(/Call log failed/);
  });
});

// Reply context (an answer to a coach question) and the legacy wire alias.

/** The answer shape installed clients validate: they require followUpQuestions and tolerate extra keys. */
const legacyTexts = z.array(z.object({ text: z.string(), evidenceIds: z.array(z.string()) }));
const legacyAnswerSchema = z.object({
  output: z.object({
    message: z.string().max(700),
    followUpQuestions: z.array(z.string().max(160)).max(3),
    analysis: z.object({
      insights: legacyTexts.max(3),
      volumeFrequency: z.object({ observations: legacyTexts.max(4), imbalances: z.array(z.string()).max(3) }).nullable(),
      potentialIssues: legacyTexts.max(2),
      recommendations: legacyTexts.max(3),
    }),
    swapProposal: SwapProposalSchema.nullable(),
  }),
  flags: z.array(z.string()),
  retried: z.boolean(),
  model: z.object({ provider: z.string(), model: z.string(), promptVersion: z.string() }),
});

describe("reply context", () => {
  const closedReply = { question: "Qual objetivo?", kind: "closed", selectedOption: "Ganhar massa" };

  it("reaches the model next to the answer, which stays the request, and history stays separate", async () => {
    const gateway = new ScriptedGateway([output]);
    const history = [{ role: "user", text: "Meu progresso esta lento" }, { role: "coach", text: "Qual objetivo?" }];
    const res = await handleTutorRequest(await body({ request: "Ganhar massa", history, replyContext: closedReply }), env, ownerOpts({ gatewayFactory: () => gateway }));
    expect(res.status).toBe(200);
    expect(gateway.requests[0]!.request).toBe("Ganhar massa");
    expect(gateway.requests[0]!.replyContext).toEqual(closedReply);
    expect(gateway.requests[0]!.history).toEqual(history);
  });

  it("a free-text answer carries the question and kind but no selected option; old clients send none", async () => {
    const gateway = new ScriptedGateway([output, output]);
    const opts = ownerOpts({ gatewayFactory: () => gateway });
    const free = { question: "Como seu peso mudou?", kind: "open" };
    expect((await handleTutorRequest(await body({ request: "Perdi 2 kg", replyContext: free }), env, opts)).status).toBe(200);
    expect(gateway.requests[0]!.replyContext).toEqual(free);
    expect((await handleTutorRequest(await body(), env, opts)).status).toBe(200);
    expect(gateway.requests[1]!.replyContext).toBeUndefined();
    expect("replyContext" in gateway.requests[1]!).toBe(false);
  });

  it("is validated strictly before the question is counted or the model is called", async () => {
    let counted = 0;
    const gateway = new ScriptedGateway([output]);
    const quota = async () => (counted++, { ticket: "t", quota: QUOTA });
    const opts = ownerOpts({ quota, gatewayFactory: () => gateway });
    const long = (n: number) => "a".repeat(n);
    const bad: Array<[string, Record<string, unknown>, unknown]> = [
      ["question too long", {}, { question: long(161), kind: "open" }],
      ["question empty", {}, { question: "  ", kind: "open" }],
      ["selectedOption too long", { request: long(41) }, { question: "Q?", kind: "closed", selectedOption: long(41) }],
      ["selectedOption empty", {}, { question: "Q?", kind: "closed", selectedOption: "" }],
      ["invalid kind", {}, { question: "Q?", kind: "multi" }],
      ["selectedOption on an open question", { request: "x" }, { question: "Q?", kind: "open", selectedOption: "x" }],
      ["unknown key", {}, { question: "Q?", kind: "open", extra: 1 }],
      ["selectedOption is not the request", { request: "Manter peso" }, closedReply],
      ["not an object", {}, "Q?"],
      ["null", {}, null],
    ];
    for (const [name, over, replyContext] of bad) {
      const res = await handleTutorRequest(await body({ request: "x", ...over, replyContext }), env, opts);
      expect(res.status, name).toBe(400);
    }
    expect(counted).toBe(0);
    expect(gateway.requests).toHaveLength(0);
  });

  it("stays behind the same identity and plan checks, and a body user id grants nothing", async () => {
    const gateway = new ScriptedGateway([output]);
    const stranger = await handleTutorRequest(await body({ request: "Ganhar massa", replyContext: closedReply, userId: OWNER }), env, ownerOpts({ quota: async () => ({ refused: "plan_required", quota: QUOTA }), gatewayFactory: () => gateway }));
    expect(stranger.status).toBe(403);
    expect((await handleTutorRequest(await body({ request: "Ganhar massa", replyContext: closedReply }), env, { gatewayFactory: () => gateway })).status).toBe(401);
    expect(gateway.requests).toHaveLength(0);
  });

  it("is the same on the single repair attempt", async () => {
    const bad = modelAnswer({ evidenceIds: ["nope"] });
    const gateway = new ScriptedGateway([bad, output]);
    const res = await handleTutorRequest(await body({ request: "Ganhar massa", replyContext: closedReply }), env, ownerOpts({ gatewayFactory: () => gateway }));
    expect(res).toMatchObject({ status: 200, json: { retried: true } });
    expect(gateway.requests).toHaveLength(2);
    expect(gateway.requests[0]!.replyContext).toEqual(closedReply);
    expect(gateway.requests[1]!.replyContext).toEqual(closedReply);
    expect(gateway.requests[1]!.priorIssues?.length).toBeGreaterThan(0);
  });
});

describe("legacy wire alias for installed clients", () => {
  const followUps: Array<[string, TutorOutput["followUp"]]> = [
    ["no question", null],
    ["an open question", { question: "Como seu peso mudou?", kind: "open", options: null }],
    ["a closed question", { question: "Qual objetivo?", kind: "closed", options: ["Ganhar massa", "Manter peso"] }],
  ];

  for (const [name, followUp] of followUps) {
    it(`derives followUpQuestions after the checks for ${name}, and the previous client accepts the answer`, async () => {
      const gateway = new ScriptedGateway([modelAnswer({ followUp })]);
      const res = await handleTutorRequest(await body(), env, ownerOpts({ gatewayFactory: () => gateway }));
      expect(res.status).toBe(200);
      const wire = JSON.parse(JSON.stringify(res.json)) as { output: { followUp: unknown; followUpQuestions: string[] } };
      expect(wire.output.followUp).toEqual(followUp);
      expect(wire.output.followUpQuestions).toEqual(followUp ? [followUp.question] : []);
      expect(legacyAnswerSchema.safeParse(wire).success).toBe(true);
      // The new client keeps working on the same payload (the alias is an unknown key to it).
      expect(CoachAnswerSchema.safeParse(wire).data?.output.followUp).toEqual(followUp);
    });
  }

  it("is never asked of the model, and an invalid answer never reaches the alias", async () => {
    const gateway = new ScriptedGateway([modelAnswer({ followUp: { question: "Q?", kind: "closed", options: ["a", "A"] } })]);
    const res = await handleTutorRequest(await body(), env, ownerOpts({ gatewayFactory: () => gateway }));
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.json)).not.toContain("followUpQuestions");
  });
});
