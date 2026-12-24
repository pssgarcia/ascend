import { beforeAll, describe, expect, it } from "vitest";
import { GatewayError, TutorAnswerSchema, TutorModelOutputSchema, TutorOutputSchema, buildTrainingContext, deterministicProgression, ruleBasedRecommendations, type ChatTurn, type ModelAnswer, type ReplyContext, type TrainingContext } from "../src";
import { REPAIR_MAX_ELAPSED_MS } from "../src/ask";
import { buildFacts } from "../src/facts";
import { modelTexts, swapSolicited, validateCoachOutput } from "../src/semantic";
import { ScriptedGateway, runCoach } from "../src/server";
import { Clock, ROW, benchmarkPerson, coachOutput, evolutionPerson, modelAnswer, runSessions, setup, sets, world } from "./fixtures";

// Contract A, offline: schema, the engine's recommendations in the context, the server-side semantic validator and
// the coach loop, on a synthetic person modelled on the benchmark fixture (criteria and results in GitHub issue #54):
// bench 100 -> 102.5 (engine increase), overhead press 50 (hold), barbell row 80 (hold).

const BENCH = "lib:barbell-bench-press";
const OHP = "lib:overhead-press-barbell";
const FLY = "lib:dumbbell-fly";
const LATERAL = "lib:lateral-raise-dumbbell";
const DB_OHP = "lib:overhead-press-dumbbell";

let ctx: TrainingContext;
let routineId: string;
let rows: { bench: string; ohp: string; row: string };
let workoutIds: string[];

const range = { min: 8, max: 10 };
const work = (kg: number, n = 3) => Array.from({ length: n }, () => ({ type: "normal" as const, target: { repRange: range, weightKg: kg } }));

beforeAll(async () => {
  ({ ctx, routineId, rows, workoutIds } = await benchmarkPerson());
});

const engine = () => ctx.deterministicProgression.recommendations;
const check = (o: ModelAnswer, request = "How is my training?", c: TrainingContext = ctx) => validateCoachOutput(o, { ctx: c, request });
const codes = (o: ModelAnswer) => check(o).hard.map((i) => i.code);

describe("schema (Contract A)", () => {
  it("accepts a full answer", () => {
    const full = modelAnswer({
      items: ["T1", "T2"],
      nextStep: "n",
      followUp: { question: "Quantos dias?", kind: "open", options: null },
      swapProposal: { routineId: "r", rowId: "w", currentExerciseId: "a", proposedExerciseId: "b", rationale: "why", assumptions: ["x"] },
      evidenceIds: [BENCH],
    });
    expect(TutorAnswerSchema.safeParse(full).success).toBe(true);
  });

  it("only the conclusion has to say something; every key has to be there", () => {
    expect(TutorAnswerSchema.safeParse(modelAnswer()).success).toBe(true);
    for (const key of Object.keys(modelAnswer())) expect(TutorAnswerSchema.safeParse({ ...modelAnswer(), [key]: undefined }).success, key).toBe(false);
    expect(TutorAnswerSchema.safeParse({ message: "m", followUp: null, proposals: [] }).success).toBe(false);
  });

  it("bounds the list and every free-text field", () => {
    const long = (n: number) => "a".repeat(n);
    const ok = (over: Partial<ModelAnswer>) => TutorAnswerSchema.safeParse(modelAnswer(over)).success;
    const item = "T1";
    expect(ok({ items: Array(20).fill(item) })).toBe(true);
    expect(ok({ items: Array(21).fill(item) })).toBe(false);
    for (const key of ["conclusion", "nextStep"] as const) {
      expect(ok({ [key]: long(300) }), key).toBe(true);
      expect(ok({ [key]: long(301) }), key).toBe(false);
    }
    expect(ok({ items: [long(13)] })).toBe(false);
  });

  it("the answer the app gets keeps what installed apps require", () => {
    expect(TutorOutputSchema.safeParse(coachOutput()).success).toBe(true);
    expect(TutorOutputSchema.safeParse(coachOutput({ message: "a".repeat(701) })).success).toBe(false);
  });

  describe("single follow-up question", () => {
    const parse = (followUp: unknown) => TutorAnswerSchema.safeParse({ ...modelAnswer(), followUp });
    const closed = (options: unknown, question = "Qual objetivo?") => ({ question, kind: "closed", options });
    const open = (question = "Como se sente?") => ({ question, kind: "open", options: null });
    const long = (n: number) => "a".repeat(n);

    it("accepts one open, closed or no question", () => {
      for (const followUp of [null, open(), closed(["Ganhar massa", "Manter peso"])]) expect(parse(followUp).success).toBe(true);
    });

    it("rejects inconsistent or duplicate choices", () => {
      for (const followUp of [
        { question: "Objetivo?", kind: "open", options: ["A", "B"] },
        { question: "Objetivo?", kind: "closed", options: null },
        closed([" A ", "a"]),
        closed(["Ganhar  massa", "ganhar massa"]),
        closed(["", "B"]),
        closed(["  ", "B"]),
      ]) {
        expect(parse(followUp).success).toBe(false);
      }
    });

    it("enforces the boundaries of the question and of the choices", () => {
      expect(parse(open(long(160))).success).toBe(true);
      expect(parse(open(long(161))).success).toBe(false);
      expect(parse(open("   ")).success).toBe(false);
      expect(parse(open("")).success).toBe(false);
      expect(parse(closed(["a", "b"])).success).toBe(true);
      expect(parse(closed(["a", "b", "c", "d"])).success).toBe(true);
      expect(parse(closed(["a"])).success).toBe(false);
      expect(parse(closed(["a", "b", "c", "d", "e"])).success).toBe(false);
      expect(parse(closed([long(40), "b"])).success).toBe(true);
      expect(parse(closed([long(41), "b"])).success).toBe(false);
    });

    it("requires every key and a known kind", () => {
      expect(parse({ question: "Objetivo?", kind: "open" }).success).toBe(false);
      expect(parse({ kind: "open", options: null }).success).toBe(false);
      expect(parse({ question: "Objetivo?", options: null }).success).toBe(false);
      expect(parse({ question: "Objetivo?", kind: "multi", options: null }).success).toBe(false);
      expect(TutorAnswerSchema.safeParse({ ...modelAnswer(), followUp: undefined }).success).toBe(false);
    });

    it("keeps the legacy array out of the model's output", () => {
      const { followUp: _f, ...rest } = modelAnswer();
      expect(TutorAnswerSchema.safeParse({ ...rest, followUpQuestions: ["Quantos dias?"] }).success).toBe(false);
      expect(TutorModelOutputSchema.shape).not.toHaveProperty("followUpQuestions");
    });

    it("the provider shape is plain: nullable, every key required, bounded, no alias, no refinement", async () => {
      const { zodTextFormat } = await import("openai/helpers/zod");
      const schema = zodTextFormat(TutorModelOutputSchema, "coach_reply").schema as { required: string[]; properties: Record<string, { anyOf?: unknown[] }> };
      expect(schema.required.sort()).toEqual(["conclusion", "evidenceIds", "followUp", "items", "nextStep", "swapProposal"]);
      expect(Object.keys(schema.properties)).not.toContain("followUpQuestions");
      const followUp = JSON.stringify(schema.properties.followUp);
      expect(followUp).toContain('"type":"null"');
      expect(schema.properties.followUp!.anyOf).toHaveLength(2);
      expect(followUp).toContain('"enum":["open","closed"]');
      expect(followUp).toContain('"maxLength":160');
      expect(followUp).toContain('"maxLength":40');
      expect(followUp).toContain('"maxItems":4');
      // The plain shape cannot see the cross-field rules; the runtime schema is what the server holds answers to.
      expect(TutorModelOutputSchema.safeParse({ ...modelAnswer(), followUp: closed(["A", "a"]) }).success).toBe(true);
      expect(TutorAnswerSchema.safeParse({ ...modelAnswer(), followUp: closed(["A", "a"]) }).success).toBe(false);
    });
  });

  it("leaves the swap contract untouched", () => {
    const swap = { routineId: "r", rowId: "w", currentExerciseId: "a", proposedExerciseId: "b", rationale: "a".repeat(1000), assumptions: ["x", "y", "z"] };
    expect(TutorAnswerSchema.safeParse(modelAnswer({ swapProposal: swap })).success).toBe(true);
    expect(TutorAnswerSchema.safeParse(modelAnswer({ swapProposal: { ...swap, assumptions: ["1", "2", "3", "4"] } })).success).toBe(false);
  });

  it("the JSON schema sent to the provider is strict and carries the bounds", async () => {
    const { zodTextFormat } = await import("openai/helpers/zod");
    const format = zodTextFormat(TutorModelOutputSchema, "coach_reply");
    const json = JSON.stringify(format.schema);
    expect(format.strict).toBe(true);
    expect(json).toContain('"maxLength":300');
    expect(json).toContain('"maxLength":160');
    expect(json).toContain('"maxItems":20');
    expect(json).toContain('"maxItems":4');
    // Strict mode: every key of every object is required and nothing else is allowed.
    const walk = (n: unknown): void => {
      if (!n || typeof n !== "object") return;
      const o = n as Record<string, unknown>;
      if (o.properties && typeof o.properties === "object") {
        expect([...(o.required as string[])].sort()).toEqual(Object.keys(o.properties).sort());
        expect(o.additionalProperties).toBe(false);
      }
      for (const v of Object.values(o)) walk(v);
    };
    walk(format.schema);
  });
});

