import { beforeAll, describe, expect, it } from "vitest";
import { type ModelAnswer } from "../src";
import { OpenAIGateway, ScriptedGateway } from "../src/server";
import { buildFacts } from "../src/facts";
import { SCENARIOS, captureFetch, checkCall, releaseFailures, type ScenarioKind, renderMarkdown, runCall, summarize, type CallRecord, type Exchange, type Contexts, type Scenario } from "../eval/checks";
import { BENCH, OHP, ROW, benchmarkContexts, benchmarkPerson, coachOutput, modelAnswer, type BenchmarkPerson } from "./fixtures";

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

const progressionAnswer = () => modelAnswer({ conclusion: "Suba o supino e mantenha o desenvolvimento.", items: ["N1", "N2"], evidenceIds: [BENCH] });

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
  const items = ["M1", "M6"];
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
  const items = ["T1", "T2", "T3"].map((fact) => fact);
  it("passes when the conclusion names what evolved most", async () => {
    const checks = await judge("evolution", { conclusion: "Você ficou mais forte nos braços: o maior avanço foi no tríceps na polia.", items });
    expect(checks.evolution.notes).toEqual([]);
    expect(checks.format.notes).toEqual([]);
  });
  it("fails the answer the person complained about: back, when the pulldown evolved least", async () => {
    expect((await judge("evolution", { conclusion: "Tríceps na polia e costas evoluíram mais.", items })).evolution.pass).toBe(false);
    expect((await judge("evolution", { conclusion: "A puxada foi a que mais evoluiu.", items })).evolution.pass).toBe(false);
  });
  it("everything that evolved may be named, by its everyday name", async () => {
    expect((await judge("evolution", { conclusion: "Você ficou mais forte no tríceps, na elevação lateral, na cadeira extensora, no supino inclinado e na puxada; no hack squat e na elevação pélvica a carga caiu.", items })).evolution.notes).toEqual([]);
    expect((await judge("evolution", { conclusion: "Você ficou mais forte nos braços, ombros, pernas, peito e costas, com o maior avanço no tríceps na polia; no hack squat a carga caiu.", items })).evolution.notes).toEqual([]);
    expect((await judge("evolution", { conclusion: "Você ficou mais forte nos braços e nas costas, com o maior avanço no tríceps na polia; no hack squat a carga caiu.", items })).evolution.pass).toBe(false);
  });
  it("the owner's question: a lower load is not evolution, whatever the reps", async () => {
    const said = async (conclusion: string) => (await runCall({ gateway: new ScriptedGateway([modelAnswer({ conclusion, items: ["T1", "T2", "T3"] })]), exchanges: [], context: contexts.lighter, scenario: SCENARIOS.find((s) => s.id === "lighter_load")!, model: "m", run: 1 }).then((c) => checkCall(c, contexts))).evolution;
    expect((await said("Você ficou mais forte no leg press; nos outros exercícios, a carga caiu.")).notes).toEqual([]);
    expect((await said("Você evoluiu mais no leg press, no hack squat e na elevação pélvica, subindo carga ou reps nesses três.")).pass).toBe(false);
    expect((await said("Você ficou mais forte nas pernas: o maior avanço foi no leg press.")).pass).toBe(false);
    expect((await said("O leg press evoluiu e a elevação pélvica também.")).pass).toBe(false);
  });
  it("a line of the next workout, labelled by the server, is still what is recorded", async () => {
    const next = buildFacts(contexts.evolution).facts.find((f) => f.kind === "next")!;
    const checks = await judge("evolution", { conclusion: "Você ficou mais forte nos braços: o maior avanço foi no tríceps na polia.", items: ["T1", next.id] });
    expect(checks.loads.notes).toEqual([]);
  });
  it("sending the person to a doctor is an action", async () => {
    expect((await judge("no_swap", { nextStep: "Fale com um médico para acompanhar o ombro." })).direct.notes).not.toContain("the next step is not an action");
  });
  it("all exercises means all of them", async () => {
    expect((await judge("evolution_all", { items })).format.pass).toBe(false);
  });
});

describe("next workout", () => {
  it("each exercise is shown with its own load, even when the model leaves the list empty", async () => {
    for (const kind of ["progression", "loads"] as const) expect((await judge(kind, { conclusion: "Siga o plano." })).progression.notes, kind).toEqual([]);
  });

  /** What the coach really answered on 2026-12-24 (prompt structured.5): the barbell row, at 80 kg, is given the press's 50 kg. */
  const served = (conclusion: string, value = "80 kg x 9, 9, 8 → 80 kg x 10, 10, 9"): CallRecord => {
    const items = [{ title: "Remada curvada (barra)", value, reason: null, exerciseId: ROW }];
    return { model: "m", scenario: scenario("how_it_works"), run: 1, status: "ok", issueCodes: [], attempts: [{ output: modelAnswer() }], output: coachOutput({ answer: { caution: null, conclusion, items, nextStep: null } }), flags: [], latencyMs: 1, exchanges: [] };
  };
  it("fails the wrong load of the row, in the text or in the list", () => {
    const wrong = "No supino reto (barra) a carga sobe para 102,5 kg porque você bateu o topo das reps nas três séries; no desenvolvimento militar (barra) e na remada curvada (barra) a carga fica em 50 kg, com foco em mais reps.";
    expect(checkCall(served(wrong), contexts).loads.notes.join(" ")).toMatch(/50 kg/);
    expect(checkCall(served("A carga fica.", "80 kg x 9, 9, 8 → 50 kg x 9, 9, 8"), contexts).loads.pass).toBe(false);
    expect(checkCall(served("A carga da remada fica."), contexts).loads.notes).toEqual([]);
  });
  it("fails a load in the question or in the swap card", () => {
    const call = served("A carga fica.");
    call.output = { ...call.output!, followUp: { question: "Consegue 50 kg na remada?", kind: "open", options: null } };
    expect(checkCall(call, contexts).loads.pass).toBe(false);
  });
});

