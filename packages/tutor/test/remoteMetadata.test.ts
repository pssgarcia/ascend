import { describe, expect, it } from "vitest";
import { RemoteCoach, type CoachAnswer } from "../src";
import { coachOutput, world } from "./fixtures";

// RemoteCoach request metadata (diagnostic headers) and the provider-versus-user error split.

const answer: CoachAnswer = { output: coachOutput(), flags: [], retried: false, model: { provider: "p", model: "m", promptVersion: "1" } };
const REQUEST_ID = "0b7d8c1e-5a44-4f0b-8f6a-3c1d2e9f7a21";

function fakeFetch() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return { ok: true, status: 200, headers: new Headers(), json: async () => answer } as unknown as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const metadata = () => ({ requestId: REQUEST_ID, appBuild: "1.4.0+12", schemaVersion: "coach.followup.v1" as const });
const withMeta = (impl: typeof fetch) => new RemoteCoach({ endpoint: "/api/tutor", accessToken: async () => "jwt", requestMetadata: metadata }, impl);
const plain = (impl: typeof fetch) => new RemoteCoach({ endpoint: "/api/tutor", accessToken: async () => "jwt" }, impl);

describe("RemoteCoach request metadata", () => {
  it("sends the three diagnostic headers; the token stays only in Authorization and the body is unchanged", async () => {
    const { impl, calls } = fakeFetch();
    await withMeta(impl).ask({ request: "x", context: await world().coach().buildContext() });
    const headers = calls[0]!.init!.headers as Record<string, string>;
    expect(headers["x-ascend-request-id"]).toBe(REQUEST_ID);
    expect(headers["x-ascend-app-build"]).toBe("1.4.0+12");
    expect(headers["x-ascend-coach-schema"]).toBe("coach.followup.v1");
    expect(headers.authorization).toBe("Bearer jwt");
    const body = String(calls[0]!.init!.body);
    expect(Object.keys(JSON.parse(body)).sort()).toEqual(["context", "history", "request"]);
    for (const leak of ["jwt", "0b7d8c1e", "1.4.0+12", "coach.followup.v1"]) expect(body).not.toContain(leak);
    expect(Object.entries(headers).filter(([, v]) => v.includes("jwt"))).toEqual([["authorization", "Bearer jwt"]]);
  });

  it("works without the callback (older callers send no diagnostic headers)", async () => {
    const { impl, calls } = fakeFetch();
    await plain(impl).ask({ request: "x", context: await world().coach().buildContext() });
    expect(Object.keys(calls[0]!.init!.headers as Record<string, string>).sort()).toEqual(["authorization", "content-type"]);
  });
});

describe("RemoteCoach error mapping", () => {
  const failing = (status: number, payload: unknown, requestId?: string) =>
    (async () => ({ ok: false, status, headers: new Headers(requestId ? { "x-ascend-request-id": requestId } : {}), json: async () => payload }) as unknown as Response) as unknown as typeof fetch;
  const ask = (impl: typeof fetch) => withMeta(impl).ask({ request: "x", context: {} as never });

  it("keeps provider failures apart from the user's own sign-in and daily quota", async () => {
    expect(await ask(failing(503, { error: "provider_billing", message: "The coach is temporarily unavailable; try again later" })).catch((e) => e)).toMatchObject({ code: "provider_billing", diagnostics: { httpStatus: 503, requestId: REQUEST_ID } });
    expect(await ask(failing(502, { error: "provider_auth", message: "m" })).catch((e) => e)).toMatchObject({ code: "provider_auth" });
    expect(await ask(failing(502, { error: "provider_bad_request", message: "m" })).catch((e) => e)).toMatchObject({ code: "provider_bad_request" });
    expect(await ask(failing(429, { error: "provider_rate_limited", message: "m" })).catch((e) => e)).toMatchObject({ code: "provider_rate_limited" });
    // The user's own limits and identity keep their meaning.
    expect(await ask(failing(429, { error: "quota_exceeded", message: "m" })).catch((e) => e)).toMatchObject({ code: "rate_limited" });
    expect(await ask(failing(401, { error: "unauthorized", message: "m" })).catch((e) => e)).toMatchObject({ code: "unauthorized" });
    expect(await ask(failing(403, { error: "forbidden", message: "m" })).catch((e) => e)).toMatchObject({ code: "forbidden" });
    // An unknown code (a newer server) collapses to api with the server's safe text.
    expect(await ask(failing(502, { error: "something_new", message: "safe text" })).catch((e) => e)).toMatchObject({ code: "api", message: "safe text" });
  });

  it("reads the server's request id from the response when the client sent none, and ignores a malformed one", async () => {
    const id = "6f1c0b3e-8a52-4d1e-9d63-2f4a7c9e1b10";
    expect(await plain(failing(502, { error: "api", message: "m" }, id)).ask({ request: "x", context: {} as never }).catch((e) => e)).toMatchObject({ diagnostics: { requestId: id } });
    const bad = await plain(failing(502, { error: "api", message: "m" }, "not-a-uuid")).ask({ request: "x", context: {} as never }).catch((e) => e);
    expect(bad.diagnostics?.requestId).toBeUndefined();
  });

  it("a network failure carries the request id but no fictitious HTTP status", async () => {
    const down = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    const err = await ask(down).catch((e) => e);
    expect(err).toMatchObject({ code: "api", diagnostics: { requestId: REQUEST_ID } });
    expect(err.diagnostics.httpStatus).toBeUndefined();
  });
});