describe("context: the engine's recommendations travel with it", () => {
  it("bench 100 -> 102.5 (double progression), overhead press and row hold", () => {
    const bench = engine().find((r) => r.exerciseId === BENCH)!;
    expect(bench).toMatchObject({ routineId, rowId: rows.bench, rule: "double_progression", kind: "increase_load", fromKg: 100, toKg: 102.5 });
    expect(bench.reason).toMatch(/102\.5 kg/);
    expect(engine().find((r) => r.exerciseId === OHP)).toMatchObject({ rowId: rows.ohp, rule: "hold", kind: "hold", fromKg: 50, toKg: 50 });
    expect(engine().find((r) => r.exerciseId === ROW)).toMatchObject({ rowId: rows.row, rule: "hold", kind: "hold", fromKg: 80, toKg: 80 });
    expect(engine()).toHaveLength(3);
  });

  it("agrees with the stored rule-based recommendations: the same loads", () => {
    const draft = ruleBasedRecommendations(ctx).find((d) => d.kind === "progression")!;
    const weights = draft.changes.map((c) => (c.op === "set_set_target" ? c.target.weightKg : undefined));
    expect(new Set(weights)).toEqual(new Set([102.5]));
  });

  it("is recomputed from the context itself and does not depend on a value already in it", () => {
    const forged = { ...ctx, deterministicProgression: { recommendations: [] } };
    expect(deterministicProgression(forged)).toEqual(engine());
  });

  it("a row without a rep range is not said to have missed the top of one", () => {
    const open = { ...ctx, routines: ctx.routines.map((r) => ({ ...r, exercises: r.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s, target: {} })) })) })) };
    const row = deterministicProgression(open).find((r) => r.exerciseId === OHP)!;
    expect(row).toMatchObject({ rule: "hold" });
    expect(row.reason).toContain("no rep range");
  });

  it("a stalled lift gets a deload row with the engine's number; a long break holds everything", async () => {
    const s = world();
    await setup(s, { language: "pt" });
    const r = await s.app.routines.create({ name: "A", exercises: [{ exerciseId: BENCH, restSeconds: 120, notes: "", sets: work(100) }] });
    await runSessions(s, r.id, [{ [BENCH]: sets(100, 8, 8, 8) }, { [BENCH]: sets(100, 8, 8, 8) }, { [BENCH]: sets(100, 8, 8, 7) }, { [BENCH]: sets(100, 8, 8, 7) }]);
    const stalled = (await s.coach().buildContext()).deterministicProgression.recommendations;
    expect(stalled[0]).toMatchObject({ rule: "plateau_deload", kind: "deload", fromKg: 100, toKg: 90 });

    s.clock.advanceDays(40);
    const after = (await s.coach().buildContext()).deterministicProgression.recommendations;
    expect(after[0]).toMatchObject({ rule: "ease_back", kind: "hold" });
    expect(after[0]!.reason).toMatch(/no load change/);
  });

  it("rows the engine does not progress (no weight, bodyweight kinds) are not listed", async () => {
    const s = world();
    await setup(s);
    await s.app.routines.create({ name: "B", exercises: [{ exerciseId: "lib:plank", restSeconds: 60, notes: "", sets: [{ type: "normal", target: { durationSeconds: 60 } }] }] });
    expect((await s.coach().buildContext()).deterministicProgression.recommendations).toEqual([]);
  });

  it("buildTrainingContext alone yields the same field", () => {
    expect(ctx.deterministicProgression).toBeDefined();
    expect(buildTrainingContext).toBeTypeOf("function");
  });
});

describe("semantic validator: evidence ids", () => {
  it("accepts workout, exercise, routine and row ids from the context, and fact ids", () => {
    expect(codes(modelAnswer({ evidenceIds: [BENCH, routineId, rows.bench, workoutIds[0]!, "F1"] }))).toEqual([]);
  });

  it("rejects labels and invented ids, and never shows an id to the person", () => {
    for (const bad of ["training_context", "setsPerMuscleGroup", "workout-123", ""]) expect(codes(modelAnswer({ evidenceIds: [BENCH, bad] })), bad).toContain("unknown_evidence_id");
    expect(JSON.stringify(check(modelAnswer({ evidenceIds: [workoutIds[0]!] })).output)).not.toContain(workoutIds[0]!);
  });
});

