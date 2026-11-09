import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { coachOutput } from "./fixtures";
import { BUDGET_USD_CEILING, MAX_CALLS_CEILING, SMOKE_SCENARIOS, SmokeConfigError, parseSmokeArgs, planDryRun, runSmoke, strictOrigin, validateLive, worstCaseUsd } from "../src/productionSmoke";

// The operator smoke is dry-run first and fail-closed. Everything here is offline: a live run is never executed by tests.

const root = resolve(__dirname, "../../..");
const ORIGIN = "https://approved.example";
const TOKEN = "synthetic-owner-token-never-print";
const liveEnv = { ASCEND_SMOKE_OWNER_ACCESS_TOKEN: TOKEN, ASCEND_SMOKE_APPROVED_ORIGIN: ORIGIN };
const liveArgs = ["--execute", "--approved-run-id=run-2026-11-08", `--base-url=${ORIGIN}`, "--max-calls=4", "--budget-usd=0.05", "--price-input-per-mtok=0.1", "--price-output-per-mtok=0.1"];

const answerJson = (followUp: unknown = null) => ({
  output: { ...coachOutput({ message: "ok", followUp: followUp as never }), followUpQuestions: followUp ? [(followUp as { question: string }).question] : [] },
  flags: [],
  retried: false,
  model: { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash-1017", promptVersion: "1" },
});
const okResponse = (body: unknown, requestId = "rid") => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "x-ascend-request-id": requestId } });

