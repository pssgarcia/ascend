import type { CookingLoss, DietMeal, DietPhase, DietSupplement, FreeMealRule, MacroTargets } from "./diet";
import {
  BULLET,
  capitalize,
  clean,
  DAY_TOTAL,
  fold,
  GROUP_INTRO,
  groupHeader,
  isAdvice,
  isMenuHeading,
  isNutritionLine,
  mealHeader,
  optionHeader,
  OR_SEPARATOR,
  OR_START,
  SECTION_END,
  substitutesHeader,
  SUPPLEMENT_HEADER,
  TIME_ONLY,
  timedLine,
  timeOf,
  type MealHeader,
} from "./dietGrammar";
import { readDietPages, type DietPage } from "./dietLayout";
import { isPageNumber, sentenceCase } from "./planImport";

// Import of a nutritionist's diet protocol (the PDF the user receives): targets, meals with options or
// "choose 1" groups, supplements, the free-meal rule and cooking losses. Pure: works on the text the app extracts
// from the file. Tables, weeks in columns and side-by-side meals are first written out as lines (dietLayout.ts);
// what each line means is in dietGrammar.ts. Designed PDFs often lay numbers out apart from their labels (a row of
// values, then a row of names), so both "Carboidratos: 210 g" and that split layout are read. Equivalence tables
// are read apart (dietTables.ts). Nothing is saved here.

export interface ParsedDiet {
  phase?: DietPhase;
  targets: MacroTargets;
  waterMl?: number;
  meals: Array<Omit<DietMeal, "id">>;
  supplements: Array<Omit<DietSupplement, "id">>;
  freeMeal?: FreeMealRule;
  cookingLoss: CookingLoss[];
  /** The file mentions food equivalence/substitution tables, which this reader does not extract. */
  equivalencesMentioned: boolean;
  /** Lines in the supplement section that could not be read as a supplement. */
  unread: string[];
}

/** "1.900" / "1900" -> 1900; "2,5" -> 2.5. */
function num(s: string): number {
  const t = s.replace(/\s/g, "");
  if (/^\d{1,2}\.\d{3}$/.test(t)) return Number(t.replace(".", ""));
  return Number(t.replace(",", "."));
}

/** A line that only continues the previous one ("... OU 350G DE" + "ARROZ BRANCO"). */
const DANGLING = /\s(de|do|da|ou|e|com|a|em|para)$/i;

const PHASES: Array<[RegExp, DietPhase]> = [
  [/\b(cutting|deficit|defini[cç][aã]o|emagrecimento|perda de (?:peso|gordura))\b/, "cut"],
  [/\b(bulking|superavit|ganho de massa|hipertrofia)\b/, "bulk"],
  [/\b(manuten[cç][aã]o|normocal[oó]rica)\b/, "maintenance"],
];

/** Cooking methods as written in protocols (folded text). */
const METHODS: Array<[string, RegExp]> = [
  ["Air fryer", /air\s*-?fryer/],
  ["Forno", /\bforno\b/],
  ["Panela de pressão", /\bpressao\b/],
  ["Frigideira", /\bfrigideira\b|\bpanela(?! de pressao)\b/],
  ["Grelha", /\bgrelha(?:do)?\b/],
];

/** "• 2 OVOS", "- arroz" -> "2 ovos", "Arroz". */
const item = (s: string) => sentenceCase(s.replace(BULLET, "").replace(/\s*\.{3,}\s*/g, " — ").replace(/[\s;,.—]+$/, ""));

const splitChoices = (s: string) =>
  s
    .split(/\s+ou\s+|\s*;\s*|\s+\/\s+/i)
    .map(item)
    .filter(Boolean);

/**
 * Lines repeated at the top or bottom of most pages (a footer with the professional's registration) are not
 * content. Labels that every meal has ("OPÇÃO A", "LANCHE", "Proteína (escolha 1)") repeat on most pages too and
 * are kept: they say how the meals are laid out.
 */
function repeatedLines(pages: readonly (readonly string[])[]): (line: string) => boolean {
  if (pages.length < 3) return () => false;
  const count = new Map<string, number>();
  for (const p of pages) {
    const edges = new Set([...p.slice(0, 3), ...p.slice(-3)].map(clean));
    for (const l of edges) if (l) count.set(l, (count.get(l) ?? 0) + 1);
  }
  const min = Math.max(3, Math.ceil(pages.length / 2));
  // Column titles repeat too, and a table without them cannot be read.
  const structure = (l: string) => !!optionHeader(l) || !!groupHeader(l) || mealHeader(l)?.rest === "" || TABLE_TITLE.test(l);
  return (l) => (count.get(l) ?? 0) >= min && !structure(l);
}
const TABLE_TITLE = /^(?:refei[cç](?:[aã]o|[oõ]es)|hor[aá]rio|alimentos?|quantidades?|qtde?\.?|medidas?(?: caseiras?)?|substitui[cç](?:[aã]o|[oõ]es)|meal|time|foods?|amount|quantity|substitutions?)(?: |$)/i;

