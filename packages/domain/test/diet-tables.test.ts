import { describe, expect, it } from "vitest";
import { parseEquivalenceTables, parseFoodAmount, swapAmount, type PositionedPage, type TextRun } from "../src";

// Positioned text in the shape of a designed protocol (two table pages); foods and amounts are invented.
const run = (text: string, x0: number, y: number, size = 21): TextRun => ({ text, x0, x1: x0 + text.length * size * 0.5, y, size });
/** One run per character, as many PDFs draw text. */
const chars = (text: string, x0: number, y: number, size = 21): TextRun[] =>
  [...text].map((c, i) => ({ text: c, x0: x0 + i * size * 0.5, x1: x0 + (i + 1) * size * 0.5, y, size }));
const page = (runs: TextRun[], lines: string[]): PositionedPage => ({ runs, lines });

const FRUITS = page(
  [
    run("EQUIVALÊNCIAS DE FRUTAS", 84, 1339, 26),
    run("Alterne entre as opções abaixo — valores parecidos de carboidratos.", 83, 1260),
    run("100g", 283, 1064.4, 26),
    run("200g", 99, 1064.3, 26),
    run("300g", 468, 1063.8, 26),
    run("Laranja ou", 79, 1039.6, 18),
    run("Banana", 276, 1037.4, 18),
    run("Melancia", 454, 1036.8, 18),
    run("Tangerina", 85, 1016.3, 18),
    run("1 média", 129, 679, 26),
    run("150g", 376, 679, 26),
    run("Maçã", 147, 652, 18),
    run("Uva", 387, 652, 18),
    run("Sempre que possível, prefira as frutas da estação para variar bastante.", 83, 578),
    run("CRN 0000 | Equipe", 290, 445, 16),
  ],
  ["EQUIVALÊNCIAS DE FRUTAS", "Alterne entre as opções abaixo"],
);

const NUTRIENTS = page(
  [
    run("EQUIVALÊNCIAS NUTRICIONAIS", 84, 1339, 26),
    run("CARBOIDRATOS", 143, 1263, 20),
    run("PROTEíNAS", 520, 1263, 20),
    ...chars("100g de arroz cozido", 111, 1212),
    run("30g de Whey protein", 471, 1212),
    run("120g de batata-doce", 111, 1161),
    run("100g de peito de frango", 471, 1161),
    run("(cru)", 463, 1131),
    run("(crua)", 109, 1131),
    run("2 fatias de pao de forma", 111, 1080),
    run("4 claras de ovo", 471, 1080),
    run("110g de", 111, 725),
    run("(max. 200g", 234, 724, 20),
    run("1 ovo = 25g de queijo =", 438, 721),
    run("por causa", 234, 694, 20),
    run("feijão", 109, 694),
    run("40g de ricota", 467, 692),
    run("dos gases)", 234, 665, 20),
    run("cozido", 109, 662),
    run("Use essas equivalências para variar sem sair do planejamento!", 83, 518),
  ],
  ["EQUIVALÊNCIAS NUTRICIONAIS", "CARBOIDRATOS PROTEíNAS"],
);

const OTHER = page([run("PERDA MÉDIA", 62, 1091), run("~30%", 108, 1026, 28), run("~28%", 283, 1026, 28)], ["PERDA MÉDIA", "~30% ~28%"]);

describe("food amounts", () => {
  it("reads grams, counted units and bare counts", () => {
    expect(parseFoodAmount("100g de arroz cozido")).toEqual({ amount: 100, unit: "g", food: "Arroz cozido" });
    expect(parseFoodAmount("2 fatias de pao de forma")).toEqual({ amount: 2, unit: "fatias", food: "Pao de forma" });
    expect(parseFoodAmount("1 ovo")).toEqual({ amount: 1, unit: "un", food: "Ovo" });
    expect(parseFoodAmount("Use essas")).toBeUndefined();
  });
});

describe("equivalence tables by position", () => {
  const groups = parseEquivalenceTables([OTHER, FRUITS, NUTRIENTS]);

  it("reads a grid of cards: each amount with the name under it, in reading order", () => {
    expect(groups[0]).toEqual({
      label: "Frutas",
      items: [
        { amount: 200, unit: "g", food: "Laranja ou Tangerina" },
        { amount: 100, unit: "g", food: "Banana" },
        { amount: 300, unit: "g", food: "Melancia" },
        { amount: 1, unit: "média", food: "Maçã" },
        { amount: 150, unit: "g", food: "Uva" },
      ],
    });
  });

  it("reads columns under headings, with continuation lines and side notes", () => {
    expect(groups[1]).toEqual({
      label: "Carboidratos",
      items: [
        { amount: 100, unit: "g", food: "Arroz cozido" },
        { amount: 120, unit: "g", food: "Batata-doce (crua)" },
        { amount: 2, unit: "fatias", food: "Pao de forma" },
        { amount: 110, unit: "g", food: "Feijão cozido", note: "max. 200g por causa dos gases" },
      ],
    });
    expect(groups[2]).toEqual({
      label: "Proteínas",
      items: [
        { amount: 30, unit: "g", food: "Whey protein" },
        { amount: 100, unit: "g", food: "Peito de frango (cru)" },
        { amount: 4, unit: "claras", food: "Ovo" },
      ],
    });
  });

  it("an equals chain is a group of its own, and pages without tables are skipped", () => {
    expect(groups[3]).toEqual({
      label: "Ovo",
      items: [
        { amount: 1, unit: "un", food: "Ovo" },
        { amount: 25, unit: "g", food: "Queijo" },
        { amount: 40, unit: "g", food: "Ricota" },
      ],
    });
    expect(groups).toHaveLength(4);
  });

  it("feeds the swap calculator", () => {
    const carbs = groups[1]!;
    expect(swapAmount(carbs, 0, 160, 1)).toBeCloseTo(192); // 160 g rice -> sweet potato
    expect(swapAmount(carbs, 0, 150, 2)).toBeCloseTo(3); // -> slices of bread
  });
});
