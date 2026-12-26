import { describe, expect, it } from "vitest";
import { parseDietPlan, parseEquivalenceTables, type ParsedDiet, type TextRun } from "../src";

// Positioned text in the shape of tables, weeks and cards that diet programs, Word and Google Docs print. Every
// food and amount here is invented.
const SIZE = 10;
const PITCH = 12;
const run = (text: string, x0: number, y: number): TextRun => ({ text, x0, x1: x0 + text.length * SIZE * 0.5, y, size: SIZE });
const page = (runs: TextRun[]) => ({ runs, lines: [...runs].sort((a, b) => b.y - a.y || a.x0 - b.x0).map((r) => r.text) });

type Cell = string | { text: string; rows: number } | null;
/** Draws a table: "|" breaks a line inside a cell, `rows` merges a cell over the rows under it (null there). */
function table(xs: readonly number[], rows: readonly (readonly Cell[])[], { top = 800, align = "middle" as "middle" | "top" } = {}): TextRun[] {
  const text = (c: Cell) => (typeof c === "string" ? c : (c?.text ?? "")).split("|");
  const heights = rows.map((r) => Math.max(...r.map((c) => (c !== null && typeof c === "object" ? 1 : text(c).length))) * PITCH + 12);
  const starts = heights.map((_, i) => top - heights.slice(0, i).reduce((a, b) => a + b, 0));
  return rows.flatMap((r, i) =>
    r.flatMap((c, col) => {
      if (!c) return [];
      const lines = text(c);
      const height = heights.slice(i, i + (typeof c === "object" ? c.rows : 1)).reduce((a, b) => a + b, 0);
      const pad = align === "top" ? 6 : (height - lines.length * PITCH) / 2;
      return lines.map((l, k) => run(l, xs[col]!, starts[i]! - pad - PITCH * k - 9)).filter((l) => l.text);
    }),
  );
}
const read = (...pages: TextRun[][]) => parseDietPlan(pages.map(page));
/** Meals as [name, time, fixed, groups, options], leaving out what is empty at the end. */
const brief = (d: ParsedDiet) =>
  d.meals.map((m) => {
    const all = [m.name, m.time, m.fixed, m.groups.map((g) => [g.label, ...g.choices]), m.options.map((o) => [o.title ?? o.label, ...o.items])];
    while (Array.isArray(all[all.length - 1]) && (all[all.length - 1] as unknown[]).length === 0) all.pop();
    return all;
  });

const MEALS: Cell[][] = [
  ["Refeição", "Horário", "Alimentos", "Quantidade", "Substituições"],
  [{ text: "Café da manhã", rows: 3 }, { text: "07:00", rows: 3 }, "Ovo mexido", "2 unidades", "60 g de queijo"],
  [null, null, "Pão integral", "2 fatias (50 g)", "1 tapioca média|40 g de aveia"],
  [null, null, "Mamão com sementes, bem|maduro", "100 g", ""],
  [{ text: "Almoço", rows: 2 }, { text: "12:30", rows: 2 }, "Arroz branco", "150 g", "Batata-doce ou macarrão"],
  [null, null, "Salada de folhas", "à vontade", "-"],
  [{ text: "Ceia", rows: 1 }, { text: "21:00", rows: 1 }, "Leite", "200 ml", ""],
];
const MEALS_READ = [
  ["Café da manhã", "07:00", ["100 g de mamão com sementes, bem maduro"], [["Ovo mexido", "2 unidades de ovo mexido", "60 g de queijo"], ["Pão integral", "2 fatias de pão integral (50 g)", "1 tapioca média", "40 g de aveia"]]],
  ["Almoço", "12:30", ["Salada de folhas, à vontade"], [["Arroz branco", "150 g de arroz branco", "Batata-doce", "macarrão"]]],
  ["Ceia", "21:00", ["200 ml de leite"]],
];
const XS = [30, 120, 180, 320, 430];