const MACROS: Array<[keyof MacroTargets, string]> = [
  ["carbsG", "carboidratos?|carbos?|cho|carbohydrates?|carbs?"],
  ["proteinG", "proteinas?|ptn|proteins?"],
  ["fatG", "gorduras?(?: totais)?|lipidios?|lip|fats?"],
  ["fiberG", "fibras?|fib(?:er|re)"],
];
/** "P: 160g | C: 250g | G: 60g", only read when the three letters are there. */
const MACRO_LETTERS: Array<[keyof MacroTargets, string]> = [
  ["carbsG", "c"],
  ["proteinG", "p"],
  ["fatG", "[gf]"],
];

const KCAL = "(\\d{1,2}[.,\\s]\\d{3}(?!\\d)|\\d{3,4}(?!\\d))(?:,\\d+)?";
/** An amount in grams that is not a dose per kilo ("2 g/kg"). */
const GRAMS = "(\\d{1,3}(?:[.,]\\d+)?)[ \\t]*(?:g|gr|gramas?|grams?)(?![a-z])(?![ \\t]*(?:/|por|per)[ \\t]*kg)";
/** What may stand between a name and its grams: "(30%)", "45% —", "2,0 g/kg =". */
const BETWEEN = "[ \\t]*(?:[:\\-–—=|(]|\\d{1,3}(?:[.,]\\d+)?[ \\t]*%\\)?|\\d(?:[.,]\\d+)?[ \\t]*g(?:r)?[ \\t]*(?:/|por|per)[ \\t]*kg|de|do|vet|[ \\t])*[ \\t]*";

function parseTargets(lines: string[]): MacroTargets {
  const text = fold(lines.join("\n"));
  const t: MacroTargets = {};
  const names = "kcal|calorias|calories|energia|vet|valor (?:energetico|calorico)(?: total)?|gasto";
  const kcal = new RegExp(`${KCAL}\\s*(?:kcal|calorias|calories)`).exec(text) ?? new RegExp(`(?:${names})[^0-9\\n]{0,20}${KCAL}(?!\\s*g)`).exec(text);
  if (kcal) t.kcal = Number(kcal[1]!.replace(/\D/g, ""));
  const split = splitLayoutMacros(lines);
  if (split.carbsG !== undefined && split.proteinG !== undefined) return { ...t, ...split };
  // "Carboidratos: 210 g" or "210 g de carboidratos": each line goes by what it starts with.
  const every = MACROS.map(([, names]) => names).join("|");
  const nameAt = new RegExp(`(?:^|[^a-z])(?:${every})(?![a-z])`);
  const gramsAt = new RegExp(GRAMS);
  const written = text.split("\n").map((line) => ({ line, nameFirst: line.search(nameAt) <= line.search(gramsAt) }));
  const read = (names: string) => {
    const before = new RegExp(`(?:^|[^a-z])(?:${names})${BETWEEN}${GRAMS}`);
    const after = new RegExp(`${GRAMS}[ \\t]*(?:de[ \\t]*)?(?:${names})(?![a-z])`);
    for (const { line, nameFirst } of written) {
      const m = (nameFirst ? before : after).exec(line);
      if (m) return num(m[1]!);
    }
    return undefined;
  };
  for (const [key, names] of MACROS) {
    const v = read(names);
    if (v !== undefined) t[key] = v;
  }
  if (t.carbsG === undefined && t.proteinG === undefined && t.fatG === undefined) {
    const letters = MACRO_LETTERS.map(([key, l]) => [key, new RegExp(`(?:^|[^a-z])${l}[ \\t]*[:=][ \\t]*${GRAMS}`, "m").exec(text)] as const);
    if (letters.every(([, m]) => m)) for (const [key, m] of letters) t[key] = num(m![1]!);
  }
  return t;
}

/**
 * Values and labels on separate lines: "412g 175g", "63g", "34g", then "Carboidratos", "Proteínas"... The values
 * just before the first label are matched to the labels in order.
 */
function splitLayoutMacros(lines: string[]): MacroTargets {
  const folded = lines.map(fold);
  const labelAt = (i: number) => MACROS.find(([, names]) => new RegExp(`^(?:${names})$`).test(folded[i]!))?.[0];
  const first = folded.findIndex((_, i) => labelAt(i) !== undefined);
  if (first < 0) return {};
  const labels: Array<keyof MacroTargets> = [];
  for (let i = first; i < lines.length && labelAt(i); i++) labels.push(labelAt(i)!);
  const values: number[] = [];
  for (let i = first - 1; i >= 0 && /^(\d{1,3}(?:[.,]\d)?\s*g\s*)+$/.test(folded[i]!); i--) {
    values.unshift(...[...folded[i]!.matchAll(/(\d{1,3}(?:[.,]\d)?)\s*g/g)].map((m) => num(m[1]!)));
  }
  const out: MacroTargets = {};
  if (values.length !== labels.length) return out;
  labels.forEach((k, i) => (out[k] = values[i]));
  return out;
}

