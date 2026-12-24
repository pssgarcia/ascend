import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { GatewayError } from "../../packages/tutor/src/gateway";
import { modelAnswer } from "../../packages/tutor/test/fixtures";
import { world } from "../../packages/tutor/test/fixtures";
import {
  ScriptedGateway,
  createGenerationRepository,
  handleGenerationRequest,
  postgrestRpc,
  type GenerationDeps,
  type GenerationRoute,
  type GenerationRpc,
  type ModelGateway,
} from "../../packages/tutor/src/server";
import { as, migratedDb } from "./db";

// The real handlers and worker (packages/tutor) over the REAL SQL functions of migration 0014, through the same RPC
// repository the deployment uses; only the model and the clock are scripted. This is the end-to-end proof of the mailbox
// lifecycle: duplicates, crashes, leases, retries, delivery and quota. PGlite is one connection: "concurrency" here means
// repeated and interleaved calls, not parallel transactions.

const OWNER = "d41da888-43c0-481c-ad30-9eacd9388724";
const env = { TUTOR_API_KEY: "k", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_ANON_KEY: "anon" };

let db: PGlite;
let second: string;
beforeAll(async () => {
  db = await migratedDb();
  await db.query("insert into auth.users (id, email) values ($1, 'owner@example.com')", [OWNER]);
  second = crypto.randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'second@example.com')", [second]);
  // The coach is a Pro feature (0017): Pro launched and both accounts on Pro.
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
  for (const id of [OWNER, second]) await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [id]);
}, 60_000);

/** The PostgREST named-parameter call, executed on PGlite as the service role. */
const pgliteRpc: GenerationRpc = (fn, args) =>
  as(db, "service", async (tx) => {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
    const params = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
    return (await tx.query<{ r: unknown }>(sql, params)).rows[0]!.r;
  });

const repository = createGenerationRepository(pgliteRpc);
const uuid = () => crypto.randomUUID();
const context = await world().coach().buildContext();
const input = (request = "help me", extra: Record<string, unknown> = {}) => ({ request, context, ...extra });
const gatewayOf = (g: ModelGateway) => () => g;
const deps = (g: ModelGateway, extra: Partial<GenerationDeps> = {}, user = OWNER): GenerationDeps => ({ env, repository, user: async () => ({ id: user }), gatewayFactory: gatewayOf(g), sleep: async () => {}, ...extra });
const send = (route: GenerationRoute, body: unknown, d: GenerationDeps) => handleGenerationRequest(route, body, "Bearer jwt", d);
const create = (chatId: string, userMessageId: string, inp: unknown, d: GenerationDeps) => send({ kind: "create" }, { chatId, userMessageId, input: inp }, d);
const get = (id: string, d: GenerationDeps) => send({ kind: "get", id }, undefined, d);
const usage = async (user: string) => (await db.query<{ calls: number; refunds: number }>("select coalesce(sum(calls),0)::int as calls, coalesce(sum(refunds),0)::int as refunds from public.coach_usage where user_id = $1", [user])).rows[0]!;
const count = async (sql: string, p: unknown[] = []) => Number((await db.query<{ n: string }>(sql, p)).rows[0]!.n);
const idOf = (r: { json?: unknown }) => (r.json as { generationId: string }).generationId;
const scripted = (...o: Array<Parameters<typeof modelAnswer>[0] | Error>) => new ScriptedGateway(o.map((x) => (x instanceof Error ? x : modelAnswer(x))));