describe("diet tables", () => {
  it("shares the rows among meals written in a merged column, centred or at the top", () => {
    expect(brief(read(table(XS, MEALS)))).toEqual(MEALS_READ);
    expect(brief(read(table(XS, MEALS, { align: "top" })))).toEqual(MEALS_READ);
  });

  it("goes on with the same table on the next page, with or without its titles", () => {
    const rows = MEALS.slice(1, 4);
    const next = MEALS.slice(4);
    expect(brief(read(table(XS, [MEALS[0]!, ...rows]), table(XS, next)))).toEqual(MEALS_READ);
    expect(brief(read(table(XS, [MEALS[0]!, ...rows]), table(XS, [MEALS[0]!, ...next])))).toEqual(MEALS_READ);
  });

  it("reads a table under each meal heading, leaving out totals and nutrient columns", () => {
    const xs = [30, 200, 300, 360];
    const head = ["Alimento", "Medida caseira", "Qtd (g)", "Kcal"];
    const d = read([
      run("Desjejum - 07h30", 30, 820),
      ...table(xs, [head, ["Aveia", "3 colheres de sopa", "45 g", "170"], ["Total", "", "45 g", "170"]]),
      run("Lanche", 30, 700),
      ...table(xs, [head, ["Banana prata", "1 unidade", "80 g", "78"]], { top: 680 }),
    ]);
    expect(brief(d)).toEqual([
      ["Desjejum", "07:30", ["45 g de aveia (3 colheres de sopa)"]],
      ["Lanche", undefined, ["80 g de banana prata (1 unidade)"]],
    ]);
  });

  it("reads the meal written over the foods and options in columns", () => {
    expect(brief(read(table([30, 200, 320], [["ALMOÇO", "QUANTIDADE", "SUBSTITUIÇÃO"], ["Arroz", "100 g", "Batata 130 g"], ["Frango", "120 g", ""]])))).toEqual([
      ["Almoço", undefined, ["120 g de frango"], [["Arroz", "100 g de arroz", "Batata 130 g"]]],
    ]);
    expect(brief(read(table([30, 160, 340], [["Refeição", "Opção 1", "Opção 2"], ["Lanche", "1 maçã|1 iogurte", "1 pera"], ["Jantar", "Sopa", "Omelete"]])))).toEqual([
      ["Lanche", undefined, [], [], [["1", "1 maçã", "1 iogurte"], ["2", "1 pera"]]],
      ["Jantar", undefined, [], [], [["1", "Sopa"], ["2", "Omelete"]]],
    ]);
  });

  it("reads tables in English", () => {
    expect(brief(read(table(XS, [["Meal", "Time", "Food", "Amount", "Swaps"], ["Breakfast", "7:00", "Oats", "50 g", ""], ["Mid-morning snack", "10:00", "Apple", "1", "1 pear"]])))).toEqual([
      ["Breakfast", "07:00", ["50 g of oats"]],
      ["Mid-morning snack", "10:00", [], [["Apple", "1 apple", "1 pear"]]],
    ]);
  });
});

describe("diet menus per day", () => {
  const WEEK = [
    ["Café da manhã", undefined, [], [], [["Segunda, Quarta", "2 ovos", "1 pão"], ["Terça", "1 iogurte"]]],
    ["Almoço", undefined, [], [], [["Segunda", "Frango"], ["Terça", "Peixe"], ["Quarta", "Carne"]]],
  ];

  it("turns a week in columns or in rows into one option per day, equal days together", () => {
    const xs = [30, 140, 260, 380];
    expect(brief(read(table(xs, [["", "Segunda", "Terça", "Quarta"], ["Café da manhã", "2 ovos|1 pão", "1 iogurte", "2 ovos|1 pão"], ["Almoço", "Frango", "Peixe", "Carne"]])))).toEqual(WEEK);
    expect(brief(read(table(xs, [["Dia", "Café da manhã", "Almoço"], ["Segunda", "2 ovos|1 pão", "Frango"], ["Terça", "1 iogurte", "Peixe"], ["Quarta", "2 ovos|1 pão", "Carne"]])))).toEqual(WEEK);
  });

  it("keeps one copy of a meal that is the same on training and rest days", () => {
    const d = parseDietPlan([["DIA DE TREINO", "Café da manhã", "3 ovos", "Almoço", "200 g de arroz", "DIA DE DESCANSO", "Café da manhã", "3 ovos", "Almoço", "120 g de arroz"]]);
    expect(brief(d)).toEqual([
      ["Café da manhã", undefined, ["3 ovos"]],
      ["Almoço", undefined, [], [], [["Dia de treino", "200 g de arroz"], ["Dia de descanso", "120 g de arroz"]]],
    ]);
  });
});