/** The daily water target; a glass of water in a meal and "35 ml por kg" are not one. A range keeps its lower end. */
function parseWater(text: string): number | undefined {
  for (const m of text.matchAll(/(?:agua|hidratacao|ingestao hidrica|water)[^0-9]{0,40}?(?:\d+(?:[.,]\d+)?\s*ml\s*(?:\/|por|per|x)\s*kg[^0-9]{0,30}?)?(\d+(?:[.,]\d+)?)(?:\s*(?:a|-|–|to)\s*\d+(?:[.,]\d+)?)?\s*(ml|l|litros?|liters?|litres?)(?![a-z])(?!\s*(?:\/|por|per|x|de peso)\s*kg)/g)) {
    const v = num(m[1]!);
    const ml = m[2] === "ml" ? v : v * 1000;
    if (ml >= 1000 && ml <= 10_000) return Math.round(ml);
  }
  return undefined;
}

function parseFreeMeal(text: string): FreeMealRule | undefined {
  const at = text.search(/refeicao livre|refeicoes livres|free meal|cheat meal/);
  if (at < 0) return undefined;
  const near = text.slice(Math.max(0, at - 200), at + 600);
  const per = /(\d|uma|um|duas|dois)\s*(?:vez(?:es)?|x|dias?)?\s*(?:por|na|da|a cada|\/)\s*semana/.exec(near);
  const perWeek = !per ? 1 : per[1] === "uma" || per[1] === "um" ? 1 : per[1] === "duas" || per[1] === "dois" ? 2 : Number(per[1]);
  const last = /(duas|tres|2|3)\s*ultimas/.exec(near);
  const replacesLastMeals = !last ? 1 : last[1] === "duas" || last[1] === "2" ? 2 : 3;
  const lostIfOffPlan = /(perde|perdera|perder|perdida|furar|furou|sair da dieta|nao seguir|errar|gastad)/.test(near);
  return { perWeek, replacesLastMeals, lostIfOffPlan };
}

function parseCooking(lines: string[]): CookingLoss[] {
  const folded = lines.map(fold);
  const out: CookingLoss[] = [];
  const add = (method: string, lossPct: number) => {
    if (!out.some((c) => c.method === method) && lossPct > 0 && lossPct < 100) out.push({ method, lossPct });
  };
  // "Air fryer: 30%" on one line.
  for (const l of folded) {
    for (const [method, re] of METHODS) {
      const m = new RegExp(`(?:${re.source})[^%]{0,40}?(\\d{1,2}(?:[.,]\\d)?)\\s*%`).exec(l);
      if (m) add(method, num(m[1]!));
    }
  }
  // A run of "~30%" lines followed by the method names in the same order.
  const PCT = /^~?\s*(\d{1,2}(?:[.,]\d)?)\s*%$/;
  for (let i = 0; i < folded.length; i++) {
    if (!PCT.test(folded[i]!)) continue;
    const pcts: number[] = [];
    let j = i;
    for (; j < folded.length && PCT.test(folded[j]!); j++) pcts.push(num(PCT.exec(folded[j]!)![1]!));
    const methods: string[] = [];
    for (; j < folded.length && methods.length < pcts.length && j < i + pcts.length * 3 + 2; j++) {
      const hit = METHODS.find(([, re]) => re.test(folded[j]!));
      if (hit) methods.push(hit[0]);
    }
    if (methods.length === pcts.length) methods.forEach((m, k) => add(m, pcts[k]!));
    i = j;
  }
  return out;
}

const PER_KG = /(\d+(?:[.,]\d+)?)\s*(g|mg|mcg|ml)\s*(?:a cada|para cada|por|\/)\s*(\d+)?\s*kg/i;
const TIMING = /(ao acordar|em jejum|antes de dormir|antes do treino|depois do treino|ap[oó]s o treino|pr[eé][\s-]?treino|p[oó]s[\s-]?treino|(?:junto )?(?:com|no|ao|na|das?) (?:o |a |as |os )?(?:caf[eé] da manh[aã]|almo[cç]o|jantar|ceia|lanche|principais refei[cç][oõ]es|refei[cç][oõ]es)|pela manh[aã]|[aà] noite|qualquer hor[aá]rio)/i;
const DOSE = /(\d+(?:[.,]\d+)?(?:\.\d{3})?\s*(?:g|mg|mcg|ui|ml|c[aá]psulas?|comprimidos?|gotas?|scoops?|doses?|medidas?|unidades?|capsules?|tablets?|drops?|iu)(?![A-Za-zÀ-ÿ]))/i;
/** "1 Creatina": a numbered supplement name with its dose on the following lines. */
const NUMBERED_NAME = /^\d{1,2}[.)]?\s+([A-Za-zÀ-ÿ][^:]{1,40})$/;

