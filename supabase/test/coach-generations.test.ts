import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, errorCode, migratedDb, migrationsDir } from "./db";

// The coach generation mailbox (migration 0014) on a local Postgres: atomic acceptance, dedupe, lease expiry, fenced
// terminal writes, manual retry identity, ack/TTL/purge, and who may read or write what. PGlite runs one connection, so
// "concurrent" calls here are serialized: they prove idempotency and constraints, not lock timing under real parallelism.

const OWNER = "d41da888-43c0-481c-ad30-9eacd9388724";
const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";

let db: PGlite;
let stranger: string;
beforeAll(async () => {
  db = await migratedDb();
  await db.query("insert into auth.users (id, email) values ($1, 'owner@example.com')", [OWNER]);
  stranger = crypto.randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'stranger@example.com')", [stranger]);
  // The coach is a Pro feature (0017): Pro launched, both accounts on Pro, and a daily limit above the 30 the tests pass.
  await db.query("update public.app_flags set enabled = true where key = 'pro'");
  await db.query(`update public.plans set limits = limits || '{"daily_coach": 100, "rolling_30d_coach": 10000}' where code = 'pro'`);
  for (const id of [OWNER, stranger]) await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [id]);
}, 60_000);

const uuid = () => crypto.randomUUID();
const fingerprint = (n = 1) => n.toString(16).padStart(64, "0");
const soon = () => new Date(Date.now() + 65_000).toISOString();
const past = () => new Date(Date.now() - 5_000).toISOString();
const sampleResult = { output: { message: "ok" }, flags: [], retried: false, model: { provider: "p", model: "m", promptVersion: "1" } };
const metrics = { provider: "openrouter", model: "m", prompt_version: "v1", duration_ms: 1000, attempts: 1, input_tokens: 100, output_tokens: 50 };

interface Gen {
  generationId: string;
  chatId: string;
  userMessageId: string;
  assistantMessageId: string;
  status: string;
  attemptNo: number;
  errorCategory: string | null;
  delivered: boolean;
  deliveryExpired: boolean;
  result: unknown;
}
interface Outcome {
  outcome: string;
  generation?: Gen;
}

async function svc<T>(sql: string, params: unknown[] = []): Promise<T> {
  return as(db, "service", async (tx) => (await tx.query<{ r: T }>(sql, params)).rows[0]!.r);
}

interface AcceptOpts {
  user?: string;
  chat?: string;
  msg?: string;
  fp?: number;
  deadline?: string;
  limit?: number;
  ids?: { request?: string; generation?: string; assistant?: string; swap?: string };
}
async function accept(o: AcceptOpts = {}): Promise<Outcome & { chat: string; msg: string; generation: Gen }> {
  const chat = o.chat ?? uuid();
  const msg = o.msg ?? uuid();
  const out = await svc<Outcome>(
    "select public.coach_gen_accept($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9,$10,$11,$12::timestamptz,$13) as r",
    [o.user ?? OWNER, chat, msg, fingerprint(o.fp ?? 1), o.ids?.request ?? uuid(), o.ids?.generation ?? uuid(), o.ids?.assistant ?? uuid(), o.ids?.swap ?? uuid(), "deepseek/deepseek-v4.1-flash-1017", "v1", "coach.followup.v1", o.deadline ?? soon(), o.limit ?? 30],
  );
  return { ...out, chat, msg, generation: out.generation as Gen };
}
const claim = (id: string, token: string, user = OWNER) => svc<boolean>("select public.coach_gen_claim($1::uuid,$2::uuid,$3::uuid) as r", [id, user, token]);
const finish = (id: string, token: string, result: unknown | null, error: string | null = null, user = OWNER) =>
  svc<string>("select public.coach_gen_finish($1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5,$6,$7::jsonb) as r", [id, user, token, result === null ? null : JSON.stringify(result), error, "deepseek/deepseek-v4.1-flash-1017", JSON.stringify(metrics)]);
