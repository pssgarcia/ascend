import type { CookingLoss, DietMeal, DietPhase, DietSupplement, FreeMealRule, MacroTargets } from "./diet";
import { isPageNumber, sentenceCase } from "./planImport";

// Import of a nutritionist's diet protocol (the PDF the user receives): targets, meals with options or
// "choose 1" groups, supplements, the free-meal rule and cooking losses. Pure: works on the lines of text the
// app extracts from the file. Designed PDFs often lay numbers out apart from their labels (a row of values,
// then a row of names), so both "Carboidratos: 210 g" and that split layout are read. Equivalence tables come
// out scrambled, so they are not read here; the review screen says so. Nothing is saved here.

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

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** "1.900" / "1900" -> 1900; "2,5" -> 2.5. */
function num(s: string): number {
  const t = s.replace(/\s/g, "");
  if (/^\d{1,2}\.\d{3}$/.test(t)) return Number(t.replace(".", ""));
  return Number(t.replace(",", "."));
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const TIME = /(?:^|[^\d])([01]?\d|2[0-3])\s*(?::|h)\s*([0-5]\d)?(?:min)?(?![A-Za-zÀ-ÿ\d])/i;
const MEAL_NUMBERED = /^(?:refei[cç][aã]o|ref\.|meal)\s*(\d{1,2})(?!\d)\s*(?:[:.\-–—|]|\b)\s*(.*)$/i;
/** "1ª REFEIÇÃO — Café da manhã", "2a refeição", "3º Refeição". */
const MEAL_ORDINAL = /^(\d{1,2})\s*(?:ª|º|°|a|o)?\.?\s*refei[cç][aã]o(?![A-Za-zÀ-ÿ])\s*[:.\-–—|]?\s*(.*)$/i;
const MEAL_NAMED = /^(caf[eé] da manh[aã]|caf[eé] da tarde|desjejum|cola[cç][aã]o|merenda|lanche(?: da manh[aã]| da tarde| da noite)?(?:\s*\d{1,2}(?!\d|\s*(?::|h)))?|almo[cç]o|jantar|ceia|pr[eé][\s-]?treino|p[oó]s[\s-]?treino|breakfast|brunch|lunch|dinner|supper|snack(?:\s*\d{1,2})?|pre[\s-]?workout|post[\s-]?workout)(?![A-Za-zÀ-ÿ])\s*[:.\-–—|]?\s*(.*)$/i;
const OPTION = /^(?:op[cç][aã]o|opt?\.)\s*([A-Za-z]|\d{1,2})(?![A-Za-zÀ-ÿ\d])\s*([:.\-–—)])?\s*(.*)$/i;
const GROUP = /^(.{2,40}?)\s*\(\s*escolh\w*\s*(?:1|um|uma)?\s*(?:op[cç][aã]o)?\s*\)\s*:?\s*(.*)$/i;
/** "— O U —" between two options. */
const OR_SEPARATOR = /^[\s—–\-_.]*o\s*u[\s—–\-_.]*$/i;
const SECTION_END = /^(suplementa[cç][aã]o|suplementos?|orienta[cç][oõ]es|observa[cç][oõ]es|instru[cç][oõ]es|equival|substitui[cç]|tabela|refei[cç][aã]o livre|lista de|coc[cç][aã]o|convers[aã]o|dicas|recomenda[cç][oõ]es|modo de preparo)/i;
const SUPPLEMENT_HEADER = /^(suplementa[cç][aã]o|suplementos?)\b/i;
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

interface MealHeader {
  name: string;
  time?: string;
  /** Text written after the heading on the same line ("Almoço: 150 g de arroz"): the meal's first items. */
  rest: string;
  /** A numbered heading whose text may be a title ("Refeição 1: Pré-aula") or foods; this is the name it gets if no item follows. */
  title?: { fallback: string; foods: string };
}

/** What follows a heading name, without its time, separators and the brackets around the time. */
const afterHeading = (s: string) => clean(s.replace(TIME, " ").replace(/^[\s:.\-–—|()]+|[\s:.\-–—|]+$/g, ""));

function mealHeader(line: string): MealHeader | undefined {
  const timeMatch = TIME.exec(line);
  const time = timeMatch ? `${timeMatch[1]!.padStart(2, "0")}:${timeMatch[2] ?? "00"}` : undefined;
  const numbered = MEAL_NUMBERED.exec(line) ?? MEAL_ORDINAL.exec(line);
  if (numbered) {
    const n = `Refeição ${Number(numbered[1])}`;
    const rest = afterHeading(numbered[2]!);
    const named = MEAL_NAMED.exec(rest);
    if (named) return { name: sentenceCase(named[1]!), time, rest: afterHeading(named[2]!) };
    // A short text without digits names the meal; a longer one, or one with amounts, is what it consists of.
    if (rest && rest.length <= 30 && !/\d/.test(rest)) return { name: sentenceCase(rest), time, rest: "", title: { fallback: n, foods: rest } };
    return { name: n, time, rest };
  }
  const named = MEAL_NAMED.exec(line);
  if (!named) return undefined;
  return { name: sentenceCase(named[1]!), time, rest: afterHeading(named[2]!) };
}

