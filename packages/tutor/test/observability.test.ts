import { describe, expect, it } from "vitest";
import { createCoachObserver, exceptionClassOf, sanitizeRequestMetadata, serializeCoachEvent, summarizeIssues, traceStage, upstreamFacts, type CoachStageEvent } from "../src/observability";

const ID = "0b7d8c1e-5a44-4f0b-8f6a-3c1d2e9f7a21";
const canaries = ["synthetic-secret-key", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.c2ln", "private@example.invalid", "private training note", "https://account.example.invalid/hash0123456789"];

describe("allowlist serialization", () => {
  it("keeps closed-enum and numeric facts and drops every unknown field, even from an unsafe cast", () => {
    const unsafe = {
      stage: "provider_response",
      phase: "error",
      upstream_http_status: 402,
      error_category: "provider_billing",
      requested_model: "deepseek/deepseek-v4.1-flash-1017",
      // None of these exist in the schema: they must vanish.
      prompt: "private training note",
      authorization: `Bearer ${canaries[1]}`,
      email: canaries[2],
      url: canaries[4],
      apiKey: canaries[0],
      message: "Synthetic upstream credit admission failure",
    } as unknown as CoachStageEvent;
    const line = serializeCoachEvent(ID, 12, unsafe);
    for (const c of canaries) expect(line).not.toContain(c);
    expect(line).not.toContain("Synthetic upstream");
    expect(JSON.parse(line)).toMatchObject({ event: "coach_stage", level: "error", requestId: ID, stage: "provider_response", phase: "error", upstream_http_status: 402, error_category: "provider_billing", elapsed_ms: 12 });
  });

  it("drops values outside their closed set or alphabet instead of logging them", () => {
    const line = serializeCoachEvent(ID, 1, {
      stage: "request_received",
      phase: "end",
      error_category: "private@example.invalid" as never,
      requested_model: "model with spaces and private@example.invalid" as never,
      returned_model: "ok/model-1" as never,
      app_build: "bad build!" as never,
      schema_version: "private training note" as never,
      upstream_http_status: 99999 as never,
      exception_class: "Error: synthetic-secret-key" as never,
      cost_usd: Number.NaN as never,
      issues: [{ path: "analysis.insights.0.text", code: "too_big" }, { path: "secretKeyName.0", code: "custom: private training note" }] as never,
    } as CoachStageEvent);
    const e = JSON.parse(line);
    expect(e.error_category).toBeUndefined();
    expect(e.requested_model).toBeUndefined();
    expect(e.returned_model).toBe("ok/model-1");
    expect(e.app_build).toBeUndefined();
    expect(e.schema_version).toBeUndefined();
    expect(e.upstream_http_status).toBeUndefined();
    expect(e.exception_class).toBeUndefined();
    expect(e.cost_usd).toBeUndefined();
    for (const c of canaries) expect(line).not.toContain(c);
    expect(line).not.toContain("secretKeyName");
    expect(e.issues).toEqual([{ path: "analysis.insights.#.text", code: "too_big" }, { path: "unknown_field.#", code: "other" }]);
  });

  it("an invalid request id never reaches the line; a newline cannot split a record", () => {
    const line = serializeCoachEvent("x\n{\"event\":\"forged\"}", 0, { stage: "auth", phase: "start" });
    expect(line).not.toContain("forged");
    expect(line.includes("\n")).toBe(false);
    expect(JSON.parse(line).requestId).toBe("invalid");
  });

  it("summarizes validation issues with known paths and codes only, max 10", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ path: ["analysis", "insights", i, "text"], code: "too_big", message: "private training note" }));
    const out = summarizeIssues(many);
    expect(out).toHaveLength(10);
    expect(out[0]).toEqual({ path: "analysis.insights.#.text", code: "too_big" });
    expect(summarizeIssues([{ path: ["whoever@example.invalid"], code: "weird" }])).toEqual([{ path: "unknown_field", code: "other" }]);
    expect(summarizeIssues([{ path: [], code: "custom" }])).toEqual([{ path: "root", code: "custom" }]);
    expect(JSON.stringify(out)).not.toContain("private training note");
  });
});

