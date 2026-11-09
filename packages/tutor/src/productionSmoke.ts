// Operator-only smoke of the REAL deployed route (POST <origin>/api/tutor): logic behind scripts/smoke-coach-production.mjs.
// Default is a dry run that never touches the network. A live run needs an explicit approval record, an exact approved
// origin, a call cap, a budget and conservative price ceilings, and it spends the normal production quota. Nothing here is
// reachable from the app and nothing in CI runs it live. It uses the real RemoteCoach/CoachAnswerSchema (no schema copy).

import { CoachAnswerSchema, type TrainingContext } from "./contracts";
import { GatewayError, RemoteCoach, type CoachQuestion } from "./gateway";

export const MAX_CALLS_CEILING = 4;
export const BUDGET_USD_CEILING = 0.05;
/** The output cap the production configuration requests per model call (P0 design). */
export const OUTPUT_TOKEN_CAP = 16_000;
/** System prompt, schema and framing around the user turn, in tokens; deliberately high. */
const PROMPT_ALLOWANCE_TOKENS = 8_000;
/** What the existing semantic repair adds to its input (the prior-issue list). */
const REPAIR_EXTRA_INPUT_TOKENS = 3_000;

export class SmokeConfigError extends Error {}

export interface SmokeConfig {
  execute: boolean;
  approvedRunId?: string;
  /** Origin only, e.g. https://app.example (the path /api/tutor is appended). */
  origin?: string;
  maxCalls: number;
  budgetUsd: number;
  /** Operator-approved upper bounds, USD per million tokens. */
  priceInputPerMTok?: number;
  priceOutputPerMTok?: number;
  output?: string;
}

const num = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : Number(v));

/** Arguments + the few environment variables the contract allows. The token is never an argument. */
export function parseSmokeArgs(argv: string[], env: Record<string, string | undefined>): SmokeConfig {
  const flags = new Map<string, string | true>();
  for (const a of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) throw new SmokeConfigError(`Unknown argument: ${a.startsWith("--") ? a.split("=")[0] : "(positional)"}`);
    flags.set(m[1]!, m[2] ?? true);
  }
  const known = new Set(["execute", "approved-run-id", "base-url", "max-calls", "budget-usd", "price-input-per-mtok", "price-output-per-mtok", "output"]);
  for (const k of flags.keys()) if (!known.has(k)) throw new SmokeConfigError(`Unknown option --${k}`);
  const str = (k: string) => (typeof flags.get(k) === "string" ? (flags.get(k) as string) : undefined);
  const maxCalls = num(str("max-calls")) ?? MAX_CALLS_CEILING;
  const budgetUsd = num(str("budget-usd")) ?? BUDGET_USD_CEILING;
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > MAX_CALLS_CEILING) throw new SmokeConfigError(`--max-calls must be 1..${MAX_CALLS_CEILING}`);
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd > BUDGET_USD_CEILING) throw new SmokeConfigError(`--budget-usd must be > 0 and at most ${BUDGET_USD_CEILING}`);
  return {
    execute: flags.get("execute") === true,
    approvedRunId: str("approved-run-id"),
    origin: str("base-url") ?? env.ASCEND_PUBLIC_BASE_URL?.trim() ?? undefined,
    maxCalls,
    budgetUsd,
    priceInputPerMTok: num(str("price-input-per-mtok")),
    priceOutputPerMTok: num(str("price-output-per-mtok")),
    output: str("output"),
  };
}

/** The exact HTTPS origin, or an error: no userinfo, no query or fragment, no path, no http. */
export function strictOrigin(raw: string | undefined): string {
  if (!raw) throw new SmokeConfigError("A target origin is required (--base-url or ASCEND_PUBLIC_BASE_URL)");
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new SmokeConfigError("The target is not a valid URL");
  }
  if (u.protocol !== "https:") throw new SmokeConfigError("The live target must be HTTPS");
  if (u.username || u.password) throw new SmokeConfigError("The target must not carry credentials");
  if (u.search || u.hash) throw new SmokeConfigError("The target must not carry a query or fragment");
  if (u.pathname !== "/" && u.pathname !== "") throw new SmokeConfigError("The target must be an origin, without a path");
  return u.origin;
}

/** A tiny synthetic training context (no real history or identity), shaped like buildContext's output. */
export function syntheticContext(): TrainingContext {
  return {
    generatedAt: "2026-01-01T00:00:00.000Z",
    generatedAtMs: 1_767_225_600_000,
    windowWeeks: 8,
    profile: { language: "pt", experience: "intermediate", goals: ["hypertrophy"], weightUnit: "kg", availableEquipment: ["barbell", "dumbbell"], constraints: [], notes: "" },
    adherence: { totalWorkouts: 0, workoutsPerWeek: [], averagePerWeek: 0, streakWeeks: 0 },
    routines: [],
    programs: [],
    recentWorkouts: [],
    exercises: [],
    setsPerMuscleGroup: {},
    catalog: [
      { id: "lib:barbell-bench-press", name: "Barbell Bench Press", kind: "weight_reps", equipment: "barbell", primaryMuscle: "chest" },
      { id: "lib:back-squat", name: "Back Squat", kind: "weight_reps", equipment: "barbell", primaryMuscle: "quads" },
    ],
    deterministicProgression: { recommendations: [] },
  };
}