describe("diet meals side by side", () => {
  it("reads a grid of cards one meal at a time, and stops at text across the page", () => {
    const d = read([
      run("Café da manhã - 07:00", 30, 800), run("Lanche - 10:00", 300, 800),
      run("2 ovos", 30, 780), run("1 maçã", 300, 780),
      run("1 pão", 30, 765),
      run("Almoço - 12:30", 30, 730), run("Jantar - 19:30", 300, 730),
      run("120 g de arroz", 30, 710), run("Omelete", 300, 710),
      run("Beba bastante água ao longo do dia e respeite os horários combinados na consulta", 30, 660),
    ]);
    expect(brief(d)).toEqual([
      ["Café da manhã", "07:00", ["2 ovos", "1 pão"]],
      ["Lanche", "10:00", ["1 maçã"]],
      ["Almoço", "12:30", ["120 g de arroz"]],
      ["Jantar", "19:30", ["Omelete"]],
    ]);
    expect(d.unread).toHaveLength(1);
  });

  it("follows text that flows into a second column", () => {
    const d = read([
      run("Almoço", 30, 800), run("120 g de arroz", 30, 785), run("1 bife", 30, 770), run("Jantar", 30, 750),
      run("Omelete", 300, 807), run("Salada", 300, 792),
    ]);
    expect(brief(d)).toEqual([
      ["Almoço", undefined, ["120 g de arroz", "1 bife"]],
      ["Jantar", undefined, ["Omelete", "Salada"]],
    ]);
  });
});

describe("diet lists", () => {
  it("joins a food to its amount across the page and wrapped lines", () => {
    const d = read([
      run("Lanche", 30, 800),
      run("Pão de forma integral", 30, 780), run("2 Fatia(s) (50g)", 400, 780),
      run("1 copo de vitamina de banana com aveia em flocos finos e leite desnatado sem açúcar, batida", 30, 765),
      run("na hora", 30, 753),
    ]);
    expect(brief(d)).toEqual([["Lanche", undefined, ["2 fatias de pão de forma integral (50g)", "1 copo de vitamina de banana com aveia em flocos finos e leite desnatado sem açúcar, batida na hora"]]]);
  });

  it("reads exchange lists after the meals as equivalences, not foods", () => {
    const runs = ["Jantar", "Omelete", "LISTA DE SUBSTITUIÇÕES", "Carboidratos", "Arroz branco - 100 g", "Batata inglesa - 130 g", "Frutas", "1 maçã", "2 kiwis"].map((t, i) => run(t, 30, 800 - 15 * i));
    expect(brief(read(runs))).toEqual([["Jantar", undefined, ["Omelete"]]]);
    expect(parseEquivalenceTables([page(runs)])).toEqual([
      { label: "Carboidratos", items: [{ amount: 100, unit: "g", food: "Arroz branco" }, { amount: 130, unit: "g", food: "Batata inglesa" }] },
      { label: "Frutas", items: [{ amount: 1, unit: "un", food: "Maçã" }, { amount: 2, unit: "un", food: "Kiwis" }] },
    ]);
  });
});

describe("diet wording", () => {
  const meals = (...lines: string[]) => brief(parseDietPlan([lines]));

  it("reads headings that start with the time, ranges, and names it does not know", () => {
    expect(meals("07:00 – Café da manhã", "2 ovos", "Pré-treino (1h antes do treino)", "1 banana", "Desjejum (06h30 às 07h)", "1 pão")).toEqual([
      ["Café da manhã", "07:00", ["2 ovos"]],
      ["Pré-treino", undefined, ["1 banana"]],
      ["Desjejum", "06:30", ["1 pão"]],
    ]);
    expect(meals("10:00 Intervalo da faculdade", "1 barra", "15:30 1 iogurte")).toEqual([
      ["Intervalo da faculdade", "10:00", ["1 barra"]],
      ["Refeição 2", "15:30", ["1 iogurte"]],
    ]);
    expect(meals("Almoço e jantar", "Arroz", "Ceia", "Horário: 22h", "1 chá")).toEqual([
      ["Almoço e jantar", undefined, ["Arroz"]],
      ["Ceia", "22:00", ["1 chá"]],
    ]);
  });

  it("an 'ou' on its own line joins the foods beside it, or whole meals", () => {
    expect(meals("Lanche", "1 maçã", "ou", "1 pera", "3 nozes", "Ceia", "1 chá", "2 torradas", "- ou -", "1 iogurte", "1 kiwi")).toEqual([
      ["Lanche", undefined, ["3 nozes"], [["Maçã", "1 maçã", "1 pera"]]],
      ["Ceia", undefined, [], [], [["A", "1 chá", "2 torradas"], ["B", "1 iogurte", "1 kiwi"]]],
    ]);
  });

  it("puts substitutes with the food they replace, and keeps the note when it cannot tell", () => {
    expect(meals("Almoço", "100 g de arroz branco", "120 g de frango", "Substituições do arroz: 130 g de batata, 80 g de macarrão", "Jantar", "1 pão", "2 ovos", "Substituições: 1 tapioca", "Ceia", "1 chá")).toEqual([
      ["Almoço", undefined, ["120 g de frango"], [["Arroz branco", "100 g de arroz branco", "130 g de batata", "80 g de macarrão"]]],
      ["Jantar", undefined, ["1 pão", "2 ovos", "Substituições: 1 tapioca"]],
      ["Ceia", undefined, ["1 chá"]],
    ]);
    expect(meals("Jantar", "Sopa", "Outras opções:", "Omelete", "Sanduíche")).toEqual([["Jantar", undefined, [], [], [["A", "Sopa"], ["B", "Omelete"], ["C", "Sanduíche"]]]]);
  });

  it("reads 'choose one' groups with a choice per line", () => {
    expect(meals("Almoço", "ESCOLHA UMA OPÇÃO DE CADA GRUPO:", "Carboidrato (escolha 1):", "• 100 g de arroz", "• 130 g de batata", "Grupo 2: 1 porção de proteína: frango ou peixe", "Salada à vontade")).toEqual([
      ["Almoço", undefined, ["Salada à vontade"], [["Carboidrato", "100 g de arroz", "130 g de batata"], ["Proteína", "frango", "peixe"]]],
    ]);
  });

  it("leaves nutrition totals and recipes out, and takes supplements written in a meal", () => {
    const d = parseDietPlan([["Lanche", "1 iogurte", "Total: 120 kcal | 8 g proteína | 10 g carboidrato", "Suplementação: 5 g de creatina", "1 banana", "Jantar", "Sopa", "Receitas", "Jantar 1", "Sopa: ferva a água"]]);
    expect(brief(d)).toEqual([["Lanche", undefined, ["1 iogurte", "1 banana"]], ["Jantar", undefined, ["Sopa"]]]);
    expect(d.supplements).toEqual([{ name: "Creatina", dose: "5 g", timing: "Lanche" }]);
  });
});

