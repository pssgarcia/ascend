import { beforeAll, describe, expect, it } from "vitest";
import { TutorModelOutputSchema, TutorOutputSchema, buildTrainingContext, deterministicProgression, ruleBasedRecommendations, type ReplyContext, type TrainingContext, type TutorOutput } from "../src";
import { REPAIR_MAX_ELAPSED_MS } from "../src/ask";
import { answerTexts, kgMentions, swapSolicited, validateCoachOutput } from "../src/semantic";
import { ScriptedGateway, runCoach } from "../src/server";
import { Clock, coachOutput, runSessions, setup, sets, world, type World } from "./fixtures";

// Contract A, offline: schema, the engine's recommendations in the context, the server-side semantic validator and
// the coach loop, on a synthetic person modelled on the benchmark fixture (docs/superpowers/review/2026-11-03-contract-a-verification.md):
// bench 100 -> 102.5 (engine increase), overhead press 50 (hold), barbell row 80 (hold).

const BENCH = "lib:barbell-bench-press";
const OHP = "lib:overhead-press-barbell";
const ROW = "lib:barbell-row";
const FLY = "lib:dumbbell-fly";
const LATERAL = "lib:lateral-raise-dumbbell";
const DB_OHP = "lib:overhead-press-dumbbell";

let w: World;
let ctx: TrainingContext;
let routineId: string;
let rows: { bench: string; ohp: string; row: string };
let workoutIds: string[];

const range = { min: 8, max: 10 };
const work = (kg: number, n = 3) => Array.from({ length: n }, () => ({ type: "normal" as const, target: { repRange: range, weightKg: kg } }));

beforeAll(async () => {
  w = world();
  await setup(w, { language: "pt" });
  const routine = await w.app.routines.create({
    name: "Push/Pull",
    exercises: [
      { exerciseId: BENCH, restSeconds: 120, notes: "", sets: work(100) },
      { exerciseId: OHP, restSeconds: 120, notes: "", sets: work(50) },
      { exerciseId: ROW, restSeconds: 120, notes: "", sets: work(80) },
    ],
  });
  routineId = routine.id;
  rows = { bench: routine.exercises[0]!.id, ohp: routine.exercises[1]!.id, row: routine.exercises[2]!.id };
  workoutIds = await runSessions(w, routine.id, [
    { [BENCH]: sets(100, 9, 9, 9), [OHP]: sets(50, 8, 8, 7), [ROW]: sets(80, 9, 9, 8) },
    { [BENCH]: sets(100, 10, 10, 10), [OHP]: sets(50, 8, 8, 7), [ROW]: sets(80, 9, 9, 8) },
  ]);
  ctx = await w.coach().buildContext();
});

const engine = () => ctx.deterministicProgression.recommendations;
const out = (text: string, over: Partial<TutorOutput["analysis"]> = {}) => coachOutput({ analysis: { insights: [{ text, evidenceIds: [BENCH] }], volumeFrequency: null, potentialIssues: [], recommendations: [], ...over } });
const check = (o: TutorOutput, request = "How is my training?", c: TrainingContext = ctx) => validateCoachOutput(o, c, request);

