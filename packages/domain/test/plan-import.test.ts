import { describe, expect, it } from "vitest";
import {
  AUTO_MATCH_SCORE,
  autoMatch,
  BUILTIN_EXERCISES,
  createRoutine,
  inferPlanExercise,
  matchPlanExercise,
  parseTrainingPlan,
  planNotes,
  planRoutineInput,
  planSets,
  sentenceCase,
  type ExerciseDefinition,
} from "../src";

// Lines as the PDF extractor returns them for a typical trainer's plan (one workout per page, a repeated
// footer with the trainer's registration). Names and registration are invented.
const FOOTER = "CREF 000000-G/XX";
const PAGES: string[][] = [
  ['"UM NOVO PADRÃO."', FOOTER],
  ["PLANO DE TREINO", "ALUNO EXEMPLO", "SEG", "TER", "A", "B", "OFF = 60' DE", "CARDIO", 'Dia de "Descanso (OFF)"', "Realizar 60 minutos de cardio."],
  [
    "ANTES DE COMEÇAR:",
    "II - Se necessário, faça séries de aquecimento e",
    "SE EU PASSEI 6 A 10 E VOCÊ CHEGOU NA DÉCIMA REPETIÇÃO,",
    "V - Anote as cargas e repetições. Descanse entre 60 e 180",
    "segundos no máximo",
    "Descrição do Treino:",
    "Treino de hipertrofia com ênfase em latissimo.",
  ],
  [
    "Exercícios",
    "Todas os exercícios faça séries de alimentação (aumente",
    "a carga devagar e faça apenas 2 à 3 repetições até",
    "chegar no RM)",
    "TREINO A",
    "MANGUITO POLIA",
    "2X 8-12",
    "ELEVAÇÃO LATERAL POLIA MÉDIA",
    "(COM CANELEIRA, POLIA ALTURA DA MÃO)",
    "3X 6-10",
    "SUPINO INCLINADO ARTICULADO, HALTER",
    "OU BARRA GUIADA",
    "2X 5-9",
    "DESENVOLVIMENTO MÁQUINA",
    "2X 5-9",
    "ELEVAÇÃO LATERAL HALTER OU MÁQUINA",
    "3X 6-10",
    FOOTER,
  ],
  [
    "TREINO B",
    "PUXADA UNILATERAL (HIGH ROW)",
    "POLIA COM BANCO",
    "(COTOVELO NO BOLSO, OMBRO BAIXO)",
    "3X 6-10",
    "ROSCA SCOTT",
    "2X 6-10",
    FOOTER,
  ],
  [
    "TREINO C",
    "CADEIRA ADUTORA",
    "2X 6-10",
    "PANTURRILHA JOELHO ESTENDIDO, PAUSA 1SEG",
    "NO ALONGAMENTO",
    "(CASO NÃO TENHA MÁQUINA VERTICAL, FAÇA",
    "NO LEG PRESS OU LEG HORIZONTAL) 3X 6-10 AGACHAMENTO HACK 2X 5-9",
    "LEG PRESS OU HORIZONTAL UNILATERAL",
    "2X 6-10",
    FOOTER,
  ],
  [
    "TREINO D",
    "BARRA FIXA OU PUXADA ARTICULADA",
    "ABERTA PRONADA",
    "3X 6-10",
    "SUPINO RETO MÁQUINA",
    "1X CLUSTER",
    "(CARGA 6-8, DIVIDE EM BLOCOS DE 2-3 REP,",
    'DESCANSANDO 20-30", ATÉ FALHA, 4-6 BLOCOS)',
    "REMADA T-BAR OU ARTICULADA PRONADA",
    "2X 5-9",
    FOOTER,
  ],
  ["TREINO E", "STIFF", "1X 5-9", "CADEIRA EXTENSORA , BANCO AFASTADO", "2X 6-10", FOOTER],
  ["Considerações:", "Seu volume de treino foi pensado com 3X por semana.", FOOTER],
];