const get = (id: string, user = OWNER) => svc<Gen | null>("select public.coach_gen_get($1::uuid,$2::uuid) as r", [id, user]);
const ack = (id: string, assistant: string, user = OWNER) => svc<string>("select public.coach_gen_ack($1::uuid,$2::uuid,$3::uuid) as r", [id, user, assistant]);
const retry = (failedId: string, o: { fp?: number; limit?: number; user?: string; generation?: string } = {}) =>
  svc<Outcome>("select public.coach_gen_retry($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9,$10::timestamptz,$11) as r", [failedId, o.user ?? OWNER, fingerprint(o.fp ?? 2), o.generation ?? uuid(), uuid(), uuid(), "deepseek/deepseek-v4.1-flash-1017", "v1", "coach.followup.v1", soon(), o.limit ?? 30]);
const count = async (sql: string, params: unknown[] = []) => Number((await db.query<{ n: string }>(sql, params)).rows[0]!.n);
const usageOf = async (user: string) => (await db.query<{ calls: number; refunds: number }>("select coalesce(sum(calls),0)::int as calls, coalesce(sum(refunds),0)::int as refunds from public.coach_usage where user_id = $1", [user])).rows[0]!;
const openTickets = (user: string) => count("select count(*) as n from public.coach_tickets where user_id = $1", [user]);