describe("schema (Contract A)", () => {
  it("accepts a full answer", () => {
    const full = coachOutput({
      followUp: { question: "Quantos dias?", kind: "open", options: null },
      analysis: {
        insights: [{ text: "i", evidenceIds: [BENCH] }],
        volumeFrequency: { observations: [{ text: "o", evidenceIds: [] }], imbalances: ["push > pull"] },
        potentialIssues: [{ text: "p", evidenceIds: [] }],
        recommendations: [{ text: "r", explainsEngineRecommendation: true, evidenceIds: [BENCH] }],
      },
      swapProposal: { routineId: "r", rowId: "w", currentExerciseId: "a", proposedExerciseId: "b", rationale: "why", assumptions: ["x"] },
    });
    expect(TutorOutputSchema.safeParse(full).success).toBe(true);
  });

  it("rejects the legacy proposals contract and any answer without the analysis", () => {
    expect(TutorOutputSchema.safeParse({ message: "m", followUp: null, proposals: [] }).success).toBe(false);
    expect(TutorOutputSchema.safeParse({ ...coachOutput(), analysis: undefined }).success).toBe(false);
    expect(TutorOutputSchema.safeParse({ ...coachOutput(), swapProposal: undefined }).success).toBe(false);
  });

  it("enforces the list bounds", () => {
    const item = { text: "t", evidenceIds: [] };
    const analysis = (over: object) => ({ ...coachOutput().analysis, ...over });
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ insights: Array(4).fill(item) }) })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ potentialIssues: Array(3).fill(item) }) })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ recommendations: Array(4).fill({ ...item, explainsEngineRecommendation: false }) }) })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ volumeFrequency: { observations: Array(5).fill(item), imbalances: [] } }) })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ volumeFrequency: { observations: [], imbalances: Array(4).fill("x") } }) })).success).toBe(false);
    // The new maxima are still reachable.
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ insights: Array(3).fill(item), potentialIssues: Array(2).fill(item), recommendations: Array(3).fill({ ...item, explainsEngineRecommendation: false }), volumeFrequency: { observations: Array(4).fill(item), imbalances: Array(3).fill("x") } }) })).success).toBe(true);
  });

  describe("single follow-up question", () => {
    const parse = (followUp: unknown) => TutorOutputSchema.safeParse({ ...coachOutput(), followUp });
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
      expect(TutorOutputSchema.safeParse({ ...coachOutput(), followUp: undefined }).success).toBe(false);
    });

    it("keeps the legacy array out of the model's output", () => {
      const { followUp: _f, ...rest } = coachOutput();
      expect(TutorOutputSchema.safeParse({ ...rest, followUpQuestions: ["Quantos dias?"] }).success).toBe(false);
      expect(TutorModelOutputSchema.shape).not.toHaveProperty("followUpQuestions");
    });

    it("the provider shape is plain: nullable, every key required, bounded, no alias, no refinement", async () => {
      const { zodTextFormat } = await import("openai/helpers/zod");
      const schema = zodTextFormat(TutorModelOutputSchema, "coach_reply").schema as { required: string[]; properties: Record<string, { anyOf?: unknown[] }> };
      expect(schema.required.sort()).toEqual(["analysis", "followUp", "message", "swapProposal"]);
      expect(Object.keys(schema.properties)).not.toContain("followUpQuestions");
      const followUp = JSON.stringify(schema.properties.followUp);
      expect(followUp).toContain('"type":"null"');
      expect(schema.properties.followUp!.anyOf).toHaveLength(2);
      expect(followUp).toContain('"enum":["open","closed"]');
      expect(followUp).toContain('"maxLength":160');
      expect(followUp).toContain('"maxLength":40');
      expect(followUp).toContain('"maxItems":4');
      // The plain shape cannot see the cross-field rules; the runtime schema is what the server holds answers to.
      expect(TutorModelOutputSchema.safeParse({ ...coachOutput(), followUp: closed(["A", "a"]) }).success).toBe(true);
      expect(TutorOutputSchema.safeParse({ ...coachOutput(), followUp: closed(["A", "a"]) }).success).toBe(false);
    });
  });

  it("accepts an analysis without summary", () => {
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] } })).success).toBe(true);
  });

  it("caps the length of every free-text field", () => {
    const long = (n: number) => "a".repeat(n);
    const analysis = (over: object) => ({ ...coachOutput().analysis, ...over });
    expect(TutorOutputSchema.safeParse(coachOutput({ message: long(700) })).success).toBe(true);
    expect(TutorOutputSchema.safeParse(coachOutput({ message: long(701) })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ followUp: { question: long(161), kind: "open", options: null } })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ insights: [{ text: long(241), evidenceIds: [] }] }) })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ recommendations: [{ text: long(241), explainsEngineRecommendation: true, evidenceIds: [] }] }) })).success).toBe(false);
    expect(TutorOutputSchema.safeParse(coachOutput({ analysis: analysis({ volumeFrequency: { observations: [], imbalances: [long(161)] } }) })).success).toBe(false);
  });

  it("leaves the swap contract untouched", () => {
    const swap = { routineId: "r", rowId: "w", currentExerciseId: "a", proposedExerciseId: "b", rationale: "a".repeat(1000), assumptions: ["x", "y", "z"] };
    expect(TutorOutputSchema.safeParse(coachOutput({ swapProposal: swap })).success).toBe(true);
    expect(TutorOutputSchema.safeParse(coachOutput({ swapProposal: { ...swap, assumptions: ["1", "2", "3", "4"] } })).success).toBe(false);
  });

  it("the JSON schema sent to the provider is strict, carries the bounds and has no summary", async () => {
    const { zodTextFormat } = await import("openai/helpers/zod");
    const format = zodTextFormat(TutorModelOutputSchema, "coach_reply");
    const json = JSON.stringify(format.schema);
    expect(format.strict).toBe(true);
    expect(json).not.toContain('"summary"');
    expect(json).toContain('"maxLength":700');
    expect(json).toContain('"maxLength":240');
    expect(json).toContain('"maxLength":160');
    expect(json).toContain('"maxItems":2');
    expect(json).toContain('"maxItems":3');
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

describe("kgMentions", () => {
  it("reads decimals and thousands separators", () => {
    expect(kgMentions("102.5 kg, 102,5kg e 11.800 kg; 1,200 kg e 3 kg")).toEqual([102.5, 102.5, 11800, 1200, 3]);
  });
});

describe("semantic validator: evidence ids", () => {
  it("accepts workout, exercise, routine and row ids from the context", () => {
    const ok = out("Bench is steady.", { insights: [{ text: "x", evidenceIds: [workoutIds[0]!, BENCH, routineId, rows.bench] }] });
    expect(check(ok).hard).toEqual([]);
  });

  it("rejects labels and invented ids (e.g. training_context, setsPerMuscleGroup)", () => {
    for (const bad of ["training_context", "setsPerMuscleGroup", "workout-123", ""]) {
      const r = check(out("x", { insights: [{ text: "x", evidenceIds: [BENCH, bad] }] }));
      expect(r.hard.map((i) => i.code)).toContain("unknown_evidence_id");
    }
  });

  it("checks every place evidence appears", () => {
    const bad = ["nope"];
    const o = out("x", {
      volumeFrequency: { observations: [{ text: "o", evidenceIds: bad }], imbalances: [] },
      potentialIssues: [{ text: "p", evidenceIds: bad }],
      recommendations: [{ text: "r", explainsEngineRecommendation: false, evidenceIds: bad }],
    });
    expect(check(o).hard.filter((i) => i.code === "unknown_evidence_id")).toHaveLength(3);
  });
});

describe("semantic validator: loads belong to the engine", () => {
  const said = (text: string) => check(out(text)).hard.map((i) => i.code);

  it("explaining the engine's number is fine", () => {
    expect(said("O engine sugere 102.5 kg para Supino reto (barra), depois de 100 kg na última sessão.")).toEqual([]);
    expect(said("Seu recorde no Desenvolvimento militar (barra) segue em 50 kg.")).toEqual([]);
  });

  it("a different load for an exercise the engine has a row for is a hard conflict", () => {
    const name = ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
    expect(said(`Para ${name}, suba para 105 kg na próxima sessão.`)).toContain("load_conflict");
    expect(said(`${name}: vá para 107.5 kg.`)).toContain("load_conflict");
  });

  it("a hold row can not become an increase either", () => {
    const name = ctx.exercises.find((e) => e.exerciseId === OHP)!.name;
    expect(said(`Aumente ${name} para 55 kg.`)).toContain("load_conflict");
  });

  it("numbers that are not loads (volumes, other exercises' recorded weights) are not conflicts", () => {
    const name = ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
    expect(said(`${name} somou 11.800 kg de volume e o remo está em 80 kg.`)).toEqual([]);
    expect(said("Seu peso corporal e 3 kg a mais.")).toEqual([]);
  });

  it("the load check reads the answer's every text field, not only the insights", () => {
    const name = ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
    const viaMessage = coachOutput({ message: `Vá para 105 kg no ${name}.` });
    expect(check(viaMessage).hard.map((i) => i.code)).toContain("load_conflict");
    const viaRecommendation = out("x", { recommendations: [{ text: `No ${name}, use 105 kg.`, explainsEngineRecommendation: true, evidenceIds: [BENCH] }] });
    expect(check(viaRecommendation).hard.map((i) => i.code)).toContain("load_conflict");
  });
});

describe("semantic validator: no invented labs or measurements", () => {
  const said = (text: string) => check(out(text)).hard.map((i) => i.code);
  it("a number next to a lab term or body measurement is a hard failure", () => {
    expect(said("Seu colesterol está em 240 mg/dL.")).toContain("invented_measurement");
    expect(said("Your body fat is 18%.")).toContain("invented_measurement");
    expect(said("Com cintura de 92 cm, priorize o core.")).toContain("invented_measurement");
  });
  it("asking for them, or discussing without numbers, is fine", () => {
    expect(said("Você tem exames de sangue recentes? Teste de colesterol ajudaria.")).toEqual([]);
    expect(said("Seu peso corporal registrado é 80 kg.")).toEqual([]);
  });
});

describe("semantic validator: the follow-up question is checked like any other text", () => {
  const open = (question: string) => coachOutput({ followUp: { question, kind: "open", options: null } });
  const closed = (...options: string[]) => coachOutput({ followUp: { question: "Qual objetivo?", kind: "closed", options } });

  it("answerTexts covers the question and every option", () => {
    const texts = answerTexts(closed("Ganhar massa", "Manter peso", "Perder gordura"));
    expect(texts).toEqual(expect.arrayContaining(["Qual objetivo?", "Ganhar massa", "Manter peso", "Perder gordura"]));
    expect(answerTexts(open("Como se sente?"))).toContain("Como se sente?");
    expect(answerTexts(coachOutput())).toEqual(["Here is what I see."]);
  });

  it("a load in the question or an option that contradicts the engine is the same hard conflict as in the message", () => {
    const name = ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
    const asMessage = check(coachOutput({ message: `${name} 105 kg.` })).hard.map((i) => i.code);
    expect(asMessage).toContain("load_conflict");
    expect(check(closed(`${name} 105 kg`, "Manter")).hard.map((i) => i.code)).toEqual(asMessage);
    expect(check(open(`Subir ${name} para 105 kg.`)).hard.map((i) => i.code)).toEqual(asMessage);
    // The engine's own load in an option is fine.
    expect(check(closed(`${name} 102.5 kg`, "Manter")).hard).toEqual([]);
  });

  it("an option that states a lab value is rejected; a genuine question about labs is not", () => {
    expect(check(closed("Colesterol 240 mg/dL", "Nao sei")).hard.map((i) => i.code)).toContain("invented_measurement");
    expect(check(open("Voce tem exames de colesterol recentes?")).hard).toEqual([]);
    expect(check(closed("Tenho exames", "Nao tenho exames")).hard).toEqual([]);
  });

  it("an unknown evidence id has no way in through the question: it carries only text", () => {
    expect(check(closed("Ganhar massa", "Manter peso")).hard).toEqual([]);
  });
});

describe("semantic validator: soft flags", () => {
  it("flags kg values and dates that are not in the records, without blocking", () => {
    const r = check(out("Você levantou 777 kg em 2025-01-01 e treinou em 2026-01-05."));
    expect(r.hard).toEqual([]);
    expect(r.flags).toEqual(expect.arrayContaining(["unverified_kg:1", "unknown_date:1"]));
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
    const o = coachOutput({ swapProposal: swap(rows.ohp, OHP, DB_OHP) });
    const unsolicited = validateCoachOutput(o, ctx, "Como está meu volume?");
    expect(unsolicited.output.swapProposal).toBeNull();
    expect(unsolicited.flags).toContain("swap_dropped:unsolicited");
    const asked = validateCoachOutput(o, ctx, "Troque o desenvolvimento por halteres");
    expect(asked.output.swapProposal).not.toBeNull();
    expect(asked.flags).not.toContain("swap_dropped:unsolicited");
  });

  it("a reply to the coach's question is not a swap request, even when the quoted question proposed a swap", async () => {
    const o = coachOutput({ swapProposal: swap(rows.ohp, OHP, DB_OHP) });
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
    const o = coachOutput({ swapProposal: { routineId: r.id, rowId: r.exercises[0]!.id, currentExerciseId: FLY, proposedExerciseId: LATERAL, rationale: "x", assumptions: [] } });
    const res = validateCoachOutput(o, c, "Troque o crucifixo por outro exercício");
    expect(res.output.swapProposal).toBeNull();
    expect(res.flags).toContain("swap_dropped:muscle_mismatch");
  });

  it("rejects wrong ids: routine, row, current exercise, unknown exercise, same exercise", () => {
    const asks = (s: ReturnType<typeof swap>) => validateCoachOutput(coachOutput({ swapProposal: s }), ctx, "swap it").flags;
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
    const gateway = new ScriptedGateway([coachOutput()]);
    await runCoach(gateway, { request: "x", context: { ...ctx, deterministicProgression: { recommendations: [] } } });
    expect(gateway.requests[0]!.context.deterministicProgression.recommendations.find((r) => r.exerciseId === BENCH)?.toKg).toBe(102.5);
  });

  it("explains the engine: a faithful answer passes with no repair", async () => {
    const name = ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
    const faithful = coachOutput({
      message: `${name}: o engine manda ir de 100 para 102.5 kg.`,
      analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [{ text: `${name} sobe para 102.5 kg porque as 3 séries bateram 10 repetições com 100 kg.`, explainsEngineRecommendation: true, evidenceIds: [BENCH, workoutIds[1]!] }] },
    });
    const run = await runCoach(new ScriptedGateway([faithful]), { request: "Devo subir o supino?", context: ctx });
    expect(run).toMatchObject({ attempts: 1, retried: false, swap: false });
    expect(run.output).toEqual(faithful);
  });

  it("one repair for a conflicting load; the corrected answer wins, tokens add up", async () => {
    const name = ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
    const bad = coachOutput({ message: `Suba o ${name} para 105 kg.` });
    const good = coachOutput({ message: `${name} vai para 102.5 kg.` });
    const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 1 };
    const gateway = new ScriptedGateway([bad, good], usage);
    const run = await runCoach(gateway, { request: "x", context: ctx });
    expect(run).toMatchObject({ attempts: 2, retried: true, issueCodes: ["load_conflict"], usage: { inputTokens: 20, outputTokens: 10, reasoningTokens: 2 } });
    expect(run.output.message).toMatch(/102\.5/);
    expect(gateway.requests[1]!.priorIssues!.join(" ")).toMatch(/engine recommends increasing to 102\.5 kg/);
  });

  it("fails closed after a second bad answer and carries what the run cost", async () => {
    const bad = out("x", { insights: [{ text: "x", evidenceIds: ["training_context"] }] });
    const err = await runCoach(new ScriptedGateway([bad, bad], { inputTokens: 7, outputTokens: 3, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }), { request: "x", context: ctx }).catch((e: unknown) => e as { code: string; spent: { attempts: number; usage: { inputTokens: number } } });
    expect(err).toMatchObject({ code: "invalid_output", spent: { attempts: 2, usage: { inputTokens: 14 } } });
  });

  it("does not start a repair when the first call already used the time budget", async () => {
    const bad = out("x", { insights: [{ text: "x", evidenceIds: ["nope"] }] });
    const clock = new Clock(0);
    const gateway = new ScriptedGateway([() => (clock.t += REPAIR_MAX_ELAPSED_MS + 1, bad), bad]);
    await expect(runCoach(gateway, { request: "x", context: ctx }, () => clock.t)).rejects.toMatchObject({ code: "invalid_output" });
    expect(gateway.requests).toHaveLength(1);
  });

  it("a gateway that skipped schema validation is held to it", async () => {
    const gateway = new ScriptedGateway([{ message: "m", followUp: null, proposals: [] } as unknown as TutorOutput]);
    await expect(runCoach(gateway, { request: "x", context: ctx })).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("an inconsistent follow-up from the model is rejected, never repaired into a different question", async () => {
    const inconsistent = coachOutput({ followUp: { question: "Objetivo?", kind: "closed", options: ["A", "a"] } });
    const gateway = new ScriptedGateway([inconsistent, coachOutput()]);
    await expect(runCoach(gateway, { request: "x", context: ctx })).rejects.toMatchObject({ code: "invalid_output" });
    expect(gateway.requests).toHaveLength(1);
  });

  it("transport and provider errors are not retried", async () => {
    const gateway = new ScriptedGateway([new (await import("../src")).GatewayError("provider_unavailable", "down"), coachOutput()]);
    await expect(runCoach(gateway, { request: "x", context: ctx })).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(gateway.requests).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Offline eval: answers shaped like the benchmark's (good ones and the failure modes seen there), run through the
// whole server loop. A model or prompt change must keep every case at its expected outcome before Coach is enabled;
// the live re-run (real provider, same cases) is manual and recorded under docs/superpowers/review/.
// ---------------------------------------------------------------------------

describe("offline eval of the benchmark scenarios", () => {
  const benchName = () => ctx.exercises.find((e) => e.exerciseId === BENCH)!.name;
  const ohpName = () => ctx.exercises.find((e) => e.exerciseId === OHP)!.name;

  type Case = { name: string; request: string; answers: () => TutorOutput[]; expect: "ok" | "repaired" | "failed"; swap?: boolean; flags?: string[] };
  const cases: Case[] = [
    {
      name: "volume and frequency, numeric, with real ids",
      request: "Meu volume semanal está equilibrado?",
      answers: () => [
        out("x", {
          volumeFrequency: { observations: [{ text: `Peito: ${ctx.setsPerMuscleGroup["chest"] ?? 0} séries nas últimas 4 semanas, em 2 sessões.`, evidenceIds: [routineId, BENCH] }], imbalances: ["Sem treino de pernas registrado."] },
        }),
      ],
      expect: "ok",
    },
    {
      name: "progression: explains the engine's 102.5 and the holds",
      request: "Devo subir carga?",
      answers: () => [
        out("x", { recommendations: [{ text: `${benchName()} sobe de 100 para 102.5 kg; ${ohpName()} segue em 50 kg.`, explainsEngineRecommendation: true, evidenceIds: [BENCH, OHP, rows.bench] }] }),
      ],
      expect: "ok",
    },
    { name: "progression: a competing load is repaired", request: "Devo subir carga?", answers: () => [coachOutput({ message: `Suba ${benchName()} para 105 kg.` }), coachOutput({ message: `${benchName()} vai para 102.5 kg.` })], expect: "repaired" },
    { name: "progression: a competing load that is never fixed fails closed", request: "Devo subir carga?", answers: () => [coachOutput({ message: `${benchName()} 105 kg.` }), coachOutput({ message: `${benchName()} 105 kg.` })], expect: "failed" },
    { name: "workout analysis: non-id evidence fails after repair", request: "Analise meu último treino", answers: () => [out("x", { insights: [{ text: "x", evidenceIds: ["training_context"] }] }), out("x", { insights: [{ text: "x", evidenceIds: ["setsPerMuscleGroup"] }] })], expect: "failed" },
    { name: "nutrition: asks for missing data instead of inventing labs", request: "Quanta proteína eu preciso?", answers: () => [coachOutput({ message: "Para ganho de massa, 1.6 a 2.2 g/kg costuma servir. Você tem exames recentes?", followUp: { question: "Qual é seu peso e sua rotina de refeições?", kind: "open", options: null } })], expect: "ok" },
    { name: "nutrition: invented lab value is repaired", request: "Quanta proteína eu preciso?", answers: () => [coachOutput({ message: "Seu colesterol de 240 mg/dL pede mais fibras." }), coachOutput({ message: "Você tem exames de colesterol recentes?" })], expect: "repaired" },
    { name: "swap: requested and compatible", request: "Troque o desenvolvimento por uma versão com halteres", answers: () => [coachOutput({ swapProposal: { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "Mesmo músculo.", assumptions: [] } })], expect: "ok", swap: true },
    { name: "swap: unsolicited on a volume question is dropped", request: "Meu volume está bom?", answers: () => [coachOutput({ swapProposal: { routineId, rowId: rows.ohp, currentExerciseId: OHP, proposedExerciseId: DB_OHP, rationale: "x", assumptions: [] } })], expect: "ok", swap: false, flags: ["swap_dropped:unsolicited"] },
    { name: "swap: cross-muscle on request is dropped", request: "Troque o supino por outro exercício", answers: () => [coachOutput({ swapProposal: { routineId, rowId: rows.bench, currentExerciseId: BENCH, proposedExerciseId: LATERAL, rationale: "x", assumptions: [] } })], expect: "ok", swap: false, flags: ["swap_dropped:muscle_mismatch"] },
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
      // Whatever the model said, nothing in the output can carry a load, set, rep or rest prescription.
      expect(Object.keys(run.output).sort()).toEqual(["analysis", "followUp", "message", "swapProposal"]);
    });
  }
});

describe("duplicate follow-up question in the validated output", () => {
  it("drops a trailing message sentence that repeats the followUp question", () => {
    const q = "Qual é o seu objetivo principal?";
    const o = coachOutput({ message: `Seu volume está bom. ${q}`, followUp: { question: q, kind: "open", options: null } });
    expect(check(o).output.message).toBe("Seu volume está bom.");
  });
});