describe("parseTrainingPlan", () => {
  const plan = parseTrainingPlan(PAGES);
  const byName = (r: string) => plan.routines.find((x) => x.name === r)!;

  it("finds one routine per workout heading, in order", () => {
    expect(plan.routines.map((r) => r.name)).toEqual(["Treino A", "Treino B", "Treino C", "Treino D", "Treino E"]);
    expect(byName("Treino A").exercises.map((e) => e.name)).toEqual([
      "Manguito polia",
      "Elevação lateral polia média",
      "Supino inclinado articulado",
      "Desenvolvimento máquina",
      "Elevação lateral halter ou máquina",
    ]);
  });

  it("reads sets and rep ranges", () => {
    const a = byName("Treino A").exercises;
    expect(a[0]).toMatchObject({ sets: 2, repMin: 8, repMax: 12 });
    expect(a[2]).toMatchObject({ sets: 2, repMin: 5, repMax: 9 });
    expect(byName("Treino E").exercises[0]).toMatchObject({ name: "Stiff", sets: 1, repMin: 5, repMax: 9 });
  });

  it("keeps bracketed text and comma qualifiers as notes", () => {
    const a = byName("Treino A").exercises;
    expect(a[1]!.notes).toBe("Com caneleira, polia altura da mão");
    expect(a[2]!.notes).toBe("Halter ou barra guiada");
    const b = byName("Treino B").exercises[0]!;
    expect(b.name).toBe("Puxada unilateral polia com banco");
    expect(b.notes).toBe("High row\nCotovelo no bolso, ombro baixo");
    expect(byName("Treino E").exercises[1]).toMatchObject({ name: "Cadeira extensora", notes: "Banco afastado" });
  });

  it("splits exercises that the extractor put on one line", () => {
    const c = byName("Treino C").exercises;
    expect(c.map((e) => e.name)).toEqual(["Cadeira adutora", "Panturrilha joelho estendido", "Agachamento hack", "Leg press ou horizontal unilateral"]);
    expect(c[1]!.notes).toBe("Pausa 1seg no alongamento\nCaso não tenha máquina vertical, faça no leg press ou leg horizontal");
    expect(c[2]).toMatchObject({ sets: 2, repMin: 5, repMax: 9 });
  });

  it("turns a method in place of reps into one set with the explanation in the notes", () => {
    const cluster = byName("Treino D").exercises[1]!;
    expect(cluster).toMatchObject({ name: "Supino reto máquina", sets: 1, technique: "Cluster" });
    expect(cluster.repMin).toBeUndefined();
    expect(cluster.notes).toBe('Cluster\nCarga 6-8, divide em blocos de 2-3 rep, descansando 20-30", até falha, 4-6 blocos');
    expect(byName("Treino D").exercises[2]).toMatchObject({ name: "Remada t-bar ou articulada pronada", sets: 2 });
  });

  it("lists the options of 'X OU Y' for matching, completing equipment-only options", () => {
    const a = byName("Treino A").exercises;
    expect(a[4]!.alternatives).toEqual(["Elevação lateral halter", "Elevação lateral máquina"]);
    expect(a[2]!.alternatives).toEqual(["Supino inclinado halter", "Supino inclinado barra guiada"]);
    expect(byName("Treino D").exercises[0]!.alternatives).toEqual(["Barra fixa", "Puxada articulada aberta pronada"]);
  });

  it("ignores repeated footers, the cover, the schedule and text after the closing heading", () => {
    const all = plan.routines.flatMap((r) => r.exercises.map((e) => e.source)).join(" ");
    expect(all).not.toContain("CREF");
    expect(all).not.toContain("volume");
    // what was left out inside the workouts is listed (once) so the review can show it
    expect(plan.unread).toEqual([FOOTER]);
  });

  it("reads the same plan when the position of each line is known", () => {
    const placed = PAGES.map((lines) => ({ lines, runs: lines.map((text, i) => ({ text, x0: 60, x1: 60 + text.length * 7, y: 800 - i * 22, size: 14 })) }));
    expect(parseTrainingPlan(placed)).toEqual(plan);
  });

  it("takes the rest interval from the general instructions (midpoint), not from a method's notes", () => {
    expect(plan.restSeconds).toBe(120);
  });

  it("accepts other ways of writing the scheme and heading", () => {
    const p = parseTrainingPlan([["Rotina 1 - Peito", "1. Supino reto 3 séries de 10 a 12 repetições", "2. Crucifixo 4x12", "Dia B", "- Agachamento livre 5 x 5", "Prancha 3X 30S"]]);
    expect(p.routines.map((r) => r.name)).toEqual(["Rotina 1 – Peito", "Dia B"]);
    expect(p.routines[0]!.exercises).toMatchObject([
      { name: "Supino reto", sets: 3, repMin: 10, repMax: 12 },
      { name: "Crucifixo", sets: 4, repMin: 12, repMax: 12 },
    ]);
    expect(p.routines[1]!.exercises).toMatchObject([
      { name: "Agachamento livre", sets: 5, repMin: 5 },
      { name: "Prancha", sets: 3, duration: { min: 30, max: 30 } },
    ]);
    expect(p.unread).toEqual([]);
  });

  it("reads weekday headings, bullets with dashes, page numbers and closing sections (a generated plan)", () => {
    const p = parseTrainingPlan([
      [
        "FICHA DE TREINO",
        "Estrutura: musculação de segunda a sexta, cardio todos os dias.",
        "SEGUNDA — PUSH | Peito, ombros e tríceps",
        "• Supino inclinado com halteres — 3 × 6–10",
        "• Crucifixo na polia — 2 × 12–15",
        "TERÇA — PULL | Costas, deltoide posterior e bíceps",
        "• Puxada alta — 3 × 8–12",
        "Página 1",
      ],
      [
        "Sexta-feira: inferiores",
        "• Levantamento terra romeno — 3 × 6–10",
        "Página 2",
        "CARDIO TODOS OS DIAS",
        "Segunda a sexta — após a musculação",
        "Sábado — cardio + abdômen opcional",
        "Esteira por 20–30 minutos; faça 2–3 séries de abdominal.",
        "REGRAS DE EXECUÇÃO",
        "• Descanso: 2–3 min nos exercícios compostos.",
        "Página 3",
      ],
    ]);
    expect(p.routines.map((r) => r.name)).toEqual(["Segunda – Push · Peito, ombros e tríceps", "Terça – Pull · Costas, deltoide posterior e bíceps", "Sexta-feira – Inferiores"]);
    expect(p.routines[0]!.exercises).toMatchObject([
      { name: "Supino inclinado com halteres", sets: 3, repMin: 6, repMax: 10 },
      { name: "Crucifixo na polia", sets: 2, repMin: 12, repMax: 15 },
    ]);
    expect(p.routines[2]!.exercises).toMatchObject([{ name: "Levantamento terra romeno", sets: 3 }]);
    expect(p.unread).toEqual([]);
    expect(p.restSeconds).toBe(150);
  });

  it("takes title lines right above exercise lines as headings when there are no workout headings", () => {
    const p = parseTrainingPlan([["Meu plano", "PUSH", "Supino reto 4x8-10", "Desenvolvimento 3x10", "Pernas e glúteos", "1. Agachamento 4x6-8", "2. Cadeira extensora 3x12", "Bom treino!"]]);
    expect(p.routines.map((r) => r.name)).toEqual(["Push", "Pernas e glúteos"]);
    expect(p.routines[1]!.exercises.map((e) => e.name)).toEqual(["Agachamento", "Cadeira extensora"]);
  });

  it("keeps reading a workout when a cardio note sits between its exercises", () => {
    const p = parseTrainingPlan([
      [
        "TREINO A",
        "Cardio 10 min de aquecimento",
        "Supino reto 3x10",
        "Crucifixo 3x12",
        "Aeróbico: 15 min na esteira",
        "Tríceps corda 3x12-15",
        "TREINO B",
        "Agachamento 4x8",
        "Dicas: aqueça bem os joelhos",
      ],
    ]);
    expect(p.routines.map((r) => [r.name, r.exercises.map((e) => e.name)])).toEqual([
      ["Treino A", ["Supino reto", "Crucifixo", "Tríceps corda"]],
      ["Treino B", ["Agachamento"]],
    ]);
  });

  it("returns nothing for text without workout headings", () => {
    expect(parseTrainingPlan([["Relatório mensal", "Vendas 3x maiores"]]).routines).toEqual([]);
  });
});