describe("send, close the app, come back: the answer is in the mailbox", () => {
  it("create answers 202, the worker completes, GET returns the answer, ACK clears it, GET then reports delivery", async () => {
    const chat = uuid();
    const msg = uuid();
    const gateway = scripted({ conclusion: "Aqui esta sua resposta" });
    const d = deps(gateway);
    const res = await create(chat, msg, input(), d);
    expect(res.status).toBe(202);
    const id = idOf(res);
    await res.background;
    const polled = await get(id, d);
    expect(polled).toMatchObject({ status: 200, json: { status: "completed", error: null, delivered: false, result: { output: { message: "Aqui esta sua resposta" } }, userMessageId: msg, chatId: chat } });
    const view = polled.json as { assistantMessageId: string; swapRecommendationId: string };
    // The ids the client will materialize with were chosen at acceptance and never change.
    expect(((await get(id, d)).json as typeof view).assistantMessageId).toBe(view.assistantMessageId);
    expect((await send({ kind: "ack", id }, { assistantMessageId: view.assistantMessageId }, d)).status).toBe(204);
    expect((await send({ kind: "ack", id }, { assistantMessageId: view.assistantMessageId }, d)).status).toBe(204);
    expect((await get(id, d)).json).toMatchObject({ status: "completed", delivered: true, deliveryExpired: false, result: null });
    expect(gateway.requests).toHaveLength(1);
  });

  it("the same send posted again (lost 202, double tap) never runs the model twice nor counts twice", async () => {
    const chat = uuid();
    const msg = uuid();
    const gateway = scripted({ conclusion: "once" }, { conclusion: "twice" });
    const d = deps(gateway);
    const before = await usage(OWNER);
    const first = await create(chat, msg, input(), d);
    const replay = await create(chat, msg, input(), d);
    expect(idOf(replay)).toBe(idOf(first));
    expect(first.background).toBeInstanceOf(Promise);
    expect(replay.background).toBeUndefined();
    await first.background;
    const third = await create(chat, msg, input(), d);
    expect(third.status).toBe(202);
    expect(third.json).toMatchObject({ status: "completed" });
    expect(third.background).toBeUndefined();
    expect(gateway.requests).toHaveLength(1);
    expect((await usage(OWNER)).calls).toBe(before.calls + 1);
  });

  it("the same send with different content is a 409 and changes nothing", async () => {
    const chat = uuid();
    const msg = uuid();
    const gateway = scripted({ conclusion: "a" }, { conclusion: "b" });
    const d = deps(gateway);
    await (await create(chat, msg, input("first"), d)).background;
    const changed = await create(chat, msg, input("something else"), d);
    expect(changed.status).toBe(409);
    expect(gateway.requests).toHaveLength(1);
  });

  it("two chats run independently; a second send in a busy chat is refused", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: ModelGateway = { info: { provider: "s", model: "m", promptVersion: "v" }, generate: async () => (await gate, { output: modelAnswer() }) };
    const d = deps(slow);
    const chatA = uuid();
    const a = await create(chatA, uuid(), input(), d);
    const b = await create(uuid(), uuid(), input(), d);
    expect([a.status, b.status]).toEqual([202, 202]);
    const busy = await create(chatA, uuid(), input("another"), d);
    expect(busy.status).toBe(409);
    expect((await get(idOf(a), d)).json).toMatchObject({ status: "processing" });
    release();
    await Promise.all([a.background, b.background]);
    expect((await get(idOf(a), d)).json).toMatchObject({ status: "completed" });
    expect((await get(idOf(b), d)).json).toMatchObject({ status: "completed" });
  });
});