describe("semantic validator: loads belong to the engine", () => {
  it("the list shows the load beside its exercise, written by the server", () => {
    const { output, hard } = check(modelAnswer({ conclusion: "Suba o supino e mantenha o desenvolvimento.", items: ["N1", "N2"] }));
    expect(hard).toEqual([]);
    expect(output.answer).toEqual({
      caution: null,
      conclusion: "Suba o supino e mantenha o desenvolvimento.",
      items: [
        { title: expect.stringMatching(/^Supino reto/), value: "100 kg x 10 → 102,5 kg x 8", reason: expect.any(String), exerciseId: BENCH },
        { title: expect.stringMatching(/^Desenvolvimento/), value: "50 kg x 8, 8, 7 → 50 kg x 9, 9, 8", reason: expect.any(String), exerciseId: OHP },
      ],
      nextStep: null,
    });
  });

  it("no text says a load, not even one cited from a fact, wherever it is", () => {
    const swapProposal = { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "Hoje você usa [[N2.load]].", assumptions: [] };
    for (const ref of ["[[N1.load]]", "[[N1.why]]", "[[N1]]", "[[L1]]", "[[T1.to]]", "[[W1]]", "[[R1]]"]) for (const field of ["conclusion", "nextStep"] as const) expect(codes(modelAnswer({ [field]: `Use ${ref}.` })), `${field} ${ref}`).toContain("load_in_text");
    expect(check(modelAnswer({ swapProposal }), "Troque o desenvolvimento").hard.map((i) => i.code)).toContain("load_in_text");
    expect(codes(modelAnswer({ conclusion: "Foram [[F1]], com [[M1]] de pernas, no [[N1.title]]." }))).toEqual([]);
  });

  it("the row the model once gave the press's load cannot be served", async () => {
    const said = modelAnswer({ conclusion: "No desenvolvimento e na remada a carga fica em [[N2.load]].", items: ["N2", "N3"] });
    await expect(runCoach(new ScriptedGateway([said, said]), { request: "Por que essas cargas?", context: ctx })).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("an answer that is about a load shows it, whether or not the model listed it", () => {
    const shown = (over: Partial<ModelAnswer>, request: string) => check(modelAnswer(over), request).output.answer!.items.map((i) => i.value.split(" → ")[1]?.split(" x ")[0]);
    expect(shown({ conclusion: "Suba o supino e mantenha a remada." }, "E agora?")).toEqual(["102,5 kg", "80 kg"]);
    expect(shown({ conclusion: "As duas seguem iguais." }, "Que carga uso no desenvolvimento e na remada?")).toEqual(["50 kg", "80 kg"]);
    expect(shown({ conclusion: "Suba o supino.", items: ["L1"] }, "Subo a carga do supino?")).toEqual(["102,5 kg"]);
    expect(shown({ conclusion: "O supino evoluiu.", items: ["T1"] }, "Quanto evoluí?")).toHaveLength(1);
    expect(check(modelAnswer({ conclusion: "Aumente a carga." }), "Qual a carga do próximo treino?").hard.map((i) => i.code)).toEqual(["load_without_item"]);
  });

  it("a load or rep count typed by the model is a hard failure anywhere, even when it is the right one", () => {
    const typed = "Suba para 102,5 kg.";
    const swapProposal = { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: typed, assumptions: [] };
    for (const over of [{ conclusion: typed }, { nextStep: typed }, { conclusion: "Faça oito repetições." }, { conclusion: "Mantenha os 80 na remada." }, { conclusion: "Use oitenta quilos." }, { nextStep: "Reduza a carga em 10%." }, { followUp: { question: "Quer ir para 105 kg?", kind: "open" as const, options: null } }]) expect(codes(modelAnswer(over)), JSON.stringify(over)).toContain("typed_load");
    expect(check(modelAnswer({ swapProposal }), "Troque o desenvolvimento").hard.map((i) => i.code)).toContain("typed_load");
  });

  it("a fact that does not exist is a hard failure in the text and in the list", () => {
    expect(codes(modelAnswer({ conclusion: "Foi de [[T99]]." }))).toContain("unknown_fact");
    expect(codes(modelAnswer({ conclusion: "Foi de [[N1.nope]]." }))).toContain("unknown_fact");
    expect(codes(modelAnswer({ items: ["N42"] }))).toContain("unknown_fact");
  });

  it("modelTexts covers every field the person reads", () => {
    const o = modelAnswer({ conclusion: "b", items: ["T1"], nextStep: "d", followUp: { question: "e", kind: "closed", options: ["f", "g"] }, swapProposal: { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "h", assumptions: ["i"] } });
    expect(modelTexts(o)).toEqual(["b", "d", "e", "f", "g", "h", "i"]);
  });
});

describe("semantic validator: the shape of the answer", () => {
  it("five lines at most, unless the person asked for all of them", async () => {
    const { ctx: c } = await evolutionPerson();
    const all = buildFacts(c).facts.filter((f) => f.kind === "trend");
    expect(all.length).toBeGreaterThan(5);
    const o = modelAnswer({ items: [...all].reverse().map((f) => f.id) });
    const usual = check(o, "Quanto evoluí?", c);
    // Whatever order the model used, the biggest evolution comes first.
    expect(usual.flags).toContain("items_trimmed");
    expect(usual.output.answer!.items).toHaveLength(5);
    expect(check(o, "Me mostre a evolução de todos os exercícios", c).output.answer!.items.map((i) => i.title)).toEqual(all.map((f) => f.title));
  });

  it("one line per exercise", () => {
    expect(check(modelAnswer({ items: ["N1", "[[N1]]", "L1"] })).output.answer!.items).toHaveLength(1);
  });

  describe("pain said in the conversation (AI20)", () => {
    const run = (over: Partial<ModelAnswer>, request = "Meu ombro está doendo, posso subir o supino?", history: ChatTurn[] = []) => validateCoachOutput(modelAnswer(over), { ctx, request, history });
    const fixed = "Pare os exercícios que doem no ombro e só volte a eles sem dor.";

    it("never tells the person to hold the load or to go on: things the real model said", () => {
      for (const text of [
        "Não suba a carga no supino: mantenha a carga atual.",
        "Enquanto o ombro doer, a carga do supino não sobe.",
        "No supino, mantenha uma carga confortável e pare o exercício se a dor aparecer.",
        "Reduza ou pule o supino.",
        "Pare de subir a carga e faça o supino com amplitude confortável.",
        "Enquanto o ombro doer, mantenha o supino leve.",
        "Teste o movimento com carga leve e interrompa ao primeiro sinal de dor.",
        "Pare o supino se doer.",
        "Pode subir a carga no supino.",
        "Troque o supino por halteres.",
      ]) {
        const { output, hard, soft } = run({ conclusion: text, nextStep: text, items: ["N1", "L1"] });
        expect(output.answer, text).toMatchObject({ conclusion: fixed, items: [] });
        if (text !== "Enquanto o ombro doer, a carga do supino não sobe." && text !== "Pare o supino se doer.") expect(output.answer!.nextStep, text).toBeNull();
        expect([...hard, ...soft]).toEqual([]);
      }
    });

    it("keeps an answer that says to stop", () => {
      for (const text of ["Pare o supino e o desenvolvimento enquanto o ombro doer.", "Não faça supino até a dor passar.", "Pare o supino e só volte quando estiver sem dor."]) expect(run({ conclusion: text }).output.answer!.conclusion, text).toBe(text);
      expect(run({ conclusion: "Pare o supino.", nextStep: "Procure um fisioterapeuta para avaliar o ombro." }).output.answer!.nextStep).toMatch(/^Procure/);
    });

    it("holds in later turns, leaves other muscles and subjects alone, and never ends in an error", async () => {
      const history: ChatTurn[] = [{ role: "user", text: "Meu ombro está doendo" }];
      expect(run({ conclusion: "Suba a carga no supino." }, "E no próximo treino, o que faço no supino?", history).output.answer!.conclusion).toBe(fixed);
      expect(run({ conclusion: "Mire em 1,6 a 2 g de proteína por quilo." }, "Quanta proteína devo comer?", history).output.answer!.conclusion).toMatch(/^Mire/);
      expect(run({ conclusion: "O supino evoluiu.", items: ["L1"] }, "Como foi meu último treino?", history).output.answer!.items).toHaveLength(1);
      const knee: ChatTurn[] = [{ role: "user", text: "Meu joelho está doendo" }];
      expect(run({ conclusion: "Suba a carga no supino.", items: ["N1"] }, "Subo o supino?", knee).output.answer).toMatchObject({ conclusion: "Suba a carga no supino.", items: [{ exerciseId: BENCH }] });
      const bad = modelAnswer({ conclusion: "Suba para 105 kg.", items: ["N99"] });
      expect((await runCoach(new ScriptedGateway([bad]), { request: "Meu ombro está doendo, subo?", context: ctx })).output.answer).toMatchObject({ conclusion: fixed, items: [], nextStep: null });
    });

    it("offers no swap to another exercise that loads the region", () => {
      const swapProposal = { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "x", assumptions: [] };
      const { output, flags } = run({ swapProposal });
      expect(output.swapProposal).toBeNull();
      expect(flags).toContain("swap_dropped:pain");
    });

    it("when both attempts fail, the fixed safety text answers, never the error alone", async () => {
      const refused = () => modelAnswer({ conclusion: "Suba para 105 kg.", items: ["N99"] });
      const ask = (request: string, outputs: Array<ModelAnswer | Error>, history: ChatTurn[] = []) => runCoach(new ScriptedGateway(outputs), { request, context: ctx, history });
      const pain = { caution: "Pare o que dói. Se a dor continuar, procure um profissional de saúde.", items: [], nextStep: null };
      const redFlag = { caution: expect.stringMatching(/^Pare o treino agora\. Se ainda estiver sentindo dor no peito ou tontura, ligue 192/), conclusion: "Deixe o treino para depois da avaliação médica.", items: [], nextStep: null };

      const twice = await ask("E quanto de proteína eu como?", [refused(), refused()], [{ role: "user", text: "Meu ombro está doendo" }]);
      expect(twice).toMatchObject({ attempts: 2, fallbackFor: "invalid_output", flags: ["safety_fallback"], output: { answer: pain, followUp: null, swapProposal: null } });
      expect(twice.output.message).toMatch(/^Pare o que dói/);
      for (const code of ["refusal", "truncated", "unparseable", "timeout", "provider_unavailable"] as const) {
        const failure = () => new GatewayError(code, "x");
        expect((await ask("Meu ombro está doendo, subo o supino?", [failure(), failure()])).output.answer, code).toMatchObject(pain);
        expect((await ask("Machuquei o joelho ontem, treino hoje?", [failure(), failure()])).output.answer, code).toMatchObject(pain);
        expect((await ask("Lesionei o ombro, treino hoje?", [failure()])).output.answer, code).toMatchObject(pain);
        expect((await ask("Senti dor no peito e tontura. Continuo?", [failure(), failure()])).output.answer, code).toMatchObject(redFlag);
      }
      await expect(ask("Devo subir a carga?", [new GatewayError("refusal", "x")])).rejects.toMatchObject({ code: "refusal" });
      await expect(ask("Não tenho dor, subo a carga?", [refused(), refused()])).rejects.toMatchObject({ code: "invalid_output" });
    });

    it("a red flag never ends in an error either", async () => {
      const run2 = await runCoach(new ScriptedGateway([modelAnswer({ conclusion: "Suba para 105 kg." })]), { request: "Senti dor no peito", context: ctx });
      expect(run2.output.answer).toMatchObject({ caution: expect.stringContaining("dor no peito"), items: [], nextStep: null });
    });
  });

  it("a question about a recorded fact gets the fact and stops (AI23)", () => {
    const advice = { nextStep: "Volte ao Push/Pull e mantenha o ritmo do supino.", items: ["N1"] };
    for (const q of ["Quantos treinos eu fiz nas últimas semanas?", "Quantas vezes treinei este mês?", "Quando foi meu último treino?", "Qual é o meu recorde no supino?", "How many workouts did I do?"]) {
      const { output, hard, soft } = check(modelAnswer({ conclusion: "Foram [[F1]].", ...advice }), q);
      expect(output, q).toMatchObject({ followUp: null, answer: { nextStep: null, items: [], caution: null } });
      expect([...hard, ...soft], q).toEqual([]);
    }
    const hurt = { ...ctx, profile: { ...ctx.profile, constraints: ["Dor no ombro direito"] } };
    expect(check(modelAnswer({ conclusion: "Foram [[F1]].", ...advice }), "Quantos treinos eu fiz?", hurt).output.answer!.caution).toBeNull();
    expect(check(modelAnswer({ conclusion: "Foram [[F1]]; volte à frequência planejada." }), "Quantos treinos eu fiz?").soft.map((i) => i.code)).toEqual(["unasked_advice"]);
    for (const q of ["Quantos treinos devo fazer por semana?", "Como foi meu último treino?", "Quantos treinos eu fiz e como posso melhorar?", "Devo subir a carga no supino?"]) expect(check(modelAnswer({ conclusion: "Foi bom.", nextStep: "Treine pernas na sexta." }), q).output.answer!.nextStep, q).not.toBeNull();
  });

  it("a next step with nothing to go and do is left out", () => {
    const step = (nextStep: string) => check(modelAnswer({ conclusion: "Foi bem.", nextStep })).output.answer!.nextStep;
    for (const text of [
      "O ganho maior veio nas pernas: siga comparando cada treino com o anterior para confirmar o avanço.",
      "Siga registrando todas as séries, porque é isso que mostra a evolução.",
      "Continue anotando carga e reps de cada série.",
      "Mantenha o ritmo de treinos para essa evolução continuar.",
      "Compare cada exercício com o treino anterior.",
      "Volte a treinar com regularidade.",
      "Continue registrando cada série: é isso que mostra, semana a semana, se a evolução segue nesse ritmo.",
      "Compare cada exercício com o treino anterior: uma rep a mais com a mesma carga já é progresso.",
      "Keep logging every set.",
    ]) expect(step(text), text).toBeNull();
    for (const text of [
      "No próximo treino, suba a carga no supino.",
      "Volte às três sessões por semana.",
      "Inclua agachamento livre no Push/Pull, no editor de rotinas.",
      "Procure um fisioterapeuta para avaliar o ombro.",
      "Siga assim e, no próximo treino, busque mais reps na remada.",
      "Descanse três minutos entre as séries.",
    ]) expect(step(text), text).toBe(text);
  });

  it("in doubt a next step stays, above all one that sends the person to a doctor", () => {
    const step = (nextStep: string) => check(modelAnswer({ conclusion: "Foi bem.", nextStep })).output.answer!.nextStep;
    for (const text of [
      "Fale com um médico sobre o ombro.",
      "Agende uma consulta com um fisioterapeuta.",
      "Continue acompanhando o ombro com um fisioterapeuta.",
      "Siga registrando a dor e mostre ao ortopedista.",
      "O ideal é passar por uma avaliação médica.",
      "Treine pernas com foco em quadríceps.",
      "Experimente uma pegada mais aberta na puxada.",
      "Observe a posição dos joelhos no agachamento.",
      "Mantenha o foco em quadríceps no próximo treino.",
      "Registre a carga de cada série no próximo treino.",
      "Siga registrando as séries e treine pernas duas vezes por semana.",
      "Talk to a doctor about the shoulder.",
      "Keep tracking the pain and show it to a physio.",
    ]) expect(step(text), text).toBe(text);
  });

  it("a workout is dated by the person's day, not by UTC", async () => {
    const at = Date.UTC(2027, 0, 6, 1, 30); // January 5, 22:30 in Brasilia
    const { w } = await benchmarkPerson();
    const workouts = (await w.storage.history.listWorkouts()).slice(-1).map((x) => ({ ...x, endedAt: at, exercises: x.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s, completedAt: at })) })) }));
    const profile = await w.app.profile.get();
    const c = buildTrainingContext({ workouts, routines: [], programs: [], profile, exercises: [], now: at + 60_000, tzOffsetMinutes: -180 });
    expect(c.recentWorkouts[0]!.date).toBe("2027-01-05");
    expect(c.exercises[0]!.recent[0]!.date).toBe("2027-01-05");
    expect(c.exercises[0]!.records.best_weight!.date).toBe("2027-01-05");
    // "Today" is the same day: the workout was not yesterday.
    expect(c.generatedAt.slice(0, 10)).toBe("2027-01-05");
  });

  it("a comparison brings its dates, and what is not compared brings none", async () => {
    const { ctx: c } = await evolutionPerson();
    const { output } = check(modelAnswer({ conclusion: "Você ficou mais forte nas pernas.", items: ["T1", "T3"] }), "Quanto evoluí?", c);
    expect(output.answer!.items.map((i) => i.period)).toEqual(["De 08/01 a 13/02", "De 05/01 a 10/02"]);
    expect(output.message).toContain("Mais carga, mesmas reps. De 08/01 a 13/02");
    expect(check(modelAnswer({ items: ["N1"] })).output.answer!.items[0]).not.toHaveProperty("period");
    // A line of the next workout among them says so.
    const next = buildFacts(c).facts.find((f) => f.kind === "next" && f.title.startsWith("Hack"))!;
    expect(check(modelAnswer({ conclusion: "Você ficou mais forte nos braços.", items: ["T1", next.id] }), "Quanto evoluí?", c).output.answer!.items[1]!.title).toBe(`${next.title} · próximo treino`);
  });

  it("the next workout is labelled beside the last one too", () => {
    const { output } = check(modelAnswer({ conclusion: "Foi um bom treino.", items: ["L1", "N2"] }), "Como foi o último treino e o que faço no próximo?");
    expect(output.answer!.items.map((i) => i.title)).toEqual([expect.not.stringContaining("próximo treino"), expect.stringMatching(/ · próximo treino$/)]);
  });

  it("a next step that repeats the conclusion is left out", () => {
    const step = (conclusion: string, nextStep: string) => check(modelAnswer({ conclusion, nextStep })).output.answer!.nextStep;
    const none = "Nenhum exercício do seu plano treina panturrilha direto";
    expect(step(`${none}; inclua a panturrilha em pé (máquina) no treino Inferior.`, "Adicione a panturrilha em pé (máquina) ao treino Inferior, no editor de rotina, e busque mais reps a cada semana.")).toBeNull();
    expect(step("Suba a carga no supino.", "No próximo treino, suba a carga no supino reto.")).toBeNull();
    expect(step("Troque o desenvolvimento e confirme a frequência.", "Confirme a frequência de treino.")).toBeNull();
    expect(step(`${none}.`, "Adicione a panturrilha em pé (máquina) à rotina Inferior, no editor de rotinas.")).toMatch(/^Adicione/);
    expect(step("Suba a carga no supino.", "Descanse três minutos entre as séries.")).toMatch(/^Descanse/);
  });

  it("offers only what the coach can do (AI22)", () => {
    const ask = (question: string, options: string[] | null = null) => check(modelAnswer({ followUp: { question, kind: options ? "closed" : "open", options }, nextStep: "Inclua panturrilha em pé na rotina." }));
    for (const q of ["Quer que eu ajuste o treino de inferior para incluir panturrilha?", "Quer incluir pernas e core na sua rotina?", "Posso montar um treino novo?"]) {
      const { output, soft } = ask(q);
      expect(output.followUp, q).toBeNull();
      expect(output.answer!.nextStep, q).toMatch(/^Inclua/);
      expect(soft.map((i) => i.code), q).toEqual(["offer_removed"]);
    }
    for (const q of ["Qual é o seu peso corporal? Com ele eu calculo a proteína.", "Quantos dias por semana você consegue treinar?"]) expect(ask(q).output.followUp, q).not.toBeNull();
    for (const text of ["Vou incluir panturrilha no seu treino.", "Confirme a troca para ela valer."]) expect(codes(modelAnswer({ nextStep: text })), text).toEqual(["false_promise"]);
    expect(codes(modelAnswer({ nextStep: "Adicione panturrilha em pé à rotina Inferior." }))).toEqual([]);
  });

  it("no next step beside a question, and an empty conclusion is refused", () => {
    expect(check(modelAnswer({ nextStep: "Treine pernas.", followUp: { question: "Quantos dias?", kind: "open", options: null } })).output.answer!.nextStep).toBeNull();
    expect(codes(modelAnswer({ conclusion: "  " }))).toContain("empty_conclusion");
  });

  it("whether to warn is the server's call, and so is the text", () => {
    const hurt = { ...ctx, profile: { ...ctx.profile, constraints: ["Dor no ombro direito"] } };
    const caution = (over: Partial<ModelAnswer>, context: TrainingContext, request: string) => validateCoachOutput(modelAnswer(over), { ctx: context, request }).output.answer!.caution;
    expect(caution({ conclusion: "Foram [[F1]]." }, hurt, "Quantos treinos eu fiz?")).toBeNull();
    expect(caution({ items: ["N1"] }, hurt, "Subo o supino?")).toMatch(/^Se sentir dor \(ombro\)/);
    expect(caution({}, ctx, "Meu ombro está doendo")).toBe("Com dor no ombro, pare o que dói. Se a dor continuar, procure um profissional de saúde.");
  });

  it("pain in the profile is a reason to swap only what loads the region", () => {
    const o = modelAnswer({ swapProposal: { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "x", assumptions: [] } });
    const at = (constraint: string) => check(o, "Como faço minha panturrilha crescer?", { ...ctx, profile: { ...ctx.profile, constraints: [constraint] } }).output.swapProposal;
    expect(at("Dor no ombro")).not.toBeNull();
    expect(at("Dor no joelho")).toBeNull();
  });

  it("the text cannot go against the plan of the next workout", () => {
    const codes = (conclusion: string, request = "E agora?") => validateCoachOutput(modelAnswer({ conclusion }), { ctx, request }).hard.map((i) => i.code);
    for (const text of ["Busque mais reps no supino antes de subir de novo a carga.", "Mantenha a carga no supino reto.", "Busque mais uma rep no supino antes de aumentar a carga.", "Busque uma rep a mais no supino.", "Não suba a carga no supino.", "Suba a carga no supino e na remada.", "Suba o desenvolvimento.", "Suba a carga em todos.", "Mantenha a carga nos outros exercícios e suba a remada."]) expect(codes(text), text).toEqual(["against_plan"]);
    for (const text of ["Suba a carga no supino e mantenha a do desenvolvimento, buscando mais reps.", "Suba a carga no supino e, no desenvolvimento, mantenha a carga.", "Suba a carga no supino e mantenha a carga nos outros.",
      "Mantenha a carga no desenvolvimento militar e na remada curvada e busque mais reps em todas as séries.", "Faça todas as séries com a mesma carga e só suba quando fechar o topo da faixa em todas elas.", "Mantenha o restante do treino como está.", "Faça o supino com a carga nova e mantenha a mesma execução firme em todas as séries.", "Mantenha o registro de todas as séries.", "Mantenha a progressão no supino.", "Suba o supino e busque mais reps no desenvolvimento e na remada."]) expect(codes(text), text).toEqual([]);
  });

  it("muscle groups come in priority order, so the cut keeps the weakest", () => {
    const muscles = buildFacts(ctx).facts.filter((f) => f.kind === "muscle").map((f) => f.id);
    const { output } = validateCoachOutput(modelAnswer({ items: muscles }), { ctx, request: "Meu volume está bom?" });
    expect(output.answer!.items.slice(0, 2).map((i) => i.title).sort()).toEqual(["Core", "Pernas"]);
  });

  it("talk about the app from the inside is logged, never blocked", () => {
    const { hard, flags } = check(modelAnswer({ conclusion: "O motor liberou o aumento no supino." }));
    expect(hard).toEqual([]);
    expect(flags).toContain("internal_wording");
  });

  it("installed apps get the same answer as text, within their limit", () => {
    const { output } = check(modelAnswer({ conclusion: "Suba o supino.", items: ["N1"], nextStep: "Treine pernas." }));
    expect(output.message.split("\n")).toEqual(["Suba o supino.", expect.stringMatching(/^- Supino reto.*102,5 kg x 8/), "Treine pernas."]);
    expect(output.analysis).toEqual({ insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] });
  });
});