describe("sentenceCase", () => {
  it("lowers all-caps text and keeps mixed case", () => {
    expect(sentenceCase("ELEVAÇÃO PÉLVICA")).toBe("Elevação pélvica");
    expect(sentenceCase("Rosca Scott")).toBe("Rosca Scott");
  });
});

describe("matchPlanExercise", () => {
  const custom = (id: string, name: string, namePt: string, equipment: ExerciseDefinition["equipment"] = "machine"): ExerciseDefinition => ({
    id,
    name,
    namePt,
    kind: "weight_reps",
    equipment,
    primaryMuscle: "chest",
    secondaryMuscles: [],
    aliases: [],
    isCustom: true,
    archived: false,
  });
  const ex = (name: string, alternatives: string[] = []) => ({ name, alternatives, notes: "" });
  const best = (name: string, lib: readonly ExerciseDefinition[] = BUILTIN_EXERCISES, alts: string[] = []) => matchPlanExercise(ex(name, alts), lib)[0];

  it("matches Portuguese names of built-in exercises", () => {
    expect(best("Cadeira adutora")!.exercise.id).toBe("lib:hip-adduction");
    expect(best("Cadeira flexora")!.exercise.id).toBe("lib:leg-curl-seated");
    expect(best("Mesa flexora")!.exercise.id).toBe("lib:leg-curl-lying");
    // machine and EZ-bar preacher curls are both a "Rosca Scott"
    expect(best("Rosca Scott")!.exercise.id).toMatch(/^lib:[a-z-]*preacher-curl$/);
    expect(best("Rosca Scott máquina")!.exercise.id).toBe("lib:preacher-curl");
    expect(best("Supino declinado")!.exercise.id).toBe("lib:decline-bench-press");
    expect(best("Remada cavalinho")!.exercise.id).toBe("lib:t-bar-row");
    expect(best("Tríceps corda")!.exercise.id).toBe("lib:rope-triceps-pushdown");
    expect(best("Agachamento hack")!.exercise.id).toBe("lib:hack-squat");
    expect(best("Stiff")!.exercise.id).toBe("lib:romanian-deadlift");
    expect(best("Cadeira abdutora")!.score).toBeGreaterThanOrEqual(AUTO_MATCH_SCORE);
  });

  it("does not confuse 'barra fixa' with barbell exercises", () => {
    expect(best("Barra fixa")!.exercise.id).toBe("lib:pull-up");
  });

  it("prefers the user's own exercise with the same name, and ones they log", () => {
    const mine = custom("c1", "Incline Chest Press (Plate Loaded)", "Supino inclinado articulado", "plate");
    expect(best("Supino inclinado articulado", [...BUILTIN_EXERCISES, mine])!.exercise.id).toBe("c1");
    const a = custom("a", "Cable Lateral Raise", "Elevação lateral polia");
    const b = custom("b", "Cable Lateral Raise 2", "Elevação lateral polia");
    expect(matchPlanExercise(ex("Elevação lateral polia"), [a, b], new Map([["b", 30]]))[0]!.exercise.id).toBe("b");
  });

  it("penalises a different equipment and rewards the same one", () => {
    const r = matchPlanExercise(ex("Elevação lateral polia média"), BUILTIN_EXERCISES, new Map(), 20);
    expect(r[0]!.exercise.id).toBe("lib:lateral-raise-cable");
    expect(r.find((m) => m.exercise.id === "lib:lateral-raise-dumbbell")!.score).toBeLessThan(r[0]!.score);
  });

  it("finds nothing for unrelated names", () => {
    expect(matchPlanExercise(ex("Frisbee no parque"), BUILTIN_EXERCISES)).toEqual([]);
  });

  it("finds rotator cuff work by its gym name, without preselecting it", () => {
    const r = matchPlanExercise(ex("Manguito polia"), BUILTIN_EXERCISES);
    expect(r[0]!.exercise.id).toBe("lib:external-rotation-cable");
    expect(autoMatch(r)).toBeUndefined();
  });

  it("keeps the straight-arm 'pulldown' apart from the lat pulldown", () => {
    expect(matchPlanExercise(ex("Pulldown corda"), BUILTIN_EXERCISES).map((m) => m.exercise.id)).not.toContain("lib:lat-pulldown");
  });
});

