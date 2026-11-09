import { createCoachChats, type ChatMessage } from "../src/core/coachChats";
import { createGenerationClient } from "../src/core/coachGenerationClient";
import { createCoachGenerationCoordinator, type Scheduler } from "../src/core/coachGenerationCoordinator";
import type { KvStore } from "../src/core/kvStore";

// The HTTP adapter must never leave a coordinator slot occupied by a request that does not settle: token, fetch and body are
// all under one client-side deadline that frees the slot as a transport failure. It aborts only the client's transport.

const CHAT = "00000000-0000-4000-8000-000000000001";
const MSG = "00000000-0000-4000-8000-000000000002";
const GEN = "00000000-0000-4000-8000-000000000003";
const never = <T,>() => new Promise<T>(() => undefined);
const snapshot = { request: "q", context: {} };
const base = { endpoint: () => "https://coach.test/api/tutor", accessToken: async () => "tok" };

const ok = (status: number, body: unknown): Response => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response;

describe("client deadline", () => {
  it("a fetch that never settles becomes a transport failure (transient) and its transport is aborted", async () => {
    let signal: AbortSignal | undefined;
    const client = createGenerationClient({
      ...base,
      timeoutMs: 25,
      fetchImpl: ((_u: unknown, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return never<Response>();
      }) as typeof fetch,
    });
    await expect(client.create({ chatId: "c", userMessageId: "m", snapshot })).resolves.toEqual({ kind: "transient" });
    await expect(client.get("g")).resolves.toEqual({ kind: "transient" });
    await expect(client.ack("g", "a")).resolves.toBe("transient");
    expect(signal?.aborted).toBe(true);
  });

  it("a response whose body never arrives is a transport failure too", async () => {
    const hung = { status: 202, ok: true, json: () => never() } as unknown as Response;
    const client = createGenerationClient({ ...base, timeoutMs: 25, fetchImpl: (async () => hung) as typeof fetch });
    await expect(client.create({ chatId: "c", userMessageId: "m", snapshot })).resolves.toEqual({ kind: "transient" });
    await expect(client.get("g")).resolves.toEqual({ kind: "transient" });
  });

  it("a token that never resolves is a transport failure, not a sign-out", async () => {
    const client = createGenerationClient({ ...base, accessToken: () => never<string | undefined>(), timeoutMs: 25, fetchImpl: (async () => ok(200, {})) as typeof fetch });
    await expect(client.create({ chatId: "c", userMessageId: "m", snapshot })).resolves.toEqual({ kind: "transient" });
  });

  it("a request that answers in time is unaffected", async () => {
    const client = createGenerationClient({ ...base, timeoutMs: 1_000, fetchImpl: (async () => ok(404, {})) as typeof fetch });
    await expect(client.get("g")).resolves.toEqual({ kind: "not_found" });
  });
});

describe("the coordinator slot is freed and the same send is replayed", () => {
  it("hanging requests do not exhaust the slots: after the deadline the SAME send (same idempotency key) is replayed and answered", async () => {
    let t = 1_700_000_000_000;
    const timers: Array<{ at: number; fn: () => void }> = [];
    const sched: Scheduler = {
      now: () => t,
      after(ms, fn) {
        const timer = { at: t + ms, fn };
        timers.push(timer);
        return () => void timers.splice(timers.indexOf(timer) >>> 0, timers.includes(timer) ? 1 : 0);
      },
    };
    const real = () => new Promise((r) => setTimeout(r, 80));
    const advance = async (ms: number) => {
      const end = t + ms;
      for (;;) {
        await real();
        const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        t = Math.max(t, next.at);
        next.fn();
      }
      t = end;
      await real();
    };
    const store = new Map<string, string>();
    const kv: KvStore = { get: (k) => store.get(k) ?? null, set: (k, v) => void store.set(k, v) };
    const chats = createCoachChats(kv, { now: sched.now });
    const bodies: Array<{ chatId: string; userMessageId: string }> = [];
    let hang = 3;
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      if (init?.method === "POST") bodies.push(JSON.parse(String(init.body)));
      if (hang > 0) {
        hang -= 1;
        return never<Response>();
      }
      return ok(202, { generationId: GEN, chatId: bodies[0]!.chatId, userMessageId: bodies[0]!.userMessageId, status: "pending", deadlineAt: "2026-01-01T00:00:00.000Z" });
    }) as typeof fetch;
    const coord = createCoachGenerationCoordinator({
      chats,
      client: createGenerationClient({ ...base, timeoutMs: 30, fetchImpl }),
      owner: () => "o",
      buildContext: async () => ({}),
      materialize: async () => ({ message: "", followUp: null, analysis: undefined, recommendationIds: [], discarded: 0 }),
      failureText: () => "failed",
      scheduler: sched,
      random: () => 0.5,
      durable: () => true,
    });
    void coord.start();
    const chatId = CHAT;
    const msg: ChatMessage = { id: MSG, role: "user", text: "q", at: 1 };
    await coord.send({ chatId, title: "t", userMessage: msg, history: [] });
    await advance(0);
    expect(coord.inFlightCount()).toBe(0); // the hung request released its slot without a restart
    await advance(60_000);
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    expect(new Set(bodies.map((b) => `${b.chatId}:${b.userMessageId}`)).size).toBe(1); // replayed, never regenerated
    expect(chats.intentsOf(chatId)[0]).toMatchObject({ generationId: GEN });
    coord.stop();
  });
});