function doseOf(line: string): Pick<DietSupplement, "dose" | "perKg"> | undefined {
  const raw = clean(line.replace(BULLET, ""));
  const perKg = PER_KG.exec(raw);
  if (perKg) return { dose: clean(perKg[0]), perKg: { amount: num(perKg[1]!), perKg: perKg[3] ? Number(perKg[3]) : 1, unit: perKg[2]!.toLowerCase() } };
  const dose = DOSE.exec(raw);
  if (!dose) return undefined;
  // "4000UI/dia" or "Mínimo 1000mg de EPA/dia" read better whole; "1g antes de dormir" keeps only the dose.
  return { dose: !TIMING.test(raw) && raw.length <= 32 ? raw : clean(dose[1]!) };
}

/** Words that make a line about when to take a supplement. */
const WHEN = /(hor[aá]rio|noite|manh[aã]|dormir|acordar|jejum|refei[cç]|treino|almo[cç]o|jantar|caf[eé] da)/i;

/**
 * When to take it. A dose line keeps only the timing words ("1g antes de dormir" -> "Antes de dormir"); a line
 * of its own keeps its first sentence, without a word or bracket cut off by the line wrap.
 */
const timingOf = (line: string, hasDose: boolean) => {
  if (hasDose) {
    const m = TIMING.exec(line);
    return m ? capitalize(m[1]!.toLowerCase()) : undefined;
  }
  if (!WHEN.test(line)) return undefined;
  const sentence = line.split(/\.\s+/).find((s) => WHEN.test(s)) ?? line;
  return capitalize(
    clean(
      sentence
        .replace(/\.$/, "")
        .replace(/\s*\([^)]*$/, "")
        .replace(/\s+(para|de|do|da|com|e|a|o|em)$/i, ""),
    ),
  );
};

/** "ZMA" stays as written; "VITAMINA C" -> "Vitamina C". */
const supplementName = (s: string) => (/^[A-Z0-9]{2,4}$/.test(s.trim()) ? s.trim() : sentenceCase(s));