describe("autoMatch", () => {
  const pick = (name: string, alts: string[] = []) => autoMatch(matchPlanExercise({ name, alternatives: alts, notes: "" }, BUILTIN_EXERCISES))?.id;

  it("preselects clear matches", () => {
    expect(pick("Cadeira extensora")).toBe("lib:leg-extension");
    expect(pick("Elevação lateral polia média")).toBe("lib:lateral-raise-cable");
    expect(pick("Tríceps pulley")).toBe("lib:triceps-pushdown");
    expect(pick("Tríceps pulley corda")).toBe("lib:rope-triceps-pushdown");
    expect(pick("Desenvolvimento máquina")).toBe("lib:shoulder-press-machine");
    expect(pick("Supino reto máquina")).toBe("lib:chest-press-machine");
  });

  it("never preselects an exercise with other equipment", () => {
    expect(pick("Remada curvada máquina")).toBeUndefined();
    expect(pick("Rosca concentrada polia")).toBeUndefined();
  });

  it("asks when two candidates are equally good", () => {
    expect(pick("Supino inclinado articulado", ["Supino inclinado halter", "Supino inclinado barra guiada"])).toBeUndefined();
    expect(pick("Tríceps pulley corda ou barra", ["Tríceps pulley corda", "Tríceps barra"])).toBeUndefined();
    expect(pick("Elevação lateral banco inclinado")).toBeUndefined();
  });
});

