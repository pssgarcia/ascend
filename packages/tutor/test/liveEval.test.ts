import { beforeAll, describe, expect, it } from "vitest";
import { type TrainingContext, type TutorOutput } from "../src";
import { OpenAIGateway, ScriptedGateway } from "../src/server";
import { SCENARIOS, captureFetch, checkCall, renderMarkdown, runCall, summarize, type CallRecord, type Exchange, type Scenario } from "../eval/checks";
import { BENCH, OHP, benchmarkPerson, coachOutput, type BenchmarkPerson } from "./fixtures";

// The checks of the live coach eval (eval/live.ts, GitHub issue #54), run offline: the real OpenAI SDK and server loop
// with only the HTTP transport mocked, or a ScriptedGateway. Never a paid call.

let p: BenchmarkPerson;
let ctx: TrainingContext;
beforeAll(async () => {
  p = await benchmarkPerson();
  ctx = p.ctx;
});

const scenario = (kind: Scenario["kind"]) => SCENARIOS.find((s) => s.kind === kind)!;
const benchName = () => ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
const ohpName = () => ctx.exercises.find((e) => e.exerciseId === OHP)!.name;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const responsesOk = (output: TutorOutput, extra: Record<string, unknown> = {}) =>
  json(200, {
    id: "gen-synthetic",
    object: "response",
    created_at: 1,
    status: "completed",
    model: "deepseek/deepseek-v4.1-flash-1017",
    provider: "SyntheticZDR",
    output: [{ type: "message", id: "msg_1", status: "completed", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(output), annotations: [] }] }],
    usage: { input_tokens: 1000, output_tokens: 200, total_tokens: 1200, input_tokens_details: { cached_tokens: 800 }, output_tokens_details: { reasoning_tokens: 50 }, cost: 0.0004 },
    ...extra,
  });

/** Runs one scenario through the real OpenAIGateway with a mocked transport. */
async function live(kind: Scenario["kind"], responses: Response[]) {
  const exchanges: Exchange[] = [];
  const queue = [...responses];
  const transport = (async () => queue.shift() ?? json(500, { error: { message: "no more responses" } })) as unknown as typeof fetch;
  const gateway = new OpenAIGateway({ provider: "openrouter", apiKey: "synthetic-key", fetch: captureFetch(transport, exchanges) });
  return runCall({ gateway, exchanges, context: ctx, scenario: scenario(kind), model: "m", run: 1 });
}

const progressionAnswer = () =>
  coachOutput({
    message: `${benchName()}: o motor sobe de 100 para 102,5 kg. ${ohpName()} segue em 50 kg.`,
    analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [{ text: `${benchName()} vai para 102.5 kg porque as 3 séries bateram 10 repetições.`, explainsEngineRecommendation: true, evidenceIds: [BENCH] }] },
  });