/** A fresh user so quota assertions are not polluted by other tests. */
async function freshOwnerlessUser() {
  const id = uuid();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@example.com`]);
  await db.query("insert into public.entitlement_grants (user_id, plan_code, reason) values ($1, 'pro', 'tester')", [id]);
  return id;
}

describe("acceptance: one logical send, one attempt, one quota ticket", () => {
  it("creates the request, the pending attempt and the ticket together", async () => {
    const before = await usageOf(OWNER);
    const tickets = await openTickets(OWNER);
    const a = await accept();
    expect(a.outcome).toBe("created");
    expect(a.generation).toMatchObject({ status: "pending", attemptNo: 1, errorCategory: null, delivered: false, result: null });
    expect((await usageOf(OWNER)).calls).toBe(before.calls + 1);
    expect(await openTickets(OWNER)).toBe(tickets + 1);
    const req = await db.query<{ n: string }>("select count(*) as n from public.coach_generation_requests where chat_id = $1 and user_message_id = $2", [a.chat, a.msg]);
    expect(Number(req.rows[0]!.n)).toBe(1);
  });

  it("the same key returns the current attempt without new rows, quota or execution", async () => {
    const a = await accept();
    const calls = (await usageOf(OWNER)).calls;
    const again = await accept({ chat: a.chat, msg: a.msg });
    expect(again.outcome).toBe("existing");
    expect(again.generation.generationId).toBe(a.generation.generationId);
    expect((await usageOf(OWNER)).calls).toBe(calls);
    expect(await count("select count(*) as n from public.coach_generations where chat_id = $1", [a.chat])).toBe(1);
  });

  it("the same key with a different input fingerprint is a conflict and changes nothing", async () => {
    const a = await accept({ fp: 1 });
    const calls = (await usageOf(OWNER)).calls;
    const conflict = await accept({ chat: a.chat, msg: a.msg, fp: 9 });
    expect(conflict.outcome).toBe("fingerprint_conflict");
    expect((await usageOf(OWNER)).calls).toBe(calls);
  });

  it("five racing posts of one key give exactly one created and four existing", async () => {
    const chat = uuid();
    const msg = uuid();
    const outs = await Promise.all(Array.from({ length: 5 }, () => accept({ chat, msg })));
    expect(outs.map((o) => o.outcome).sort()).toEqual(["created", "existing", "existing", "existing", "existing"]);
    expect(new Set(outs.map((o) => o.generation.generationId)).size).toBe(1);
    expect(await count("select count(*) as n from public.coach_generations where chat_id = $1", [chat])).toBe(1);
  });

  it("two different sends in the same chat: one active attempt (conflict, quota untouched); different chats both run", async () => {
    const first = await accept();
    const calls = (await usageOf(OWNER)).calls;
    const second = await accept({ chat: first.chat });
    expect(second.outcome).toBe("active_conflict");
    expect((await usageOf(OWNER)).calls).toBe(calls);
    const other = await Promise.all([accept(), accept()]);
    expect(other.map((o) => o.outcome)).toEqual(["created", "created"]);
    // The partial unique index enforces it independently of the function: a second request with its own active attempt in
    // the same chat is refused (the deferred pointer FKs are satisfied inside one transaction).
    const dup = await errorCode(() =>
      db.transaction(async (tx) => {
        const requestId = uuid();
        const generationId = uuid();
        await tx.query("insert into public.coach_generation_requests (id, user_id, chat_id, user_message_id, input_fingerprint, current_generation_id) values ($1, $2, $3, $4, $5, $6)", [requestId, OWNER, first.chat, uuid(), fingerprint(), generationId]);
        await tx.query("insert into public.coach_generations (id, request_id, user_id, chat_id, user_message_id, attempt_no, input_fingerprint, assistant_message_id, swap_recommendation_id, deadline_at, requested_model, prompt_version, schema_version) select $1, $2, $3, $4, user_message_id, 1, $5, $6, $7, now() + interval '1 minute', 'm', 'v', 's' from public.coach_generation_requests where id = $2", [generationId, requestId, OWNER, first.chat, fingerprint(), uuid(), uuid()]);
      }),
    );
    expect(dup).toBe(UNIQUE_VIOLATION);
  });

  it("over the daily limit counts nothing and stores nothing (all or nothing)", async () => {
    const user = await freshOwnerlessUser();
    const ok = await accept({ user, limit: 1 });
    expect(ok.outcome).toBe("created");
    const rows = await count("select count(*) as n from public.coach_generation_requests where user_id = $1", [user]);
    const over = await accept({ user, limit: 1 });
    expect(over.outcome).toBe("over_quota");
    expect(await count("select count(*) as n from public.coach_generation_requests where user_id = $1", [user])).toBe(rows);
    expect((await usageOf(user)).calls).toBe(1);
    expect(await openTickets(user)).toBe(1);
  });

  it("a failing insert rolls the quota back with it (a malformed fingerprint leaves no ticket behind)", async () => {
    const user = await freshOwnerlessUser();
    const err = await errorCode(() => svc("select public.coach_gen_accept($1::uuid,$2::uuid,$3::uuid,'not-a-digest',$4::uuid,$5::uuid,$6::uuid,$7::uuid,'m','v','s',$8::timestamptz,30) as r", [user, uuid(), uuid(), uuid(), uuid(), uuid(), uuid(), soon()]));
    expect(err).toBe(CHECK_VIOLATION);
    expect((await usageOf(user)).calls).toBe(0);
    expect(await openTickets(user)).toBe(0);
  });
});

describe("claim and finish are fenced", () => {
  it("claims once, finishes once, settles the ticket once and records one call row", async () => {
    const user = await freshOwnerlessUser();
    const a = await accept({ user });
    const token = uuid();
    expect(await claim(a.generation.generationId, token, user)).toBe(true);
    expect(await claim(a.generation.generationId, uuid(), user)).toBe(false);
    expect(await finish(a.generation.generationId, uuid(), sampleResult, null, user)).toBe("ignored");
    expect(await finish(a.generation.generationId, token, sampleResult, null, user)).toBe("committed");
    expect(await finish(a.generation.generationId, token, sampleResult, null, user)).toBe("ignored");
    const g = (await get(a.generation.generationId, user))!;
    expect(g).toMatchObject({ status: "completed", result: sampleResult, delivered: false });
    expect(await openTickets(user)).toBe(0);
    expect(await count("select count(*) as n from public.coach_calls where user_id = $1", [user])).toBe(1);
    expect((await usageOf(user)).refunds).toBe(0);
  });

  it("a failed attempt refunds its question once, within the refund cap", async () => {
    const user = await freshOwnerlessUser();
    const a = await accept({ user });
    const token = uuid();
    await claim(a.generation.generationId, token, user);
    expect(await finish(a.generation.generationId, token, null, "provider_billing", user)).toBe("committed");
    expect(await finish(a.generation.generationId, token, null, "provider_billing", user)).toBe("ignored");
    expect(await get(a.generation.generationId, user)).toMatchObject({ status: "failed", errorCategory: "provider_billing", result: null });
    expect(await usageOf(user)).toEqual({ calls: 0, refunds: 1 });
  });

  it("another user cannot claim, finish, read or ack it", async () => {
    const a = await accept();
    const token = uuid();
    expect(await claim(a.generation.generationId, token, stranger)).toBe(false);
    await claim(a.generation.generationId, token);
    expect(await finish(a.generation.generationId, token, sampleResult, null, stranger)).toBe("ignored");
    expect(await get(a.generation.generationId, stranger)).toBeNull();
    expect(await ack(a.generation.generationId, a.generation.assistantMessageId, stranger)).toBe("not_found");
  });

  it("exactly one of result and error is required, and an oversized result is refused", async () => {
    const a = await accept();
    const token = uuid();
    await claim(a.generation.generationId, token);
    expect(await errorCode(() => finish(a.generation.generationId, token, null, null))).toBe("22023");
    expect(await errorCode(() => finish(a.generation.generationId, token, sampleResult, "timeout"))).toBe("22023");
    expect(await errorCode(() => finish(a.generation.generationId, token, { big: "x".repeat(200_001) }))).toBe("22023");
    expect(await errorCode(() => finish(a.generation.generationId, token, null, "made_up_category"))).toBe(CHECK_VIOLATION);
  });
});

describe("the lease: no row stays active forever", () => {
  it("a pending row past its deadline reads as failed(generation_expired), settles its ticket with attempts 0, never calls a model", async () => {
    const user = await freshOwnerlessUser();
    const a = await accept({ user, deadline: past() });
    const g = (await get(a.generation.generationId, user))!;
    expect(g).toMatchObject({ status: "failed", errorCategory: "generation_expired", result: null });
    expect(await openTickets(user)).toBe(0);
    expect(await usageOf(user)).toEqual({ calls: 0, refunds: 1 });
    const row = await db.query<{ attempts: number; status: string }>("select attempts, status from public.coach_calls where user_id = $1", [user]);
    expect(row.rows).toEqual([{ attempts: 0, status: "generation_expired" }]);
    // Reading again changes nothing (idempotent).
    await get(a.generation.generationId, user);
    expect(await count("select count(*) as n from public.coach_calls where user_id = $1", [user])).toBe(1);
  });

  it("a processing row past its deadline fails with one recorded attempt, and a late finish is fenced out", async () => {
    const user = await freshOwnerlessUser();
    const a = await accept({ user });
    const token = uuid();
    await claim(a.generation.generationId, token, user);
    // The invocation was killed: the lease passes without a finish.
    await db.query("alter table public.coach_generations disable trigger coach_generations_guard");
    await db.query("update public.coach_generations set deadline_at = now() - interval '1 second' where id = $1", [a.generation.generationId]);
    await db.query("alter table public.coach_generations enable trigger coach_generations_guard");
    expect(await get(a.generation.generationId, user)).toMatchObject({ status: "failed", errorCategory: "generation_expired" });
    expect((await db.query<{ attempts: number }>("select attempts from public.coach_calls where user_id = $1", [user])).rows[0]!.attempts).toBe(1);
    expect(await finish(a.generation.generationId, token, sampleResult, null, user)).toBe("ignored");
    expect(await get(a.generation.generationId, user)).toMatchObject({ status: "failed", result: null });
  });

  it("an expired row never blocks the next send in its chat, and the same key then reads as failed (not re-executed)", async () => {
    const first = await accept({ deadline: past() });
    const next = await accept({ chat: first.chat });
    expect(next.outcome).toBe("created");
    const replay = await accept({ chat: first.chat, msg: first.msg });
    expect(replay.outcome).toBe("existing");
    expect(replay.generation).toMatchObject({ status: "failed", errorCategory: "generation_expired" });
  });

  it("a claim after the deadline fails", async () => {
    const a = await accept({ deadline: past() });
    expect(await claim(a.generation.generationId, uuid())).toBe(false);
  });
});

describe("manual retry creates one new attempt for the same user message", () => {
  async function failed() {
    const a = await accept();
    const token = uuid();
    await claim(a.generation.generationId, token);
    await finish(a.generation.generationId, token, null, "timeout");
    return a;
  }

  it("a retry of the failed current attempt makes attempt 2, pointing at it, with its own ticket", async () => {
    const a = await failed();
    const calls = (await usageOf(OWNER)).calls;
    const r = await retry(a.generation.generationId);
    expect(r.outcome).toBe("created");
    expect(r.generation).toMatchObject({ status: "pending", attemptNo: 2, userMessageId: a.msg, chatId: a.chat });
    expect(r.generation!.generationId).not.toBe(a.generation.generationId);
    expect((await usageOf(OWNER)).calls).toBe(calls + 1);
    // The create key now returns the CURRENT attempt, never a second execution.
    const replay = await accept({ chat: a.chat, msg: a.msg });
    expect(replay).toMatchObject({ outcome: "existing" });
    expect(replay.generation.generationId).toBe(r.generation!.generationId);
  });

  it("the same failed id retried twice returns the same child (lost response is safe to repeat)", async () => {
    const a = await failed();
    const r1 = await retry(a.generation.generationId);
    const r2 = await retry(a.generation.generationId);
    expect(r2.outcome).toBe("existing");
    expect(r2.generation!.generationId).toBe(r1.generation!.generationId);
    expect(await count("select count(*) as n from public.coach_generations where request_id = (select request_id from public.coach_generations where id = $1)", [a.generation.generationId])).toBe(2);
  });

  it("a stale retry returns the current attempt and never creates a grandchild; the next retry must name the new failed id", async () => {
    const a = await failed();
    const r1 = await retry(a.generation.generationId);
    const token = uuid();
    await claim(r1.generation!.generationId, token);
    await finish(r1.generation!.generationId, token, null, "provider_unavailable");
    const stale = await retry(a.generation.generationId);
    expect(stale.outcome).toBe("existing");
    expect(stale.generation!.generationId).toBe(r1.generation!.generationId);
    const r2 = await retry(r1.generation!.generationId, { fp: 3 });
    expect(r2.outcome).toBe("created");
    expect(r2.generation!.attemptNo).toBe(3);
  });

  it("only a failed current attempt can be retried; a completed or active one cannot, and a stranger gets not_found", async () => {
    const active = await accept();
    expect((await retry(active.generation.generationId)).outcome).toBe("not_failed");
    const done = await accept();
    const token = uuid();
    await claim(done.generation.generationId, token);
    await finish(done.generation.generationId, token, sampleResult);
    expect((await retry(done.generation.generationId)).outcome).toBe("not_failed");
    const f = await failed();
    expect((await retry(f.generation.generationId, { user: stranger })).outcome).toBe("not_found");
    expect((await retry(uuid())).outcome).toBe("not_found");
  });

  it("a retry over the daily limit creates nothing; the original create fingerprint is unchanged", async () => {
    const user = await freshOwnerlessUser();
    const a = await accept({ user, limit: 1 });
    const token = uuid();
    await claim(a.generation.generationId, token, user);
    await finish(a.generation.generationId, token, null, "timeout", user);
    // The failed answer was refunded, so one retry fits; a second send in the same day would not.
    expect((await retry(a.generation.generationId, { user, limit: 1 })).outcome).toBe("created");
    // The retry used the one question of the day, so a new send in another chat is over the limit and stores nothing.
    const b = await accept({ user, limit: 1 });
    expect(b.outcome).toBe("over_quota");
    expect(await count("select count(*) as n from public.coach_generation_requests where user_id = $1", [user])).toBe(1);
    const fp = await db.query<{ input_fingerprint: string }>("select input_fingerprint from public.coach_generation_requests where chat_id = $1", [a.chat]);
    expect(fp.rows[0]!.input_fingerprint).toBe(fingerprint(1));
  });

  it("an explicit retry extends the whole chain's retention to one common horizon", async () => {
    const a = await failed();
    await db.query("update public.coach_generation_requests set metadata_expires_at = now() + interval '1 day' where chat_id = $1", [a.chat]);
    await db.query("update public.coach_generations set metadata_expires_at = now() + interval '1 day' where chat_id = $1", [a.chat]);
    await retry(a.generation.generationId);
    const horizons = await db.query<{ h: string }>("select distinct (metadata_expires_at > now() + interval '29 days')::text as h from (select metadata_expires_at from public.coach_generation_requests where chat_id = $1 union all select metadata_expires_at from public.coach_generations where chat_id = $1) x", [a.chat]);
    expect(horizons.rows).toEqual([{ h: "true" }]);
  });
});

describe("delivery: ack, safety TTL and purge", () => {
  async function completed() {
    const a = await accept();
    const token = uuid();
    await claim(a.generation.generationId, token);
    await finish(a.generation.generationId, token, sampleResult);
    return a;
  }

  it("the result survives reads until the app acknowledges it; the ack clears it atomically and is safe to repeat", async () => {
    const a = await completed();
    expect(await get(a.generation.generationId)).toMatchObject({ status: "completed", result: sampleResult });
    expect(await get(a.generation.generationId)).toMatchObject({ result: sampleResult });
    expect(await ack(a.generation.generationId, a.generation.assistantMessageId)).toBe("ok");
    expect(await ack(a.generation.generationId, a.generation.assistantMessageId)).toBe("ok");
    expect(await get(a.generation.generationId)).toMatchObject({ status: "completed", delivered: true, deliveryExpired: false, result: null });
    expect(await count("select count(*) as n from public.coach_generations where id = $1 and result is null and payload_purged_at is not null", [a.generation.generationId])).toBe(1);
  });

  it("a wrong assistant id, a pending or a failed attempt cannot be acknowledged", async () => {
    const a = await completed();
    expect(await ack(a.generation.generationId, uuid())).toBe("not_found");
    const p = await accept();
    expect(await ack(p.generation.generationId, p.generation.assistantMessageId)).toBe("not_found");
    expect(await count("select count(*) as n from public.coach_generations where id = $1 and result is not null", [a.generation.generationId])).toBe(1);
  });

  it("past the 7-day safety TTL the answer reads as delivery-expired (still completed, not failed) and the purge clears it", async () => {
    const a = await completed();
    await db.query("update public.coach_generations set payload_expires_at = now() - interval '1 second' where id = $1", [a.generation.generationId]);
    expect(await get(a.generation.generationId)).toMatchObject({ status: "completed", errorCategory: null, deliveryExpired: true, result: null });
    const out = await svc<{ purged: number }>("select public.coach_gen_purge(100) as r");
    expect(out.purged).toBeGreaterThanOrEqual(1);
    expect(await count("select count(*) as n from public.coach_generations where id = $1 and result is null", [a.generation.generationId])).toBe(1);
  });

  it("the purge deletes whole expired request chains (attempts cascade) but never one with an active attempt", async () => {
    const a = await accept();
    const token = uuid();
    await claim(a.generation.generationId, token);
    await finish(a.generation.generationId, token, null, "timeout");
    await retry(a.generation.generationId);
    await db.query("update public.coach_generation_requests set metadata_expires_at = now() - interval '1 second' where chat_id = $1", [a.chat]);
    const kept = await svc<{ deleted: number }>("select public.coach_gen_purge(100) as r");
    // The retry attempt is pending: the chain stays.
    expect(await count("select count(*) as n from public.coach_generations where chat_id = $1", [a.chat])).toBe(2);
    expect(kept.deleted).toBeGreaterThanOrEqual(0);
    await db.query("alter table public.coach_generations disable trigger coach_generations_guard");
    await db.query("update public.coach_generations set status = 'failed', error_category = 'timeout', finished_at = now() where chat_id = $1 and status = 'pending'", [a.chat]);
    await db.query("alter table public.coach_generations enable trigger coach_generations_guard");
    await svc("select public.coach_gen_purge(100) as r");
    expect(await count("select count(*) as n from public.coach_generations where chat_id = $1", [a.chat])).toBe(0);
    expect(await count("select count(*) as n from public.coach_generation_requests where chat_id = $1", [a.chat])).toBe(0);
  });

  it("discarding a chat clears its stored results (owner and chat scoped)", async () => {
    const a = await completed();
    const b = await completed();
    expect(await svc<number>("select public.coach_gen_discard_chat($1::uuid,$2::uuid) as r", [stranger, a.chat])).toBe(0);
    expect(await svc<number>("select public.coach_gen_discard_chat($1::uuid,$2::uuid) as r", [OWNER, a.chat])).toBe(1);
    expect(await get(a.generation.generationId)).toMatchObject({ result: null });
    expect(await get(b.generation.generationId)).toMatchObject({ result: sampleResult });
  });
});

describe("lifecycle guard (direct writes cannot break the rules)", () => {
  const direct = (sql: string, params: unknown[]) => errorCode(() => db.query(sql, params));

  it("refuses illegal transitions, identity changes, result replacement and outcome changes", async () => {
    const a = await accept();
    const id = a.generation.generationId;
    expect(await direct("update public.coach_generations set status = 'completed', result = '{}', payload_expires_at = now(), finished_at = now() where id = $1", [id])).toBe(CHECK_VIOLATION);
    expect(await direct("update public.coach_generations set deadline_at = now() + interval '1 day' where id = $1", [id])).toBe(CHECK_VIOLATION);
    expect(await direct("update public.coach_generations set user_id = $2 where id = $1", [id, stranger])).toBe(CHECK_VIOLATION);
    const token = uuid();
    await claim(id, token);
    await finish(id, token, sampleResult);
    expect(await direct("update public.coach_generations set status = 'pending' where id = $1", [id])).toBe(CHECK_VIOLATION);
    expect(await direct("update public.coach_generations set result = '{\"other\":1}' where id = $1", [id])).toBe(CHECK_VIOLATION);
    expect(await direct("update public.coach_generations set result = null where id = $1", [id])).toBe(CHECK_VIOLATION);
    expect(await direct("update public.coach_generations set claim_token = gen_random_uuid() where id = $1", [id])).toBe(CHECK_VIOLATION);
    expect(await direct("update public.coach_generations set finished_at = now() + interval '1 hour' where id = $1", [id])).toBe(CHECK_VIOLATION);
    // The one legal way to clear a result: with an acknowledgement or a purge.
    expect(await direct("update public.coach_generations set result = null, payload_purged_at = now() where id = $1", [id])).toBeNull();
    expect(await direct("update public.coach_generations set result = '{\"back\":1}', payload_expires_at = now() where id = $1", [id])).toBe(CHECK_VIOLATION);
  });

  it("a failed attempt keeps its outcome", async () => {
    const a = await accept({ deadline: past() });
    await get(a.generation.generationId);
    expect(await direct("update public.coach_generations set error_category = 'timeout' where id = $1", [a.generation.generationId])).toBe(CHECK_VIOLATION);
    expect(await direct("update public.coach_generations set status = 'processing', claim_token = gen_random_uuid(), started_at = now(), finished_at = null where id = $1", [a.generation.generationId])).toBe(CHECK_VIOLATION);
  });
});

describe("who may read and write", () => {
  it("each person reads their own attempts (0017: no owner allowlist); another account and anon read nothing", async () => {
    const a = await accept();
    const token = uuid();
    await claim(a.generation.generationId, token);
    await finish(a.generation.generationId, token, sampleResult);
    const seen = await as(db, { user: OWNER }, (tx) => tx.query<{ id: string }>("select id from public.coach_generations where id = $1", [a.generation.generationId]));
    expect(seen.rows).toHaveLength(1);
    const request = await as(db, { user: OWNER }, (tx) => tx.query("select id from public.coach_generation_requests where chat_id = $1", [a.chat]));
    expect(request.rows).toHaveLength(1);
    expect((await as(db, { user: stranger }, (tx) => tx.query("select id from public.coach_generations where id = $1", [a.generation.generationId]))).rows).toHaveLength(0);
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select id from public.coach_generations")))).toBe(PERMISSION_DENIED);
    // 0017 replaced the owner-only policy: any account reads its own rows, and only those.
    await accept({ user: stranger });
    expect((await as(db, { user: stranger }, (tx) => tx.query("select user_id from public.coach_generations"))).rows).toEqual([{ user_id: stranger }]);
  });

  it("clients cannot insert, update or delete, and cannot read private columns", async () => {
    const a = await accept();
    const id = a.generation.generationId;
    for (const caller of [{ user: OWNER }, { user: stranger }] as const) {
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("update public.coach_generations set status = 'completed' where id = $1", [id])))).toBe(PERMISSION_DENIED);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("delete from public.coach_generations where id = $1", [id])))).toBe(PERMISSION_DENIED);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("delete from public.coach_generation_requests where chat_id = $1", [a.chat])))).toBe(PERMISSION_DENIED);
      expect(await errorCode(() => as(db, caller, (tx) => tx.query("insert into public.coach_generation_requests (user_id, chat_id, user_message_id, input_fingerprint, current_generation_id) values ($1, $2, $3, $4, $5)", [caller.user, uuid(), uuid(), fingerprint(), uuid()])))).toBe(PERMISSION_DENIED);
    }
    for (const col of ["claim_token", "quota_ticket_id", "input_fingerprint", "retry_of_generation_id"]) {
      expect(await errorCode(() => as(db, { user: OWNER }, (tx) => tx.query(`select ${col} from public.coach_generations where id = $1`, [id])))).toBe(PERMISSION_DENIED);
    }
    expect(await errorCode(() => as(db, { user: OWNER }, (tx) => tx.query("select input_fingerprint from public.coach_generation_requests")))).toBe(PERMISSION_DENIED);
  });

  it("the lifecycle functions are executable by the service role only", async () => {
    const calls = [
      "select public.coach_gen_get($1::uuid, $1::uuid)",
      "select public.coach_gen_ack($1::uuid, $1::uuid, $1::uuid)",
      "select public.coach_gen_claim($1::uuid, $1::uuid, $1::uuid)",
      "select public.coach_gen_purge(1)",
      "select public.coach_gen_discard_chat($1::uuid, $1::uuid)",
      "select public.coach_gen_expire($1::uuid)",
      "select public.coach_gen_reserve_quota($1::uuid, 30)",
    ];
    for (const caller of [{ user: OWNER }, { user: stranger }, "anon"] as const) {
      for (const sql of calls) expect(await errorCode(() => as(db, caller, (tx) => tx.query(sql, sql.includes("$1") ? [OWNER] : [])))).toBe(PERMISSION_DENIED);
    }
    expect(await errorCode(() => as(db, "service", (tx) => tx.query("select public.coach_gen_get($1::uuid, $1::uuid)", [OWNER])))).toBeNull();
  });
});

describe("the synchronous coach quota of 0006-0008 still works", () => {
  it("consume_coach_quota and finish_coach_call still work for a signed-in user, with refunds", async () => {
    const user = await freshOwnerlessUser();
    const { q } = await as(db, { user }, async (tx) => (await tx.query<{ q: { left: number; ticket: string } }>("select public.consume_coach_quota(30) as q")).rows[0]!);
    expect(q.left).toBe(29);
    await as(db, { user }, (tx) => tx.query("select public.finish_coach_call($1::uuid, $2::jsonb)", [q.ticket, JSON.stringify({ status: "timeout", provider: "p", model: "m" })]));
    expect(await usageOf(user)).toEqual({ calls: 0, refunds: 1 });
    expect(await errorCode(() => as(db, "anon", (tx) => tx.query("select public.consume_coach_quota(30)")))).toBe(PERMISSION_DENIED);
  });
});

describe("the migration", () => {
  it("is safe to run again and keeps existing rows", async () => {
    const a = await accept();
    await db.exec(readFileSync(join(migrationsDir, "0014_coach_generations.sql"), "utf8"));
    expect(await get(a.generation.generationId)).toMatchObject({ status: "pending" });
  });
});
