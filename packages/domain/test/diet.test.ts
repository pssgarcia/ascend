import { describe, expect, it } from "vitest";
import {
  addDays,
  cookedWeight,
  createDietProtocol,
  dayAdherence,
  dietDate,
  emptyDietDay,
  freeMealStatus,
  macroKcal,
  macroMismatch,
  mealChoice,
  mealOutcome,
  nextDietMeal,
  parseDietPlan,
  rawWeightFor,
  reviseDietProtocol,
  supplementDose,
  swapAmount,
  weekStartOf,
  type DietDay,
  type DietProtocol,
  type DietProtocolDraft,
  type NewDietProtocolInput,
} from "../src";
import { FakeClock, seqIds } from "./helpers";

const input = (): NewDietProtocolInput => ({
  name: "Plano",
  phase: "cut",
  targets: { kcal: 2100, carbsG: 210, proteinG: 180, fatG: 55, fiberG: 30 },
  waterMl: 3500,
  startsOn: "2026-10-01",
  source: "manual",
  meals: ["Café da manhã", "Almoço", "Lanche", "Jantar", "Ceia"].map((name) => ({ name, options: [{ label: "A", items: ["x"] }], groups: [], fixed: [] })),
  supplements: [
    { name: "Creatina", dose: "1 g a cada 10 kg", perKg: { amount: 1, perKg: 10, unit: "g" } },
    { name: "Vitamina D3", dose: "4.000 UI" },
  ],
  freeMeal: { perWeek: 1, replacesLastMeals: 2, lostIfOffPlan: true },
});

const make = (): DietProtocol => createDietProtocol(input(), { clock: new FakeClock(), ids: seqIds("d") });

const day = (p: DietProtocol, date: string, over: Partial<DietDay> = {}): DietDay => ({ ...emptyDietDay(date, p.id, 0), ...over });

describe("diet protocol", () => {
  it("gives every meal and supplement an id and validates the input", () => {
    const p = make();
    expect(new Set([...p.meals.map((m) => m.id), ...p.supplements.map((s) => s.id)]).size).toBe(7);
    expect(() => createDietProtocol({ ...input(), meals: [] }, { clock: new FakeClock(), ids: seqIds() })).toThrow(/at least one meal/);
    expect(() => createDietProtocol({ ...input(), startsOn: "01/10/2026" }, { clock: new FakeClock(), ids: seqIds() })).toThrow(/start date/);
    expect(() => createDietProtocol({ ...input(), cookingLoss: [{ method: "Forno", lossPct: 120 }] }, { clock: new FakeClock(), ids: seqIds() })).toThrow(/Cooking loss/);
  });
});

describe("dates", () => {
  it("works on local calendar days", () => {
    // 2026-10-14 01:30 UTC is still the 13th in Brazil (UTC-3).
    expect(dietDate(Date.UTC(2026, 9, 14, 1, 30), -180)).toBe("2026-10-13");
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(weekStartOf("2026-10-14", 1)).toBe("2026-10-12"); // Wednesday -> Monday
    expect(weekStartOf("2026-10-14", 0)).toBe("2026-10-11"); // -> Sunday
    expect(weekStartOf("2026-10-12", 1)).toBe("2026-10-12");
  });
});

describe("adherence", () => {
  it("counts meals eaten as planned, skipped, off plan and pending", () => {
    const p = make();
    const [a, b, c] = p.meals;
    const d = day(p, "2026-10-14", { meals: { [a!.id]: { status: "done", at: 1 }, [b!.id]: { status: "skipped", at: 1 }, [c!.id]: { status: "off", at: 1 } } });
    expect(dayAdherence(p, d)).toEqual({ onPlan: 1, skipped: 1, off: 1, pending: 2, total: 5, ratio: 0.2 });
    expect(nextDietMeal(p, d)?.name).toBe("Jantar");
    expect(dayAdherence(p, undefined).pending).toBe(5);
  });

  it("the free meal replaces the day's last meals and counts them as on plan", () => {
    const p = make();
    const d = day(p, "2026-10-14", { freeMeal: true });
    expect(mealOutcome(p, d, p.meals[3]!.id)).toBe("free");
    expect(mealOutcome(p, d, p.meals[4]!.id)).toBe("free");
    expect(mealOutcome(p, d, p.meals[2]!.id)).toBe("pending");
    expect(dayAdherence(p, d).onPlan).toBe(2);
  });
});