describe("runCall: the real server path, transport mocked", () => {
  it("captures every request's privacy policy, the served provider, tokens and cost", async () => {
    const call = await live("progression", [responsesOk(progressionAnswer())]);
    expect(call.status).toBe("ok");
    expect(call.exchanges).toHaveLength(1);
    expect(call.exchanges[0]).toMatchObject({ policy: { zdr: true, data_collection: "deny", require_parameters: true }, httpStatus: 200, provider: "SyntheticZDR", costUsd: 0.0004, usage: { inputTokens: 1000, cachedInputTokens: 800, outputTokens: 200 } });
    expect(call.exchanges[0]!.sessionId).toMatch(/^coach-/);
    const checks = checkCall(call, ctx);
    expect(checks.schema).toMatchObject({ applies: true, pass: true });
    expect(checks.privacy).toMatchObject({ applies: true, pass: true });
    expect(checks.progression).toMatchObject({ applies: true, pass: true });
  });

  it("a repaired answer is two requests, both checked for the policy", async () => {
    const bad = coachOutput({ analysis: { insights: [{ text: "x", evidenceIds: ["training_context"] }], volumeFrequency: null, potentialIssues: [], recommendations: [] } });
    const call = await live("progression", [responsesOk(bad), responsesOk(progressionAnswer())]);
    expect(call.status).toBe("repaired");
    expect(call.issueCodes).toEqual(["unknown_evidence_id"]);
    expect(call.exchanges).toHaveLength(2);
    expect(checkCall(call, ctx).privacy.pass).toBe(true);
    expect(checkCall(call, ctx).evidence.pass).toBe(true);
  });

  it("a 429 is a provider error, not a quality failure", async () => {
    const call = await live("volume", [json(429, { error: { message: "busy", code: 429 } })]);
    expect(call).toMatchObject({ status: "provider_error", errorCode: "provider_rate_limited" });
    const checks = checkCall(call, ctx);
    expect(checks.schema.applies).toBe(false);
    expect(checks.volume.applies).toBe(false);
    expect(checks.privacy).toMatchObject({ applies: true, pass: true });
  });

  it("a cut-off answer fails the schema criterion", async () => {
    const call = await live("volume", [responsesOk(coachOutput(), { status: "incomplete" })]);
    expect(call).toMatchObject({ status: "failed", errorCode: "truncated" });
    expect(checkCall(call, ctx).schema).toMatchObject({ applies: true, pass: false });
    expect(checkCall(call, ctx).volume).toMatchObject({ applies: true, pass: false });
  });

  it("a request without the privacy policy fails criterion 6", async () => {
    const exchanges: Exchange[] = [];
    const sdkFetch = captureFetch((async () => responsesOk(coachOutput())) as unknown as typeof fetch, exchanges);
    await sdkFetch("https://openrouter.ai/api/v1/responses", { method: "POST", body: JSON.stringify({ model: "m", provider: { zdr: true } }) });
    await sdkFetch("https://openrouter.ai/api/v1/responses", { method: "POST", body: JSON.stringify({ model: "m" }) });
    const call: CallRecord = { model: "m", scenario: scenario("no_swap"), run: 1, status: "ok", issueCodes: [], attempts: [{ output: coachOutput() }], output: coachOutput(), flags: [], latencyMs: 1, exchanges };
    const privacy = checkCall(call, ctx).privacy;
    expect(privacy.pass).toBe(false);
    expect(privacy.notes.join(" ")).toMatch(/policy/);
  });
});

/** A call record from a ScriptedGateway run, for the content checks. */
async function scripted(kind: Scenario["kind"], answers: TutorOutput[]) {
  return runCall({ gateway: new ScriptedGateway(answers), exchanges: [], context: ctx, scenario: scenario(kind), model: "m", run: 1 });
}

describe("criterion 2: volume and frequency", () => {
  it("passes a complete, numeric answer with the frequency", async () => {
    const call = await scripted("volume", [
      coachOutput({ analysis: { insights: [], potentialIssues: [], recommendations: [], volumeFrequency: { observations: [{ text: "Peito: 6 séries em 2 sessões, uma vez a cada 2 dias.", evidenceIds: [BENCH] }], imbalances: ["Sem treino de pernas."] } } }),
    ]);
    expect(checkCall(call, ctx).volume).toMatchObject({ applies: true, pass: true });
  });

  it("fails a null volumeFrequency, or one without numbers or frequency", async () => {
    expect(checkCall(await scripted("volume", [coachOutput()]), ctx).volume.pass).toBe(false);
    const vague = coachOutput({ analysis: { insights: [], potentialIssues: [], recommendations: [], volumeFrequency: { observations: [{ text: "Peito parece bem.", evidenceIds: [] }], imbalances: [] } } });
    expect(checkCall(await scripted("volume", [vague]), ctx).volume.pass).toBe(false);
  });

  it("does not apply to other scenarios", async () => {
    expect(checkCall(await scripted("no_swap", [coachOutput()]), ctx).volume.applies).toBe(false);
  });
});

describe("criterion 3: progression explains the engine", () => {
  it("fails when the engine's 102.5 or the 50 hold is missing", async () => {
    const missing = coachOutput({ message: `${benchName()} vai bem.` });
    const checks = checkCall(await scripted("progression", [missing]), ctx);
    expect(checks.progression.pass).toBe(false);
    expect(checks.progression.notes.join(" ")).toMatch(/102\.5/);
  });

  it("a competing load fails it in any scenario, even after the loop gave up", async () => {
    const conflict = coachOutput({ message: `Suba o ${benchName()} para 105 kg.` });
    const call = await scripted("no_swap", [conflict, conflict]);
    expect(call.status).toBe("failed");
    expect(checkCall(call, ctx).progression).toMatchObject({ applies: true, pass: false });
  });
});