describe("observer", () => {
  it("emits the terminal record once and never throws, even when the sink does", () => {
    const lines: string[] = [];
    const obs = createCoachObserver({ requestId: ID, now: () => 150, startedAtMs: 100, sink: (l) => lines.push(l) });
    obs({ stage: "response", phase: "end", terminal: true, public_http_status: 200 });
    obs({ stage: "response", phase: "error", terminal: true, public_http_status: 500 });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: "coach_request_end", elapsed_ms: 50, public_http_status: 200 });
    const broken = createCoachObserver({
      requestId: ID,
      now: Date.now,
      startedAtMs: Date.now(),
      sink: () => {
        throw new Error("pipe closed");
      },
    });
    expect(() => broken({ stage: "auth", phase: "start" })).not.toThrow();
  });

  it("two observers share nothing", () => {
    const a: string[] = [];
    const b: string[] = [];
    const oa = createCoachObserver({ requestId: ID, now: () => 1, startedAtMs: 0, sink: (l) => a.push(l) });
    const ob = createCoachObserver({ requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", now: () => 1, startedAtMs: 0, sink: (l) => b.push(l) });
    oa({ stage: "auth", phase: "start" });
    ob({ stage: "quota", phase: "start", attempt: 2 });
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0]).toContain(ID);
    expect(b[0]).not.toContain(ID);
  });

  it("traceStage times a stage and ends it exactly once; without an observer it is a no-op", () => {
    let t = 0;
    const seen: CoachStageEvent[] = [];
    const span = traceStage((e) => seen.push(e), "auth", { attempt: 1 }, () => t);
    t = 42;
    span.end();
    expect(seen).toEqual([
      { attempt: 1, stage: "auth", phase: "start" },
      { attempt: 1, stage: "auth", phase: "end", outcome: "ok", duration_ms: 42 },
    ]);
    expect(() => traceStage(undefined, "auth").fail()).not.toThrow();
  });
});

describe("request metadata", () => {
  const next = () => "11111111-1111-4111-8111-111111111111";
  it("accepts only a canonical UUIDv4 and known labels", () => {
    expect(sanitizeRequestMetadata(new Headers({ "x-ascend-request-id": ID.toUpperCase(), "x-ascend-app-build": "1.0.0+7", "x-ascend-coach-schema": "coach.followup.v1" }), next)).toEqual({ requestId: ID, appBuild: "1.0.0+7", schemaVersion: "coach.followup.v1" });
    expect(sanitizeRequestMetadata(new Headers(), next)).toEqual({ requestId: next(), appBuild: "unknown", schemaVersion: "unknown" });
  });
  it("replaces anything else with the server's own id and unknown labels", () => {
    for (const bad of ["abc", ID.replace("-4f0b-", "-1f0b-"), `${ID}x`, "x".repeat(500)]) {
      expect(sanitizeRequestMetadata(new Headers({ "x-ascend-request-id": bad, "x-ascend-app-build": "has space", "x-ascend-coach-schema": "v2" }), next)).toEqual({ requestId: next(), appBuild: "unknown", schemaVersion: "unknown" });
    }
    expect(sanitizeRequestMetadata(new Headers({ "x-ascend-app-build": "x".repeat(65) }), next).appBuild).toBe("unknown");
    expect(sanitizeRequestMetadata(new Headers({ "x-ascend-app-build": "x".repeat(64) }), next).appBuild).toBe("x".repeat(64));
  });
});

describe("safe extraction from errors", () => {
  it("reads only numeric status/code and a known limit source", () => {
    expect(upstreamFacts({ status: 402, error: { code: 402, message: "private@example.invalid", metadata: { limit_source: "openrouter_credits", other: "x" } } })).toEqual({ status: 402, code: 402, limitSource: "openrouter_credits" });
    expect(upstreamFacts({ status: 402, error: { code: "weird string", metadata: { limit_source: "https://evil.example" } } })).toEqual({ status: 402, code: null, limitSource: "unknown" });
    expect(upstreamFacts(new Error("x"))).toEqual({ status: undefined, code: null, limitSource: undefined });
  });
  it("names a closed exception class, never the message", () => {
    expect(exceptionClassOf(new TypeError("secret detail"))).toBe("TypeError");
    expect(exceptionClassOf(new SyntaxError("x"))).toBe("SyntaxError");
    class Custom extends Error {}
    expect(exceptionClassOf(new Custom("secret detail"))).toBe("other");
    expect(exceptionClassOf(Object.assign(new Error("x"), { name: "ZodError" }))).toBe("ZodError");
  });
});