describe("dry run (the default)", () => {
  it("prints the planned scenarios and never calls fetch or reads the token", async () => {
    const config = parseSmokeArgs([], { ASCEND_SMOKE_OWNER_ACCESS_TOKEN: TOKEN });
    expect(config.execute).toBe(false);
    const plan = planDryRun(config);
    expect(plan).toMatchObject({ mode: "dry-run", network: "none", plannedCalls: 4 });
    expect(plan.scenarios.map((s) => s.id)).toEqual(["empty_session_initial", "closed_option_answer", "responder_open_answer", "new_session_first_message"]);
    expect(JSON.stringify(plan)).not.toContain(TOKEN);
  });

  it("the CLI with no flags exits 0, prints only the plan and opens no network connection", () => {
    const out = execFileSync(process.execPath, [resolve(root, "scripts/smoke-coach-production.mjs")], { env: { PATH: process.env.PATH ?? "", ASCEND_SMOKE_OWNER_ACCESS_TOKEN: TOKEN }, encoding: "utf8" });
    expect(JSON.parse(out)).toMatchObject({ mode: "dry-run", network: "none" });
    expect(out).not.toContain(TOKEN);
  });

  it("--execute without the approval pieces is refused before any fetch", async () => {
    const fetchImpl = vi.fn();
    for (const [args, env] of [
      [["--execute"], liveEnv],
      [liveArgs.filter((a) => !a.startsWith("--approved-run-id")), liveEnv],
      [liveArgs.filter((a) => !a.startsWith("--base-url")), liveEnv],
      [liveArgs, { ...liveEnv, ASCEND_SMOKE_OWNER_ACCESS_TOKEN: undefined }],
      [liveArgs, { ...liveEnv, ASCEND_SMOKE_APPROVED_ORIGIN: undefined }],
      [liveArgs, { ...liveEnv, ASCEND_SMOKE_APPROVED_ORIGIN: "https://other.example" }],
      [liveArgs.filter((a) => !a.startsWith("--price-")), liveEnv],
    ] as Array<[string[], Record<string, string | undefined>]>) {
      await expect(runSmoke({ config: parseSmokeArgs(args, env), env, fetchImpl: fetchImpl as never })).rejects.toBeInstanceOf(SmokeConfigError);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("ceilings: at most 4 calls and 0.05 USD, no token argument, no unknown option", () => {
    expect(() => parseSmokeArgs(["--max-calls=5"], {})).toThrow(SmokeConfigError);
    expect(() => parseSmokeArgs(["--max-calls=0"], {})).toThrow(SmokeConfigError);
    expect(() => parseSmokeArgs(["--budget-usd=0.06"], {})).toThrow(SmokeConfigError);
    expect(() => parseSmokeArgs(["--budget-usd=0"], {})).toThrow(SmokeConfigError);
    expect(() => parseSmokeArgs(["--token=abc"], {})).toThrow(SmokeConfigError);
    expect(() => parseSmokeArgs(["--access-token", "abc"], {})).toThrow(SmokeConfigError);
    expect(MAX_CALLS_CEILING).toBe(4);
    expect(BUDGET_USD_CEILING).toBe(0.05);
  });

  it("the target may default from ASCEND_PUBLIC_BASE_URL but is never a source constant", () => {
    expect(parseSmokeArgs([], { ASCEND_PUBLIC_BASE_URL: ORIGIN }).origin).toBe(ORIGIN);
    for (const file of ["scripts/smoke-coach-production.mjs", "packages/tutor/src/productionSmoke.ts"]) {
      const src = readFileSync(resolve(root, file), "utf8");
      const urls = [...src.matchAll(/https?:\/\/[A-Za-z0-9.-]+/g)].map((m) => m[0]);
      // Only documentation placeholders: no real host baked into the code.
      for (const u of urls) expect(u).toMatch(/\.example$|^https?:\/\/<|^https:\/\/app\.example/);
    }
  });
});

describe("live target validation", () => {
  it("accepts only a bare HTTPS origin", () => {
    expect(strictOrigin("https://approved.example")).toBe(ORIGIN);
    expect(strictOrigin("https://approved.example/")).toBe(ORIGIN);
    for (const bad of ["http://approved.example", "https://user:pw@approved.example", "https://approved.example/?token=abc", "https://approved.example/api/tutor", "https://approved.example/#x", "not a url", undefined]) {
      expect(() => strictOrigin(bad as string)).toThrow(SmokeConfigError);
    }
  });

  it("validateLive needs the approval record, the exact approved origin, the token and the price ceilings", () => {
    const ok = validateLive(parseSmokeArgs(liveArgs, liveEnv), liveEnv);
    expect(ok.origin).toBe(ORIGIN);
    expect(() => validateLive(parseSmokeArgs([...liveArgs.filter((a) => !a.startsWith("--approved-run-id")), "--approved-run-id=x"], liveEnv), liveEnv)).toThrow(SmokeConfigError);
  });
});

describe("live run (offline transport)", () => {
  const run = (fetchImpl: typeof fetch, args = liveArgs, env: Record<string, string | undefined> = liveEnv) => runSmoke({ config: parseSmokeArgs(args, env), env, fetchImpl });

  it("runs the four scenarios in order with the token only in Authorization, validating canonical and legacy wire shapes", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return okResponse(answerJson(calls.length === 1 ? { question: "Qual objetivo?", kind: "open", options: null } : null), `rid-${calls.length}`);
    }) as unknown as typeof fetch;
    // Generous budget for this offline test: tiny price ceilings.
    const report = await run(fetchImpl, ["--execute", "--approved-run-id=run-2026-11-08", `--base-url=${ORIGIN}`, "--price-input-per-mtok=0.01", "--price-output-per-mtok=0.01"]);
    expect(report.calls).toBe(4);
    expect(report.scenarios.map((s) => [s.id, s.ok])).toEqual(SMOKE_SCENARIOS.map((s) => [s.id, true]));
    expect(report.scenarios.map((s) => s.followUp)).toEqual(["open", "none", "none", "none"]);
    expect(report.scenarios.every((s) => s.canonicalOk && s.legacyAliasOk)).toBe(true);
    expect(report.scenarios[0]!.requestId).toBe("rid-1");
    for (const c of calls) {
      expect(c.url).toBe(`${ORIGIN}/api/tutor`);
      expect(c.init.redirect).toBe("manual");
      const headers = c.init.headers as Record<string, string>;
      expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(String(c.init.body)).not.toContain(TOKEN);
    }
    // Injected conversation context is labelled, and the reply request stays the user's own words.
    expect(report.scenarios.filter((s) => s.injectedContext).map((s) => s.id)).toEqual(["closed_option_answer", "responder_open_answer"]);
    expect(JSON.parse(String(calls[1]!.init.body))).toMatchObject({ request: "Ganhar massa", replyContext: { kind: "closed", selectedOption: "Ganhar massa" } });
    expect(JSON.stringify(report)).not.toContain(TOKEN);
  });

  it("stops at the first failure without retrying it and without printing details", async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      return n === 2 ? new Response(JSON.stringify({ error: "provider_billing", message: "m" }), { status: 503, headers: { "x-ascend-request-id": "rid-2" } }) : okResponse(answerJson());
    }) as unknown as typeof fetch;
    const report = await run(fetchImpl, ["--execute", "--approved-run-id=run-2026-11-08", `--base-url=${ORIGIN}`, "--price-input-per-mtok=0.01", "--price-output-per-mtok=0.01"]);
    expect(n).toBe(2);
    expect(report.scenarios.map((s) => s.ok)).toEqual([true, false]);
    expect(report.scenarios[1]).toMatchObject({ category: "provider_billing", httpStatus: 503, requestId: "rid-2" });
    expect(report.stoppedBecause).toMatch(/not retried/);
  });

  it("budget admission happens before every call on worst cases: the next call that cannot fit is never sent", async () => {
    const fetchImpl = vi.fn(async () => okResponse(answerJson()));
    // At 0.50 USD/Mtok both ways one POST reserves roughly 0.026: the second would pass 0.05.
    const report = await run(fetchImpl as never, ["--execute", "--approved-run-id=run-2026-11-08", `--base-url=${ORIGIN}`, "--price-input-per-mtok=0.5", "--price-output-per-mtok=0.5"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(report.scenarios).toHaveLength(1);
    expect(report.stoppedBecause).toMatch(/budget/);
    // A price so high that not even one call fits: no fetch at all.
    const none = vi.fn();
    const refused = await run(none as never, ["--execute", "--approved-run-id=run-2026-11-08", `--base-url=${ORIGIN}`, "--price-input-per-mtok=100", "--price-output-per-mtok=100"]);
    expect(none).not.toHaveBeenCalled();
    expect(refused.calls).toBe(0);
  });

  it("worst case reserves both permitted attempts with the full output cap", () => {
    // 2 attempts x 16000 output tokens at 1 USD/Mtok = 0.032 before any input cost.
    expect(worstCaseUsd(0, 0.0001, 1)).toBeGreaterThan(0.032);
    expect(worstCaseUsd(2000, 1, 1)).toBeGreaterThan(worstCaseUsd(1000, 1, 1));
  });

  it("refuses to follow a redirect with the token and reports no response body", async () => {
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: "https://evil.example/collect" } })) as unknown as typeof fetch;
    const report = await run(fetchImpl, ["--execute", "--approved-run-id=run-2026-11-08", `--base-url=${ORIGIN}`, "--price-input-per-mtok=0.01", "--price-output-per-mtok=0.01"]);
    expect(report.scenarios).toHaveLength(1);
    expect(report.scenarios[0]).toMatchObject({ ok: false, category: "redirect_refused", httpStatus: undefined });
    expect(report.stoppedBecause).toMatch(/not retried/);
    expect(JSON.stringify(report)).not.toMatch(/evil.example/);
  });

  it("a legacy-alias mismatch makes a scenario fail", async () => {
    const bad = answerJson({ question: "Q?", kind: "open", options: null });
    (bad.output as { followUpQuestions: string[] }).followUpQuestions = [];
    const fetchImpl = (async () => okResponse(bad)) as unknown as typeof fetch;
    const report = await run(fetchImpl, ["--execute", "--approved-run-id=run-2026-11-08", `--base-url=${ORIGIN}`, "--price-input-per-mtok=0.01", "--price-output-per-mtok=0.01"]);
    expect(report.scenarios[0]).toMatchObject({ ok: false, canonicalOk: true, legacyAliasOk: false });
  });
});