describe("diet targets", () => {
  const targets = (...lines: string[]) => parseDietPlan([[...lines, "Almoço", "Arroz"]]);

  it("does not take a dose per kilo, a percentage or the neighbour's grams for a target", () => {
    expect(targets("VET: 2.150 kcal", "Proteínas: 2,0 g/kg (160 g) | Carboidratos: 45% - 240 g | Gorduras 60g").targets).toEqual({ kcal: 2150, proteinG: 160, carbsG: 240, fatG: 60 });
    expect(targets("1313 kcal 93g proteína (28%) 60g gordura (41%) 81g carboidrato (25%) 20g fibra").targets).toEqual({ kcal: 1313, proteinG: 93, fatG: 60, carbsG: 81, fiberG: 20 });
    expect(targets("P: 160g | C: 250g | G: 60g").targets).toEqual({ proteinG: 160, carbsG: 250, fatG: 60 });
    expect(targets("Calories: 2,200 kcal", "Protein: 160 g · Carbs: 240 g · Fat: 65 g").targets).toEqual({ kcal: 2200, proteinG: 160, carbsG: 240, fatG: 65 });
  });

  it("reads totals written after the meals", () => {
    expect(parseDietPlan([["Almoço", "Arroz", "Total diário: 1.900 kcal", "Proteínas: 150 g"]]).targets).toEqual({ kcal: 1900, proteinG: 150 });
  });

  it("reads a water range by its lower end, never the dose per kilo or a glass in a meal", () => {
    expect(targets("Água: 35 ml por kg de peso (2,5 a 3 litros)").waterMl).toBe(2500);
    expect(targets("Água: 35 ml/kg").waterMl).toBeUndefined();
    expect(parseDietPlan([["Almoço", "1 copo de água (200 ml)"]]).waterMl).toBeUndefined();
  });
});

describe("diet reader limits", () => {
  it("stays fast on long and repetitive text", () => {
    const long = ["a ".repeat(3000), "1 ".repeat(3000), "ou ".repeat(2000), "(".repeat(3000), `Substituições ${"do arroz ".repeat(500)}`, `${"100 g de ".repeat(800)}`, "- ".repeat(3000), "segunda ".repeat(600)];
    const started = Date.now();
    parseDietPlan([["Almoço", ...long]]);
    const many = Array.from({ length: 1900 }, (_, i) => run(i % 2 ? "100 g" : "Arroz", i % 2 ? 300 : 120, 9000 - 14 * Math.floor(i / 2)));
    parseDietPlan([page([run("Refeição", 30, 9020), run("Alimento", 120, 9020), run("Quantidade", 300, 9020), run("Almoço", 30, 5000), ...many])]);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