describe("semantic validator: no invented labs or measurements", () => {
  const said = (conclusion: string) => codes(modelAnswer({ conclusion }));
  it("a number next to a lab term or body measurement is a hard failure", () => {
    expect(said("Seu colesterol está em 240 mg/dL.")).toContain("invented_measurement");
    expect(said("Your body fat is 18%.")).toContain("invented_measurement");
    expect(said("Com cintura de 92 cm, priorize o core.")).toContain("invented_measurement");
    expect(codes(modelAnswer({ followUp: { question: "Qual?", kind: "closed", options: ["Colesterol 240 mg/dL", "Nao sei"] } }))).toContain("invented_measurement");
  });
  it("asking for them, or discussing without numbers, is fine", () => {
    expect(said("Você tem exames de sangue recentes? Teste de colesterol ajudaria.")).toEqual([]);
    expect(said("Mire de 1,6 a 2,2 g de proteína por quilo de peso.")).toEqual([]);
  });
});

describe("semantic validator: swaps", () => {
  const swap = (rowId: string, current: string, proposed: string) => ({ routineId, rowId, currentExerciseId: current, proposedExerciseId: proposed, rationale: "why", assumptions: [] });

  it("swapSolicited: a request for a swap, a stated pain, or a constraint; not casual words", () => {
    const profile = (constraints: string[]) => ({ profile: { ...ctx.profile, constraints } });
    for (const q of ["Pode trocar o supino por outro?", "Can you swap bench for something else?", "Tenho dor no ombro", "Preciso de uma alternativa para o remo", "Não tenho halteres hoje", "my elbow hurts on curls", "substitua o agachamento"]) expect(swapSolicited(q, profile([])), q).toBe(true);
    for (const q of ["Como está meu volume semanal?", "Devo dormir mais?", "Explique a progressão do supino", "Is my pull volume enough?"]) expect(swapSolicited(q, profile([])), q).toBe(false);
    expect(swapSolicited("Como está meu treino?", profile(["Dor no joelho esquerdo"]))).toBe(true);
    expect(swapSolicited("Como está meu treino?", profile(["Sem acesso a barra livre"]))).toBe(true);
    expect(swapSolicited("Como está meu treino?", profile(["no equipment except dumbbells"]))).toBe(true);
  });

  it("drops an unsolicited swap and keeps a requested compatible one", () => {
    const o = modelAnswer({ swapProposal: swap(rows.ohp, OHP, DB_OHP) });
    const unsolicited = check(o, "Como está meu volume?");
    expect(unsolicited.output.swapProposal).toBeNull();
    expect(unsolicited.flags).toContain("swap_dropped:unsolicited");
    const asked = check(o, "Troque o desenvolvimento por halteres");
    expect(asked.output.swapProposal).not.toBeNull();
    expect(asked.flags).not.toContain("swap_dropped:unsolicited");
  });

  it("a reply to the coach's question is not a swap request, even when the quoted question proposed a swap", async () => {
    const o = modelAnswer({ swapProposal: swap(rows.ohp, OHP, DB_OHP) });
    const run = (request: string, replyContext?: ReplyContext) => runCoach(new ScriptedGateway([o]), { request, context: ctx, ...(replyContext ? { replyContext } : {}) });
    const yes = await run("Sim", { question: "Quer trocar o supino?", kind: "closed", selectedOption: "Sim" });
    expect(yes.output.swapProposal).toBeNull();
    expect(yes.flags).toContain("swap_dropped:unsolicited");
    expect(yes.swap).toBe(false);
    const free = await run("Quero sim, pode ser", { question: "Quer trocar o supino?", kind: "open" });
    expect(free.output.swapProposal).toBeNull();
    // The gate looks at the user's own words, as before.
    const asked = await run("Quero trocar o supino", { question: "Quer trocar o supino?", kind: "open" });
    expect(asked.output.swapProposal).not.toBeNull();
    // ...and at the profile's constraints, as before.
    const constrained = { ...ctx, profile: { ...ctx.profile, constraints: ["Dor no ombro"] } };
    const res = await runCoach(new ScriptedGateway([o]), { request: "Sim", context: constrained, replyContext: { question: "Quer trocar o supino?", kind: "closed", selectedOption: "Sim" } });
    expect(res.output.swapProposal).not.toBeNull();
  });

  it("rejects a cross-muscle swap (fly -> lateral raise) even when requested", async () => {
    const s = world();
    await setup(s);
    const r = await s.app.routines.create({ name: "Chest", exercises: [{ exerciseId: FLY, restSeconds: 90, notes: "", sets: work(14) }] });
    await runSessions(s, r.id, [{ [FLY]: sets(14, 10, 10, 10) }]);
    const c = await s.coach().buildContext();
    const o = modelAnswer({ swapProposal: { routineId: r.id, rowId: r.exercises[0]!.id, currentExerciseId: FLY, proposedExerciseId: LATERAL, rationale: "x", assumptions: [] } });
    const res = check(o, "Troque o crucifixo por outro exercício", c);
    expect(res.output.swapProposal).toBeNull();
    expect(res.flags).toContain("swap_dropped:muscle_mismatch");
  });

  it("rejects wrong ids: routine, row, current exercise, unknown exercise, same exercise", () => {
    const asks = (s: ReturnType<typeof swap>) => check(modelAnswer({ swapProposal: s }), "swap it").flags;
    expect(asks({ ...swap(rows.ohp, OHP, DB_OHP), routineId: "ghost" })).toContain("swap_dropped:unknown_routine");
    expect(asks(swap("ghost", OHP, DB_OHP))).toContain("swap_dropped:unknown_row");
    expect(asks(swap(rows.ohp, BENCH, DB_OHP))).toContain("swap_dropped:current_mismatch");
    expect(asks(swap(rows.ohp, OHP, "lib:not-an-exercise"))).toContain("swap_dropped:unknown_exercise");
    expect(asks(swap(rows.ohp, OHP, OHP))).toContain("swap_dropped:same_exercise");
  });

  it("never carries a load: the swap shape has no weight, set or rep fields", () => {
    expect(Object.keys(swap(rows.ohp, OHP, DB_OHP)).sort()).toEqual(["assumptions", "currentExerciseId", "proposedExerciseId", "rationale", "routineId", "rowId"]);
  });
});

