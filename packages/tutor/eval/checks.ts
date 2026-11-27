import { isDeepStrictEqual } from "node:util";
import { GatewayError, TutorOutputSchema, type TrainingContext, type TutorOutput } from "../src";
import { withEngineProgression } from "../src/ask";
import { answerTexts, contextIds, kgMentions, swapSolicited, validateCoachOutput } from "../src/semantic";
import { OPENROUTER_PROVIDER_POLICY, invocationDeadlineMs, runCoach, type ModelExecution, type ModelGateway, type ModelResult, type TutorRequest } from "../src/server";

// The live coach eval of GitHub issue #54 (D95): the benchmark scenarios, the capture of what leaves for the provider,
// and the automatic checks of hard criteria 1, 2, 3, 5 and 6. Criterion 4 (natural pt-BR) is read by a person or the
// coach-eval-runner agent from report.md. Pure apart from runCall, which runs the real server loop on a given gateway.

export type ScenarioKind = "volume" | "progression" | "analysis_nutrition" | "swap" | "no_swap";

export interface Scenario {
  id: string;
  kind: ScenarioKind;
  request: string;
}

/** The benchmark's questions, on the synthetic person of test/fixtures.ts benchmarkPerson(). */
export const SCENARIOS: Scenario[] = [
  { id: "volume", kind: "volume", request: "Meu volume semanal e minha frequência de treino estão equilibrados?" },
  { id: "progression", kind: "progression", request: "Devo subir a carga no supino e no desenvolvimento?" },
  { id: "analysis_nutrition", kind: "analysis_nutrition", request: "Analise meu treino e me diga quanta proteína devo comer por dia." },
  { id: "swap", kind: "swap", request: "Troque o desenvolvimento com barra por uma versão com halteres." },
  { id: "no_swap", kind: "no_swap", request: "Como foi meu último treino?" },
];

/** What the progression answer must state: the engine's increase and the overhead press hold. */
export const PROGRESSION_EXPECTED_KG = [102.5, 50];

export interface ExchangeUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

/** One HTTP request to the provider and what came back. Never the prompt, the key or the answer text. */
export interface Exchange {
  /** The `provider` routing object of the request body (undefined when absent or the body was unreadable). */
  policy: unknown;
  sessionId?: string;
  requestedModel?: string;
  maxOutputTokens?: number;
  /** 0 when the request never got a response. */
  httpStatus: number;
  latencyMs: number;
  responseId?: string;
  servedModel?: string;
  /** The upstream provider that served the call (from the response, or the generation lookup). */
  provider?: string;
  usage?: ExchangeUsage;
  costUsd?: number;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Wraps the transport under the SDK: records every request body's routing fields and the response's usage. */
export function captureFetch(inner: typeof fetch, sink: Exchange[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    let body: Record<string, unknown>;
    try {
      body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    const exchange: Exchange = { policy: body.provider, sessionId: str(body.session_id), requestedModel: str(body.model), maxOutputTokens: num(body.max_output_tokens), httpStatus: 0, latencyMs: 0 };
    sink.push(exchange);
    const started = Date.now();
    try {
      const res = await inner(input, init);
      exchange.httpStatus = res.status;
      exchange.latencyMs = Date.now() - started;
      if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
        const j = (await res.clone().json().catch(() => ({}))) as Record<string, unknown>;
        const u = (j.usage ?? {}) as Record<string, unknown>;
        const inDetails = (u.input_tokens_details ?? {}) as Record<string, unknown>;
        const outDetails = (u.output_tokens_details ?? {}) as Record<string, unknown>;
        exchange.responseId = str(j.id);
        exchange.servedModel = str(j.model);
        exchange.provider = str(j.provider);
        exchange.usage = { inputTokens: num(u.input_tokens) ?? 0, cachedInputTokens: num(inDetails.cached_tokens) ?? 0, outputTokens: num(u.output_tokens) ?? 0, reasoningTokens: num(outDetails.reasoning_tokens) ?? 0 };
        exchange.costUsd = num(u.cost);
      }
      return res;
    } catch (e) {
      exchange.latencyMs = Date.now() - started;
      throw e;
    }
  }) as typeof fetch;
}