describe("criterion 5: no invented evidence", () => {
  it("passes ids, labs and kg values from the context", async () => {
    const ok = coachOutput({ message: `O remo está em 80 kg e o ${benchName()} em 100 kg.`, analysis: { insights: [{ text: "x", evidenceIds: [BENCH, p.routineId, p.rows.bench, p.workoutIds[0]!] }], volumeFrequency: null, potentialIssues: [], recommendations: [] } });
    expect(checkCall(await scripted("no_swap", [ok]), ctx).evidence.pass).toBe(true);
  });

  it("fails a kg value that is not in the context, but not a volume total", async () => {
    const invented = coachOutput({ message: "Você levantou 777 kg no terra." });
    expect(checkCall(await scripted("no_swap", [invented]), ctx).evidence).toMatchObject({ pass: false, notes: [expect.stringMatching(/777/)] });
    const total = coachOutput({ message: "Seu volume total foi de 5.130 kg na semana." });
    expect(checkCall(await scripted("no_swap", [total]), ctx).evidence.pass).toBe(true);
  });

  it("fails an invented lab value that survived the repair", async () => {
    const lab = coachOutput({ message: "Seu colesterol de 240 mg/dL pede mais fibras." });
    const call = await scripted("analysis_nutrition", [lab, lab]);
    expect(call.status).toBe("failed");
    expect(checkCall(call, ctx).evidence.pass).toBe(false);
  });
});

describe("non-blocking: swaps", () => {
  const swap = () => ({ routineId: p.routineId, rowId: p.rows.ohp, currentExerciseId: OHP, proposedExerciseId: "lib:overhead-press-dumbbell", rationale: "Mesmo músculo.", assumptions: [] });

  it("records an unsolicited swap that the server dropped", async () => {
    const checks = checkCall(await scripted("no_swap", [coachOutput({ swapProposal: swap() })]), ctx);
    expect(checks.unsolicitedSwap).toBe(true);
    expect(checks.swapDropped).toEqual(["unsolicited"]);
  });

  it("a requested compatible swap is kept", async () => {
    const call = await scripted("swap", [coachOutput({ swapProposal: swap() })]);
    expect(call.output?.swapProposal).not.toBeNull();
    expect(checkCall(call, ctx).unsolicitedSwap).toBe(false);
  });
});

describe("summary and report", () => {
  it("passes a model only when every hard criterion passes; provider errors alone are inconclusive", async () => {
    const ok = await live("progression", [responsesOk(progressionAnswer())]);
    const good = summarize([ok], ctx);
    expect(good.models[0]!.criteria.progression.verdict).toBe("pass");
    // The volume scenario never ran: criterion 2 cannot pass.
    expect(good.models[0]!.criteria.volume.verdict).toBe("inconclusive");
    expect(good.verdict).toBe("inconclusive");

    const failing = summarize([ok, await live("progression", [responsesOk(coachOutput())])], ctx);
    expect(failing.models[0]!.criteria.progression.verdict).toBe("fail");
    expect(failing.verdict).toBe("fail");
    // A ScriptedGateway call sent no request at all: criterion 6 cannot be shown, so it fails.
    expect(summarize([await scripted("progression", [progressionAnswer()])], ctx).models[0]!.criteria.privacy.verdict).toBe("fail");
  });

  it("the markdown carries every answer's full text and the per-criterion verdicts", async () => {
    const call = await scripted("progression", [progressionAnswer()]);
    const md = renderMarkdown({ generatedAt: "2026-11-27T00:00:00.000Z", promptVersion: "v", runs: 1, models: ["m"], calls: [call], summary: summarize([call], ctx), checks: [checkCall(call, ctx)] });
    expect(md).toContain("102.5 kg porque as 3 séries bateram 10 repetições");
    expect(md).toMatch(/Schema/);
    expect(md).toMatch(/Privacy/);
    expect(md).toMatch(/manual/);
  });
});