describe("inferPlanExercise", () => {
  it("guesses equipment and muscle from Portuguese names, in the library's naming style", () => {
    expect(inferPlanExercise("Manguito polia")).toMatchObject({ namePt: "Manguito (polia)", equipment: "machine", primaryMuscle: "shoulders", kind: "weight_reps" });
    expect(inferPlanExercise("Desenvolvimento máquina")).toMatchObject({ name: "Shoulder Press (Machine)", namePt: "Desenvolvimento (máquina)" });
    expect(inferPlanExercise("Tríceps cruzado na polia")).toMatchObject({ namePt: "Tríceps cruzado na polia", primaryMuscle: "triceps" });
    expect(inferPlanExercise("Supino inclinado articulado")).toMatchObject({ namePt: "Supino inclinado articulado", equipment: "plate", primaryMuscle: "chest" });
    expect(inferPlanExercise("Tríceps pulley corda ou barra")).toMatchObject({ namePt: "Tríceps pulley corda ou barra" });
    expect(inferPlanExercise("Puxada aberta pronada")).toMatchObject({ equipment: "machine", primaryMuscle: "lats" });
    expect(inferPlanExercise("Panturrilha joelho estendido")).toMatchObject({ primaryMuscle: "calves" });
    expect(inferPlanExercise("Voador invertido")).toMatchObject({ primaryMuscle: "shoulders", equipment: "machine" });
    expect(inferPlanExercise("Remada curvada pronada")).toMatchObject({ primaryMuscle: "upper_back" });
    expect(inferPlanExercise("Abdominal infra na paralela")).toMatchObject({ primaryMuscle: "abdominals", kind: "reps_only" });
  });
});

describe("planRoutineInput", () => {
  it("builds valid routines: N normal sets with the range, notes and the chosen rest", () => {
    const plan = parseTrainingPlan(PAGES);
    const a = plan.routines[0]!;
    const input = planRoutineInput({ name: a.name, exercises: a.exercises.map((e, i) => ({ ...e, exerciseId: `x${i}` })) }, 120, "folder1");
    expect(input.folderId).toBe("folder1");
    expect(input.exercises![1]).toMatchObject({ exerciseId: "x1", restSeconds: 120, notes: "6-10 reps - Com caneleira, polia altura da mão" });
    expect(input.exercises![0]!.sets).toEqual([
      { type: "normal", target: { repRange: { min: 8, max: 12 } } },
      { type: "normal", target: { repRange: { min: 8, max: 12 } } },
    ]);
    let n = 0;
    expect(() => createRoutine(input, { clock: { now: () => 1 }, ids: { next: () => `id${n++}` } })).not.toThrow();
  });

  it("puts the rep target and the effort guidance in front of the notes", () => {
    expect(planNotes({ notes: "Controle o braço e a excêntrica", repMin: 5, repMax: 9 }, "1-2 RIR")).toBe("5-9 reps (1-2 RIR) - Controle o braço e a excêntrica");
    expect(planNotes({ notes: "", repMin: 8, repMax: 12 }, "1-2 RIR")).toBe("8-12 reps (1-2 RIR)");
    expect(planNotes({ notes: "", repMin: 10, repMax: 10 })).toBe("10 reps");
    expect(planNotes({ notes: "Cluster" })).toBe("Cluster");
  });

  it("uses a fixed rep count when there is no range, and no target for a method", () => {
    expect(planSets({ sets: 2, repMin: 10, repMax: 10 })).toEqual([
      { type: "normal", target: { reps: 10 } },
      { type: "normal", target: { reps: 10 } },
    ]);
    expect(planSets({ sets: 1 })).toEqual([{ type: "normal", target: {} }]);
  });

  it("types the sets of a Cluster exercise as cluster sets; other methods stay normal", () => {
    expect(planSets({ sets: 1, technique: "Cluster" })).toEqual([{ type: "cluster", target: {} }]);
    expect(planSets({ sets: 2, technique: "cluster", repMin: 6, repMax: 8 })).toEqual([
      { type: "cluster", target: { repRange: { min: 6, max: 8 } } },
      { type: "cluster", target: { repRange: { min: 6, max: 8 } } },
    ]);
    expect(planSets({ sets: 1, technique: "Falha" })).toEqual([{ type: "normal", target: {} }]);
    expect(planSets({ sets: 3, repMin: 10, repMax: 10 }).map((s) => s.type)).toEqual(["normal", "normal", "normal"]);
  });
});