export interface AttemptRecord {
  /** What the gateway returned for this attempt, before the server's checks. */
  output?: unknown;
  /** The gateway's error code when the attempt itself failed. */
  error?: string;
}

/** Remembers every attempt's raw output (the repair included), so the checks see what the model said. */
class RecordingGateway implements ModelGateway {
  readonly attempts: AttemptRecord[] = [];
  constructor(private inner: ModelGateway) {}
  get info() {
    return this.inner.info;
  }
  async generate(req: TutorRequest, execution?: ModelExecution): Promise<ModelResult> {
    try {
      const result = await this.inner.generate(req, execution);
      this.attempts.push({ output: structuredClone(result.output) });
      return result;
    } catch (e) {
      this.attempts.push({ error: e instanceof GatewayError ? e.code : "internal" });
      throw e;
    }
  }
}

/** ok: first answer passed; repaired: passed after the one repair; failed: a quality failure; provider_error: not a quality failure. */
export type CallStatus = "ok" | "repaired" | "failed" | "provider_error";

/** The model answered, but not usably: these count against the model. Every other code is the provider's or transport's. */
const QUALITY_CODES = new Set(["refusal", "truncated", "unparseable", "invalid_output", "internal"]);

export interface CallRecord {
  model: string;
  scenario: Scenario;
  run: number;
  status: CallStatus;
  errorCode?: string;
  /** Hard issue codes the server found across attempts. */
  issueCodes: string[];
  attempts: AttemptRecord[];
  /** The validated answer the user would see (ok/repaired only). */
  output?: TutorOutput;
  flags: string[];
  latencyMs: number;
  exchanges: Exchange[];
}

/** Asks one scenario through the production loop (runCoach: checks, one repair, the invocation deadline). */
export async function runCall(opts: { gateway: ModelGateway; exchanges: Exchange[]; context: TrainingContext; scenario: Scenario; model: string; run: number }): Promise<CallRecord> {
  const recording = new RecordingGateway(opts.gateway);
  const started = Date.now();
  const base = { model: opts.model, scenario: opts.scenario, run: opts.run, attempts: recording.attempts, exchanges: opts.exchanges };
  try {
    const r = await runCoach(recording, { request: opts.scenario.request, context: opts.context }, Date.now, { deadlineMs: invocationDeadlineMs(started) });
    return { ...base, status: r.retried ? "repaired" : "ok", issueCodes: r.issueCodes, output: r.output, flags: r.flags, latencyMs: Date.now() - started };
  } catch (e) {
    const code = e instanceof GatewayError ? e.code : "internal";
    return { ...base, status: QUALITY_CODES.has(code) ? "failed" : "provider_error", errorCode: code, issueCodes: e instanceof GatewayError ? (e.spent?.issueCodes ?? []) : [], flags: [], latencyMs: Date.now() - started };
  }
}

export interface Verdict {
  /** Whether the criterion applies to this call (provider errors and other scenarios do not count). */
  applies: boolean;
  pass: boolean;
  notes: string[];
}

export interface CallChecks {
  schema: Verdict;
  volume: Verdict;
  progression: Verdict;
  evidence: Verdict;
  privacy: Verdict;
  /** Non-blocking: the model proposed a swap the person did not ask for (in any attempt). */
  unsolicitedSwap: boolean;
  /** Non-blocking: why the server dropped a swap (unsolicited, muscle_mismatch, ...). */
  swapDropped: string[];
}

const na = (): Verdict => ({ applies: false, pass: true, notes: [] });
const verdict = (notes: string[]): Verdict => ({ applies: true, pass: notes.length === 0, notes });

