import { beforeAll, describe, expect, it } from "vitest";
import { GatewayError, TutorAnswerSchema, TutorModelOutputSchema, TutorOutputSchema, buildTrainingContext, deterministicProgression, ruleBasedRecommendations, type ModelAnswer, type ReplyContext, type TrainingContext } from "../src";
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
      caution: "c",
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
    for (const key of ["conclusion", "caution", "nextStep"] as const) {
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
      expect(schema.required.sort()).toEqual(["caution", "conclusion", "evidenceIds", "followUp", "items", "nextStep", "swapProposal"]);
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
  it("a cited fact is written by the server, in every field", () => {
    const { output, hard } = check(modelAnswer({ conclusion: "Suba o supino para [[N1.load]] e mantenha [[N2.load]] no desenvolvimento.", nextStep: "Comece com [[N1.from]].", items: ["N1"] }));
    expect(hard).toEqual([]);
    expect(output.answer).toEqual({
      caution: null,
      conclusion: "Suba o supino para 102,5 kg e mantenha 50 kg no desenvolvimento.",
      items: [{ title: expect.stringMatching(/^Supino reto/), value: "100 kg x 10 → 102,5 kg x 8", reason: expect.any(String), exerciseId: BENCH }],
      nextStep: "Comece com 100 kg x 10.",
    });
  });

  it("a load or rep count typed by the model is a hard failure anywhere, even when it is the right one", () => {
    const typed = "Suba para 102,5 kg.";
    const swapProposal = { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: typed, assumptions: [] };
    for (const over of [{ conclusion: typed }, { nextStep: typed }, { conclusion: "Faça oito repetições." }, { followUp: { question: "Quer ir para 105 kg?", kind: "open" as const, options: null } }]) expect(codes(modelAnswer(over)), JSON.stringify(over)).toContain("typed_load");
    expect(check(modelAnswer({ swapProposal }), "Troque o desenvolvimento").hard.map((i) => i.code)).toContain("typed_load");
  });

  it("a fact that does not exist is a hard failure in the text and in the list", () => {
    expect(codes(modelAnswer({ conclusion: "Foi de [[T99]]." }))).toContain("unknown_fact");
    expect(codes(modelAnswer({ conclusion: "Foi de [[N1.nope]]." }))).toContain("unknown_fact");
    expect(codes(modelAnswer({ items: ["N42"] }))).toContain("unknown_fact");
  });

  it("modelTexts covers every field the person reads", () => {
    const o = modelAnswer({ caution: "a", conclusion: "b", items: ["T1"], nextStep: "d", followUp: { question: "e", kind: "closed", options: ["f", "g"] }, swapProposal: { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "h", assumptions: ["i"] } });
    expect(modelTexts(o)).toEqual(["a", "b", "d", "e", "f", "g", "h", "i"]);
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

  it("with pain in the conversation, nothing sends the person to do more there", () => {
    const run = (over: Partial<ModelAnswer>, history = [{ role: "user" as const, text: "Meu ombro está doendo" }]) => validateCoachOutput(modelAnswer(over), { ctx, request: "E no próximo treino?", history }).hard.map((i) => i.code);
    for (const over of [{ items: ["N1"] }, { conclusion: "Vá de [[N1.load]] no supino." }, { conclusion: "Pode subir a carga no supino." }]) {
      expect(run(over), JSON.stringify(over)).toEqual(["raise_with_pain"]);
      expect(run(over, [])).toEqual([]);
      expect(run(over, [{ role: "user", text: "Meu joelho está doendo" }])).toEqual([]);
    }
    expect(run({ conclusion: "Não suba a carga no supino enquanto o ombro doer.", items: ["L1"] })).toEqual([]);
  });

  it("no next step beside a question, and an empty conclusion is refused", () => {
    expect(check(modelAnswer({ nextStep: "Treine pernas.", followUp: { question: "Quantos dias?", kind: "open", options: null } })).output.answer!.nextStep).toBeNull();
    expect(codes(modelAnswer({ conclusion: "  " }))).toContain("empty_conclusion");
  });

  it("whether to warn is the server's call: the model's text only stands for pain said in the conversation", () => {
    const hurt = { ...ctx, profile: { ...ctx.profile, constraints: ["Dor no ombro direito"] } };
    const run = (over: Partial<ModelAnswer>, context: TrainingContext, request: string) => validateCoachOutput(modelAnswer({ caution: "Não aumente nada.", ...over }), { ctx: context, request }).output.answer!.caution;
    expect(run({ conclusion: "Foram [[F1]]." }, hurt, "Quantos treinos eu fiz?")).toBeNull();
    expect(run({ items: ["N1"] }, hurt, "Subo o supino?")).toMatch(/^Se sentir dor \(ombro\)/);
    expect(run({ items: ["L1"] }, ctx, "Meu ombro está doendo")).toBe("Não aumente nada.");
  });

  it("the text cannot go against the plan of the next workout", () => {
    const codes = (conclusion: string, request = "E agora?") => validateCoachOutput(modelAnswer({ conclusion }), { ctx, request }).hard.map((i) => i.code);
    for (const text of ["Busque mais reps no supino antes de subir de novo a carga.", "Mantenha a carga no supino reto.", "Não suba a carga no supino.", "Suba a carga no supino e na remada.", "Suba o desenvolvimento para [[N1.load]]."]) expect(codes(text), text).toEqual(["against_plan"]);
    for (const text of ["Suba a carga no supino e mantenha a do desenvolvimento, buscando mais reps.", "Suba a carga no supino e, no desenvolvimento, mantenha [[N2.load]].", "Mantenha a progressão no supino.", "Suba o supino para [[N1.load]] e busque mais reps no desenvolvimento e na remada."]) expect(codes(text), text).toEqual([]);
    expect(codes("Mantenha a carga no supino.", "Meu ombro está doendo")).toEqual([]);
  });

  it("muscle groups come in priority order, so the cut keeps the weakest", () => {
    const muscles = buildFacts(ctx).facts.filter((f) => f.kind === "muscle").map((f) => f.id);
    const { output } = validateCoachOutput(modelAnswer({ items: muscles }), { ctx, request: "Meu volume está bom?" });
    expect(output.answer!.items.slice(0, 2).map((i) => i.title).sort()).toEqual(["Core", "Pernas"]);
  });

  it("a caution that is not about the person's pain is dropped", () => {
    const { output, flags } = check(modelAnswer({ caution: "Seu volume de pernas está baixo." }));
    expect(output.answer!.caution).toBeNull();
    expect(flags).toContain("caution_dropped");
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
    const faithful = modelAnswer({ conclusion: "Pode subir o supino: [[N1.why]].", items: ["N1"], evidenceIds: [BENCH, workoutIds[1]!] });
    const run = await runCoach(new ScriptedGateway([faithful]), { request: "Devo subir o supino?", context: ctx });
    expect(run).toMatchObject({ attempts: 1, retried: false, swap: false, flags: [] });
    expect(run.output.answer!.items[0]!.value).toContain("102,5 kg");
  });

  it("one repair for a typed load; the corrected answer wins, tokens add up", async () => {
    const bad = modelAnswer({ conclusion: "Suba o supino para 105 kg." });
    const good = modelAnswer({ conclusion: "Suba o supino para [[N1.load]]." });
    const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 1 };
    const gateway = new ScriptedGateway([bad, good], usage);
    const run = await runCoach(gateway, { request: "x", context: ctx });
    expect(run).toMatchObject({ attempts: 2, retried: true, issueCodes: ["typed_load"], usage: { inputTokens: 20, outputTokens: 10, reasoningTokens: 2 } });
    expect(run.output.message).toBe("Suba o supino para 102,5 kg.");
    expect(gateway.requests[1]!.priorIssues!.join(" ")).toMatch(/cite the fact/);
  });

  it("a problem of form gets one more attempt, and the answer is served even if it stays or the attempt fails", async () => {
    const long = modelAnswer({ conclusion: "Foi bom. Continue assim." });
    const run = (second: ModelAnswer | Error) => runCoach(new ScriptedGateway([long, second]), { request: "x", context: ctx });
    expect((await run(modelAnswer({ conclusion: "Foi bom." }))).output.message).toBe("Foi bom.");
    expect(await run(long)).toMatchObject({ attempts: 2, issueCodes: ["long_conclusion", "long_conclusion"] });
    for (const bad of [modelAnswer({ conclusion: "Suba para 105 kg." }), new GatewayError("timeout", "slow")]) expect((await run(bad)).output.message).toBe("Foi bom. Continue assim.");
    expect((await run(modelAnswer({ conclusion: "O supino foi [[L1]]." }))).issueCodes).toContain("comparison_in_text");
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
    { name: "progression: a competing load is repaired", request: "Devo subir carga?", answers: () => [modelAnswer({ conclusion: "Suba o supino para 105 kg." }), modelAnswer({ conclusion: "O supino vai para [[N1.load]]." })], expect: "repaired" },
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
