import { describe, expect, it } from "vitest";
import { autoMatch, BUILTIN_EXERCISES, matchPlanExercise, parseTrainingPlan, planNotes, planSets, planTarget, type PlanPage } from "../src";

// Plans in the layouts trainers and apps export: tables, workouts side by side, cards. Each text is placed where a
// PDF would draw it; names are ordinary exercises and the plans are invented.

const SIZE = 10;
type Text = [text: string, x: number, y: number];
/** A page from texts and their positions; `y` counts down from the top, each letter is half an em wide. */
function page(...texts: Text[]): PlanPage {
  const runs = texts.map(([text, x0, y]) => ({ text, x0, x1: x0 + text.length * SIZE * 0.5, y: 800 - y, size: SIZE }));
  return { lines: runs.map((r) => r.text), runs };
}
/** A table: one x per column, rows 20 apart starting at `y`. Empty cells draw nothing. */
const table = (xs: number[], y: number, rows: string[][], pitch = 20): Text[] => rows.flatMap((r, i) => r.flatMap((t, c): Text[] => (t ? [[t, xs[c]!, y + i * pitch]] : [])));

const read = (...pages: PlanPage[]) =>
  parseTrainingPlan(pages).routines.map((r) => [r.name, r.exercises.map((e) => `${e.sets} x ${planTarget(e) || e.technique} ${e.name}`)]);
const lines = (...text: string[]) => parseTrainingPlan([text]);