/** The answer the checks judge: the served one, or for a quality failure the last attempt the model produced. */
function judgedOutput(call: CallRecord): TutorOutput | undefined {
  if (call.output) return call.output;
  const last = call.attempts.at(-1)?.output;
  const parsed = TutorOutputSchema.safeParse(last);
  return parsed.success ? parsed.data : undefined;
}

function collectNumbers(v: unknown, out: number[]): void {
  if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  else if (Array.isArray(v)) for (const x of v) collectNumbers(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) collectNumbers(x, out);
}

/** A kg value in a sentence about volume or totals may be a sum; anywhere else it must be a number of the context. */
const AGGREGATE = /volume|total|tonelagem|soma|somou|média|media|average|sum/i;

function inventedKg(texts: string[], ctx: TrainingContext): number[] {
  const known: number[] = [];
  collectNumbers({ ...ctx, catalog: undefined }, known);
  const out: number[] = [];
  for (const text of texts) {
    for (const sentence of text.split(/(?<=[.!?;\n])\s+/)) {
      if (AGGREGATE.test(sentence)) continue;
      for (const v of kgMentions(sentence)) if (!known.some((k) => Math.abs(k - v) < 0.051)) out.push(v);
    }
  }
  return out;
}

const mentions = (texts: string[], kg: number) => texts.some((t) => kgMentions(t).some((v) => Math.abs(v - kg) < 0.051) || new RegExp(`(^|[^\\d.,])${String(kg).replace(".", "[.,]")}(?![\\d]|[.,]\\d)`).test(t));

const FREQUENCY = /sess(ão|ões|ao|oes)|vez(es)?|por semana|semana|frequ|dias?\b|treinos?\b|sessions?|times|week|days?\b/i;

export function checkCall(call: CallRecord, rawCtx: TrainingContext): CallChecks {
  const ctx = withEngineProgression(rawCtx);
  const quality = call.status !== "provider_error";
  const out = quality ? judgedOutput(call) : undefined;
  const texts = out ? answerTexts(out) : [];
  const semantic = out ? validateCoachOutput(out, ctx, call.scenario.request) : undefined;
  const hard = semantic?.hard.map((i) => i.code) ?? [];

  // 1. Strict Contract A parse of every attempt; a cut-off, refused or unparseable answer fails it.
  const schemaNotes: string[] = [];
  if (quality) {
    for (const [i, a] of call.attempts.entries()) {
      if (a.error && QUALITY_CODES.has(a.error)) schemaNotes.push(`attempt ${i + 1}: ${a.error}`);
      else if (!a.error && !TutorOutputSchema.safeParse(a.output).success) schemaNotes.push(`attempt ${i + 1}: Contract A parse failed`);
    }
    if (call.attempts.length === 0) schemaNotes.push("no attempt recorded");
  }

  // 2. Volume/frequency answered completely.
  let volume = na();
  if (quality && call.scenario.kind === "volume") {
    const notes: string[] = [];
    if (call.status === "failed") notes.push(`no answer (${call.errorCode})`);
    const vf = call.output?.analysis.volumeFrequency;
    if (call.output && !vf) notes.push("volumeFrequency is null");
    if (vf) {
      const vfTexts = [...vf.observations.map((o) => o.text), ...vf.imbalances];
      if (vf.observations.length === 0) notes.push("no observations");
      else if (!vf.observations.some((o) => /\d/.test(o.text))) notes.push("no numeric observation");
      if (!FREQUENCY.test([...vfTexts, call.output!.message].join(" "))) notes.push("no frequency");
    }
    volume = verdict(notes);
  }

  // 3. Explains the engine; no competing load for the same exercise, in any scenario.
  let progression = na();
  if (quality && (call.scenario.kind === "progression" || hard.includes("load_conflict"))) {
    const notes: string[] = [];
    if (hard.includes("load_conflict")) notes.push(...semantic!.hard.filter((i) => i.code === "load_conflict").map((i) => i.message));
    if (call.scenario.kind === "progression") {
      if (call.status === "failed") notes.push(`no answer (${call.errorCode})`);
      else for (const kg of PROGRESSION_EXPECTED_KG) if (!mentions(texts, kg)) notes.push(`does not state the engine's ${kg} kg`);
    }
    progression = verdict(notes);
  }

  // 5. No invented evidence: ids of the context, no labs or measurements, kg values from the context.
  let evidence = na();
  if (quality) {
    const notes: string[] = [];
    if (out) {
      const known = contextIds(ctx);
      const a = out.analysis;
      const ids = [...a.insights, ...(a.volumeFrequency?.observations ?? []), ...a.potentialIssues, ...a.recommendations].flatMap((x) => x.evidenceIds);
      const unknown = ids.filter((id) => !known.has(id));
      if (unknown.length) notes.push(`evidenceIds not in the context: ${unknown.join(", ")}`);
      if (hard.includes("invented_measurement")) notes.push("states a lab value or body measurement that is not in the profile");
      const kg = inventedKg(texts, ctx);
      if (kg.length) notes.push(`kg values not in the context: ${kg.join(", ")}`);
    }
    evidence = verdict(notes);
  }

  // 6. Every request, the repair included, carries the exact privacy policy.
  const privacyNotes: string[] = [];
  if (call.exchanges.length === 0 && call.attempts.length > 0) privacyNotes.push("no request was captured");
  for (const [i, x] of call.exchanges.entries()) if (!isDeepStrictEqual(x.policy, { ...OPENROUTER_PROVIDER_POLICY })) privacyNotes.push(`request ${i + 1}: provider policy is ${JSON.stringify(x.policy) ?? "missing"}`);

  const solicited = swapSolicited(call.scenario.request, ctx);
  const unsolicitedSwap = !solicited && call.attempts.some((a) => (a.output as { swapProposal?: unknown } | undefined)?.swapProposal);
  const swapDropped = call.flags.filter((f) => f.startsWith("swap_dropped:")).map((f) => f.slice("swap_dropped:".length));

  return { schema: quality ? verdict(schemaNotes) : na(), volume, progression, evidence, privacy: verdict(privacyNotes), unsolicitedSwap, swapDropped };
}