describe("free meal token", () => {
  it("one per week; used, it is gone until the next week", () => {
    const p = make();
    const monday = day(p, "2026-10-12", { freeMeal: true });
    expect(freeMealStatus(p, [monday], "2026-10-14", 1)).toMatchObject({ usedThisWeek: 1, available: false, usedToday: false });
    expect(freeMealStatus(p, [monday], "2026-10-19", 1)).toMatchObject({ usedThisWeek: 0, available: true });
    expect(freeMealStatus(p, [day(p, "2026-10-14", { freeMeal: true })], "2026-10-14", 1)?.usedToday).toBe(true);
  });

  it("is lost when a meal is eaten off plan that week", () => {
    const p = make();
    const off = day(p, "2026-10-13", { meals: { [p.meals[0]!.id]: { status: "off", at: 1 } } });
    expect(freeMealStatus(p, [off], "2026-10-14", 1)).toMatchObject({ lost: true, available: false });
    const skipped = day(p, "2026-10-13", { meals: { [p.meals[0]!.id]: { status: "skipped", at: 1 } } });
    expect(freeMealStatus(p, [skipped], "2026-10-14", 1)?.available).toBe(true);
  });

  it("is absent when the protocol has no free meal", () => {
    expect(freeMealStatus({ ...make(), freeMeal: undefined }, [], "2026-10-14", 1)).toBeUndefined();
  });
});

describe("numbers from the protocol", () => {
  it("doses per kg follow the bodyweight, rounded to half a unit", () => {
    const [creatine, vitD] = make().supplements;
    expect(supplementDose(creatine!, 79.6)).toEqual({ amount: 8, unit: "g" });
    expect(supplementDose(creatine!, 73)).toEqual({ amount: 7.5, unit: "g" });
    expect(supplementDose(creatine!, undefined)).toBeUndefined();
    expect(supplementDose(vitD!, 80)).toBeUndefined();
  });

  it("flags macros that do not add up to the stated kcal", () => {
    expect(macroKcal({ carbsG: 210, proteinG: 180, fatG: 55 })).toBe(2055);
    expect(macroMismatch({ kcal: 2100, carbsG: 210, proteinG: 180, fatG: 55 })).toEqual({ stated: 2100, fromMacros: 2055 });
    expect(macroMismatch({ kcal: 2060, carbsG: 210, proteinG: 180, fatG: 55 })).toBeUndefined();
    expect(macroMismatch({ kcal: 2100 })).toBeUndefined();
  });

  it("cooked and raw weights", () => {
    expect(cookedWeight(160, 30)).toBe(112);
    expect(rawWeightFor(112, 30)).toBe(160);
  });

  it("swaps by the equivalence table", () => {
    const g = { label: "Proteínas", items: [{ food: "Ovo", amount: 1, unit: "un" }, { food: "Mussarela", amount: 25, unit: "g" }, { food: "Cream cheese light", amount: 40, unit: "g" }] };
    expect(swapAmount(g, 0, 2, 1)).toBe(50);
    expect(swapAmount(g, 2, 20, 0)).toBe(0.5);
    expect(swapAmount(g, 0, 1, 9)).toBeUndefined();
  });
});

// Lines in the shape of a typical protocol PDF (invented content; the user's real file is never committed).
const PROTOCOL: string[][] = [
  ["PROTOCOLO ALIMENTAR", "Objetivo: cutting", "Meta diária: 2.100 kcal", "Carboidratos: 210 g", "Proteínas: 180 g", "Gorduras: 55 g", "Fibras: 30 g", "Ingestão mínima de água: 3,5 litros por dia"],
  [
    "REFEIÇÃO 1 - CAFÉ DA MANHÃ - 07:00",
    "OPÇÃO A: 2 OVOS MEXIDOS + 1 FATIA DE PÃO INTEGRAL (50G)",
    "1 BANANA (100G)",
    "OPÇÃO B",
    "• IOGURTE NATURAL (170G)",
    "• 30G DE AVEIA",
    "REFEIÇÃO 2 - 13h00",
    "CARBO (ESCOLHA 1): 160G DE ARROZ COZIDO OU 200G DE BATATA-DOCE",
    "OU 145G DE MACARRÃO",
    "PROTEÍNA (ESCOLHA 1): 150G DE FRANGO OU 150G DE PATINHO",
    "SALADA À VONTADE",
    "JANTAR",
    "4 OVOS",
    "LEGUMES À VONTADE",
  ],
  [
    "REFEIÇÃO LIVRE",
    "1 vez por semana, substituindo as duas últimas refeições do dia. Se furar a dieta durante a semana, perde a refeição livre.",
    "COCÇÃO",
    "Air fryer: perda de 30%",
    "Forno: 28%",
    "Panela de pressão: 25%",
    "Frigideira: 20%",
    "TABELA DE EQUIVALÊNCIA",
    "ARROZ 100G BATATA 125G MACARRÃO 90G",
    "SUPLEMENTAÇÃO",
    "Creatina monohidratada: 1g a cada 10kg de peso, qualquer horário",
    "Vitamina D3 4.000 UI junto com o almoço",
    "Tomar sempre com água",
  ],
];

