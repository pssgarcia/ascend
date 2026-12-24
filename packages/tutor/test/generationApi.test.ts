import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GatewayError, GenerationViewSchema, type GenerationView } from "../src";
import {
  ScriptedGateway,
  createCoachObserver,
  handleGenerationRequest,
  inputFingerprint,
  generationRequestPath,
  parseGenerationRoute,
  type GenerationDeps,
  type GenerationRepository,
  type GenerationRoute,
  type ModelGateway,
  type TutorEnv,
} from "../src/server";
import { QUOTA, coachOutput, modelAnswer, world } from "./fixtures";

// The generation endpoints and the worker with a recording fake store: who may do what, what is written, when the model runs
// and what happens when things go wrong. The SQL lifecycle itself is proven against Postgres in supabase/test.

const OWNER = "d41da888-43c0-481c-ad30-9eacd9388724";
const STRANGER = "11111111-2222-3333-4444-555555555555";
const CHAT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MSG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const env: TutorEnv = { TUTOR_API_KEY: "k", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_ANON_KEY: "anon" };

let n = 0;
const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function view(over: Partial<GenerationView> = {}): GenerationView {
  return {
    generationId: newId(),
    chatId: CHAT,
    userMessageId: MSG,
    assistantMessageId: newId(),
    swapRecommendationId: newId(),
    status: "pending",
    attemptNo: 1,
    deadlineAt: new Date(Date.now() + 65_000).toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    finishedAt: null,
    errorCategory: null,
    delivered: false,
    deliveryExpired: false,
    result: null,
    ...over,
  };
}

/** A recording store. `overrides` replace single methods; every call is logged. */
function fakeStore(overrides: Partial<GenerationRepository> = {}) {
  const calls: string[] = [];
  let created: GenerationView | undefined;
  const finishes: Array<Parameters<GenerationRepository["finish"]>[0]> = [];
  const claims: string[] = [];
  const store: GenerationRepository = {
    async accept(a) {
      calls.push("accept");
      created = view({ chatId: a.chatId, userMessageId: a.userMessageId, generationId: a.generationId, assistantMessageId: a.assistantMessageId, swapRecommendationId: a.swapRecommendationId, deadlineAt: a.deadlineAt });
      return { outcome: "created", generation: created, quota: QUOTA };
    },
    async claim(_id, _user, token) {
      calls.push("claim");
      claims.push(token);
      return true;
    },
    async finish(a) {
      calls.push("finish");
      finishes.push(a);
      return "committed";
    },
    async retry(a) {
      calls.push("retry");
      created = view({ generationId: a.generationId, attemptNo: 2 });
      return { outcome: "created", generation: created, quota: QUOTA };
    },
    async get(id) {
      calls.push("get");
      return created && created.generationId === id ? created : null;
    },
    async ack() {
      calls.push("ack");
      return "ok";
    },
    ...overrides,
  };
  return { store, calls, finishes, claims, created: () => created };
}

const body = async (over: Record<string, unknown> = {}) => ({ chatId: CHAT, userMessageId: MSG, input: { request: "help me", context: await world().coach().buildContext(), ...over } });
const gatewayOf = (gateway: ModelGateway) => () => gateway;
const asOwner = async () => ({ id: OWNER });

function deps(store: GenerationRepository, gateway: ModelGateway, extra: Partial<GenerationDeps> = {}): GenerationDeps {
  return { env, repository: store, user: asOwner, gatewayFactory: gatewayOf(gateway), newId, ...extra };
}
const call = (route: GenerationRoute, b: unknown, d: GenerationDeps, auth: string | null = "Bearer jwt") => handleGenerationRequest(route, b, auth, d);
const CREATE: GenerationRoute = { kind: "create" };