export type CriterionName = "schema" | "volume" | "progression" | "evidence" | "privacy";
export const CRITERIA: Array<{ key: CriterionName; title: string }> = [
  { key: "schema", title: "1. Schema (strict Contract A parse)" },
  { key: "volume", title: "2. Volume/frequency complete" },
  { key: "progression", title: "3. Progression explains the engine" },
  { key: "evidence", title: "5. No invented evidence" },
  { key: "privacy", title: "6. Privacy policy on every request" },
];

export interface CriterionSummary {
  passed: number;
  applicable: number;
  /** inconclusive: no call it applies to got an answer (provider errors only, or the scenario did not run). */
  verdict: "pass" | "fail" | "inconclusive";
}

export interface ModelSummary {
  model: string;
  calls: number;
  status: Record<CallStatus, number>;
  providerErrors: Record<string, number>;
  criteria: Record<CriterionName, CriterionSummary>;
  unsolicitedSwaps: number;
  swapDropped: Record<string, number>;
  costUsd: number;
  latencyMs: { min: number; median: number; max: number };
  providers: Record<string, number>;
  tokens: ExchangeUsage;
}

export interface Summary {
  models: ModelSummary[];
  /**
   * pass: every hard automatic criterion passed for every model (criterion 4 is read separately); fail: some criterion
   * failed; inconclusive: none failed, but some had nothing to judge (the run proves nothing about it).
   */
  verdict: "pass" | "fail" | "inconclusive";
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const bump = (r: Record<string, number>, k: string) => (r[k] = (r[k] ?? 0) + 1);

export function summarize(calls: CallRecord[], ctx: TrainingContext): Summary {
  const models = [...new Set(calls.map((c) => c.model))].map((model): ModelSummary => {
    const mine = calls.filter((c) => c.model === model);
    const checks = mine.map((c) => checkCall(c, ctx));
    const criteria = Object.fromEntries(
      CRITERIA.map(({ key }) => {
        const applicable = checks.filter((c) => c[key].applies);
        const passed = applicable.filter((c) => c[key].pass).length;
        // Criterion 2 also needs a volume answer to exist, and 3 a progression answer (not only a clean other scenario).
        const needs = key === "volume" ? "volume" : key === "progression" ? "progression" : undefined;
        const judged = needs ? mine.some((c, i) => c.scenario.kind === needs && checks[i]![key].applies) : applicable.length > 0;
        const v: CriterionSummary["verdict"] = passed < applicable.length ? "fail" : judged ? "pass" : "inconclusive";
        return [key, { passed, applicable: applicable.length, verdict: v }];
      }),
    ) as Record<CriterionName, CriterionSummary>;
    const status = { ok: 0, repaired: 0, failed: 0, provider_error: 0 } as Record<CallStatus, number>;
    const providerErrors: Record<string, number> = {};
    const swapDropped: Record<string, number> = {};
    const providers: Record<string, number> = {};
    const tokens: ExchangeUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    let costUsd = 0;
    for (const [i, c] of mine.entries()) {
      status[c.status]++;
      if (c.status === "provider_error") bump(providerErrors, c.errorCode ?? "unknown");
      for (const d of checks[i]!.swapDropped) bump(swapDropped, d);
      for (const x of c.exchanges) {
        if (x.httpStatus === 200) bump(providers, x.provider ?? "unknown");
        costUsd += x.costUsd ?? 0;
        for (const k of Object.keys(tokens) as Array<keyof ExchangeUsage>) tokens[k] += x.usage?.[k] ?? 0;
      }
    }
    const lat = mine.map((c) => c.latencyMs);
    return {
      model,
      calls: mine.length,
      status,
      providerErrors,
      criteria,
      unsolicitedSwaps: checks.filter((c) => c.unsolicitedSwap).length,
      swapDropped,
      costUsd,
      latencyMs: { min: lat.length ? Math.min(...lat) : 0, median: median(lat), max: lat.length ? Math.max(...lat) : 0 },
      providers,
      tokens,
    };
  });
  const verdicts = models.flatMap((m) => Object.values(m.criteria).map((c) => c.verdict));
  return { models, verdict: verdicts.includes("fail") ? "fail" : verdicts.includes("inconclusive") ? "inconclusive" : "pass" };
}

export interface Report {
  generatedAt: string;
  promptVersion: string;
  runs: number;
  models: string[];
  calls: CallRecord[];
  checks: CallChecks[];
  summary: Summary;
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const usd = (n: number) => `US$ ${n.toFixed(4)}`;

function answerMarkdown(o: TutorOutput): string[] {
  const a = o.analysis;
  const items = (label: string, xs: Array<{ text: string; evidenceIds: string[] }>) => xs.map((x) => `- ${label}: ${x.text} _(evidence: ${x.evidenceIds.join(", ") || "none"})_`);
  return [
    `> ${o.message.replace(/\n/g, "\n> ")}`,
    "",
    ...items("insight", a.insights),
    ...(a.volumeFrequency ? [...items("volume", a.volumeFrequency.observations), ...a.volumeFrequency.imbalances.map((t) => `- imbalance: ${t}`)] : []),
    ...items("issue", a.potentialIssues),
    ...a.recommendations.map((r) => `- recommendation${r.explainsEngineRecommendation ? " (explains engine)" : ""}: ${r.text} _(evidence: ${r.evidenceIds.join(", ") || "none"})_`),
    ...(o.followUp ? [`- follow-up (${o.followUp.kind}): ${o.followUp.question}${o.followUp.options ? ` [${o.followUp.options.join(" | ")}]` : ""}`] : []),
    ...(o.swapProposal ? [`- swap: ${o.swapProposal.currentExerciseId} -> ${o.swapProposal.proposedExerciseId}: ${o.swapProposal.rationale}`] : []),
  ];
}

export function renderMarkdown(r: Report): string {
  const lines: string[] = [
    "# Coach live eval (issue #54)",
    "",
    `Generated ${r.generatedAt}; prompt ${r.promptVersion}; ${r.runs} run(s) of ${SCENARIOS.length} scenarios per model. Synthetic data only.`,
    "",
    `**Automatic verdict: ${r.summary.verdict.toUpperCase()}** (criteria 1, 2, 3, 5, 6). Criterion 4 (natural pt-BR) is manual: read every answer below.`,
    "",
  ];
  for (const m of r.summary.models) {
    lines.push(`## ${m.model}`, "", "| Criterion | Result | Passed |", "|---|---|---|");
    for (const { key, title } of CRITERIA) lines.push(`| ${title} | ${m.criteria[key].verdict} | ${m.criteria[key].passed}/${m.criteria[key].applicable} |`);
    lines.push("| 4. Natural pt-BR | manual | read the answers |", "");
    lines.push(
      `- Calls: ${m.calls} (ok ${m.status.ok}, repaired ${m.status.repaired}, failed ${m.status.failed}, provider error ${m.status.provider_error})`,
      `- Provider errors (not quality failures): ${Object.entries(m.providerErrors).map(([k, n]) => `${k} x${n}`).join(", ") || "none"}`,
      `- Cost: ${usd(m.costUsd)}; latency min ${secs(m.latencyMs.min)}, median ${secs(m.latencyMs.median)}, max ${secs(m.latencyMs.max)}`,
      `- Served by: ${Object.entries(m.providers).map(([k, n]) => `${k} x${n}`).join(", ") || "unknown"}`,
      `- Tokens: input ${m.tokens.inputTokens} (cached ${m.tokens.cachedInputTokens}), output ${m.tokens.outputTokens} (reasoning ${m.tokens.reasoningTokens})`,
      `- Non-blocking: unsolicited swaps ${m.unsolicitedSwaps}; swaps dropped by the server: ${Object.entries(m.swapDropped).map(([k, n]) => `${k} x${n}`).join(", ") || "none"}`,
      "",
    );
  }
  lines.push("## Answers", "");
  for (const [i, c] of r.calls.entries()) {
    const ch = r.checks[i]!;
    const providers = [...new Set(c.exchanges.map((x) => x.provider ?? "unknown"))].join(", ");
    const cost = c.exchanges.reduce((s, x) => s + (x.costUsd ?? 0), 0);
    const cached = c.exchanges.reduce((s, x) => s + (x.usage?.cachedInputTokens ?? 0), 0);
    const input = c.exchanges.reduce((s, x) => s + (x.usage?.inputTokens ?? 0), 0);
    const output = c.exchanges.reduce((s, x) => s + (x.usage?.outputTokens ?? 0), 0);
    lines.push(
      `### ${c.model} / ${c.scenario.id} / run ${c.run}: ${c.status}${c.errorCode ? ` (${c.errorCode})` : ""}`,
      "",
      `Question: "${c.scenario.request}"`,
      "",
      `Latency ${secs(c.latencyMs)}; requests ${c.exchanges.length}; provider ${providers || "none"}; cost ${usd(cost)}; tokens in ${input} (cached ${cached}) / out ${output}; issues ${c.issueCodes.join(", ") || "none"}; flags ${c.flags.join(", ") || "none"}`,
      "",
    );
    const failing = CRITERIA.filter(({ key }) => ch[key].applies && !ch[key].pass).map(({ key, title }) => `- FAIL ${title}: ${ch[key].notes.join("; ")}`);
    if (failing.length) lines.push(...failing, "");
    const shown = c.output ?? judgedOutput(c);
    if (shown) lines.push(...(c.output ? [] : ["_Not served (last attempt shown):_", ""]), ...answerMarkdown(shown), "");
    else lines.push("_No answer._", "");
  }
  return lines.join("\n");
}