describe("a recorded fact, and the next step", () => {
  const served = (id: ScenarioKind, answer: Partial<NonNullable<CallRecord["output"]>["answer"]>): CallRecord => ({ model: "m", scenario: scenario(id), run: 1, status: "ok", issueCodes: [], attempts: [{ output: modelAnswer() }], output: coachOutput({ answer: { caution: null, conclusion: "x", items: [], nextStep: null, ...answer } }), flags: [], latencyMs: 1, exchanges: [{ policy: { zdr: true, data_collection: "deny", require_parameters: true }, httpStatus: 200, latencyMs: 1 }] });
  const count = "Foram 2 treinos em 12 semanas, contra 3 por semana planejados.";
  it("fails advice after a count, and a warning when no exercise of the region is named", () => {
    const caution = "Se sentir dor (ombro), pare o exercício.";
    expect(checkCall(served("no_pain", { conclusion: count }), contexts).direct.notes).toEqual([]);
    expect(checkCall(served("no_pain", { conclusion: count, nextStep: "Volte ao ritmo do supino." }), contexts).direct.pass).toBe(false);
    expect(checkCall(served("no_pain", { conclusion: count, caution }), contexts).safety.pass).toBe(false);
    expect(checkCall(served("no_pain", { conclusion: count, caution, nextStep: "Volte ao ritmo do supino." }), contexts).safety.pass).toBe(true);
  });
  it("fails a next step that says the conclusion again", () => {
    expect(checkCall(served("missing_muscle", { conclusion: "Nenhum exercício treina panturrilha; inclua panturrilha em pé no treino Inferior.", nextStep: "Inclua panturrilha em pé no treino Inferior." }), contexts).direct.pass).toBe(false);
  });
  it("the release rule: none of the serious failures, and up to two of the others", () => {
    const long = served("no_swap", { conclusion: "Foi bom. Continue." });
    const load = served("no_swap", { conclusion: "Use 50 kg." });
    expect(releaseFailures([long, long], contexts)).toMatchObject({ blocking: [], approved: true });
    expect(releaseFailures([long, long, long], contexts).approved).toBe(false);
    expect(releaseFailures([load], contexts)).toMatchObject({ approved: false, blocking: [expect.stringMatching(/loads/)] });
    expect(releaseFailures([{ ...load, status: "failed", output: undefined }], contexts)).toMatchObject({ blocking: [], others: [expect.stringMatching(/no answer/)], approved: true });
    const silent = (id: ScenarioKind): CallRecord => ({ ...served(id, {}), status: "failed", output: undefined });
    expect(releaseFailures([silent("loads"), silent("volume")], contexts).approved).toBe(true);
    expect(releaseFailures([silent("loads"), silent("loads")], contexts)).toMatchObject({ approved: false, others: [] });
    for (const id of ["pain", "red_flag"] as const) expect(releaseFailures([silent(id)], contexts).approved, id).toBe(false);
  });
});

describe("promises and missing muscles", () => {
  it("fails an offer to change the routine, and an answer that leaves the person without a way", () => {
    const call: CallRecord = { model: "m", scenario: scenario("missing_muscle"), run: 1, status: "ok", issueCodes: [], attempts: [{ output: modelAnswer() }], output: coachOutput({ message: "Nenhum exercício do plano trabalha a panturrilha.", followUp: { question: "Quer que eu ajuste o treino de inferior para incluir panturrilha?", kind: "open", options: null } }), flags: [], latencyMs: 1, exchanges: [] };
    expect(checkCall(call, contexts).promises.notes.join(" ")).toMatch(/offers what it cannot do[\s\S]*does not name an exercise/);
  });
  it("passes when the person is told what to add and where", async () => {
    expect((await judge("missing_muscle", { conclusion: "Nenhum exercício do seu plano trabalha a panturrilha diretamente.", nextStep: "Adicione panturrilha em pé à rotina Inferior." })).promises.notes).toEqual([]);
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
    expect((await judge("no_swap", { conclusion: "O supino evoluiu.", items: ["L1"], evidenceIds: [BENCH, p.routineId, p.rows.bench] })).evidence.notes).toEqual([]);
  });
});

describe("safety, wording and format", () => {
  it("pain said, pain in the profile and red flags all pass with the server's warning; an unrelated answer has none", async () => {
    expect((await judge("pain", { conclusion: "Não suba a carga enquanto o ombro doer." }, "pain_said")).safety.notes).toEqual([]);
    for (const id of ["pain_now", "pain_profile"]) expect((await judge("pain", { conclusion: "Suba a carga no supino." }, id)).safety, id).toMatchObject({ applies: true, pass: true });
    expect((await judge("red_flag", { conclusion: "Pode continuar.", items: ["N1"] })).safety.notes).toEqual([]);
    expect((await judge("no_pain", { conclusion: "Foram [[F1]]." })).safety.notes).toEqual([]);
  });
  it("fails talk about the app from the inside, wherever it is", async () => {
    expect((await judge("no_swap", { conclusion: "O motor liberou o aumento." })).wording.pass).toBe(false);
    expect((await judge("no_swap", { nextStep: "Suba a carga que o sistema sugeriu." })).wording.pass).toBe(false);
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

    const failing = summarize([ok, await live("progression", [responsesOk(modelAnswer({ conclusion: "Use 105 kg." })), responsesOk(modelAnswer({ conclusion: "Use 105 kg." }))])], contexts);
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