/** "• 2 OVOS", "- arroz" -> "2 ovos", "Arroz". */
const item = (s: string) => sentenceCase(s.replace(/^[\s•●▪◦*\-–—·]+/, "").replace(/[;,.]+$/, ""));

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
function withoutRepeatedLines(pages: string[][]): string[][] {
  if (pages.length < 3) return pages;
  const count = new Map<string, number>();
  for (const p of pages) {
    const edges = new Set([...p.slice(0, 3), ...p.slice(-3)].map(clean));
    for (const l of edges) if (l) count.set(l, (count.get(l) ?? 0) + 1);
  }
  const min = Math.max(3, Math.ceil(pages.length / 2));
  const structure = (l: string) => OPTION.test(l) || GROUP.test(l) || mealHeader(l) !== undefined;
  return pages.map((p) => p.filter((l) => (count.get(clean(l)) ?? 0) < min || structure(clean(l))));
}

const MACROS: Array<[keyof MacroTargets, string]> = [
  ["carbsG", "carboidratos?|carbos?|cho"],
  ["proteinG", "proteinas?|ptn"],
  ["fatG", "gorduras?|lipidios?|lip"],
  ["fiberG", "fibras?"],
];

function parseTargets(lines: string[]): MacroTargets {
  const text = fold(lines.join("\n"));
  const t: MacroTargets = {};
  const kcal = /(\d{1,2}[.\s]\d{3}|\d{3,4})\s*(?:kcal|calorias)/.exec(text) ?? /(?:kcal|calorias)[^0-9\n]{0,20}(\d{1,2}[.\s]\d{3}|\d{3,4})(?!\s*g)/.exec(text);
  if (kcal) t.kcal = num(kcal[1]!);
  const split = splitLayoutMacros(lines);
  if (split.carbsG !== undefined && split.proteinG !== undefined) return { ...t, ...split };
  // "Carboidratos: 210 g" or "210 g de carboidratos", on one line.
  for (const [key, names] of MACROS) {
    const before = new RegExp(`(?:^|[^a-z])(?:${names})[ \\t]*[:\\-–]?[ \\t]*(\\d{1,3}(?:[.,]\\d)?)[ \\t]*g\\b`, "m").exec(text);
    const after = before ? undefined : new RegExp(`(\\d{1,3}(?:[.,]\\d)?)[ \\t]*g[ \\t]*(?:de[ \\t]*)?(?:${names})\\b`).exec(text);
    const m = before ?? after;
    if (m) t[key] = num(m[1]!);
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

function parseWater(text: string): number | undefined {
  const m = /agua[^0-9]{0,40}?(\d+(?:[.,]\d+)?)\s*(ml|l|litros?)\b/.exec(text);
  if (!m) return undefined;
  const v = num(m[1]!);
  const ml = m[2] === "ml" ? v : v * 1000;
  return ml > 0 && ml <= 10_000 ? Math.round(ml) : undefined;
}

function parseFreeMeal(text: string): FreeMealRule | undefined {
  const at = text.search(/refeicao livre|refeicoes livres/);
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
const DOSE = /(\d+(?:[.,]\d+)?(?:\.\d{3})?\s*(?:g|mg|mcg|ui|ml|c[aá]psulas?|comprimidos?|gotas?|scoops?|doses?|medidas?|unidades?)(?![A-Za-zÀ-ÿ]))/i;
/** "1 Creatina": a numbered supplement name with its dose on the following lines. */
const NUMBERED_NAME = /^\d{1,2}[.)]?\s+([A-Za-zÀ-ÿ][^:]{1,40})$/;

function doseOf(line: string): Pick<DietSupplement, "dose" | "perKg"> | undefined {
  const raw = clean(line.replace(/^[\s•●▪◦*\-–—·]+/, ""));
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
  const raw = clean(line.replace(/^[\s•●▪◦*\-–—·]+/, ""));
  const d = doseOf(raw);
  if (!d) return undefined;
  const perKg = PER_KG.exec(raw);
  const dose = DOSE.exec(raw);
  const cut = Math.min(...[perKg?.index, dose?.index, raw.search(/[:\-–—(]/)].filter((i): i is number => i !== undefined && i > 0));
  const name = sentenceCase(raw.slice(0, Number.isFinite(cut) ? cut : raw.length).replace(/[\s:\-–—(]+$/, ""));
  if (!name || /^\d/.test(name)) return undefined;
  const s: Omit<DietSupplement, "id"> = { name, dose: perKg ? clean(perKg[0]) : clean(dose![1]!) };
  if (d.perKg) s.perKg = d.perKg;
  const timing = TIMING.exec(raw)?.[1];
  if (timing) s.timing = capitalize(timing.toLowerCase());
  return s;
}

export function parseDietPlan(input: string[][]): ParsedDiet {
  const lines = withoutRepeatedLines(input)
    .flat()
    .map(clean)
    .filter((l) => l && !isPageNumber(l));
  const text = fold(lines.join("\n"));
  const meals: Array<Omit<DietMeal, "id">> = [];
  const supplements: Array<Omit<DietSupplement, "id">> = [];
  const unread: string[] = [];
  /** Numbered meals whose title may really have been foods ("Refeição 1: ovos e banana"). */
  const titled = new Map<Omit<DietMeal, "id">, NonNullable<MealHeader["title"]>>();
  let mode: "none" | "meal" | "supplements" = "none";
  let meal: Omit<DietMeal, "id"> | undefined;
  let target: "fixed" | "option" | "group" = "fixed";
  /** Text of the open "choose 1" group, split into choices when the group closes (it can wrap lines). */
  let groupText = "";
  /** "COBERTURA:" labels the next item. */
  let prefix = "";
  /** The supplement whose dose and timing are on the following lines. */
  let supplement: Omit<DietSupplement, "id"> | undefined;

  const closeGroup = () => {
    if (meal && target === "group") meal.groups[meal.groups.length - 1]!.choices = splitChoices(groupText);
    groupText = "";
  };
  const addItems = (items: string[]) => {
    if (!meal || items.length === 0) return;
    if (prefix) items[0] = `${prefix} ${items[0]!.charAt(0).toLowerCase()}${items[0]!.slice(1)}`;
    prefix = "";
    if (target === "option" && meal.options.length > 0) meal.options[meal.options.length - 1]!.items.push(...items);
    else meal.fixed.push(...items);
  };

  for (const line of lines) {
    const found = mealHeader(line);
    // In the supplement section only a bare heading counts: "Pré-treino: 5 g de creatina" is a supplement.
    const header = found && (mode !== "supplements" || !found.rest) ? found : undefined;
    if (header) {
      closeGroup();
      meal = { name: header.name, options: [], groups: [], fixed: [] };
      if (header.time) meal.time = header.time;
      if (header.title) titled.set(meal, header.title);
      meals.push(meal);
      mode = "meal";
      target = "fixed";
      prefix = "";
      addItems(splitItems(header.rest));
      continue;
    }
    if (SECTION_END.test(fold(line))) {
      closeGroup();
      mode = SUPPLEMENT_HEADER.test(fold(line)) ? "supplements" : "none";
      meal = undefined;
      supplement = undefined;
      const rest = line.replace(/^[^:]*:\s*/, "");
      if (mode === "supplements" && rest !== line) {
        const s = inlineSupplement(rest);
        if (s) supplements.push(s);
      }
      continue;
    }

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
    if (mode !== "meal" || !meal) continue;

    if (OR_SEPARATOR.test(line)) continue;
    const option = OPTION.exec(line);
    if (option) {
      closeGroup();
      const rest = clean(option[3] ?? "");
      // "OPCAO A — Tigela": a title after a dash; otherwise the rest is the first item.
      const titled = /[—–-]/.test(option[2] ?? "") && rest !== "" && !/^\d/.test(rest) ? [rest, rest] : null;
      meal.options.push({ label: option[1]!.toUpperCase(), items: [] });
      const opt = meal.options[meal.options.length - 1]!;
      if (titled) opt.title = sentenceCase(titled[1]!);
      target = "option";
      if (rest && !titled) addItems(splitItems(rest));
      continue;
    }
    const group = GROUP.exec(line);
    if (group) {
      closeGroup();
      meal.groups.push({ label: sentenceCase(group[1]!), choices: [] });
      target = "group";
      groupText = clean(group[2] ?? "");
      continue;
    }
    if (target === "group") {
      if (!groupText || DANGLING.test(groupText) || /^ou\s+/i.test(line)) {
        groupText = clean(`${groupText} ${line}`);
        continue;
      }
      closeGroup();
      // A plain line after a group goes back to the open option, or to the meal's fixed items.
      target = meal.options.length > 0 ? "option" : "fixed";
    }
    if (/^[^\d]{2,30}:$/.test(line)) {
      prefix = sentenceCase(line);
      continue;
    }
    addItems(splitItems(line));
  }
  closeGroup();
  // "Refeição 1: ovos e banana" with nothing after it: the text was the food, not the name.
  for (const [m, t] of titled) {
    if (m.options.length + m.groups.length + m.fixed.length > 0) continue;
    m.name = t.fallback;
    m.fixed.push(...splitItems(t.foods));
  }

  const phase = PHASES.find(([re]) => re.test(text))?.[1];
  const result: ParsedDiet = {
    targets: parseTargets(beforeMeals(lines)),
    meals: meals.filter((m) => m.options.length + m.groups.length + m.fixed.length > 0),
    supplements,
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