const PRIOR_USER = "Quero orientacao de treino";
export interface SmokeScenario {
  id: string;
  label: string;
  /** True when the earlier coach question is a fixture we inject, not something the model chose. */
  injectedContext: boolean;
  question(context: TrainingContext): CoachQuestion;
}

/** Four sequential POSTs, exactly the approved scenarios. */
export const SMOKE_SCENARIOS: readonly SmokeScenario[] = [
  { id: "empty_session_initial", label: "initial message in an empty session", injectedContext: false, question: (context) => ({ request: "Oi coach, como voce pode me ajudar?", context }) },
  {
    id: "closed_option_answer",
    label: "closed-option answer to an injected synthetic question",
    injectedContext: true,
    question: (context) => ({
      request: "Ganhar massa",
      context,
      history: [{ role: "user", text: PRIOR_USER }, { role: "coach", text: "Qual e seu objetivo principal?" }],
      replyContext: { question: "Qual e seu objetivo principal?", kind: "closed", selectedOption: "Ganhar massa" },
    }),
  },
  {
    id: "responder_open_answer",
    label: "Responder free answer to an injected synthetic open question",
    injectedContext: true,
    question: (context) => ({
      request: "Sinto um incomodo leve no ombro direito",
      context,
      history: [{ role: "user", text: PRIOR_USER }, { role: "coach", text: "Algum desconforto ou lesao?" }],
      replyContext: { question: "Algum desconforto ou lesao?", kind: "open" },
    }),
  },
  { id: "new_session_first_message", label: "separate new session, first message", injectedContext: false, question: (context) => ({ request: "Como posso comecar a treinar peito?", context }) },
];

/** What a dry run prints: the plan only, nothing about credentials. */
export function planDryRun(config: SmokeConfig) {
  return {
    mode: "dry-run",
    network: "none",
    note: "Pass --execute with an approval record to run live; this plan was not sent anywhere.",
    plannedCalls: Math.min(config.maxCalls, SMOKE_SCENARIOS.length),
    budgetUsd: config.budgetUsd,
    scenarios: SMOKE_SCENARIOS.slice(0, config.maxCalls).map((s) => ({ id: s.id, label: s.label, injectedContext: s.injectedContext })),
  };
}

/** Conservative worst case for one POST: two permitted semantic attempts, full output cap each, generous input. */
export function worstCaseUsd(bodyChars: number, priceInputPerMTok: number, priceOutputPerMTok: number): number {
  const inputTokens = Math.ceil(bodyChars / 2) + PROMPT_ALLOWANCE_TOKENS;
  const attempt = (input: number) => (input * priceInputPerMTok + OUTPUT_TOKEN_CAP * priceOutputPerMTok) / 1_000_000;
  return attempt(inputTokens) + attempt(inputTokens + REPAIR_EXTRA_INPUT_TOKENS);
}

/** Everything a live run needs, validated before the first fetch. */
export function validateLive(config: SmokeConfig, env: Record<string, string | undefined>): { origin: string; token: string; priceIn: number; priceOut: number } {
  if (!config.execute) throw new SmokeConfigError("Not an execute run");
  if (!config.approvedRunId || !/^[A-Za-z0-9._-]{6,64}$/.test(config.approvedRunId)) throw new SmokeConfigError("--approved-run-id (the operator's approval record) is required");
  const origin = strictOrigin(config.origin);
  const approved = env.ASCEND_SMOKE_APPROVED_ORIGIN?.trim();
  if (!approved || strictOrigin(approved) !== origin) throw new SmokeConfigError("The target origin must exactly match ASCEND_SMOKE_APPROVED_ORIGIN (from the approval record)");
  const token = env.ASCEND_SMOKE_OWNER_ACCESS_TOKEN?.trim();
  if (!token) throw new SmokeConfigError("ASCEND_SMOKE_OWNER_ACCESS_TOKEN is required (short-lived owner token; never an argument)");
  const priceIn = config.priceInputPerMTok;
  const priceOut = config.priceOutputPerMTok;
  if (priceIn === undefined || priceOut === undefined || !(priceIn > 0) || !(priceOut > 0) || !Number.isFinite(priceIn) || !Number.isFinite(priceOut)) {
    throw new SmokeConfigError("--price-input-per-mtok and --price-output-per-mtok (approved upper bounds) are required: without an upper bound there is no live run");
  }
  return { origin, token, priceIn, priceOut };
}