describe("an exercise printed at the top or bottom of every page", () => {
  const names = (p: ReturnType<typeof parseTrainingPlan>) => p.routines.map((r) => r.exercises.map((e) => e.name));

  it("keeps a warm-up that opens every workout, and shows the registration line that was left out", () => {
    const page = (h: string, other: string) => [h, "MANGUITO POLIA", "2X 8-12", other, "3X 6-10", FOOTER];
    const p = parseTrainingPlan([page("TREINO A", "SUPINO RETO"), page("TREINO B", "REMADA BAIXA"), page("TREINO C", "AGACHAMENTO"), page("TREINO D", "STIFF")]);
    expect(names(p)).toEqual([
      ["Manguito polia", "Supino reto"],
      ["Manguito polia", "Remada baixa"],
      ["Manguito polia", "Agachamento"],
      ["Manguito polia", "Stiff"],
    ]);
    expect(p.routines[0]!.exercises[0]).toMatchObject({ sets: 2, repMin: 8, repMax: 12 });
    expect(p.unread).toEqual([FOOTER]);
  });

  it("keeps an exercise that closes every page", () => {
    const page = (h: string, other: string) => [h, other, "3X 6-10", "ABDOMINAL INFRA", "2X 15-20", FOOTER];
    const p = parseTrainingPlan([page("TREINO A", "SUPINO RETO"), page("TREINO B", "REMADA BAIXA"), page("TREINO C", "AGACHAMENTO"), page("TREINO D", "STIFF")]);
    expect(names(p)).toEqual([
      ["Supino reto", "Abdominal infra"],
      ["Remada baixa", "Abdominal infra"],
      ["Agachamento", "Abdominal infra"],
      ["Stiff", "Abdominal infra"],
    ]);
    expect(p.unread).toEqual([FOOTER]);
  });

  it("keeps it in the last three lines of each page too", () => {
    const page = (h: string, other: string) => [h, other, "3X 6-10", "MANGUITO POLIA", "2X 8-12", FOOTER];
    const p = parseTrainingPlan([page("TREINO A", "SUPINO RETO"), page("TREINO B", "REMADA BAIXA"), page("TREINO C", "AGACHAMENTO")]);
    expect(names(p).map((r) => r[1])).toEqual(["Manguito polia", "Manguito polia", "Manguito polia"]);
  });

  it("lists a repeated line that is left out, once, and still drops page noise before a full exercise line", () => {
    const page = (h: string, other: string) => ["Personal X", h, other, "3X 6-10", FOOTER];
    const p = parseTrainingPlan([page("TREINO A", "SUPINO RETO"), page("TREINO B", "REMADA BAIXA"), page("TREINO C", "AGACHAMENTO")]);
    expect(names(p)).toEqual([["Supino reto"], ["Remada baixa"], ["Agachamento"]]);
    expect(p.unread).toEqual([FOOTER, "Personal X"]);
  });
});
