import { describe, expect, it } from "vitest";
import { GatewayError, RemoteGateway, ScriptedGateway, type TutorOutput } from "../src";
import { handleTutorRequest, tutorStatus } from "../src/server";
import { world } from "./fixtures";

const output: TutorOutput = { message: "ok", followUpQuestions: [], proposals: [] };

async function body(over: Record<string, unknown> = {}) {
  return { request: "help me", context: await world().coach().buildContext(), ...over };
}

describe("tutor request handler", () => {
  it("reports whether a key is configured without revealing it", () => {
    expect(tutorStatus({}).json).toEqual({ configured: false, model: "claude-opus-5-5" });
    const s = tutorStatus({ ANTHROPIC_API_KEY: "sk-secret", TUTOR_MODEL: "claude-sonnet-5-5" });
    expect(JSON.stringify(s)).not.toContain("sk-secret");
    expect(s.json).toEqual({ configured: true, model: "claude-sonnet-5-5" });
  });

  it("503 when no key is configured", async () => {
    expect((await handleTutorRequest(await body(), {})).status).toBe(503);
  });

  it("validates the body", async () => {
    const env = { ANTHROPIC_API_KEY: "k" };
    const factory = () => new ScriptedGateway([output]);
    expect((await handleTutorRequest(null, env, factory)).status).toBe(400);
    expect((await handleTutorRequest(await body({ request: "" }), env, factory)).status).toBe(400);
    expect((await handleTutorRequest(await body({ request: "x".repeat(2001) }), env, factory)).status).toBe(400);
    expect((await handleTutorRequest({ request: "x" }, env, factory)).status).toBe(400);
    expect((await handleTutorRequest(await body({ priorIssues: "nope" }), env, factory)).status).toBe(400);
    expect((await handleTutorRequest(await body({ context: { big: "x".repeat(700_000) } }), env, factory)).status).toBe(413);
  });

  it("returns the model output and maps gateway failures to HTTP statuses", async () => {
    const env = { ANTHROPIC_API_KEY: "k" };
    const ok = await handleTutorRequest(await body(), env, () => new ScriptedGateway([output]));
    expect(ok).toMatchObject({ status: 200, json: { output } });
    expect((await handleTutorRequest(await body(), env, () => new ScriptedGateway([new GatewayError("refusal", "no")]))).status).toBe(422);
    expect((await handleTutorRequest(await body(), env, () => new ScriptedGateway([new GatewayError("api", "down")]))).status).toBe(502);
    expect((await handleTutorRequest(await body(), env, () => new ScriptedGateway([new Error("boom")]))).status).toBe(500);
    const leaked = await handleTutorRequest(await body(), env, () => new ScriptedGateway([new Error("boom with k secret")]));
    expect(JSON.stringify(leaked.json)).not.toContain("secret");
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

describe("RemoteGateway", () => {
  it("posts the request and re-validates the response", async () => {
    const { impl, calls } = fakeFetch({ ok: true, status: 200, json: { output } });
    const out = await new RemoteGateway({ endpoint: "/api/tutor", token: "abc" }, impl).generate({ request: "x", context: (await body()).context });
    expect(out).toEqual(output);
    expect(calls[0]!.url).toBe("/api/tutor");
    expect(JSON.parse(String(calls[0]!.init!.body)).request).toBe("x");
    expect((calls[0]!.init!.headers as Record<string, string>)["x-app-token"]).toBe("abc");
  });

  it("rejects malformed responses and maps errors", async () => {
    const ctx = (await body()).context;
    const gen = (r: Parameters<typeof fakeFetch>[0]) => new RemoteGateway({ endpoint: "/x" }, fakeFetch(r).impl).generate({ request: "x", context: ctx });
    await expect(gen({ ok: true, status: 200, json: { output: { message: 1 } } })).rejects.toMatchObject({ code: "unparseable" });
    await expect(gen({ ok: false, status: 422, json: { error: "refusal", message: "declined" } })).rejects.toMatchObject({ code: "refusal" });
    await expect(gen({ ok: false, status: 503, json: { error: "not_configured", message: "no key" } })).rejects.toMatchObject({ code: "api", message: "no key" });
    await expect(gen(new Error("offline"))).rejects.toMatchObject({ code: "api" });
  });

  it("status() is false when the server is unreachable or unconfigured", async () => {
    expect(await new RemoteGateway({ endpoint: "/x" }, fakeFetch({ ok: true, status: 200, json: { configured: true, model: "m" } }).impl).status()).toEqual({ configured: true, model: "m" });
    expect(await new RemoteGateway({ endpoint: "/x" }, fakeFetch(new Error("down")).impl).status()).toEqual({ configured: false });
    expect(await new RemoteGateway({ endpoint: "/x" }, fakeFetch({ ok: false, status: 404, json: {} }).impl).status()).toEqual({ configured: false });
  });
});

import { createRateLimiter } from "../src/server";

describe("app token and rate limiting", () => {
  it("requires the app token when one is configured", async () => {
    const env = { ANTHROPIC_API_KEY: "k", APP_TOKEN: "t0ken" };
    const factory = () => new ScriptedGateway([output, output]);
    expect((await handleTutorRequest(await body(), env, factory)).status).toBe(401);
    expect((await handleTutorRequest(await body(), env, factory, { token: "wrong" })).status).toBe(401);
    expect((await handleTutorRequest(await body(), env, factory, { token: "t0ken" })).status).toBe(200);
    expect(JSON.stringify(await handleTutorRequest(await body(), env, factory))).not.toContain("t0ken");
  });

  it("limits requests per key within a window", () => {
    let t = 0;
    const allow = createRateLimiter(2, 1000, () => t);
    expect([allow("a"), allow("a"), allow("a")]).toEqual([true, true, false]);
    expect(allow("b")).toBe(true);
    t = 1001;
    expect(allow("a")).toBe(true);
  });
});