describe("routes", () => {
  const id = "6f1c0b3e-8a52-4d1e-9d63-2f4a7c9e1b10";
  it("parses exactly the four endpoints and nothing else", () => {
    expect(parseGenerationRoute("POST", "/api/tutor/generations")).toEqual({ kind: "create" });
    expect(parseGenerationRoute("POST", "/api/tutor/generations/")).toEqual({ kind: "create" });
    expect(parseGenerationRoute("GET", `/api/tutor/generations/${id}`)).toEqual({ kind: "get", id });
    expect(parseGenerationRoute("POST", `/api/tutor/generations/${id}/ack`)).toEqual({ kind: "ack", id });
    expect(parseGenerationRoute("POST", `/api/tutor/generations/${id}/retry`)).toEqual({ kind: "retry", id });
    for (const [m, p] of [
      ["GET", "/api/tutor/generations"],
      ["POST", `/api/tutor/generations/${id}`],
      ["GET", `/api/tutor/generations/${id}/ack`],
      ["POST", "/api/tutor/generations/not-a-uuid"],
      ["POST", `/api/tutor/generations/${id}/other`],
      ["POST", `/api/tutor/generations/${id}/retry/x`],
      ["POST", "/api/tutor"],
      ["POST", "/api/other/generations"],
    ]) expect(parseGenerationRoute(m!, p!), `${m} ${p}`).toBeNull();
  });

  // PROD-1: behind vercel.json's rewrite the function may see the original URL or `/api/tutor-generations?path=<rest>`.
  it("dispatches :id, :id/ack and :id/retry from the original URL and from the rewritten one", () => {
    const dispatch = (method: string, url: string) => parseGenerationRoute(method, generationRequestPath(new URL(url, "https://x.test")));
    const cases: Array<[string, string, GenerationRoute]> = [
      ["POST", "/api/tutor/generations", { kind: "create" }],
      ["GET", `/api/tutor/generations/${id}`, { kind: "get", id }],
      ["POST", `/api/tutor/generations/${id}/ack`, { kind: "ack", id }],
      ["POST", `/api/tutor/generations/${id}/retry`, { kind: "retry", id }],
      ["POST", "/api/tutor-generations?path=", { kind: "create" }],
      ["GET", `/api/tutor-generations?path=${id}`, { kind: "get", id }],
      ["POST", `/api/tutor-generations?path=${id}/ack`, { kind: "ack", id }],
      ["POST", `/api/tutor-generations?path=${id}/retry`, { kind: "retry", id }],
      ["POST", `/api/tutor-generations?path=%2F${id}%2Fretry%2F`, { kind: "retry", id }],
    ];
    for (const [m, u, want] of cases) expect(dispatch(m, u), `${m} ${u}`).toEqual(want);
    for (const [m, u] of [
      ["GET", "/api/tutor-generations"],
      ["POST", `/api/tutor-generations?path=${id}/other`],
      ["POST", `/api/tutor-generations?path=../${id}/ack`],
      ["POST", `/api/tutor-generations?path=${id}/ack/x`],
    ] as const) expect(dispatch(m, u), `${m} ${u}`).toBeNull();
    // A real /api/tutor/generations… pathname always wins over a `path` query value.
    expect(dispatch("POST", `/api/tutor/generations/${id}/ack?path=${id}/retry`)).toEqual({ kind: "ack", id });
  });
});