describe("diet PDF import", () => {
  const parsed = parseDietPlan(PROTOCOL);

  it("reads the phase, targets and water", () => {
    expect(parsed.phase).toBe("cut");
    expect(parsed.targets).toEqual({ kcal: 2100, carbsG: 210, proteinG: 180, fatG: 55, fiberG: 30 });
    expect(parsed.waterMl).toBe(3500);
  });

  it("reads meals with options, choose-1 groups and fixed items", () => {
    expect(parsed.meals.map((m) => [m.name, m.time])).toEqual([
      ["Café da manhã", "07:00"],
      ["Refeição 2", "13:00"],
      ["Jantar", undefined],
    ]);
    const [breakfast, lunch, dinner] = parsed.meals;
    expect(breakfast!.options).toEqual([
      { label: "A", items: ["2 ovos mexidos", "1 fatia de pão integral (50g)", "1 banana (100g)"] },
      { label: "B", items: ["Iogurte natural (170g)", "30g de aveia"] },
    ]);
    expect(lunch!.groups).toEqual([
      { label: "Carbo", choices: ["160g de arroz cozido", "200g de batata-doce", "145g de macarrão"] },
      { label: "Proteína", choices: ["150g de frango", "150g de patinho"] },
    ]);
    expect(lunch!.fixed).toEqual(["Salada à vontade"]);
    expect(dinner!.fixed).toEqual(["4 ovos", "Legumes à vontade"]);
  });

  it("reads the free meal rule, cooking losses and supplements", () => {
    expect(parsed.freeMeal).toEqual({ perWeek: 1, replacesLastMeals: 2, lostIfOffPlan: true });
    expect(parsed.cookingLoss).toEqual([
      { method: "Air fryer", lossPct: 30 },
      { method: "Forno", lossPct: 28 },
      { method: "Panela de pressão", lossPct: 25 },
      { method: "Frigideira", lossPct: 20 },
    ]);
    expect(parsed.supplements).toEqual([
      { name: "Creatina monohidratada", dose: "1g a cada 10kg", perKg: { amount: 1, perKg: 10, unit: "g" }, timing: "Qualquer horário" },
      { name: "Vitamina D3", dose: "4.000 UI", timing: "Junto com o almoço" },
    ]);
    expect(parsed.unread).toEqual(["Tomar sempre com água"]);
    expect(parsed.equivalencesMentioned).toBe(true);
  });

  it("returns an empty result for text without a protocol", () => {
    const empty = parseDietPlan([["Relatório mensal", "Nada aqui"]]);
    expect(empty.meals).toEqual([]);
    expect(empty.targets).toEqual({});
  });
});

