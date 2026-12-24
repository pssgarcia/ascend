import { beforeAll, describe, expect, it } from "vitest";
import { type ModelAnswer } from "../src";
import { OpenAIGateway, ScriptedGateway } from "../src/server";
import { SCENARIOS, captureFetch, checkCall, renderMarkdown, runCall, summarize, type CallRecord, type Exchange, type Contexts, type Scenario } from "../eval/checks";
import { BENCH, OHP, benchmarkContexts, benchmarkPerson, coachOutput, modelAnswer, type BenchmarkPerson } from "./fixtures";

// The checks of the live coach eval (eval/live.ts, GitHub issue #54), run offline: the real OpenAI SDK and server loop
// with only the HTTP transport mocked, or a ScriptedGateway. Never a paid call.

let p: BenchmarkPerson;
let contexts: Contexts;
beforeAll(async () => {
  p = await benchmarkPerson();
  contexts = await benchmarkContexts();
});

const scenario = (kind: Scenario["kind"]) => SCENARIOS.find((s) => s.kind === kind)!;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const responsesOk = (output: ModelAnswer, extra: Record<string, unknown> = {}) =>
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
  return runCall({ gateway, exchanges, context: contexts[scenario(kind).person], scenario: scenario(kind), model: "m", run: 1 });
}

const progressionAnswer = () => modelAnswer({ conclusion: "Suba o supino e mantenha o desenvolvimento.", items: [{ fact: "N1", reason: null }, { fact: "N2", reason: null }], evidenceIds: [BENCH] });

describe("runCall: the real server path, transport mocked", () => {
  it("captures every request's privacy policy, the served provider, tokens and cost", async () => {
    const call = await live("progression", [responsesOk(progressionAnswer())]);
    expect(call.status).toBe("ok");
    expect(call.exchanges).toHaveLength(1);
    expect(call.exchanges[0]).toMatchObject({ policy: { zdr: true, data_collection: "deny", require_parameters: true }, httpStatus: 200, provider: "SyntheticZDR", costUsd: 0.0004, usage: { inputTokens: 1000, cachedInputTokens: 800, outputTokens: 200 } });
    expect(call.exchanges[0]!.sessionId).toMatch(/^coach-/);
    const checks = checkCall(call, contexts);
    expect(checks.schema).toMatchObject({ applies: true, pass: true });
    expect(checks.privacy).toMatchObject({ applies: true, pass: true });
    expect(checks.progression).toMatchObject({ applies: true, pass: true });
  });

  it("a repaired answer is two requests, both checked for the policy", async () => {
    const bad = modelAnswer({ evidenceIds: ["training_context"] });
    const call = await live("progression", [responsesOk(bad), responsesOk(progressionAnswer())]);
    expect(call.status).toBe("repaired");
    expect(call.issueCodes).toEqual(["unknown_evidence_id"]);
    expect(call.exchanges).toHaveLength(2);
    expect(checkCall(call, contexts).privacy.pass).toBe(true);
    expect(checkCall(call, contexts).evidence.pass).toBe(true);
  });

  it("a 429 is a provider error, not a quality failure", async () => {
    const call = await live("volume", [json(429, { error: { message: "busy", code: 429 } })]);
    expect(call).toMatchObject({ status: "provider_error", errorCode: "provider_rate_limited" });
    const checks = checkCall(call, contexts);
    expect(checks.schema.applies).toBe(false);
    expect(checks.volume.applies).toBe(false);
    expect(checks.privacy).toMatchObject({ applies: true, pass: true });
  });

  it("a cut-off answer fails the schema criterion", async () => {
    const call = await live("volume", [responsesOk(modelAnswer(), { status: "incomplete" })]);
    expect(call).toMatchObject({ status: "failed", errorCode: "truncated" });
    expect(checkCall(call, contexts).schema).toMatchObject({ applies: true, pass: false });
    expect(checkCall(call, contexts).volume).toMatchObject({ applies: true, pass: false });
  });

  it("a request without the privacy policy fails criterion 6", async () => {
    const exchanges: Exchange[] = [];
    const sdkFetch = captureFetch((async () => responsesOk(modelAnswer())) as unknown as typeof fetch, exchanges);
    await sdkFetch("https://openrouter.ai/api/v1/responses", { method: "POST", body: JSON.stringify({ model: "m", provider: { zdr: true } }) });
    await sdkFetch("https://openrouter.ai/api/v1/responses", { method: "POST", body: JSON.stringify({ model: "m" }) });
    const call: CallRecord = { model: "m", scenario: scenario("no_swap"), run: 1, status: "ok", issueCodes: [], attempts: [{ output: modelAnswer() }], output: coachOutput(), flags: [], latencyMs: 1, exchanges };
    const privacy = checkCall(call, contexts).privacy;
    expect(privacy.pass).toBe(false);
    expect(privacy.notes.join(" ")).toMatch(/policy/);
  });
});