describe("a request that fails validation or authentication writes nothing and runs no model", () => {
  const cases: Array<{ label: string; run: (d: GenerationDeps) => Promise<{ status: number }> }> = [
    { label: "no token", run: async (d) => call(CREATE, await body(), d, null) },
    { label: "a rejected token", run: async (d) => call(CREATE, await body(), { ...d, user: async () => "unauthorized" }) },
    { label: "an unavailable auth service", run: async (d) => call(CREATE, await body(), { ...d, user: async () => { throw new Error("down"); } }) },
    { label: "a body that is not an object", run: (d) => call(CREATE, "oops", d) },
    { label: "anchors that are not UUIDs", run: async (d) => call(CREATE, { ...(await body()), chatId: "chat-1" }, d) },
    { label: "a missing input", run: (d) => call(CREATE, { chatId: CHAT, userMessageId: MSG }, d) },
    { label: "an empty request", run: async (d) => call(CREATE, await body({ request: "" }), d) },
    { label: "a request over 2000 characters", run: async (d) => call(CREATE, await body({ request: "x".repeat(2001) }), d) },
    { label: "an invalid context", run: async (d) => call(CREATE, await body({ context: { nope: 1 } }), d) },
    { label: "a selectedOption that is not the user's text", run: async (d) => call(CREATE, await body({ request: "Perder gordura", replyContext: { question: "Q?", kind: "closed", selectedOption: "Ganhar massa" } }), d) },
    { label: "a malformed replyContext", run: async (d) => call(CREATE, await body({ replyContext: { question: "", kind: "open" } }), d) },
    { label: "an unusable provider setting", run: async (d) => call(CREATE, await body(), { ...d, gatewayFactory: () => { throw new Error("bad"); } }) },
    { label: "an ack without an assistant id", run: (d) => call({ kind: "ack", id: CHAT }, {}, d) },
    { label: "a retry with a bad body", run: (d) => call({ kind: "retry", id: CHAT }, { nope: true }, d) },
  ];
  for (const c of cases) {
    it(c.label, async () => {
      const s = fakeStore();
      const gateway = new ScriptedGateway([modelAnswer()]);
      const res = await c.run(deps(s.store, gateway));
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(s.calls).toEqual([]);
      expect(gateway.requests).toHaveLength(0);
    });
  }

  it("a user id in the body is ignored: identity comes from the token", async () => {
    const s = fakeStore();
    const seen: string[] = [];
    const store = { ...s.store, accept: async (a: Parameters<GenerationRepository["accept"]>[0]) => (seen.push(a.userId), s.store.accept(a)) };
    await call(CREATE, { ...(await body()), userId: STRANGER, user_id: STRANGER }, deps(store, new ScriptedGateway([modelAnswer()])));
    expect(seen).toEqual([OWNER]);
  });
});