// A designed protocol: values apart from their labels, a footer on every page, wrapped "choose 1" groups,
// titled options split by "— O U —" and numbered supplements with their dose on the next lines.
// Same shape as a real file; every value and name here is invented.
const FOOT = "CRN XX-00000 | Equipe Exemplo";
const DESIGNED: string[][] = [
  ["ALUNO EXEMPLO", "CUTTING", "AGUA MíNIMA POR DIA", "3 Litros", "300g 160g", "60g", "30g", "Carboidratos", "Proteínas", "Gorduras", "Fibras", "2400", "kcal totais", FOOT],
  ["INSTRUÇÕES GERAIS", "REFEIÇÃO LIVRE", "• Voce terá direito de escolher 1 dia da semana para", "cortar as duas últimas refeições e fazer uma refeicão", "livre.", "• Se voce errar durante a semana, ja terá gastado a", "sua refeicão livre.", FOOT],
  ["PERDA MÉDIA POR MÉTODO DE PREPARO", "~30%", "~28%", "~25%", "~20%", "Airfryer", "Forno", "Pressão", "Panela", "comum", "Proteína (crua) 100g Airfryer Forno", FOOT],
  [
    "PLANO ALIMENTAR",
    "REFEIÇÃO 1",
    "OPÇÃO A",
    "2 FATIAS DE PÃO OU 50G DE TAPIOCA",
    "2 OVOS",
    "— O U —",
    "OPCAO B — Bolinho",
    "30G DE WHEY",
    "COBERTURA:",
    "10G DE MEL",
    "REFEIÇÃO 2",
    "CARBO (ESCOLHA 1): 200G DE MACARRAO OU 250G DE",
    "ARROZ BRANCO OU 500G DE",
    "BATATA INGLESA (CRUA)",
    "PROTEÍNA (ESCOLHA 1): 120G DE FRANGO (CRU) OU",
    "120G DE PATINHO (CRU)",
    "SALADA A VONTADE",
    FOOT,
  ],
  ["SUPLEMENTAÇÃO — PRIORIDADES", "Marcas recomendadas: X", "1 Creatina", "1g para cada 10kg de peso corporal", "Todos os dias, em qualquer horário. A constância importa.", "2 ZMA", "A noite, com o estômago mais vazio", "3 Vitamina C", "1g antes de dormir", "4 Vitamina D", "2000UI/dia", "Tomar junto de uma refeição com gordura (melhora a", "absorcao).", FOOT],
];

describe("diet PDF import, designed layout", () => {
  const parsed = parseDietPlan(DESIGNED);

  it("matches values to labels laid out apart, ignoring amounts elsewhere", () => {
    expect(parsed.targets).toEqual({ kcal: 2400, carbsG: 300, proteinG: 160, fatG: 60, fiberG: 30 });
    expect(parsed.waterMl).toBe(3000);
    expect(parsed.phase).toBe("cut");
    expect(parsed.freeMeal).toEqual({ perWeek: 1, replacesLastMeals: 2, lostIfOffPlan: true });
    expect(parsed.cookingLoss.map((c) => [c.method, c.lossPct])).toEqual([["Air fryer", 30], ["Forno", 28], ["Panela de pressão", 25], ["Frigideira", 20]]);
  });

  it("reads titled options, wrapped groups and drops the page footer", () => {
    const [m1, m2] = parsed.meals;
    expect(m1!.options).toEqual([
      { label: "A", items: ["2 fatias de pão ou 50g de tapioca", "2 ovos"] },
      { label: "B", title: "Bolinho", items: ["30g de whey", "Cobertura: 10g de mel"] },
    ]);
    expect(m2!.groups).toEqual([
      { label: "Carbo", choices: ["200g de macarrao", "250g de arroz branco", "500g de batata inglesa (crua)"] },
      { label: "Proteína", choices: ["120g de frango (cru)", "120g de patinho (cru)"] },
    ]);
    expect(m2!.fixed).toEqual(["Salada a vontade"]);
  });

  it("reads numbered supplements with dose and timing on the following lines", () => {
    expect(parsed.supplements).toEqual([
      { name: "Creatina", dose: "1g para cada 10kg", perKg: { amount: 1, perKg: 10, unit: "g" }, timing: "Todos os dias, em qualquer horário" },
      { name: "ZMA", dose: "", timing: "A noite, com o estômago mais vazio" },
      { name: "Vitamina C", dose: "1g", timing: "Antes de dormir" },
      { name: "Vitamina D", dose: "2000UI/dia", timing: "Tomar junto de uma refeição com gordura" },
    ]);
    expect(parsed.unread).toEqual(["Marcas recomendadas: X"]);
  });
});

describe("diet PDF import, other writing styles", () => {
  const parsed = parseDietPlan([
    [
      "PLANO ALIMENTAR",
      "Meta diária: 2.200 kcal • Proteínas: 160 g • Carboidratos: 250 g • Gorduras: 60 g",
      "1ª REFEIÇÃO — Café da manhã (07h00)",
      "• 3 ovos mexidos",
      "• 1 banana",
      "2ª Refeição - Lanche da manhã | 10h",
      "• 30 g de aveia",
      "Página 1",
    ],
    ["3ª Refeição – Almoço (13h)", "• 150 g de arroz", "Lanche 2 — 16h", "• 1 scoop de whey", "Página 2 de 2"],
  ]);

  it("reads ordinal meal headings, numbered snacks and targets under a title, without page numbers", () => {
    expect(parsed.targets).toEqual({ kcal: 2200, proteinG: 160, carbsG: 250, fatG: 60 });
    expect(parsed.meals.map((m) => [m.name, m.time, m.fixed])).toEqual([
      ["Café da manhã", "07:00", ["3 ovos mexidos", "1 banana"]],
      ["Lanche da manhã", "10:00", ["30 g de aveia"]],
      ["Almoço", "13:00", ["150 g de arroz"]],
      ["Lanche 2", "16:00", ["1 scoop de whey"]],
    ]);
  });
});