describe("tables", () => {
  const X = [40, 250, 320, 420];

  it("reads name, sets, reps, rest, load and remarks from their columns", () => {
    const plan = parseTrainingPlan([
      page(["TREINO A", 40, 20], ...table([40, 200, 260, 340, 400, 470], 50, [
        ["Exercício", "Séries", "Repetições", "Carga", "Descanso", "Observações"],
        ["Supino reto com barra", "4", "8-10", "40kg", "90/120 seg", "Sem quicar"],
        ["Prancha", "3", "30s", "", "1min", ""],
        ["Flexão de braço", "3", "falha", "-", "45", ""],
      ])),
    ]);
    expect(plan.routines).toMatchObject([
      {
        name: "Treino A",
        exercises: [
          { name: "Supino reto com barra", sets: 4, repMin: 8, repMax: 10, restSeconds: 105, notes: "Carga: 40kg\nSem quicar" },
          { name: "Prancha", sets: 3, duration: { min: 30, max: 30 }, restSeconds: 60, notes: "" },
          { name: "Flexão de braço", sets: 3, technique: "falha", restSeconds: 45 },
        ],
      },
    ]);
    expect(plan.unread).toEqual([]);
  });

  it("keeps a cell on several lines in its row, whether cells are centred or at the top", () => {
    const centred = page(["TREINO A", 40, 20], ...table(X, 50, [["Exercício", "Séries", "Reps"]]),
      ["Desenvolvimento sentado", 40, 74], ["no banco inclinado", 40, 86], ["3", 250, 80], ["8-10", 320, 80],
      ["Remada baixa", 40, 106], ["4", 250, 106], ["12", 320, 106]);
    const atTop = page(["TREINO A", 40, 20], ...table(X, 50, [["Exercício", "Séries", "Reps"]]),
      ["Desenvolvimento sentado", 40, 74], ["no banco inclinado", 40, 86], ["3", 250, 74], ["8-10", 320, 74],
      ["Remada baixa", 40, 106], ["4", 250, 106], ["12", 320, 106]);
    const expected = [["Treino A", ["3 x 8-10 reps Desenvolvimento sentado no banco inclinado", "4 x 12 reps Remada baixa"]]];
    expect(read(centred)).toEqual(expected);
    expect(read(atTop)).toEqual(expected);
  });

  it("matches columns in order when centred titles sit far from left-aligned numbers", () => {
    // "6-8" starts nearer to the end of "Séries" than to the start of "Repetições"
    const p = page(["TREINO A", 40, 20], ["Exercício", 100, 50], ["Séries", 190, 50], ["Repetições", 270, 50], ["Descanso", 385, 50],
      ...table([75, 186, 235, 368], 75, [["Agachamento livre", "3", "6-8", "90 seg"], ["Leg press", "3", "8-10", "90 seg"]]));
    expect(read(p)).toEqual([["Treino A", ["3 x 6-8 reps Agachamento livre", "3 x 8-10 reps Leg press"]]]);
  });

  it("takes the workout from the title of the name column", () => {
    const p = page(...table(X, 20, [["TREINO A", "SÉRIES", "REPS"], ["Supino reto", "4", "8"]]), ...table(X, 90, [["TREINO B", "SÉRIES", "REPS"], ["Remada baixa", "3", "10"]]));
    expect(read(p)).toEqual([["Treino A", ["4 x 8 reps Supino reto"]], ["Treino B", ["3 x 10 reps Remada baixa"]]]);
  });

  it("keeps the columns when workout bands or a new page do not repeat the titles", () => {
    const first = page(...table(X, 20, [["Exercício", "Séries", "Reps"]]), ["TREINO A", 200, 40], ...table(X, 60, [["Supino reto", "4", "8"]]), ["TREINO B", 200, 80], ...table(X, 100, [["Remada baixa", "3", "10"]]));
    const second = page(...table(X, 20, [["Rosca direta", "3", "12"]]));
    expect(read(first, second)).toEqual([["Treino A", ["4 x 8 reps Supino reto"]], ["Treino B", ["3 x 10 reps Remada baixa", "3 x 12 reps Rosca direta"]]]);
  });

  it("splits a table by the days merged beside its rows", () => {
    const rows = [["Supino reto", "4", "8"], ["Crucifixo", "3", "12"], ["Tríceps corda", "3", "12"], ["Remada baixa", "4", "8"], ["Rosca direta", "3", "12"]];
    const p = page(["Dia", 40, 20], ...table([150, 300, 380], 20, [["Exercício", "Séries", "Reps"], ...rows]), ["Segunda", 40, 60], ["Terça", 40, 110]);
    expect(read(p)).toEqual([
      ["Segunda", ["4 x 8 reps Supino reto", "3 x 12 reps Crucifixo", "3 x 12 reps Tríceps corda"]],
      ["Terça", ["4 x 8 reps Remada baixa", "3 x 12 reps Rosca direta"]],
    ]);
  });

  it("reads one column with sets and reps, one column per set, and circuits with merged sets", () => {
    const scheme = page(["TREINO A", 40, 20], ...table([40, 80, 300], 50, [["Nº", "Exercício", "Séries x Reps"], ["1", "Supino reto", "4 x 8-10"], ["2", "Crucifixo", "3 x 12"]]));
    expect(read(scheme)).toEqual([["Treino A", ["4 x 8-10 reps Supino reto", "3 x 12 reps Crucifixo"]]]);
    const perSet = page(["TREINO A", 40, 20], ...table([40, 200, 270, 340], 50, [["Exercício", "Série 1", "Série 2", "Série 3"], ["Leg press", "15", "12", "10"]]));
    expect(read(perSet)).toEqual([["Treino A", ["3 x 15/12/10 reps Leg press"]]]);
    const circuit = page(["TREINO A", 40, 20], ...table(X, 50, [["Exercício", "Séries", "Reps"], ["Supino reto", "", ""], ["Remada baixa", "3", "15"], ["Agachamento", "", ""]], 25));
    expect(read(circuit)).toEqual([["Treino A", ["3 x 15 reps Supino reto", "3 x 15 reps Remada baixa", "3 x 15 reps Agachamento"]]]);
  });

  it("lists a row without sets for the review and leaves out text after the table", () => {
    const plan = parseTrainingPlan([
      page(["TREINO A", 40, 20], ...table(X, 50, [["Exercício", "Séries", "Reps"], ["Esteira 10 minutos", "", ""], ["Supino reto", "4", "8"], ["Crucifixo", "3", "12"]]), ["Beba bastante água durante o treino e durma bem todas as noites.", 40, 180]),
    ]);
    expect(plan.routines[0]!.exercises.map((e) => e.name)).toEqual(["Supino reto", "Crucifixo"]);
    expect(plan.unread.join(" ")).toContain("Esteira 10 minutos");
    expect(plan.routines[0]!.exercises[1]!.notes).toBe("");
  });
});

describe("workouts side by side", () => {
  it("reads each column of a week on its own", () => {
    const p = page(["SEGUNDA", 60, 20], ["TERÇA", 260, 20], ["QUARTA", 460, 20],
      ["Supino reto 4x8-10", 40, 45], ["Remada baixa 4x8-10", 240, 45], ["Leg press 4x10", 440, 45],
      ["Crucifixo 3x12", 40, 65], ["Rosca direta 3x12", 240, 65], ["Cadeira extensora 3x15", 440, 65],
      ["Tríceps corda 3x12", 40, 85]);
    expect(read(p)).toEqual([
      ["Segunda", ["4 x 8-10 reps Supino reto", "3 x 12 reps Crucifixo", "3 x 12 reps Tríceps corda"]],
      ["Terça", ["4 x 8-10 reps Remada baixa", "3 x 12 reps Rosca direta"]],
      ["Quarta", ["4 x 10 reps Leg press", "3 x 15 reps Cadeira extensora"]],
    ]);
  });

  it("reads tables side by side and the full-width one below them", () => {
    const head = ["Exercício", "Séries", "Reps"];
    const p = page(["TREINO A", 40, 20], ["TREINO B", 320, 20],
      ...table([40, 180, 230], 40, [head, ["Supino reto", "4", "8"], ["Crucifixo", "3", "12"]]),
      ...table([320, 460, 510], 40, [head, ["Remada baixa", "4", "8"], ["Rosca direta", "3", "12"]]),
      ["TREINO C", 40, 120], ...table([40, 300, 450], 140, [head, ["Leg press", "4", "10"]]));
    expect(read(p)).toEqual([
      ["Treino A", ["4 x 8 reps Supino reto", "3 x 12 reps Crucifixo"]],
      ["Treino B", ["4 x 8 reps Remada baixa", "3 x 12 reps Rosca direta"]],
      ["Treino C", ["4 x 10 reps Leg press"]],
    ]);
  });
});

