import { defaultProfile, summaryWeek, type CompletedWorkout, type UserProfile } from "@ascend/domain";
import { GatewayError } from "./gateway";
import { exceptionClassOf, traceStage, type CoachErrorCategory, type CoachObserver, type CoachStage } from "./observability";
import { authConfigured, bearerToken, createGateway, providerKey, type HandlerResult, type TutorEnv } from "./server";
import { weeklyFacts, type WeekReading, type WeeklyFacts, type WeeklySummaryAnswer } from "./weekly";
import { WEEKLY_PROMPT_VERSION, readWeek, type WeekRun, type WeeklyGateway } from "./weeklyReading";

// Server-only (reached through @ascend/tutor/server): POST /api/summary (docs/specs/pro.md 2.3). The database decides who
// may generate and how many times (0024); everything runs with the person's own token, so Row Level Security holds.

export type SummaryClaim =
  | { status: "claimed"; week_start: string; can_retry: boolean; claim: string }
  | { status: "generating" | "ready" | "failed" | "plan_required"; week_start: string; can_retry: boolean; facts?: WeeklyFacts | null; reading?: WeekReading | null };

export interface FinishedSummary {
  status: "ready" | "failed" | "empty";
  facts?: WeeklyFacts;
  reading?: WeekReading;
  /** Usage of the model call: codes and counts, never text. */
  call?: Record<string, string | number | null>;
}

/** What the handler needs from the database, always as the person who asked. */
export interface SummaryStore {
  claim(token: string, retry: boolean): Promise<SummaryClaim | "unauthorized">;
  /** The whole history: a record is only a record against everything before it. */
  history(token: string): Promise<{ workouts: CompletedWorkout[]; profile: UserProfile }>;
  finish(token: string, claim: string, summary: FinishedSummary): Promise<void>;
}

const PAGE = 1000;

export function supabaseSummaryStore(env: TutorEnv, fetchImpl: typeof fetch = (...a) => fetch(...a)): SummaryStore {
  const base = `${env.SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1`;
  const headers = (token: string) => ({ apikey: env.SUPABASE_ANON_KEY!, authorization: `Bearer ${token}`, "content-type": "application/json" });
  const rpc = (token: string, name: string, body: object) => fetchImpl(`${base}/rpc/${name}`, { method: "POST", headers: headers(token), body: JSON.stringify(body) });
  const rows = async <T>(token: string, query: string): Promise<T[]> => {
    const res = await fetchImpl(`${base}/${query}`, { headers: headers(token) });
    if (!res.ok) throw new Error(`Reading failed (${res.status})`);
    return ((await res.json()) as Array<{ data: T }>).map((r) => r.data);
  };
  return {
    async claim(token, retry) {
      const res = await rpc(token, "claim_weekly_summary", { p_retry: retry });
      if (res.status === 401 || res.status === 403) return "unauthorized";
      if (!res.ok) throw new Error(`Claim failed (${res.status})`);
      return (await res.json()) as SummaryClaim;
    },
    async history(token) {
      const [profile] = await rows<Partial<UserProfile>>(token, "profiles?select=data&deleted=is.false");
      const workouts: CompletedWorkout[] = [];
      for (;;) {
        const page = await rows<CompletedWorkout>(token, `workouts?select=data&deleted=is.false&data=not.is.null&order=id&limit=${PAGE}&offset=${workouts.length}`);
        workouts.push(...page);
        if (page.length < PAGE) break;
      }
      return { workouts, profile: { ...defaultProfile(), ...profile } };
    },
    async finish(token, claim, summary) {
      const res = await rpc(token, "finish_weekly_summary", { p_claim: claim, p: summary });
      if (!res.ok) throw new Error(`Storing failed (${res.status})`);
    },
  };
}