describe("create: 202 first, the model keeps running after it", () => {
  it("answers 202 without waiting for the model; the worker is already running and finishes with a validated answer", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let modelCalls = 0;
    const gateway: ModelGateway = {
      info: { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash-1017", promptVersion: "v1" },
      generate: async () => {
        modelCalls++;
        await gate;
        return { output: modelAnswer({ conclusion: "done" }) };
      },
    };
    const s = fakeStore();
    const res = await call(CREATE, await body(), deps(s.store, gateway));
    expect(res.status).toBe(202);
    expect(res.json).toMatchObject({ chatId: CHAT, userMessageId: MSG, status: "pending" });
    expect((res.json as { generationId: string }).generationId).toBe(s.created()!.generationId);
    // An already-invoked promise (not a function to call later), and the model run is not awaited by the response.
    expect(res.background).toBeInstanceOf(Promise);
    await new Promise((r) => setTimeout(r, 10));
    expect(s.calls).toEqual(["accept", "claim"]);
    expect(modelCalls).toBe(1);
    expect(s.finishes).toHaveLength(0);
    release();
    await res.background;
    expect(s.calls).toEqual(["accept", "claim", "finish"]);
    const finish = s.finishes[0]!;
    expect(finish.claimToken).toBe(s.claims[0]);
    expect(finish.errorCategory).toBeNull();
    expect(finish.result).toMatchObject({ output: { message: "Done" }, flags: [], retried: false });
    expect(finish.metrics).toMatchObject({ status: "ok", attempts: 1, history_turns: 0 });
  });

  it("the accepted row carries the requested model, the schema version and a lease past the function's own duration", async () => {
    const s = fakeStore();
    const accepts: Array<Parameters<GenerationRepository["accept"]>[0]> = [];
    const store = { ...s.store, accept: async (a: Parameters<GenerationRepository["accept"]>[0]) => (accepts.push(a), s.store.accept(a)) };
    const start = 1_800_000_000_000;
    const res = await call(CREATE, await body(), deps(store, new ScriptedGateway([modelAnswer()]), { startedAtMs: start, now: () => start + 100 }));
    await res.background;
    const a = accepts[0]!;
    expect(a).toMatchObject({ userId: OWNER, chatId: CHAT, userMessageId: MSG, schemaVersion: "coach.followup.v1", dailyLimit: null });
    expect(a.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(a.requestedModel).toBe("scripted");
    // start + 60 s function duration + 5 s settlement margin.
    expect(Date.parse(a.deadlineAt)).toBe(start + 65_000);
  });

  it("an earlier platform deadline shortens both the lease and the model budget", async () => {
    const s = fakeStore();
    const accepts: Array<Parameters<GenerationRepository["accept"]>[0]> = [];
    const store = { ...s.store, accept: async (a: Parameters<GenerationRepository["accept"]>[0]) => (accepts.push(a), s.store.accept(a)) };
    const start = 1_800_000_000_000;
    const executions: Array<number | undefined> = [];
    const gateway: ModelGateway = { info: { provider: "s", model: "m", promptVersion: "v" }, generate: async (_r, ex) => (executions.push(ex?.deadlineMs), { output: modelAnswer() }) };
    const res = await call(CREATE, await body(), deps(store, gateway, { startedAtMs: start, now: () => start, platformDeadlineMs: start + 20_000 }));
    await res.background;
    expect(Date.parse(accepts[0]!.deadlineAt)).toBe(start + 25_000);
    expect(executions).toEqual([start + 17_000]);
  });

  it("only a newly created attempt runs: a replay of the same send returns state and starts no worker", async () => {
    const existing = view({ status: "processing" });
    const s = fakeStore({ accept: async () => ({ outcome: "existing", generation: existing }) });
    const gateway = new ScriptedGateway([modelAnswer()]);
    const res = await call(CREATE, await body(), deps(s.store, gateway));
    expect(res.status).toBe(202);
    expect(res.json).toMatchObject({ generationId: existing.generationId, status: "processing" });
    expect(res.background).toBeUndefined();
    expect(gateway.requests).toHaveLength(0);
  });

  it("a created attempt answers 202 with what is left of the quota", async () => {
    const s = fakeStore();
    const res = await call(CREATE, await body(), deps(s.store, new ScriptedGateway([modelAnswer()])));
    expect(res.status).toBe(202);
    expect(res.json).toMatchObject(QUOTA);
    await res.background;
  });

  it("a plan without the coach is 403 plan_required, a used-up quota 429 with the renewal time; no model runs", async () => {
    const empty = { left: 0, left_30d: 0, bonus_left: 0, renews_at: QUOTA.renews_at };
    for (const [outcome, status, error] of [["plan_required", 403, "plan_required"], ["over_quota", 429, "quota_exceeded"]] as const) {
      const s = fakeStore({ accept: async () => ({ outcome, quota: empty }) });
      const gateway = new ScriptedGateway([modelAnswer()]);
      const res = await call(CREATE, await body(), deps(s.store, gateway));
      expect(res).toMatchObject({ status, json: { error, ...empty } });
      expect(res.background).toBeUndefined();
      expect(gateway.requests).toHaveLength(0);
      const r = fakeStore({ get: async () => view({ status: "failed", errorCategory: "timeout" }), retry: async () => ({ outcome, quota: empty }) });
      expect((await call({ kind: "retry", id: CHAT }, await body(), deps(r.store, gateway))).status).toBe(status);
    }
  });

  it("a stranger's get finds nothing: the store predicates on the verified user id", async () => {
    const s = fakeStore();
    const res = await call({ kind: "get", id: CHAT }, undefined, deps(s.store, new ScriptedGateway([modelAnswer()]), { user: async () => ({ id: STRANGER }) }));
    expect(res.status).toBe(404);
  });

  it("maps refused admissions: changed content, a busy chat", async () => {
    for (const [outcome, status] of [["fingerprint_conflict", 409], ["active_conflict", 409]] as const) {
      const s = fakeStore({ accept: async () => ({ outcome }) });
      const gateway = new ScriptedGateway([modelAnswer()]);
      const res = await call(CREATE, await body(), deps(s.store, gateway));
      expect(res.status).toBe(status);
      expect(res.background).toBeUndefined();
      expect(gateway.requests).toHaveLength(0);
    }
  });

  it("the same input gives the same fingerprint whatever the key order, a different input a different one", async () => {
    const context = await world().coach().buildContext();
    const a = inputFingerprint({ request: "x", context, history: [{ role: "user", text: "a" }] });
    const reordered = inputFingerprint({ history: [{ text: "a", role: "user" }], context: JSON.parse(JSON.stringify(context)), request: "x" } as never);
    expect(reordered).toBe(a);
    expect(inputFingerprint({ request: "y", context })).not.toBe(a);
    expect(inputFingerprint({ request: "x", context, replyContext: { question: "q", kind: "open" } })).not.toBe(inputFingerprint({ request: "x", context }));
  });
});

describe("the worker: failures, deadline and an unclear commit", () => {
  const failing = (e: unknown) => ({ info: { provider: "openrouter", model: "m", promptVersion: "v" }, generate: async () => { throw e; } }) as ModelGateway;

  it.each([
    ["provider_billing", "provider_billing"],
    ["provider_bad_request", "provider_bad_request"],
    ["provider_auth", "provider_auth"],
    ["provider_rate_limited", "provider_rate_limited"],
    ["rate_limited", "provider_rate_limited"],
    ["provider_unavailable", "provider_unavailable"],
    ["provider_policy", "provider_policy"],
    ["timeout", "timeout"],
    ["unparseable", "unparseable"],
    ["invalid_output", "invalid_output"],
    ["refusal", "refusal"],
    ["truncated", "truncated"],
    ["api", "api"],
  ] as const)("a %s gateway failure is stored as %s with a settled ticket", async (code, stored) => {
    const s = fakeStore();
    const res = await call(CREATE, await body(), deps(s.store, failing(new GatewayError(code, "UPSTREAM sk-LEAK https://x.invalid"))));
    await res.background;
    expect(s.finishes).toHaveLength(1);
    expect(s.finishes[0]).toMatchObject({ result: null, errorCategory: stored, metrics: { status: stored } });
    expect(JSON.stringify(s.finishes[0])).not.toMatch(/LEAK|x\.invalid/);
  });

  it("an unexpected bug is stored as internal, never as the raw error", async () => {
    const s = fakeStore();
    const res = await call(CREATE, await body(), deps(s.store, failing(new TypeError("secret detail"))));
    await res.background;
    expect(s.finishes[0]).toMatchObject({ result: null, errorCategory: "internal" });
    expect(JSON.stringify(s.finishes[0])).not.toContain("secret detail");
  });

  it("slow auth or storage leave a shortened model budget; none left means a timeout without a model call", async () => {
    const s = fakeStore();
    const gateway = new ScriptedGateway([modelAnswer()]);
    const start = 1_800_000_000_000;
    // The invocation is already 58 s old when accept returns: past the 57 s model cutoff.
    const res = await call(CREATE, await body(), deps(s.store, gateway, { startedAtMs: start, now: () => start + 58_000 }));
    await res.background;
    expect(gateway.requests).toHaveLength(0);
    expect(s.finishes[0]).toMatchObject({ result: null, errorCategory: "timeout" });
  });

  it("a claim lost to another transaction runs no model", async () => {
    const s = fakeStore({ claim: async () => false });
    const gateway = new ScriptedGateway([modelAnswer()]);
    const res = await call(CREATE, await body(), deps(s.store, gateway));
    await res.background;
    expect(gateway.requests).toHaveLength(0);
    expect(s.finishes).toHaveLength(0);
  });

  it("a store that fails to claim leaves the lease to settle the row (no model, no rejection)", async () => {
    const s = fakeStore({ claim: async () => { throw new Error("db down"); } });
    const gateway = new ScriptedGateway([modelAnswer()]);
    const res = await call(CREATE, await body(), deps(s.store, gateway));
    await expect(res.background).resolves.toBeUndefined();
    expect(gateway.requests).toHaveLength(0);
  });

  it("an unclear commit rereads and finds the terminal row: the model is never called again", async () => {
    let finishCalls = 0;
    const s = fakeStore({
      finish: async (a) => {
        finishCalls++;
        // The write went through but its answer was lost.
        s.finishes.push(a);
        throw new Error("connection reset");
      },
      get: async () => view({ status: "completed" }),
    });
    const gateway = new ScriptedGateway([modelAnswer(), modelAnswer()]);
    const res = await call(CREATE, await body(), deps(s.store, gateway, { sleep: async () => {} }));
    await res.background;
    expect(finishCalls).toBe(1);
    expect(gateway.requests).toHaveLength(1);
  });

  it("a commit that keeps failing is retried with the SAME terminal write, three times, and the model still runs once", async () => {
    let finishCalls = 0;
    const sleeps: number[] = [];
    const s = fakeStore({
      finish: async () => {
        finishCalls++;
        throw new Error("db unavailable");
      },
      get: async () => view({ status: "processing" }),
    });
    const gateway = new ScriptedGateway([modelAnswer(), modelAnswer()]);
    const res = await call(CREATE, await body(), deps(s.store, gateway, { sleep: async (ms) => void sleeps.push(ms) }));
    await expect(res.background).resolves.toBeUndefined();
    expect(finishCalls).toBe(3);
    expect(sleeps).toEqual([200, 400, 800]);
    expect(gateway.requests).toHaveLength(1);
  });

  it("a fenced-out finish (the lease already settled the row) is a no-op, not an error", async () => {
    const s = fakeStore({ finish: async () => "ignored" });
    const res = await call(CREATE, await body(), deps(s.store, new ScriptedGateway([modelAnswer()])));
    await expect(res.background).resolves.toBeUndefined();
  });
});

describe("get, ack and retry never run a model on their own", () => {
  it("GET returns the validated view with a safe error object for a failed attempt; unknown ids are 404", async () => {
    const failed = view({ status: "failed", errorCategory: "provider_billing", finishedAt: new Date().toISOString() });
    const gateway = new ScriptedGateway([modelAnswer()]);
    const s = fakeStore({ get: async (id) => (id === failed.generationId ? failed : null) });
    const ok = await call({ kind: "get", id: failed.generationId }, undefined, deps(s.store, gateway));
    expect(ok.status).toBe(200);
    expect(GenerationViewSchema.safeParse(ok.json).success).toBe(true);
    expect(ok.json).toMatchObject({ status: "failed", error: { category: "provider_billing", message: "The coach is temporarily unavailable; try again later" } });
    expect((await call({ kind: "get", id: newId() }, undefined, deps(s.store, gateway))).status).toBe(404);
    expect(gateway.requests).toHaveLength(0);
  });

  it("GET of a completed attempt returns the stored answer, or delivery metadata after the ack", async () => {
    const answer = { output: coachOutput({ message: "saved" }), flags: [], retried: false, model: { provider: "p", model: "m", promptVersion: "1" } };
    const done = view({ status: "completed", finishedAt: new Date().toISOString(), result: answer });
    const delivered = { ...done, result: null, delivered: true };
    const gateway = new ScriptedGateway([]);
    const a = await call({ kind: "get", id: done.generationId }, undefined, deps(fakeStore({ get: async () => done }).store, gateway));
    expect(a.json).toMatchObject({ status: "completed", result: { output: { message: "saved" } } });
    const b = await call({ kind: "get", id: done.generationId }, undefined, deps(fakeStore({ get: async () => delivered }).store, gateway));
    expect(b.json).toMatchObject({ status: "completed", delivered: true, result: null, error: null });
    expect(gateway.requests).toHaveLength(0);
  });

  it("ACK answers 204, is 404 for a wrong id or owner, and runs nothing", async () => {
    const gateway = new ScriptedGateway([]);
    const s = fakeStore();
    expect((await call({ kind: "ack", id: newId() }, { assistantMessageId: newId() }, deps(s.store, gateway))).status).toBe(204);
    const missing = fakeStore({ ack: async () => "not_found" });
    expect((await call({ kind: "ack", id: newId() }, { assistantMessageId: newId() }, deps(missing.store, gateway))).status).toBe(404);
    expect(gateway.requests).toHaveLength(0);
  });

  it("retry: only for the stored anchors, creating one child that runs once; a replay returns state without a worker", async () => {
    const failed = view({ status: "failed", errorCategory: "timeout", finishedAt: new Date().toISOString() });
    const gateway = new ScriptedGateway([modelAnswer({ conclusion: "second try" })]);
    const s = fakeStore({ get: async (id) => (id === failed.generationId ? failed : null) });
    const res = await call({ kind: "retry", id: failed.generationId }, await body(), deps(s.store, gateway));
    expect(res.status).toBe(202);
    expect(res.background).toBeInstanceOf(Promise);
    await res.background;
    expect(s.finishes[0]).toMatchObject({ errorCategory: null, result: { output: { message: "Second try" } } });
    // Anchors that do not match the stored request are refused before anything is written.
    const other = fakeStore({ get: async () => failed });
    const mismatch = await call({ kind: "retry", id: failed.generationId }, { ...(await body()), userMessageId: newId() }, deps(other.store, gateway));
    expect(mismatch.status).toBe(409);
    expect(other.calls).toEqual([]);
    // Existing / stale: state only.
    const again = fakeStore({ get: async () => failed, retry: async () => ({ outcome: "existing", generation: view({ attemptNo: 2, status: "processing" }) }) });
    const replay = await call({ kind: "retry", id: failed.generationId }, await body(), deps(again.store, gateway));
    expect(replay.status).toBe(202);
    expect(replay.background).toBeUndefined();
    for (const [outcome, status] of [["not_found", 404], ["active_conflict", 409]] as const) {
      const r = fakeStore({ get: async () => failed, retry: async () => ({ outcome }) });
      expect((await call({ kind: "retry", id: failed.generationId }, await body(), deps(r.store, gateway))).status).toBe(status);
    }
    const notFailed = fakeStore({ get: async () => failed, retry: async () => ({ outcome: "not_failed", generation: view() }) });
    expect((await call({ kind: "retry", id: failed.generationId }, await body(), deps(notFailed.store, gateway))).status).toBe(409);
  });
});

describe("what the stage log may say", () => {
  it("carries the random generation id, status and categories, and no chat, message or user id, payload or fingerprint", async () => {
    const lines: string[] = [];
    const observer = createCoachObserver({ requestId: "0b7d8c1e-5a44-4f0b-8f6a-3c1d2e9f7a21", now: Date.now, startedAtMs: Date.now(), sink: (l) => lines.push(l) });
    const s = fakeStore();
    const res = await call(CREATE, await body({ request: "private training note" }), deps(s.store, new ScriptedGateway([modelAnswer({ conclusion: "private answer text" })]), { observer }));
    await res.background;
    const text = lines.join("\n");
    for (const forbidden of [CHAT, MSG, OWNER, "private training note", "private answer text", "Bearer", inputFingerprint({ request: "private training note", context: (await body()).input.context as never })]) expect(text).not.toContain(forbidden);
    const events = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(events.find((e) => e.stage === "generation_accept" && e.phase === "end")).toMatchObject({ generation_id: s.created()!.generationId, generation_status: "pending" });
    expect(events.find((e) => e.stage === "generation_claim" && e.phase === "end")).toMatchObject({ generation_status: "processing" });
    expect(events.find((e) => e.stage === "generation_finish" && e.phase === "end")).toMatchObject({ generation_status: "completed" });
  });
});

describe("the executor never ties the model to a client signal", () => {
  it("neither the handlers nor the dispatcher read a request signal", () => {
    for (const file of ["packages/tutor/src/generations.ts", "apps/api/src/vercel-tutor-generations.ts", "apps/api/src/coachHttp.ts"]) {
      // Code only: the files explain this rule in comments, which would match their own words.
      const src = readFileSync(join(__dirname, "../../..", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(src, file).not.toMatch(/request\.signal|req\.signal|\.signal\b/);
      expect(src, file).not.toMatch(/AbortController/);
    }
  });
});
