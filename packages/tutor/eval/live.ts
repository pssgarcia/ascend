// Live coach eval for GitHub issue #54 (D95): the benchmark scenarios against the real provider, through the production
// loop (OpenAIGateway + runCoach, repair included). Spends OpenRouter credit (about US$ 0.001 per call); synthetic data only.
//
//   npm run eval:live --workspace packages/tutor -- [--model id]... [--effort default|minimal|low|medium|high]... [--runs 2] [--only scenario]... [--out dir] [--env-file path]
//
// The key comes from TUTOR_API_KEY or from TUTOR_API_KEY in an env file (default: api/.env.local of the current
// directory or of the main checkout). It is never printed or written. Exit code: 0 pass, 1 a hard automatic criterion
// failed, 2 inconclusive (nothing to judge for some criterion, e.g. provider errors only), 3 setup error.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_OPENROUTER_BASE_URL, DEFAULT_OPENROUTER_MODEL, OpenAIGateway, PROMPT_VERSION, type ReasoningEffort } from "../src/server";
import { benchmarkContexts } from "../test/fixtures";
import { SCENARIOS, captureFetch, checkCall, releaseFailures, renderMarkdown, runCall, summarize, type CallRecord, type Exchange, type Report } from "./checks";

function fail(message: string): never {
  console.error(`eval:live: ${message}`);
  process.exit(3);
}

const { values } = parseArgs({
  options: {
    model: { type: "string", multiple: true },
    effort: { type: "string", multiple: true },
    runs: { type: "string", default: "2" },
    only: { type: "string", multiple: true },
    out: { type: "string" },
    "env-file": { type: "string" },
  },
});

const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1) fail("--runs must be a positive integer");
const models = values.model?.length ? values.model : [DEFAULT_OPENROUTER_MODEL];

const scenarios = values.only ? SCENARIOS.filter((x) => values.only!.includes(x.id)) : SCENARIOS;
if (values.only && scenarios.length !== new Set(values.only).size) fail(`--only must be one of ${SCENARIOS.map((x) => x.id).join(", ")}`);

/** "default" sends no reasoning setting, which is what production does today; several levels are compared side by side. */
const efforts = values.effort?.length ? values.effort : ["default"];
const LEVELS = ["default", "minimal", "low", "medium", "high"];
if (efforts.some((e) => !LEVELS.includes(e))) fail(`--effort must be one of ${LEVELS.join(", ")}`);

/** The main checkout's root (a worktree shares its git dir), or undefined outside git. */
function mainRepoRoot(): string | undefined {
  try {
    return dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
  } catch {
    return undefined;
  }
}

function readKey(): string {
  if (process.env.TUTOR_API_KEY) return process.env.TUTOR_API_KEY;
  const root = mainRepoRoot();
  const candidates = values["env-file"] ? [resolve(values["env-file"])] : [resolve("api/.env.local"), ...(root ? [join(root, "api/.env.local"), join(root, "apps/api/.env.local")] : [])];
  const file = candidates.find((f) => existsSync(f));
  if (!file) fail(`no TUTOR_API_KEY in the environment and no env file found (tried ${candidates.join(", ")}); pass --env-file`);
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*TUTOR_API_KEY\s*=\s*(.*?)\s*$/);
    if (m?.[1]) return m[1].replace(/^["']|["']$/g, "");
  }
  return fail(`${file} has no TUTOR_API_KEY`);
}

const key = readKey();
const outDir = resolve(values.out ?? join(tmpdir(), `ascend-coach-eval-${new Date().toISOString().replace(/[:.]/g, "-")}`));

/** OpenRouter does not always name the upstream provider in the response; its generation record does. */
async function lookupProvider(x: Exchange): Promise<void> {
  if (x.provider || !x.responseId) return;
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const res = await fetch(`${DEFAULT_OPENROUTER_BASE_URL}/generation?id=${encodeURIComponent(x.responseId)}`, { headers: { authorization: `Bearer ${key}` } });
      if (!res.ok) continue;
      const g = (await res.json()) as { data?: { provider_name?: unknown; total_cost?: unknown } };
      if (typeof g.data?.provider_name === "string") {
        x.provider = g.data.provider_name;
        if (x.costUsd === undefined && typeof g.data.total_cost === "number") x.costUsd = g.data.total_cost;
        return;
      }
    } catch {
      // The lookup is best effort: the provider stays "unknown" in the report.
    }
  }
}

const contexts = await benchmarkContexts();
const calls: CallRecord[] = [];
const variants = models.flatMap((model) => efforts.map((effort) => ({ model, effort, label: efforts.length > 1 || effort !== "default" ? `${model} (reasoning ${effort})` : model })));
console.log(`eval:live: ${variants.length} variant(s) x ${runs} run(s) x ${scenarios.length} scenarios; prompt ${PROMPT_VERSION}`);
for (const { model, effort, label } of variants) {
  for (let run = 1; run <= runs; run++) {
    for (const scenario of scenarios) {
      const exchanges: Exchange[] = [];
      const gateway = new OpenAIGateway({ provider: "openrouter", apiKey: key, model, ...(effort === "default" ? {} : { reasoningEffort: effort as ReasoningEffort }), fetch: captureFetch((...a) => fetch(...a), exchanges) });
      const call = await runCall({ gateway, exchanges, context: contexts[scenario.person], scenario, model: label, run });
      calls.push(call);
      console.log(`  ${label} ${scenario.id} #${run}: ${call.status}${call.errorCode ? ` (${call.errorCode})` : ""} in ${(call.latencyMs / 1000).toFixed(1)} s`);
    }
  }
}
for (const x of calls.flatMap((c) => c.exchanges)) await lookupProvider(x);

const summary = summarize(calls, contexts);
const release = releaseFailures(calls, contexts);
const report: Report = { generatedAt: new Date().toISOString(), promptVersion: PROMPT_VERSION, runs, models: variants.map((v) => v.label), calls, checks: calls.map((c) => checkCall(c, contexts)), summary };
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
writeFileSync(join(outDir, "report.md"), renderMarkdown(report));
for (const m of summary.models) {
  console.log(`${m.model}: ${Object.entries(m.criteria).map(([k, c]) => `${k}=${c.verdict} ${c.passed}/${c.applicable}`).join(", ")}; US$ ${m.costUsd.toFixed(4)}`);
}
console.log(`release rule: ${release.approved ? "approved" : "not approved"}; blocking: ${release.blocking.join(" | ") || "none"}; others: ${release.others.join(" | ") || "none"}`);
console.log(`eval:live: report in ${join(outDir, "report.md")}`);
process.exit({ pass: 0, fail: 1, inconclusive: 2 }[summary.verdict]);