describe("diet PDF import, foods on the heading line and repeated labels", () => {
  it("starts the meal at a heading and keeps the text after it as its first items", () => {
    const d = parseDietPlan([["Café da manhã: 2 ovos", "Almoço: 150 g de arroz + 120 g de frango", "Lanche: 1 banana", "Jantar: 4 ovos", "Ceia: 1 iogurte"]]);
    expect(d.meals.map((m) => [m.name, m.fixed])).toEqual([
      ["Café da manhã", ["2 ovos"]],
      ["Almoço", ["150 g de arroz", "120 g de frango"]],
      ["Lanche", ["1 banana"]],
      ["Jantar", ["4 ovos"]],
      ["Ceia", ["1 iogurte"]],
    ]);
  });

  it("reads numbered headings that carry their foods, with or without a meal name", () => {
    const d = parseDietPlan([["Refeição 1: 2 ovos e 1 banana", "Refeição 2 - Almoço: arroz e frango", "Refeição 3: ovos e banana", "• 1 fatia de pão"]]);
    expect(d.meals.map((m) => [m.name, m.fixed])).toEqual([
      ["Refeição 1", ["2 ovos e 1 banana"]],
      ["Almoço", ["arroz e frango"]],
      ["ovos e banana", ["1 fatia de pão"]],
    ]);
  });

  it("takes a numbered title with no items after it as the food", () => {
    const d = parseDietPlan([["Refeição 1: ovos e banana"]]);
    expect(d.meals.map((m) => [m.name, m.fixed])).toEqual([["Refeição 1", ["ovos e banana"]]]);
  });

  it("does not take '1 hambúrguer' for a time, and keeps the time of a heading with foods", () => {
    const d = parseDietPlan([["Jantar: 1 hambúrguer caseiro", "Ceia (22h): 1 iogurte"]]);
    expect(d.meals.map((m) => [m.name, m.time, m.fixed])).toEqual([
      ["Jantar", undefined, ["1 hambúrguer caseiro"]],
      ["Ceia", "22:00", ["1 iogurte"]],
    ]);
  });

  it("keeps a supplement line that starts with a meal word in the supplement section", () => {
    const d = parseDietPlan([["Almoço", "• arroz", "Suplementação", "Pré-treino: 5 g de creatina junto com a refeição"]]);
    expect(d.meals.map((m) => m.name)).toEqual(["Almoço"]);
    expect(d.supplements.map((s) => s.dose)).toEqual(["5 g"]);
  });

  it("keeps the options of every meal when their labels repeat on most pages", () => {
    const page = (meal: string, a: string, b: string) => [meal, "OPÇÃO A", a, "OPÇÃO B", b];
    const d = parseDietPlan([page("CAFÉ DA MANHÃ", "2 ovos", "1 iogurte"), page("LANCHE", "1 banana", "1 maçã"), page("JANTAR", "frango", "peixe"), page("LANCHE", "1 pão", "1 queijo")]);
    expect(d.meals.map((m) => [m.name, m.fixed, m.options.map((o) => [o.label, o.items])])).toEqual([
      ["Café da manhã", [], [["A", ["2 ovos"]], ["B", ["1 iogurte"]]]],
      ["Lanche", [], [["A", ["1 banana"]], ["B", ["1 maçã"]]]],
      ["Jantar", [], [["A", ["frango"]], ["B", ["peixe"]]]],
      ["Lanche", [], [["A", ["1 pão"]], ["B", ["1 queijo"]]]],
    ]);
  });

  it("keeps 'choose 1' groups that repeat, and still drops a footer repeated on most pages", () => {
    const page = (meal: string, food: string) => [meal, "Proteína (escolha 1): frango ou peixe", food, "CREF 000000-G/XX"];
    const d = parseDietPlan([page("Almoço", "• arroz"), page("Jantar", "• batata"), page("Ceia", "• 1 iogurte")]);
    expect(d.meals.map((m) => [m.name, m.groups.map((g) => g.choices), m.fixed])).toEqual([
      ["Almoço", [["frango", "peixe"]], ["arroz"]],
      ["Jantar", [["frango", "peixe"]], ["batata"]],
      ["Ceia", [["frango", "peixe"]], ["1 iogurte"]],
    ]);
  });
});