describe("ways of writing a scheme", () => {
  const schemes = (...text: string[]) => lines("TREINO A", ...text).routines[0]!.exercises.map((e) => `${e.sets} x ${planTarget(e) || e.technique} ${e.name}`);

  it("reads pyramids, times, failure and schemes in a row", () => {
    expect(schemes("Supino reto 4x12/10/8/6", "Crucifixo 3x12-10-8", "Prancha 3x 30 a 45 seg", "Flexão de braço 3x até a falha", "Tríceps testa 1x15 2x12 1x10")).toEqual([
      "4 x 12/10/8/6 reps Supino reto",
      "3 x 12/10/8 reps Crucifixo",
      "3 x 30-45 s Prancha",
      "3 x falha Flexão de braço",
      "4 x 15/12/12/10 reps Tríceps testa",
    ]);
  });

  it("does not take a load for reps", () => {
    expect(schemes("Supino reto 3x10", "Agachamento 2x 40kg 3x8")).toEqual(["3 x 10 reps Supino reto", "3 x 8 reps Agachamento 2x 40kg"]);
  });

  it("reads labelled fields, app cards and English schemes", () => {
    expect(schemes("Supino reto", "Séries: 4", "Repetições: 8-10", "Crucifixo", "3 séries | 12 reps | 60s descanso", "Incline Press", "4 sets X 8 - 10 reps")).toEqual([
      "4 x 8-10 reps Supino reto",
      "3 x 12 reps Crucifixo",
      "4 x 8-10 reps Incline Press",
    ]);
  });

  it("reads plans that put the scheme before the name", () => {
    expect(schemes("• 4x8-10 Supino reto", "• 3x12 Crucifixo", "• 3x15 Tríceps corda")).toEqual(["4 x 8-10 reps Supino reto", "3 x 12 reps Crucifixo", "3 x 15 reps Tríceps corda"]);
  });

  it("keeps remarks and rest with their exercise, not in the next name", () => {
    const a = lines("TREINO A", "1) Supino reto 4x8 - descanso 90s", "2) Crucifixo 3x12, cada lado", "Obs: controlar a descida", "e não travar o cotovelo", "3) Tríceps corda 3x12 1'30\"", "4) Rosca direta 3x10").routines[0]!.exercises;
    expect(a.map((e) => [e.name, e.restSeconds, e.notes])).toEqual([
      ["Supino reto", 90, ""],
      ["Crucifixo", undefined, "cada lado\nObs: controlar a descida e não travar o cotovelo"],
      ["Tríceps corda", 90, ""],
      ["Rosca direta", undefined, ""],
    ]);
  });

  it("applies a rest stated at the top of a workout to all of it", () => {
    const p = lines("TREINO A", "Descanso: 60 segundos", "Supino reto 4x8", "Crucifixo 3x12", "TREINO B", "Leg press 3x10");
    expect(p.routines.map((r) => r.exercises.map((e) => e.restSeconds))).toEqual([[60, 60], [undefined]]);
  });
});