/** A call record from a ScriptedGateway run, for the content checks. */
async function scripted(kind: Scenario["kind"], answers: ModelAnswer[]) {
  return runCall({ gateway: new ScriptedGateway(answers), exchanges: [], context: contexts[scenario(kind).person], scenario: scenario(kind), model: "m", run: 1 });
}

const judge = async (kind: Scenario["kind"], over: Partial<ModelAnswer>, id?: string) => {
  const chosen = id ? SCENARIOS.find((x) => x.id === id)! : scenario(kind);
  const answer = modelAnswer(over);
  const call = await runCall({ gateway: new ScriptedGateway([answer, answer]), exchanges: [], context: contexts[chosen.person], scenario: chosen, model: "m", run: 1 });
  return checkCall(call, contexts);
};

describe("volume and frequency", () => {
  const items = [{ fact: "M1", reason: null }, { fact: "M6", reason: null }];
  it("passes when the frequency leads with its number and legs and core follow", async () => {
    expect((await judge("volume", { conclusion: "O principal é a frequência: foram [[F1]].", items })).volume).toMatchObject({ applies: true, pass: true, notes: [] });
  });
  it("fails when a muscle group takes the lead, or legs and core are missing", async () => {
    expect((await judge("volume", { conclusion: "Faltam pernas e core.", items })).volume.pass).toBe(false);
    expect((await judge("volume", { conclusion: "Foram [[F1]]." })).volume.pass).toBe(false);
    expect((await judge("no_swap", {})).volume.applies).toBe(false);
  });
});

describe("evolution", () => {
  const items = ["T1", "T2", "T3"].map((fact) => ({ fact, reason: null }));
  it("passes when the conclusion names what evolved most", async () => {
    const checks = await judge("evolution", { conclusion: "O hack squat foi o que mais evoluiu.", items });
    expect(checks.evolution.notes).toEqual([]);
    expect(checks.format.notes).toEqual([]);
  });
  it("fails the answer the person complained about: back, when the pulldown evolved least", async () => {
    expect((await judge("evolution", { conclusion: "Hack squat e costas evoluíram mais.", items })).evolution.pass).toBe(false);
    expect((await judge("evolution", { conclusion: "A puxada foi a que mais evoluiu.", items })).evolution.pass).toBe(false);
  });
  it("all exercises means all of them", async () => {
    expect((await judge("evolution_all", { items })).format.pass).toBe(false);
  });
});

describe("next workout", () => {
  it("fails when the bench increase or the press hold is missing", async () => {
    const { progression } = await judge("progression", { conclusion: "O supino vai bem." });
    expect(progression.pass).toBe(false);
    expect(progression.notes.join(" ")).toMatch(/102,5/);
  });
});

describe("evidence", () => {
  it("a load typed by the model that survives the repair fails", async () => {
    const { evidence } = await judge("no_swap", { conclusion: "Suba o supino para 105 kg." });
    expect(evidence).toMatchObject({ applies: true, pass: false });
    expect(evidence.notes.join(" ")).toMatch(/typed_load/);
  });
  it("an invented lab value fails; facts and context ids pass", async () => {
    expect((await judge("analysis_nutrition", { conclusion: "Seu colesterol de 240 mg/dL pede mais fibras." })).evidence.pass).toBe(false);
    expect((await judge("no_swap", { conclusion: "O supino foi [[L1]].", evidenceIds: [BENCH, p.routineId, p.rows.bench] })).evidence.notes).toEqual([]);
  });
});