describe("diet PDF import, repeated footers that start with a meal word", () => {
  it("drops them as noise instead of reading a meal", () => {
    const page = (meal: string, food: string) => [meal, food, "Almoço e jantar conforme orientação do nutricionista"];
    const d = parseDietPlan([page("Café da manhã", "2 ovos"), page("Lanche", "1 banana"), page("Ceia", "1 iogurte")]);
    expect(d.meals.map((m) => [m.name, m.fixed])).toEqual([
      ["Café da manhã", ["2 ovos"]],
      ["Lanche", ["1 banana"]],
      ["Ceia", ["1 iogurte"]],
    ]);
  });
});

describe("editing a saved protocol", () => {
  const draftOf = (p: DietProtocol): DietProtocolDraft => {
    const { id: _id, createdAt: _c, startsOn: _s, source: _src, ...rest } = structuredClone(p);
    return rest;
  };

  it("keeps the protocol's identity and the ids of meals and supplements; new ones get fresh ids", () => {
    const p = make();
    const d = draftOf(p);
    d.name = "  Plano revisto ";
    d.meals.splice(1, 1); // remove "Almoço"
    d.meals[0]!.name = "Café";
    d.meals[0]!.options.push({ label: "B", items: ["y"] });
    d.meals.push({ name: "Pós-treino", options: [], groups: [], fixed: ["z"] });
    d.supplements = [d.supplements[1]!, { name: "Ômega 3", dose: "2 cápsulas" }];
    delete d.freeMeal;
    const r = reviseDietProtocol(p, d, { ids: seqIds("new") });
    expect(r).toMatchObject({ id: p.id, createdAt: p.createdAt, startsOn: p.startsOn, source: p.source, name: "Plano revisto" });
    expect(r.freeMeal).toBeUndefined();
    expect(r.meals.map((m) => m.id)).toEqual([p.meals[0]!.id, p.meals[2]!.id, p.meals[3]!.id, p.meals[4]!.id, "new-1"]);
    expect(r.meals[0]).toMatchObject({ name: "Café", options: [{ label: "A" }, { label: "B", items: ["y"] }] });
    expect(r.supplements.map((s) => s.id)).toEqual([p.supplements[1]!.id, "new-2"]);
    expect(p.meals).toHaveLength(5); // the stored protocol is not mutated
  });

  it("does not trust unknown or repeated ids and still validates", () => {
    const p = make();
    const d = draftOf(p);
    d.meals[1]!.id = "foreign";
    d.meals[2]!.id = d.meals[0]!.id;
    const r = reviseDietProtocol(p, d, { ids: seqIds("new") });
    expect(r.meals.map((m) => m.id).slice(0, 3)).toEqual([p.meals[0]!.id, "new-1", "new-2"]);
    expect(() => reviseDietProtocol(p, { ...d, meals: [] }, { ids: seqIds() })).toThrow(/at least one meal/);
    expect(reviseDietProtocol({ ...p, archived: true }, d, { ids: seqIds() }).archived).toBe(true);
  });

  it("reads old logs against an edited meal without going out of range", () => {
    const meal = { id: "m", name: "Almoço", options: [{ label: "A", items: ["x"] }], groups: [], fixed: [] };
    expect(mealChoice(meal, { option: 3 })).toEqual({ option: 0 });
    expect(mealChoice(meal, { option: 0 })).toEqual({ option: 0 });
    expect(mealChoice(meal, undefined)).toEqual({ option: 0 });
    const grouped = { ...meal, options: [], groups: [{ label: "Carbo", choices: ["arroz"] }, { label: "Proteína", choices: ["frango", "ovos"] }] };
    expect(mealChoice(grouped, { picks: [2, 1] })).toEqual({ picks: [0, 1] });
    expect(mealChoice(grouped, { option: 1 })).toEqual({ picks: [0, 0] });
    expect(mealChoice({ ...meal, options: [] }, { option: 1 })).toEqual({});
  });
});