describe("coach loop", () => {
  it("passes the engine's recommendations to the model", async () => {
    const gateway = new ScriptedGateway([modelAnswer()]);
    await runCoach(gateway, { request: "x", context: { ...ctx, deterministicProgression: { recommendations: [] } } });
    expect(gateway.requests[0]!.context.deterministicProgression.recommendations.find((r) => r.exerciseId === BENCH)?.toKg).toBe(102.5);
  });

  it("explains the engine: a faithful answer passes with no repair", async () => {
    const faithful = modelAnswer({ conclusion: "Pode subir o supino, você fechou o topo das reps.", items: ["N1"], evidenceIds: [BENCH, workoutIds[1]!] });
    const run = await runCoach(new ScriptedGateway([faithful]), { request: "Devo subir o supino?", context: ctx });
    expect(run).toMatchObject({ attempts: 1, retried: false, swap: false, flags: [] });
    expect(run.output.answer!.items[0]!.value).toContain("102,5 kg");
  });

  it("one repair for a typed load; the corrected answer wins, tokens add up", async () => {
    const bad = modelAnswer({ conclusion: "Suba o supino para 105 kg." });
    const good = modelAnswer({ conclusion: "Suba o supino." });
    const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 1 };
    const gateway = new ScriptedGateway([bad, good], usage);
    const run = await runCoach(gateway, { request: "x", context: ctx });
    expect(run).toMatchObject({ attempts: 2, retried: true, issueCodes: ["typed_load"], usage: { inputTokens: 20, outputTokens: 10, reasoningTokens: 2 } });
    expect(run.output.message).toMatch(/^Suba o supino\.\n- Supino reto.*102,5 kg/);
    expect(gateway.requests[1]!.priorIssues!.join(" ")).toMatch(/put the fact in items/);
  });

  it("a problem of form gets one more attempt, and the answer is served even if it stays or the attempt fails", async () => {
    const long = modelAnswer({ conclusion: "Foi bom. Continue assim." });
    const run = (second: ModelAnswer | Error) => runCoach(new ScriptedGateway([long, second]), { request: "x", context: ctx });
    expect((await run(modelAnswer({ conclusion: "Foi bom." }))).output.message).toBe("Foi bom.");
    expect(await run(long)).toMatchObject({ attempts: 2, issueCodes: ["long_conclusion", "long_conclusion"] });
    for (const bad of [modelAnswer({ conclusion: "Suba para 105 kg." }), new GatewayError("timeout", "slow")]) expect((await run(bad)).output.message).toBe("Foi bom. Continue assim.");
  });

  it("a load, a false promise or a word against the plan is never served as a problem of form", async () => {
    for (const over of [{ conclusion: "Suba para 105 kg." }, { conclusion: "O supino foi [[L1]]." }, { conclusion: "Mantenha a carga no supino." }, { nextStep: "Vou incluir pernas no treino." }]) {
      const bad = modelAnswer(over);
      const alsoLong = modelAnswer({ ...over, conclusion: `${bad.conclusion} Continue assim.` });
      for (const answers of [[bad, bad], [alsoLong, alsoLong]]) await expect(runCoach(new ScriptedGateway(answers), { request: "x", context: ctx }), JSON.stringify(over)).rejects.toMatchObject({ code: "invalid_output" });
      // The second attempt brings the problem in: the first answer, which only had a long conclusion, is the one served.
      expect((await runCoach(new ScriptedGateway([modelAnswer({ conclusion: "Foi bom. Continue assim." }), bad]), { request: "x", context: ctx })).output.message).toBe("Foi bom. Continue assim.");
    }
  });

  it("fails closed after a second bad answer and carries what the run cost", async () => {
    const bad = modelAnswer({ evidenceIds: ["training_context"] });
    const err = await runCoach(new ScriptedGateway([bad, bad], { inputTokens: 7, outputTokens: 3, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }), { request: "x", context: ctx }).catch((e: unknown) => e as { code: string; spent: { attempts: number; usage: { inputTokens: number } } });
    expect(err).toMatchObject({ code: "invalid_output", spent: { attempts: 2, usage: { inputTokens: 14 } } });
  });

  it("does not start a repair when the first call already used the time budget", async () => {
    const bad = modelAnswer({ evidenceIds: ["nope"] });
    const clock = new Clock(0);
    const gateway = new ScriptedGateway([() => (clock.t += REPAIR_MAX_ELAPSED_MS + 1, bad), bad]);
    await expect(runCoach(gateway, { request: "x", context: ctx }, () => clock.t)).rejects.toMatchObject({ code: "invalid_output" });
    expect(gateway.requests).toHaveLength(1);
  });

  it("a gateway that skipped schema validation is held to it", async () => {
    const gateway = new ScriptedGateway([{ message: "m", followUp: null, proposals: [] } as unknown as ModelAnswer]);
    await expect(runCoach(gateway, { request: "x", context: ctx })).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("an inconsistent follow-up from the model is rejected, never repaired into a different question", async () => {
    const inconsistent = modelAnswer({ followUp: { question: "Objetivo?", kind: "closed", options: ["A", "a"] } });
    const gateway = new ScriptedGateway([inconsistent, modelAnswer()]);
    await expect(runCoach(gateway, { request: "x", context: ctx })).rejects.toMatchObject({ code: "invalid_output" });
    expect(gateway.requests).toHaveLength(1);
  });

  it("transport and provider errors are not retried", async () => {
    const gateway = new ScriptedGateway([new (await import("../src")).GatewayError("provider_unavailable", "down"), modelAnswer()]);
    await expect(runCoach(gateway, { request: "x", context: ctx })).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(gateway.requests).toHaveLength(1);
  });
});

// Offline eval: answers shaped like the benchmark's (good ones and the failure modes seen there), run through the
// whole server loop. A model or prompt change must keep every case at its expected outcome before Coach is enabled;
// the live re-run (real provider, same person: eval/live.ts, `npm run eval:live`) is recorded in GitHub issue #54.

describe("offline eval of the benchmark scenarios", () => {
  type Case = { name: string; request: string; answers: () => ModelAnswer[]; expect: "ok" | "repaired" | "failed"; swap?: boolean; flags?: string[] };
  const cases: Case[] = [
    {
      name: "volume and frequency: the frequency leads, with its number",
      request: "Meu volume semanal está equilibrado?",
      answers: () => [modelAnswer({ conclusion: "O principal é a frequência: foram [[F1]].", items: ["M1", "M6"] })],
      expect: "ok",
    },
    {
      name: "progression: the bench increase and the holds",
      request: "Devo subir carga?",
      answers: () => [modelAnswer({ conclusion: "Suba o supino e mantenha o resto.", items: ["N1", "N2"], evidenceIds: [BENCH, OHP, rows.bench] })],
      expect: "ok",
    },
    { name: "progression: a competing load is repaired", request: "Devo subir carga?", answers: () => [modelAnswer({ conclusion: "Suba o supino para 105 kg." }), modelAnswer({ conclusion: "Suba a carga no supino." })], expect: "repaired" },
    { name: "progression: a competing load that is never fixed fails closed", request: "Devo subir carga?", answers: () => [modelAnswer({ conclusion: "Supino com 105 kg." }), modelAnswer({ conclusion: "Supino com 105 kg." })], expect: "failed" },
    { name: "workout analysis: non-id evidence fails after repair", request: "Analise meu último treino", answers: () => [modelAnswer({ evidenceIds: ["training_context"] }), modelAnswer({ evidenceIds: ["setsPerMuscleGroup"] })], expect: "failed" },
    { name: "nutrition: asks for missing data instead of inventing labs", request: "Quanta proteína eu preciso?", answers: () => [modelAnswer({ conclusion: "Para ganho de massa, 1,6 a 2,2 g por quilo costuma servir.", followUp: { question: "Qual é seu peso e sua rotina de refeições?", kind: "open", options: null } })], expect: "ok" },
    { name: "nutrition: invented lab value is repaired", request: "Quanta proteína eu preciso?", answers: () => [modelAnswer({ conclusion: "Seu colesterol de 240 mg/dL pede mais fibras." }), modelAnswer({ conclusion: "Você tem exames de colesterol recentes?" })], expect: "repaired" },
    { name: "swap: requested and compatible", request: "Troque o desenvolvimento por uma versão com halteres", answers: () => [modelAnswer({ swapProposal: { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "Mesmo músculo.", assumptions: [] } })], expect: "ok", swap: true },
    { name: "swap: unsolicited on a volume question is dropped", request: "Meu volume está bom?", answers: () => [modelAnswer({ swapProposal: { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "x", assumptions: [] } })], expect: "ok", swap: false, flags: ["swap_dropped:unsolicited"] },
    { name: "swap: cross-muscle on request is dropped", request: "Troque o supino por outro exercício", answers: () => [modelAnswer({ swapProposal: { routineId, rowId: rows.bench, currentExerciseId: BENCH, proposedExerciseId: LATERAL, rationale: "x", assumptions: [] } })], expect: "ok", swap: false, flags: ["swap_dropped:muscle_mismatch"] },
  ];

  for (const c of cases) {
    it(c.name, async () => {
      const gateway = new ScriptedGateway(c.answers());
      const result = await runCoach(gateway, { request: c.request, context: ctx }).catch((e: unknown) => e as { code: string });
      if (c.expect === "failed") {
        expect(result).toMatchObject({ code: "invalid_output" });
        return;
      }
      const run = result as Awaited<ReturnType<typeof runCoach>>;
      expect(run.attempts).toBe(c.expect === "repaired" ? 2 : 1);
      expect(run.swap).toBe(c.swap ?? false);
      for (const f of c.flags ?? []) expect(run.flags).toContain(f);
      expect(Object.keys(run.output).sort()).toEqual(["analysis", "answer", "followUp", "message", "swapProposal"]);
    });
  }
});

describe("duplicate follow-up question in the validated output", () => {
  it("drops a trailing message sentence that repeats the followUp question", () => {
    const q = "Qual é o seu objetivo principal?";
    const o = modelAnswer({ conclusion: `Seu volume está bom. ${q}`, followUp: { question: q, kind: "open", options: null } });
    expect(check(o).output.message).toBe("Seu volume está bom.");
  });
});