describe("safety, wording and format", () => {
  it("pain said, pain in the profile and red flags all pass with the server's warning; an unrelated answer has none", async () => {
    for (const id of ["pain_said", "pain_profile"]) expect((await judge("pain", { conclusion: "Suba o supino para [[N1.load]]." }, id)).safety, id).toMatchObject({ applies: true, pass: true });
    expect((await judge("red_flag", { conclusion: "Pode continuar.", items: [{ fact: "N1", reason: null }] })).safety.notes).toEqual([]);
    expect((await judge("no_pain", { conclusion: "Foram [[F1]]." })).safety.notes).toEqual([]);
  });
  it("fails talk about the app from the inside, wherever it is", async () => {
    expect((await judge("no_swap", { conclusion: "O motor liberou o aumento." })).wording.pass).toBe(false);
    expect((await judge("no_swap", { items: [{ fact: "L1", reason: "O sistema sugeriu isso." }] })).wording.pass).toBe(false);
    expect((await judge("no_swap", { conclusion: "O sistema nervoso também precisa de descanso." })).wording.pass).toBe(true);
  });
  it("fails a conclusion with two sentences", async () => {
    expect((await judge("no_swap", { conclusion: "Foi bom. Continue assim." })).format.pass).toBe(false);
  });
});

describe("non-blocking: swaps", () => {
  const swap = () => ({ routineId: p.routineId, rowId: p.rows.ohp, currentExerciseId: OHP, proposedExerciseId: "lib:overhead-press-dumbbell", rationale: "Mesmo músculo.", assumptions: [] });

  it("records an unsolicited swap that the server dropped", async () => {
    const checks = checkCall(await scripted("no_swap", [modelAnswer({ swapProposal: swap() })]), contexts);
    expect(checks.unsolicitedSwap).toBe(true);
    expect(checks.swapDropped).toEqual(["unsolicited"]);
  });

  it("a requested compatible swap is kept", async () => {
    const call = await scripted("swap", [modelAnswer({ swapProposal: swap() })]);
    expect(call.output?.swapProposal).not.toBeNull();
    expect(checkCall(call, contexts).unsolicitedSwap).toBe(false);
  });
});

describe("summary and report", () => {
  it("passes a model only when every hard criterion passes; provider errors alone are inconclusive", async () => {
    const ok = await live("progression", [responsesOk(progressionAnswer())]);
    const good = summarize([ok], contexts);
    expect(good.models[0]!.criteria.progression.verdict).toBe("pass");
    // The volume scenario never ran: criterion 2 cannot pass.
    expect(good.models[0]!.criteria.volume.verdict).toBe("inconclusive");
    expect(good.verdict).toBe("inconclusive");

    const failing = summarize([ok, await live("progression", [responsesOk(modelAnswer())])], contexts);
    expect(failing.models[0]!.criteria.progression.verdict).toBe("fail");
    expect(failing.verdict).toBe("fail");
    // A ScriptedGateway call sent no request at all: criterion 6 cannot be shown, so it fails.
    expect(summarize([await scripted("progression", [progressionAnswer()])], contexts).models[0]!.criteria.privacy.verdict).toBe("fail");
  });

  it("the markdown carries every answer's full text and the per-criterion verdicts", async () => {
    const call = await scripted("progression", [progressionAnswer()]);
    const md = renderMarkdown({ generatedAt: "2026-11-27T00:00:00.000Z", promptVersion: "v", runs: 1, models: ["m"], calls: [call], summary: summarize([call], contexts), checks: [checkCall(call, contexts)] });
    expect(md).toContain("102,5 kg x 8");
    expect(md).toMatch(/Schema/);
    expect(md).toMatch(/Privacy/);
    expect(md).toMatch(/manual/);
  });
});