export async function handleSummaryRequest(
  body: unknown,
  env: TutorEnv,
  opts: { authorization?: string | null; store?: SummaryStore; gatewayFactory?: (env: TutorEnv) => WeeklyGateway; observer?: CoachObserver; deadlineMs?: number; now?: () => number } = {},
): Promise<HandlerResult> {
  const now = opts.now ?? Date.now;
  const { observer } = opts;
  const refuse = (stage: CoachStage, status: number, error: CoachErrorCategory, message: string): HandlerResult => ({ status, json: { error, message }, diag: { failedStage: stage, errorCategory: error, attempts: 0 } });
  const answer = (a: WeeklySummaryAnswer, diag?: HandlerResult["diag"]): HandlerResult => ({ status: a.status === "generating" ? 202 : 200, json: a, diag });

  if ((!providerKey(env) && !opts.gatewayFactory) || (!authConfigured(env) && !opts.store)) return refuse("request_validate", 503, "not_configured", "The weekly summary is not configured on this server.");
  const token = bearerToken(opts.authorization);
  if (!token) return refuse("auth", 401, "unauthorized", "Sign in to see your weekly summary");
  // `workouts`: how many the app has in that week. Fewer in the cloud means a sync is missing, and the one text of the
  // week would be written about half of it.
  const { retry, workouts: expected } = (body && typeof body === "object" ? body : {}) as { retry?: unknown; workouts?: unknown };

  const store = opts.store ?? supabaseSummaryStore(env);
  const claimSpan = traceStage(observer, "quota", {}, now);
  let claim: SummaryClaim | "unauthorized";
  try {
    claim = await store.claim(token, retry === true);
  } catch {
    claimSpan.fail({ error_category: "auth_unavailable" });
    return refuse("quota", 502, "auth_unavailable", "Could not check your account; try again in a moment");
  }
  claimSpan.end();
  if (claim === "unauthorized") return refuse("quota", 401, "unauthorized", "Sign in to see your weekly summary");
  if (claim.status === "plan_required") return refuse("quota", 403, "plan_required", "The weekly summary is part of Ascend Pro");
  const { week_start, can_retry } = claim;
  if (claim.status !== "claimed") return answer({ status: claim.status, week_start, can_retry, facts: claim.facts ?? null, reading: claim.reading ?? null });

  const claimId = claim.claim;
  const finish = async (summary: FinishedSummary) => {
    const span = traceStage(observer, "quota_finalize", {}, now);
    try {
      await store.finish(token, claimId, summary);
      span.end();
    } catch {
      // The claim expires by itself and reads as a failed try; the answer below is still good.
      span.fail({ error_category: "api" });
    }
  };

  const engine = traceStage(observer, "context_engine", {}, now);
  let facts: WeeklyFacts;
  let language: UserProfile["language"];
  try {
    const { workouts, profile } = await store.history(token);
    facts = weeklyFacts(workouts, summaryWeek(week_start), profile);
    language = profile.language;
    engine.end();
  } catch (e) {
    engine.fail({ exception_class: exceptionClassOf(e) });
    await finish({ status: "empty" });
    return refuse("context_engine", 502, "api", "Could not read your workouts; try again in a moment");
  }
  if (typeof expected === "number" && facts.workouts < expected) {
    await finish({ status: "empty" });
    return refuse("context_engine", 409, "conflict", "Some workouts of the week are not in your account yet");
  }
  if (facts.workouts === 0) {
    await finish({ status: "empty", facts });
    return answer({ status: "empty", week_start, can_retry: false, facts, reading: null });
  }

  const started = now();
  const call = (outcome: string, run?: Pick<WeekRun, "usage" | "attempts"> & Partial<WeekRun>) => ({
    outcome,
    prompt_version: WEEKLY_PROMPT_VERSION,
    model: run?.model ?? null,
    duration_ms: now() - started,
    attempts: run?.attempts ?? 1,
    input_tokens: run?.usage.inputTokens ?? 0,
    output_tokens: run?.usage.outputTokens ?? 0,
    cost_usd: run?.costUsd ?? null,
  });
  try {
    const run = await readWeek((opts.gatewayFactory ?? createGateway)(env), { facts, language }, { observer, deadlineMs: opts.deadlineMs, now });
    await finish({ status: "ready", facts, reading: run.reading, call: call("ok", run) });
    return answer({ status: "ready", week_start, can_retry: false, facts, reading: run.reading }, { attempts: run.attempts });
  } catch (e) {
    const code: CoachErrorCategory = e instanceof GatewayError ? e.code : "internal";
    await finish({ status: "failed", facts, call: call(code, e instanceof GatewayError ? e.spent : undefined) });
    return answer({ status: "failed", week_start, can_retry, facts, reading: null }, { failedStage: "provider_response", errorCategory: code, exceptionClass: exceptionClassOf(e) });
  }
}