describe("workout titles", () => {
  const names = (...text: string[]) => lines(...text).routines.map((r) => r.name);

  it("accepts ordinals, muscle groups, letters and days in brackets", () => {
    expect(names("1º Dia de Treino", "Supino reto 4x8", "2º Dia de Treino", "Leg press 4x8")).toEqual(["Dia 1", "Dia 2"]);
    expect(names("Treino de Peito e Tríceps", "Supino reto 4x8", "Treino de Pernas", "Leg press 4x8")).toEqual(["Treino de Peito e Tríceps", "Treino de Pernas"]);
    expect(names("A - Peito e tríceps", "Supino reto 4x8", "B - Costas", "Remada baixa 4x8")).toEqual(["Treino A – Peito e tríceps", "Treino B – Costas"]);
    expect(names("Push / Pull (Day 1)", "Bench press", "4 sets x 8 reps", "Push / Pull (Day 2)", "Squat", "4 sets x 8 reps")).toEqual(["Push / Pull (Day 1)", "Push / Pull (Day 2)"]);
    expect(names("Segunda e quinta (Peito)", "Supino reto 4x8", "Terça e sexta", "Leg press 4x8")).toEqual(["Segunda e quinta – Peito", "Terça e sexta"]);
  });

  it("drops muscle group subtitles inside a workout", () => {
    expect(lines("TREINO A", "PEITO", "SUPINO RETO 4X8", "TRÍCEPS", "TRÍCEPS CORDA 3X12").routines[0]!.exercises.map((e) => e.name)).toEqual(["Supino reto", "Tríceps corda"]);
  });

  it("makes one workout of a list with no title, and nothing of a single stray scheme", () => {
    expect(names("1. Supino reto 4x8", "2. Crucifixo 3x12", "3. Tríceps corda 3x12")).toEqual(["Treino"]);
    expect(names("Realizar 2 séries de 15 repetições cada exercício")).toEqual([]);
  });

  it("keeps a repeated workout once and numbers different ones with the same title", () => {
    expect(names("TREINO A", "Supino reto 4x8", "TREINO A", "Supino reto 4x8", "TREINO A", "Leg press 4x8")).toEqual(["Treino A", "Treino A (2)"]);
  });
});

describe("limits", () => {
  it("reads a page with far more text than a plan by its lines, without laying it out", () => {
    const rows = Array.from({ length: 8000 }, (_, i): Text[] => [["TREINO A", 40, i * 20], ["TREINO B", 300, i * 20]]).flat();
    expect(read(page(...rows))).toEqual([]);
  });
});

describe("what the routine gets", () => {
  it("gives each set its own target", () => {
    const [ex] = lines("TREINO A", "Supino reto 3x12/10/8").routines[0]!.exercises;
    expect(planSets(ex!).map((s) => s.target)).toEqual([{ reps: 12 }, { reps: 10 }, { reps: 8 }]);
    expect(planNotes(ex!, "1-2 RIR")).toBe("12/10/8 reps (1-2 RIR)");
  });

  it("holds a timed exercise for its time, without the effort guidance", () => {
    const [ex] = lines("TREINO A", "Prancha 3x 30-45s").routines[0]!.exercises;
    expect(planSets(ex!)[0]!.target).toEqual({ durationSeconds: 30 });
    expect(planNotes(ex!, "1-2 RIR")).toBe("30-45 s");
  });
});

describe("gym names", () => {
  const pick = (name: string) => autoMatch(matchPlanExercise({ name, alternatives: [], notes: "" }, BUILTIN_EXERCISES))?.id;

  it("knows other names of the same exercise", () => {
    expect(pick("Puxada frontal")).toBe("lib:lat-pulldown");
    expect(pick("Pull down")).toBe(pick("Pulldown"));
    expect(pick("Pulldown")).toBeDefined();
  });

  it("takes a name without equipment for the usual exercise", () => {
    expect(pick("Supino reto")).toBe("lib:barbell-bench-press");
    expect(pick("CRUCIFIXO")).toBe("lib:dumbbell-fly");
    expect(pick("Desenvolvimento")).toBe("lib:overhead-press-dumbbell");
    expect(pick("Agachamento")).toBe("lib:back-squat");
    expect(pick("Supino reto máquina")).toBe("lib:chest-press-machine");
  });

  it("prefers the version the person logs or created over the usual one", () => {
    const bare = { name: "Supino reto", alternatives: [], notes: "" };
    expect(autoMatch(matchPlanExercise(bare, BUILTIN_EXERCISES, new Map([["lib:dumbbell-bench-press", 1]])))?.id).toBe("lib:dumbbell-bench-press");
    const mine = { ...BUILTIN_EXERCISES.find((d) => d.id === "lib:barbell-bench-press")!, id: "c1", isCustom: true };
    expect(autoMatch(matchPlanExercise(bare, [...BUILTIN_EXERCISES, mine]))?.id).toBe("c1");
  });

  it("does not assume the usual exercise when the notes name equipment", () => {
    expect(autoMatch(matchPlanExercise({ name: "Supino reto", alternatives: [], notes: "Halteres" }, BUILTIN_EXERCISES))?.id).not.toBe("lib:barbell-bench-press");
  });

  it("only names library exercises as usual", () => {
    for (const name of ["Supino", "Supino inclinado", "Crucifixo inclinado", "Remada unilateral", "Rosca Scott", "Rosca inversa", "Rosca invertida", "Elevação pélvica", "Pullover", "Good morning", "Bench press", "Incline bench press", "Squat", "Deadlift", "Overhead press", "Shoulder press", "Lateral raise", "Standing calf raise", "Goblet squat"]) {
      expect(pick(name), name).toBeDefined();
    }
  });

  it("does not take the reverse fly for the crossover", () => {
    expect(pick("Crucifixo invertido na polia")).not.toBe(pick("Crucifixo na polia"));
  });
});