export interface ScenarioReport {
  id: string;
  injectedContext: boolean;
  ok: boolean;
  httpStatus?: number;
  durationMs: number;
  requestId?: string;
  category?: string;
  followUp?: "none" | "open" | "closed";
  /** Canonical answer parsed by the app's real schema; the legacy alias consistent with it. */
  canonicalOk?: boolean;
  legacyAliasOk?: boolean;
  reservedUsd: number;
}
export interface SmokeReport {
  mode: "live";
  approvedRunId: string;
  origin: string;
  startedAt: string;
  calls: number;
  budgetUsd: number;
  reservedUsd: number;
  stoppedBecause?: string;
  scenarios: ScenarioReport[];
  /** Real usage and cost live in the server's stage logs (requestId) and the OpenRouter activity; this client sees neither. */
  usageNote: string;
}

/** Runs the approved scenarios in order, stopping at the first failure or when the next worst case would not fit. */
export async function runSmoke(input: { config: SmokeConfig; env: Record<string, string | undefined>; fetchImpl: typeof fetch; now?: () => number; newId?: () => string }): Promise<SmokeReport> {
  const { config, env, fetchImpl } = input;
  const now = input.now ?? Date.now;
  const live = validateLive(config, env);
  const endpoint = `${live.origin}/api/tutor`;
  const report: SmokeReport = { mode: "live", approvedRunId: config.approvedRunId!, origin: live.origin, startedAt: new Date(now()).toISOString(), calls: 0, budgetUsd: config.budgetUsd, reservedUsd: 0, scenarios: [], usageNote: "see server stage logs by requestId" };
  const context = syntheticContext();

  for (const scenario of SMOKE_SCENARIOS.slice(0, config.maxCalls)) {
    const question = scenario.question(context);
    const bodyChars = JSON.stringify({ request: question.request, context: question.context, history: question.history, replyContext: question.replyContext }).length;
    const reserve = worstCaseUsd(bodyChars, live.priceIn, live.priceOut);
    // Admission BEFORE the call, on worst cases only: the client cannot see actual usage, so every call counts at its ceiling.
    if (report.reservedUsd + reserve > config.budgetUsd) {
      report.stoppedBecause = "budget: the worst case of the next call would exceed the approved budget";
      break;
    }
    report.reservedUsd += reserve;
    report.calls += 1;
    const t0 = now();
    const seen: { status?: number; requestId?: string; json?: unknown; redirected?: boolean } = {};
    // Never follows a redirect (the token would travel to another origin) and never logs a body.
    const guarded = (async (url: string, init?: RequestInit) => {
      const res = await fetchImpl(url, { ...init, redirect: "manual" });
      if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
        seen.redirected = true;
        throw new SmokeConfigError("The target answered with a redirect; refusing to follow it with credentials");
      }
      seen.status = res.status;
      seen.requestId = res.headers.get("x-ascend-request-id") ?? undefined;
      seen.json = await res.clone().json().catch(() => undefined);
      return res;
    }) as unknown as typeof fetch;
    const remote = new RemoteCoach(
      { endpoint, accessToken: async () => live.token, requestMetadata: () => ({ requestId: input.newId?.() ?? crypto.randomUUID(), appBuild: "smoke", schemaVersion: "coach.followup.v1" }) },
      guarded,
    );
    const row: ScenarioReport = { id: scenario.id, injectedContext: scenario.injectedContext, ok: false, durationMs: 0, reservedUsd: reserve };
    try {
      const answer = await remote.ask(question);
      const canonical = CoachAnswerSchema.safeParse(answer);
      const wire = (seen.json as { output?: { followUp?: { question?: string } | null; followUpQuestions?: unknown } } | undefined)?.output;
      const alias = wire?.followUpQuestions;
      row.canonicalOk = canonical.success;
      row.legacyAliasOk = Array.isArray(alias) && (wire?.followUp ? alias.length === 1 && alias[0] === wire.followUp.question : alias.length === 0);
      row.followUp = answer.output.followUp ? answer.output.followUp.kind : "none";
      row.ok = canonical.success && row.legacyAliasOk === true;
    } catch (e) {
      // RemoteCoach folds a transport throw into a GatewayError, so a refused redirect is read from what the guard saw.
      row.category = seen.redirected ? "redirect_refused" : e instanceof GatewayError ? e.code : "internal";
    }
    row.durationMs = now() - t0;
    row.httpStatus = seen.status;
    row.requestId = seen.requestId;
    report.scenarios.push(row);
    if (!row.ok) {
      report.stoppedBecause = `scenario ${scenario.id} failed${row.category ? ` (${row.category})` : ""}; not retried`;
      break;
    }
  }
  return report;
}