describe("provider failure, then one explicit retry", () => {
  it("a stored failure refunds the question once; the manual retry makes one new attempt for the same message and no extra user bubble", async () => {
    const chat = uuid();
    const msg = uuid();
    const gateway = scripted(new GatewayError("provider_billing", "Synthetic upstream credit admission failure"), { conclusion: "second try works" });
    const d = deps(gateway);
    const before = await usage(OWNER);
    const first = await create(chat, msg, input(), d);
    await first.background;
    const failedId = idOf(first);
    const failed = await get(failedId, d);
    expect(failed.json).toMatchObject({ status: "failed", errorCategory: "provider_billing", error: { category: "provider_billing", message: "The coach is temporarily unavailable; try again later" }, result: null });
    expect(JSON.stringify(failed.json)).not.toMatch(/Synthetic upstream/);
    expect(await usage(OWNER)).toEqual({ calls: before.calls, refunds: before.refunds + 1 });

    const retry = await send({ kind: "retry", id: failedId }, { chatId: chat, userMessageId: msg, input: input("help me (fresh context)") }, d);
    expect(retry.status).toBe(202);
    expect(retry.json).toMatchObject({ chatId: chat, userMessageId: msg });
    expect(idOf(retry)).not.toBe(failedId);
    // A lost 202 repeated: the same child, no second worker.
    const again = await send({ kind: "retry", id: failedId }, { chatId: chat, userMessageId: msg, input: input("help me (fresh context)") }, d);
    expect(idOf(again)).toBe(idOf(retry));
    expect(again.background).toBeUndefined();
    await retry.background;
    expect((await get(idOf(retry), d)).json).toMatchObject({ status: "completed", attemptNo: 2, result: { output: { message: "Second try works" } } });
    // The original create key now points at the current attempt: it can never start another execution.
    const replay = await create(chat, msg, input(), d);
    expect(idOf(replay)).toBe(idOf(retry));
    expect(gateway.requests).toHaveLength(2);
    expect(await count("select count(*) as n from public.coach_generations where user_message_id = $1", [msg])).toBe(2);
  });

  it("a stale retry names an old failed attempt: it returns the current one and creates no grandchild", async () => {
    const chat = uuid();
    const msg = uuid();
    const gateway = scripted(new GatewayError("timeout", "x"), new GatewayError("timeout", "y"), { conclusion: "third" });
    const d = deps(gateway);
    const first = await create(chat, msg, input(), d);
    await first.background;
    const second_ = await send({ kind: "retry", id: idOf(first) }, { chatId: chat, userMessageId: msg, input: input() }, d);
    await second_.background;
    const stale = await send({ kind: "retry", id: idOf(first) }, { chatId: chat, userMessageId: msg, input: input() }, d);
    expect(idOf(stale)).toBe(idOf(second_));
    expect(stale.background).toBeUndefined();
    const third = await send({ kind: "retry", id: idOf(second_) }, { chatId: chat, userMessageId: msg, input: input() }, d);
    expect(third.status).toBe(202);
    await third.background;
    expect(await count("select count(*) as n from public.coach_generations where user_message_id = $1", [msg])).toBe(3);
  });

  it("a retry of an attempt that did not fail, or with other anchors, is refused", async () => {
    const chat = uuid();
    const msg = uuid();
    const d = deps(scripted({ conclusion: "ok" }));
    const done = await create(chat, msg, input(), d);
    await done.background;
    expect((await send({ kind: "retry", id: idOf(done) }, { chatId: chat, userMessageId: msg, input: input() }, d)).status).toBe(409);
    expect((await send({ kind: "retry", id: idOf(done) }, { chatId: chat, userMessageId: uuid(), input: input() }, d)).status).toBe(409);
    expect((await send({ kind: "retry", id: uuid() }, { chatId: chat, userMessageId: msg, input: input() }, d)).status).toBe(404);
  });
});

describe("a worker that never finishes: the lease turns it into a recoverable failure", () => {
  it("a killed invocation (no terminal write) reads as failed(generation_expired) after the lease, never as endless processing", async () => {
    const chat = uuid();
    const msg = uuid();
    // The worker starts a model call that never returns: the invocation is "killed" there. The lease was set from an
    // invocation that started 70 s ago, so it has already passed.
    const hang: ModelGateway = { info: { provider: "s", model: "m", promptVersion: "v" }, generate: () => new Promise(() => {}) };
    const longAgo = Date.now() - 70_000;
    const res = await create(chat, msg, input(), deps(hang, { startedAtMs: longAgo, now: () => longAgo + 1 }));
    expect(res.status).toBe(202);
    // Never awaited: the process is gone. Poll as the app would after reopening.
    const d = deps(scripted({ conclusion: "unused" }));
    const polled = await get(idOf(res), d);
    expect(polled.json).toMatchObject({ status: "failed", errorCategory: "generation_expired", error: { category: "generation_expired" }, result: null });
    expect(await usage(OWNER)).toMatchObject({ refunds: expect.any(Number) });
    // Reading again is idempotent and the ticket was settled once.
    expect((await get(idOf(res), d)).json).toMatchObject({ status: "failed", errorCategory: "generation_expired" });
    expect(await count("select count(*) as n from public.coach_calls where status = 'generation_expired' and user_id = $1", [OWNER])).toBeGreaterThanOrEqual(1);
  });

  it("a result that arrives after the lease passed is fenced out and never replaces the failure", async () => {
    const chat = uuid();
    const msg = uuid();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const late: ModelGateway = { info: { provider: "s", model: "m", promptVersion: "v" }, generate: async () => (await gate, { output: modelAnswer({ conclusion: "too late" }) }) };
    const longAgo = Date.now() - 70_000;
    // The lease (start + 65 s) has already passed when the worker is accepted; the model is then slow.
    const res = await create(chat, msg, input(), deps(late, { startedAtMs: longAgo, now: () => longAgo + 1 }));
    const polled = await get(idOf(res), deps(scripted()));
    expect(polled.json).toMatchObject({ status: "failed", errorCategory: "generation_expired" });
    release();
    await res.background;
    expect((await get(idOf(res), deps(scripted()))).json).toMatchObject({ status: "failed", errorCategory: "generation_expired", result: null });
  });

  it("a fresh send in a chat whose previous attempt expired is accepted (an expired row never blocks)", async () => {
    const chat = uuid();
    const hang: ModelGateway = { info: { provider: "s", model: "m", promptVersion: "v" }, generate: () => new Promise(() => {}) };
    const longAgo = Date.now() - 70_000;
    await create(chat, uuid(), input(), deps(hang, { startedAtMs: longAgo, now: () => longAgo + 1 }));
    const next = await create(chat, uuid(), input("next"), deps(scripted({ conclusion: "fine" })));
    expect(next.status).toBe(202);
    await next.background;
  });
});