/** "Vitamina D3 4.000 UI junto com o almoço" / "Creatina: 1 g a cada 10 kg" on one line. */
function inlineSupplement(line: string): Omit<DietSupplement, "id"> | undefined {
  const raw = clean(line.replace(BULLET, ""));
  const d = doseOf(raw);
  if (!d) return undefined;
  const perKg = PER_KG.exec(raw);
  const dose = DOSE.exec(raw);
  const cut = Math.min(...[perKg?.index, dose?.index, raw.search(/[:\-–—(]/)].filter((i): i is number => i !== undefined && i > 0));
  const name = sentenceCase(raw.slice(0, Number.isFinite(cut) ? cut : raw.length).replace(/[\s:\-–—(]+$/, ""));
  if (!name || /^\d/.test(name)) {
    // "5 g de creatina após o treino"
    const after = /^\s*(?:de|do|da|of)\s+(.+)$/i.exec(dose?.index === 0 ? raw.slice(dose[0].length) : "");
    const timing = after ? TIMING.exec(after[1]!) : null;
    const food = after ? clean(after[1]!.slice(0, timing?.index)).replace(/[\s,;.:(–—-]+$/, "") : "";
    if (!food) return undefined;
    return { name: sentenceCase(capitalize(food)), dose: clean(dose![1]!), ...(timing ? { timing: capitalize(timing[1]!.toLowerCase()) } : {}) };
  }
  const s: Omit<DietSupplement, "id"> = { name, dose: perKg ? clean(perKg[0]) : clean(dose![1]!) };
  if (d.perKg) s.perKg = d.perKg;
  const timing = TIMING.exec(raw)?.[1];
  if (timing) s.timing = capitalize(timing.toLowerCase());
  return s;
}

/** One food, or foods that replace each other in the plan ("arroz" or "batata"). */
type Entry = string[];

interface Draft {
  name: string;
  time?: string;
  menu?: number;
  options: Array<{ label: string; title?: string; items: Entry[] }>;
  groups: DietMeal["groups"];
  fixed: Entry[];
  /** Positions of the fixed items that come right after an "ou" alone on its line. */
  breaks: number[];
  title?: MealHeader["title"];
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const letter = (i: number) => LETTERS[i] ?? String(i + 1);
const inline = (e: Entry) => e.map((x, i) => (i === 0 || !/^[A-ZÀ-Ý][a-zà-ÿ]/.test(x) ? x : x.charAt(0).toLocaleLowerCase("pt-BR") + x.slice(1))).join(" ou ");

/** "160 g de arroz branco (cozido)" -> "Arroz branco": names the group its substitutes make. */
function foodName(s: string): string {
  const bare = clean(
    s
      .replace(/\([^)]*\)/g, " ")
      .replace(/^(?:\d+(?:[.,/]\d+)?|[½¼¾]|uma?)\s*(?:(?:g|gr|gramas?|kg|ml|l)(?![A-Za-zÀ-ÿ])|[a-zà-ÿ]+(?=\s+(?:de|do|da)\s))?\s*(?:(?:de|do|da)\s+)?(?:(?:sopa|ch[aá]|sobremesa|servir)\s+(?:cheias?\s+|rasas?\s+)?(?:de|do|da)\s+)?/i, "")
      .replace(/\s*[—–:,-]?\s*\d.*$/, ""),
  );
  return capitalize((bare || s).slice(0, 40).trim());
}

/** Turns what was collected for a meal into its options, groups and fixed items. */
function finishMeal(d: Draft): Omit<DietMeal, "id"> {
  const meal: Omit<DietMeal, "id"> = { name: d.name, options: [], groups: [...d.groups.filter((g) => g.choices.length > 0)], fixed: [] };
  if (d.time) meal.time = d.time;
  let fixed = d.fixed;
  const breaks = d.breaks.filter((b) => b > 0 && b < fixed.length);
  if (breaks.length > 0) {
    const edges = [0, ...breaks, fixed.length];
    const blocks = edges.slice(1).map((e, i) => fixed.slice(edges[i]!, e));
    const whole = blocks.every((b) => b.length === 1) || blocks.every((b) => b.length > 1);
    if (whole && d.options.length === 0) {
      // "3 ovos / 1 pão — ou — 1 iogurte / 30 g de aveia": complete ways to eat the meal
      meal.options = blocks.map((b, i) => ({ label: letter(i), items: b.map(inline) }));
      fixed = [];
    } else {
      // the "ou" joins only the items next to it
      fixed = blocks.slice(1).reduce<Entry[]>((list, b) => [...list.slice(0, -1), [...list[list.length - 1]!, ...b[0]!], ...b.slice(1)], blocks[0]!);
    }
  }
  for (const o of d.options) {
    const items = o.items.map(inline);
    if (items.length > 0) meal.options.push({ label: o.label, ...(o.title ? { title: o.title } : {}), items });
  }
  for (const e of fixed) {
    // With options the app keeps one pick per meal, so alternatives of one food stay in its text.
    if (e.length === 1 || meal.options.length > 0) meal.fixed.push(inline(e));
    else meal.groups.push({ label: foodName(e[0]!), choices: e });
  }
  return meal;
}

const flat = (m: Omit<DietMeal, "id">): string[] => [...m.fixed, ...m.groups.map((g) => g.choices.join(" ou "))];

/**
 * Plans with a menu per day ("Segunda", "Dia de treino") repeat the meals. The app has one list of meals, so the
 * same meal of each menu becomes an option named after the days; equal ones are written once.
 */
function mergeMenus(meals: ReadonlyArray<Omit<DietMeal, "id">>, drafts: readonly Draft[], menus: readonly string[]): Array<Omit<DietMeal, "id">> {
  if (new Set(drafts.map((d) => d.menu).filter((m) => m !== undefined)).size < 2) return [...meals];
  const order: string[] = [];
  const byName = new Map<string, Array<{ meal: Omit<DietMeal, "id">; menu?: number }>>();
  const seen = new Map<string, number>();
  meals.forEach((meal, i) => {
    const menu = drafts[i]!.menu;
    const base = fold(meal.name);
    const n = (seen.get(`${menu}|${base}`) ?? 0) + 1; // the second "Lanche" of a day
    seen.set(`${menu}|${base}`, n);
    const key = `${base}|${n}`;
    if (!byName.has(key)) {
      byName.set(key, []);
      order.push(key);
    }
    byName.get(key)!.push({ meal, ...(menu !== undefined ? { menu } : {}) });
  });
  return order.map((key) => {
    const list = byName.get(key)!;
    const first = list[0]!.meal;
    if (list.length === 1 && list[0]!.menu === undefined) return first;
    const variants: Array<{ days: string[]; title?: string; items: string[]; id: string }> = [];
    for (const { meal, menu } of list) {
      const ways = meal.options.length > 0 ? meal.options.map((o) => ({ title: o.title ?? (meal.options.length > 1 ? `Opção ${o.label}` : undefined), items: [...o.items, ...flat(meal)] })) : [{ title: undefined, items: flat(meal) }];
      for (const w of ways) {
        const id = `${w.title ?? ""}|${w.items.map(fold).join("|")}`;
        const same = variants.find((v) => v.id === id);
        const day = menu === undefined ? undefined : menus[menu];
        if (same) same.days.push(...(day ? [day] : []));
        else variants.push({ days: day ? [day] : [], ...(w.title ? { title: w.title } : {}), items: w.items, id });
      }
    }
    // Every menu that has this meal has it the same way.
    if (variants.length === 1 && list.length === new Set(drafts.map((d) => d.menu)).size) return first;
    return {
      name: first.name,
      ...(first.time ? { time: first.time } : {}),
      options: variants.map((v, i) => ({ label: letter(i), title: [v.days.join(", "), v.title].filter(Boolean).join(" · "), items: v.items })),
      groups: [],
      fixed: [],
    };
  });
}

/** A supplement written in a meal and again in the supplement section is one, with the timing of either. */
function withoutRepeats(list: ParsedDiet["supplements"]): ParsedDiet["supplements"] {
  const out: ParsedDiet["supplements"] = [];
  for (const s of list) {
    const same = out.find((o) => fold(o.name) === fold(s.name) && fold(o.dose) === fold(s.dose));
    if (!same) out.push(s);
    else if (!same.timing && s.timing) same.timing = s.timing;
  }
  return out;
}

/** The food of the meal a list of substitutes is for ("Substituições do arroz: ..."). */
function entryFor(target: string, lists: readonly Entry[][]): Entry | undefined {
  const words = fold(target).match(/[a-z]{4,}/g) ?? fold(target).match(/[a-z]{3,}/g) ?? [];
  let best: { entry: Entry; hits: number } | undefined;
  for (const entry of lists.flat()) {
    const hits = words.filter((w) => fold(entry[0]!).includes(w.replace(/s$/, ""))).length;
    if (hits > (best?.hits ?? 0)) best = { entry, hits };
  }
  return best && best.hits * 2 >= words.length ? best.entry : undefined;
}

export function parseDietPlan(input: readonly (readonly string[] | DietPage)[]): ParsedDiet {
  const plain = input.map((p) => ("lines" in p ? p.lines : p));
  const repeated = repeatedLines(plain);
  const lines = readDietPages(input, (l) => repeated(l) || isPageNumber(l))
    .map(clean)
    .filter((l) => l && !isPageNumber(l));
  const text = fold(lines.join("\n"));
  const drafts: Draft[] = [];
  const menus: string[] = [];
  const supplements: Array<Omit<DietSupplement, "id">> = [];
  const unread: string[] = [];
  let mode = "none" as "none" | "meal" | "supplements";
  let meal: Draft | undefined;
  /** Where the next item goes: the meal, its open option, an open "choose 1" list or the substitutes of a food. */
  let target: "fixed" | "option" | "group" | "choices" | "substitutes" | "other" = "fixed";
  let base: "fixed" | "option" = "fixed";
  /** Text of the open "choose 1" group, split into choices when the group closes (it can wrap lines). */
  let groupText = "";
  let group: { label: string; choices: string[] } | undefined;
  let bulleted = false;
  let replaced: Entry | undefined;
  /** "COBERTURA:" labels the next item. */
  let prefix = "";
  let menu: number | undefined;
  /** The last item ends in "de", "ou"...: the next line goes on. */
  let open = false;
  /** The supplement whose dose and timing are on the following lines. */
  let supplement: Omit<DietSupplement, "id"> | undefined;

  const list = (): Entry[] => (meal!.options.length > 0 && base === "option" ? meal!.options[meal!.options.length - 1]!.items : meal!.fixed);
  const closeGroup = () => {
    if (meal && group) {
      if (groupText) group.choices.push(...splitChoices(groupText));
      if (group.choices.length > 0) {
        if (base === "option" && meal.options.length > 0) list().push([...group.choices]);
        else meal.groups.push(group);
      }
    }
    group = undefined;
    groupText = "";
    replaced = undefined;
    target = base;
  };
  const addItems = (items: string[]) => {
    if (!meal || items.length === 0) return;
    if (prefix) items[0] = `${prefix} ${items[0]!.charAt(0).toLowerCase()}${items[0]!.slice(1)}`;
    prefix = "";
    list().push(...items.map((i) => [i]));
  };
  const startMeal = (d: Pick<Draft, "name"> & Partial<Draft>) => {
    closeGroup();
    meal = { options: [], groups: [], fixed: [], breaks: [], ...(menu !== undefined ? { menu } : {}), ...d };
    drafts.push(meal);
    mode = "meal";
    base = target = "fixed";
    prefix = "";
    open = false;
  };
  const openOption = (label: string, title?: string) => {
    closeGroup();
    meal!.options.push({ label, ...(title ? { title } : {}), items: [] });
    base = target = "option";
  };

  const isHeader = (l: string) => mealHeader(l) !== undefined;
  const lastHeader = lines.reduce((last, l, i) => (isHeader(l) ? i : last), -1);
  const timed = lines.filter((l) => timedLine(l)?.text).length >= 2;

  for (const [index, line] of lines.entries()) {
    if (drafts.length > 0 && /^(?:receitas|recipes)$/.test(fold(line))) break; // recipes repeat the meal names
    // --- headings ---
    if (mode !== "supplements" && isMenuHeading(line) && lines.slice(index + 1, index + 4).some(isHeader)) {
      closeGroup();
      menus.push(sentenceCase(line.replace(BULLET, "").replace(/:$/, "")));
      menu = menus.length - 1;
      meal = undefined;
      mode = "none";
      continue;
    }
    const found = mealHeader(line);
    // In the supplement section only a bare heading counts: "Pré-treino: 5 g de creatina" is a supplement.
    const header = found && (mode !== "supplements" || !found.rest) ? found : undefined;
    if (header) {
      const option = optionHeader(header.rest || header.title?.foods || "");
      const same = option && meal && fold(meal.name) === fold(header.name) ? meal : undefined;
      if (same) closeGroup();
      else startMeal({ name: header.name, ...(header.time ? { time: header.time } : {}), ...(header.title && !option ? { title: header.title } : {}) });
      if (option) {
        openOption(option[1]!.toUpperCase());
        addItems(splitItems(clean(option[3] ?? "")));
      } else if (header.rest) addItems(splitItems(header.rest));
      continue;
    }
    if (timed && mode !== "supplements") {
      const t = timedLine(line);
      if (t?.text) {
        const names = !/\d/.test(t.text) && t.text.length <= 40;
        startMeal({ name: names ? sentenceCase(t.text) : `Refeição ${drafts.length + 1}`, time: t.time, ...(names ? { title: { fallback: `Refeição ${drafts.length + 1}`, foods: t.text } } : {}) });
        if (!names) addItems(splitItems(t.text));
        continue;
      }
    }
    const folded = fold(line);
    const substitutes = mode === "meal" && meal && (meal.fixed.length > 0 || meal.options.length > 0 || meal.groups.length > 0 || group) ? substitutesHeader(line.replace(BULLET, "")) : undefined;
    // A bare "SUBSTITUIÇÕES" after the last meal is the section with the exchange lists.
    const section = SECTION_END.test(folded) && !(substitutes && (substitutes.items || substitutes.target || index < lastHeader));
    if (section) {
      const supplementLine = SUPPLEMENT_HEADER.test(folded);
      const rest = line.replace(/^[^:]*:\s*/, "");
      const inlineRest = supplementLine && rest !== line && rest ? rest : "";
      if (inlineRest && mode === "meal" && meal && index < lastHeader) {
        // "Suplementação: 5 g de creatina" inside a meal: the meal goes on.
        for (const part of splitItems(inlineRest)) {
          const s = inlineSupplement(part);
          if (s) supplements.push({ ...s, timing: s.timing ?? meal.name });
          else unread.push(part);
        }
        continue;
      }
      closeGroup();
      mode = supplementLine ? "supplements" : "none";
      meal = undefined;
      supplement = undefined;
      if (inlineRest) {
        const s = inlineSupplement(inlineRest);
        if (s) supplements.push(s);
        else unread.push(inlineRest);
      }
      continue;
    }

    // --- supplements ---
    if (mode === "supplements") {
      const named = NUMBERED_NAME.exec(line);
      if (named && !doseOf(line)) {
        supplement = { name: supplementName(named[1]!), dose: "" };
        supplements.push(supplement);
        continue;
      }
      if (supplement) {
        const d = !supplement.dose ? doseOf(line) : undefined;
        if (d) Object.assign(supplement, d);
        const timing = !supplement.timing ? timingOf(line, !!d) : undefined;
        if (timing) supplement.timing = timing;
        continue; // other lines describe the supplement
      }
      const s = inlineSupplement(line);
      if (s) supplements.push(s);
      else unread.push(line);
      continue;
    }

    // --- inside a meal ---
    if (mode !== "meal" || !meal) continue;
    if (isNutritionLine(line) || GROUP_INTRO.test(line)) continue;
    if (isAdvice(line)) {
      unread.push(line);
      continue;
    }
    if (TIME_ONLY.test(line)) {
      meal.time ??= timeOf(line);
      continue;
    }
    if (OR_SEPARATOR.test(line)) {
      if (target === "group") groupText = `${groupText} ou`;
      else if (base === "fixed" && !group) meal.breaks.push(meal.fixed.length);
      continue;
    }
    const option = optionHeader(line);
    if (option) {
      const rest = clean(option[3] ?? "");
      // "OPCAO A — Tigela": a title after a dash; otherwise the rest is the first item.
      const titled = /[—–-]/.test(option[2] ?? "") && rest !== "" && !/^\d/.test(rest);
      openOption(option[1]!.toUpperCase(), titled ? sentenceCase(rest) : undefined);
      if (rest && !titled) addItems(splitItems(rest));
      continue;
    }
    const opened = groupHeader(line);
    if (opened) {
      closeGroup();
      group = { label: opened.label, choices: [] };
      target = opened.rest ? "group" : "choices";
      groupText = opened.rest;
      bulleted = false;
      continue;
    }
    if (substitutes) {
      const { target: food, whole, items } = substitutes;
      closeGroup();
      const entries = [meal.fixed, ...meal.options.map((o) => o.items)];
      const entry = food ? entryFor(food, entries) : list().length === 1 ? list()[0] : undefined;
      if (whole && base === "fixed" && meal.fixed.length > 0) {
        // "Outras opções:" lists other complete ways to eat the meal.
        meal.options.push({ label: "A", items: meal.fixed.splice(0) });
        meal.breaks = [];
        base = "option";
        target = "other";
        for (const c of splitChoices(items)) meal.options.push({ label: letter(meal.options.length), items: splitItems(c).map((i) => [i]) });
      } else if (whole && base === "option") {
        target = "other";
        for (const c of splitChoices(items)) meal.options.push({ label: letter(meal.options.length), items: splitItems(c).map((i) => [i]) });
      } else if (entry) {
        entry.push(...splitChoices(items.replace(/,\s+/g, "; ")));
        replaced = entry;
        target = "substitutes";
      } else {
        // Cannot tell which food it replaces: kept as written.
        const note: Entry = [sentenceCase(line.replace(BULLET, ""))];
        list().push(note);
        replaced = note;
        target = "other";
        open = !items;
        if (!items) target = "substitutes";
      }
      continue;
    }
    if (target === "group") {
      if (DANGLING.test(groupText) || OR_START.test(line)) {
        groupText = clean(`${groupText} ${line}`);
        continue;
      }
      // A plain line after a group goes back to the open option, or to the meal's fixed items.
      closeGroup();
    }
    if (target === "choices" && group) {
      const bullet = BULLET.test(line);
      if (group.choices.length === 0 && (/\sou\s/i.test(line) || DANGLING.test(line))) {
        target = "group";
        groupText = line;
        continue;
      }
      if (group.choices.length === 0) bulleted = bullet;
      if (bullet === bulleted && !/\b(?:[aà] vontade|livre)\b/i.test(line)) {
        group.choices.push(...splitChoices(line.replace(OR_START, "")));
        continue;
      }
      closeGroup();
    }
    if (target === "substitutes" && replaced) {
      if (/^Substitui/i.test(replaced[0]!) && replaced.length === 1) {
        replaced[0] = `${replaced[0]!.replace(/[:\s]+$/, "")}${open ? ": " : "; "}${item(line)}`;
        open = false;
      } else replaced.push(...splitChoices(line.replace(OR_START, "")));
      continue;
    }
    if (target === "other" && base === "option" && meal.options.length > 0) {
      meal.options.push({ label: letter(meal.options.length), items: splitItems(line.replace(BULLET, "").replace(OR_START, "")).map((i) => [i]) });
      continue;
    }
    if (OR_START.test(line.replace(BULLET, "")) && list().length > 0) {
      list()[list().length - 1]!.push(...splitChoices(line.replace(BULLET, "").replace(OR_START, "")));
      continue;
    }
    if (/^[^\d]{2,30}:$/.test(line)) {
      prefix = sentenceCase(line);
      continue;
    }
    if (open && !BULLET.test(line) && list().length > 0) {
      const last = list()[list().length - 1]!;
      last[last.length - 1] = `${last[last.length - 1]} ${item(line).replace(/^[A-ZÀ-Ý](?=[a-zà-ÿ])/, (c) => c.toLocaleLowerCase("pt-BR"))}`;
      open = DANGLING.test(line);
      continue;
    }
    addItems(splitItems(line));
    open = DANGLING.test(line);
  }
  closeGroup();

  for (const d of drafts) {
    // "Refeição 1: ovos e banana" with nothing after it: the text was the food, not the name.
    if (!d.title || d.options.length + d.groups.length + d.fixed.length > 0) continue;
    d.name = d.title.fallback;
    d.fixed.push(...splitItems(d.title.foods).map((i) => [i]));
  }
  const kept = drafts.filter((d) => d.options.some((o) => o.items.length > 0) || d.groups.length + d.fixed.length > 0);

  const phase = PHASES.find(([re]) => re.test(text))?.[1];
  const before = parseTargets(beforeMeals(lines));
  const totals = lines.findIndex((l, i) => i > lastHeader && DAY_TOTAL.test(fold(l)));
  const result: ParsedDiet = {
    targets: totals >= 0 ? { ...parseTargets(lines.slice(totals, totals + 8)), ...before } : before,
    meals: mergeMenus(kept.map(finishMeal), kept, menus),
    supplements: withoutRepeats(supplements),
    cookingLoss: parseCooking(lines),
    equivalencesMentioned: /equivalen|substitui/.test(text),
    unread,
  };
  if (phase) result.phase = phase;
  const water = parseWater(text);
  if (water) result.waterMl = water;
  const free = parseFreeMeal(text);
  if (free) result.freeMeal = free;
  return result;
}

/**
 * The targets sit before the meal plan; amounts inside meals ("CARBO: 340G") are not targets. A "Plano alimentar"
 * heading also starts the plan, unless it is the title on top with the targets below it.
 */
function beforeMeals(lines: string[]): string[] {
  const firstMeal = lines.findIndex((l) => mealHeader(l) !== undefined);
  const upToMeals = firstMeal < 0 ? lines : lines.slice(0, firstMeal);
  const title = upToMeals.findIndex((l) => /^plano alimentar$/.test(fold(l)));
  return title > 0 ? upToMeals.slice(0, title) : upToMeals;
}

/** "2 ovos + 1 banana" -> two items; a lone line is one item. */
function splitItems(s: string): string[] {
  return s
    .split(/\s+\+\s+|\s*•\s*/)
    .map(item)
    .filter(Boolean);
}