describe("ownership", () => {
  it("another account (even an allowed one) cannot read, ack or retry someone else's generation", async () => {
    const chat = uuid();
    const msg = uuid();
    const mine = deps(scripted({ conclusion: "private answer" }));
    const res = await create(chat, msg, input(), mine);
    await res.background;
    const id = idOf(res);
    const theirs = deps(scripted(), {}, second);
    expect((await get(id, theirs)).status).toBe(404);
    const view = (await get(id, mine)).json as { assistantMessageId: string };
    expect((await send({ kind: "ack", id }, { assistantMessageId: view.assistantMessageId }, theirs)).status).toBe(404);
    expect((await send({ kind: "retry", id }, { chatId: chat, userMessageId: msg, input: input() }, theirs)).status).toBe(404);
    // And the owner still has the answer (their ack was not consumed by the stranger).
    expect((await get(id, mine)).json).toMatchObject({ result: { output: { message: "Private answer" } } });
  });
});

describe("the plan and the daily limit (0017)", () => {
  it("refuses a Free account with 403 plan_required before anything is stored or run", async () => {
    const user = uuid();
    await db.query("insert into auth.users (id, email) values ($1, $2)", [user, `${user}@example.com`]);
    const gateway = scripted({ conclusion: "a" });
    const res = await create(uuid(), uuid(), input(), deps(gateway, {}, user));
    expect(res).toMatchObject({ status: 403, json: { error: "plan_required", left: 0, bonus_left: 0 } });
    expect(res.background).toBeUndefined();
    expect(gateway.requests).toHaveLength(0);
    expect(await count("select count(*) as n from public.coach_generation_requests where user_id = $1", [user])).toBe(0);
  });

  it("stops a send over the limit with a 429 and the renewal time, and stores nothing", async () => {
    const user = uuid();
    await db.query("insert into auth.users (id, email) values ($1, $2)", [user, `${user}@example.com`]);
    await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [user]);
    const d = { ...deps(scripted({ conclusion: "a" }, { conclusion: "b" }), {}, user), env: { ...env, COACH_DAILY_LIMIT: "1" } };
    const first = await create(uuid(), uuid(), input(), d);
    expect(first.status).toBe(202);
    expect(first.json).toMatchObject({ left: 0, left_30d: 149, bonus_left: 0 });
    await first.background;
    const over = await create(uuid(), uuid(), input(), d);
    expect(over).toMatchObject({ status: 429, json: { error: "quota_exceeded", left: 0, renews_at: expect.stringMatching(/T03:00:00\.000Z$/) } });
    expect(over.background).toBeUndefined();
    expect(await count("select count(*) as n from public.coach_generation_requests where user_id = $1", [user])).toBe(1);
  });
});

describe("the PostgREST adapter", () => {
  it("calls the project's own rpc endpoint with the service key, and an error never echoes the response body", async () => {
    const seen: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return seen.length === 1 ? new Response(JSON.stringify("ok"), { status: 200 }) : new Response('{"message":"leaks p_user_id"}', { status: 500 });
    }) as unknown as typeof fetch;
    const rpc = postgrestRpc("https://proj.supabase.co/", "service-key-123", fetchImpl);
    expect(await rpc("coach_gen_ack", { p_generation_id: "g", p_user_id: "u", p_assistant_message_id: "a" })).toBe("ok");
    expect(seen[0]).toMatchObject({ url: "https://proj.supabase.co/rest/v1/rpc/coach_gen_ack", headers: { apikey: "service-key-123", authorization: "Bearer service-key-123" } });
    const err = await rpc("coach_gen_ack", {}).catch((e: Error) => e);
    expect((err as Error).message).toBe("Generation store call failed (500)");
    expect((err as Error).message).not.toMatch(/leaks|p_user_id/);
  });
});
