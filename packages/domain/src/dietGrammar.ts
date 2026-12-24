import { sentenceCase } from "./planScheme";

// How diet plans write things: meal headings, options, "choose 1" groups, substitutions, menus per day and
// nutrition totals. Pure text rules, shared by the layout reader (dietLayout.ts) and the importer (dietImport.ts).

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** What a list puts before an item, including the private-use glyphs symbol fonts draw as bullets. */
export const BULLET = /^[\s•●▪■□◦○‣➢➤►▶✓✔★*·\uE000-\uF8FF\-–—]+/;

/** "1h antes do treino" is how long before, not a time of day. */
const NOT_DURATION = "(?!\\s*(?:antes|depois|ap[oó]s|before|after)(?![A-Za-zÀ-ÿ]))";
const CLOCK = `(?:[01]?\\d|2[0-3])\\s*(?::\\s*[0-5]\\d(?:\\s*h)?|h\\s*(?:[0-5]\\d)?(?:min)?)(?![A-Za-zÀ-ÿ\\d])${NOT_DURATION}`;
const TIME = new RegExp(`(?:^|[^\\d])([01]?\\d|2[0-3])\\s*(?::|h)\\s*([0-5]\\d)?(?:min)?(?![A-Za-zÀ-ÿ\\d])${NOT_DURATION}`, "i");
/** "07:00", "7h às 8h", "(12:30 - 13:00)". */
const TIME_RANGE = new RegExp(`[([]?\\s*${CLOCK}(?:\\s*(?:às|as|a|à|ou|até|-|–|—|to)\\s*${CLOCK})?\\s*[)\\]]?`, "i");
const LEADING_TIME = new RegExp(`^(?:hor[aá]rio\\s*:?\\s*)?${TIME_RANGE.source}`, "i");
/** A line that only says when: "Horário: 07:00", "(12h às 13h)". */
export const TIME_ONLY = new RegExp(`^(?:hor[aá]rio\\s*(?:sugerido\\s*)?:?\\s*)?${TIME_RANGE.source}$`, "i");

export function timeOf(line: string): string | undefined {
  const m = TIME.exec(line);
  return m ? `${m[1]!.padStart(2, "0")}:${m[2] ?? "00"}` : undefined;
}

const MEAL_NUMBERED = /^(?:refei[cç][aã]o|ref\.|meal)\s*(\d{1,2})(?!\d)\s*(?:[:.\-–—|]|\b)\s*(.*)$/i;
/** "1ª REFEIÇÃO — Café da manhã", "2a refeição", "3º Refeição". */
const MEAL_ORDINAL = /^(\d{1,2})\s*(?:ª|º|°|a|o)?\.?\s*refei[cç][aã]o(?![A-Za-zÀ-ÿ])\s*[:.\-–—|]?\s*(.*)$/i;
const MEAL_NAMED =
  /^(caf[eé] da manh[aã]|caf[eé] da tarde|pequeno[\s-]almo[cç]o|desjejum|cola[cç][aã]o|merenda|lanches|(?:lanche|refei[cç][aã]o)(?: d[aeo] (?:meio da )?(?:manh[aã]|tarde|noite))|lanche(?: noturno)?(?:\s*\d{1,2}(?!\d|\s*(?::|h)))?|meio da (?:manh[aã]|tarde)|almo[cç]o|jantar|ceia|(?:refei[cç][aã]o |lanche )?(?:pr[eé]|p[oó]s|intra)[\s-]?treino|ao (?:acordar|deitar)(?=\s*(?:$|[:(\-–—|]))|antes de dormir(?=\s*(?:$|[:(\-–—|]))|breakfast|brunch|lunch|dinner|supper|(?:(?:mid[\s-]?)?(?:morning|afternoon)|evening|bedtime|night) snack|snacks?(?:\s*\d{1,2})?|(?:pre|post|intra)[\s-]?workout(?: (?:meal|snack))?)(?![A-Za-zÀ-ÿ])\s*[:.\-–—|]?\s*(.*)$/i;
/** "Café" on its own is the meal; "Café sem açúcar" is a drink. */
const COFFEE_ALONE = /^caf[eé]$/i;

export const OPTION = /^(?:op[cç][aã]o|opt(?:ion)?\.?|sugest[aã]o|card[aá]pio)\s*([A-Za-z]|\d{1,2})(?![A-Za-zÀ-ÿ\d])\s*([:.\-–—)])?\s*(.*)$/i;
const OPTION_ORDINAL = /^(\d)\s*[ªaº°]\s*op[cç][aã]o()\s*[:.\-–—)]?\s*(.*)$/i;
/** "OPÇÃO A — Tigela", "Option 2:", "1ª opção: ...". */
export const optionHeader = (line: string) => OPTION.exec(line) ?? OPTION_ORDINAL.exec(line);

const GROUP = /^(.{2,40}?)\s*\(\s*(?:escolh\w*|selecion\w*|choose|pick)\s*(?:1|uma?|one)?\s*(?:op[cç][aã]o|option)?\s*\)\s*:?\s*(.*)$/i;
/** "Escolha 1 fonte de proteína:", "Choose one carb:"; the colon tells it from advice. */
const GROUP_CHOOSE = /^(?:escolha|selecione|choose|pick)\s+(?:apenas\s+)?(?:1|uma?|one)\s+(?:(?:op[cç][aã]o|fonte|por[cç][aã]o|item|option|source|serving)\s+(?:de|da|do|of)\s+)?([^:]{3,40}):\s*(.*)$/i;
/** "Grupo 2: 1 porção de carboidrato: arroz ou batata". */
const GROUP_NUMBERED = /^(grupo\s*\d{1,2})\s*[:\-–—]\s*(?:(?:1|uma)\s+por[cç][aã]o\s+de\s+)?(?:([^:\d]{3,40}):)?\s*(.*)$/i;

export interface GroupHeader {
  label: string;
  /** Choices written on the same line. */
  rest: string;
}

export function groupHeader(line: string): GroupHeader | undefined {
  const g = GROUP.exec(line);
  if (g) return { label: capitalize(sentenceCase(g[1]!.replace(/^grupo\s*\d{1,2}\s*[:\-–—]\s*/i, ""))), rest: clean(g[2]!) };
  const c = GROUP_CHOOSE.exec(line);
  if (c && !/\b(?:grupo|group|cada|each)\b/i.test(c[1]!)) return { label: capitalize(sentenceCase(c[1]!)), rest: clean(c[2]!) };
  const n = GROUP_NUMBERED.exec(line);
  if (n) return { label: capitalize(sentenceCase(n[2] ?? n[1]!)), rest: clean(n[3]!) };
  return undefined;
}

/** "ESCOLHA UMA OPÇÃO DE CADA GRUPO:" only announces the groups. */
export const GROUP_INTRO = /^(?:escolha|selecione|choose).*\b(?:cada grupo|grupos?|each group|op[cç][oõ]es abaixo|options below)\b.{0,12}$/i;

/** "— O U —" between two options. */
export const OR_SEPARATOR = /^[\s—–\-_.(]*(?:o\s*u|or)[\s—–\-_.):]*$/i;
export const OR_START = /^(?:ou|or)\s*[:\-–]?\s+(?=\S)/i;

const SUBSTITUTES =
  /^(?:(?:op[cç][oõ]es|lista|sugest[oõ]es)\s+(?:de|para)\s+)?(substitui[cç](?:[aã]o|[oõ]es)|substituir|substitut(?:os?|es?|ions?)|trocas?|pode(?:m)?\s+(?:trocar|substituir|ser substitu[ií]d[oa]s?)|swaps?|equivalentes?)(?![A-Za-zÀ-ÿ])\s*(?:(?:para|por|d[aeo]s?|for)(?![A-Za-zÀ-ÿ])\s*([^:]{2,60}?))?\s*(?::\s*(.*))?$/i;
const OTHER_OPTIONS = /^(?:outras?\s+op[cç](?:[aã]o|[oõ]es)|alternativas?|other options|alternatives?)\s*:?\s*(.*)$/i;

/**
 * "Substituições do arroz: ..." (`target`), "Substituições: ..." or "Outras opções:" (`whole`, another way to eat
 * the meal). `items` is what follows on the same line.
 */
export function substitutesHeader(line: string): { target?: string; whole: boolean; items: string } | undefined {
  const other = OTHER_OPTIONS.exec(line);
  if (other) return { whole: true, items: clean(other[1]!) };
  const m = SUBSTITUTES.exec(line);
  if (!m) return undefined;
  // "Pode trocar por batata": what comes after "por" is the substitute, not the food replaced
  if (/^pode/i.test(m[1]!) && m[2] && !m[3]) return { whole: false, items: clean(m[2]) };
  return { ...(m[2] ? { target: clean(m[2]) } : {}), whole: false, items: clean(m[3] ?? "") };
}

export const SECTION_END =
  /^(suplementa[cç][aã]o|suplementos?|supplements?(?![a-z])|supplementation|orienta[cç][oõ]es|observa[cç][oõ]es|instru[cç][oõ]es|equival|substitui[cç]|tabela|refei[cç][aã]o livre|refei[cç][oõ]es livres|free meal|cheat meal|lista de|grupos? de substitui|coc[cç][aã]o|convers[aã]o|dicas|recomenda[cç][oõ]es|modo de preparo|receitas?(?=\s*(?:$|:|\d))|ingredientes|considera[cç][oõ]es|notes?(?=\s*(?:$|:))|general notes|guidelines|instructions|resumo|metas? di[aá]ri|total (?:di[aá]rio|do dia|geral)|daily total)/i;
export const SUPPLEMENT_HEADER = /^(suplementa[cç][aã]o|suplementos?|supplements?|supplementation)\b/i;
/** Totals of the whole day, written after the meals. */
export const DAY_TOTAL = /^(resumo|metas? diari|total (?:diario|do dia|geral)|daily total|valor (?:energetico|calorico) total|vet\b)/;

const WEEKDAY = "(?:segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|seg|ter|qua|qui|sex|s[aá]b|dom|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)(?:[\\s-]feiras?|s)?\\.?";
export const DAY_NAME = new RegExp(`^${WEEKDAY}$`, "i");
const MENU = new RegExp(
  `^(?:(?:card[aá]pio|plano|dieta|menu)\\s*(?:para|de|do|da|dos|[-–:])?\\s*)?(?:${WEEKDAY}(?:\\s*(?:,|e|a|à|até|and|to|/|-|–)\\s*${WEEKDAY})*|dias?\\s*\\d{1,2}|dias?\\s+(?:de |do |da |com |sem |off|on)[^:\\d]{0,28}|(?:training|rest|workout|non[\\s-]training) days?|day\\s*\\d{1,2}|(?:card[aá]pio|menu)\\s*(?:\\d{1,2}|[A-H])|final de semana|fim de semana|weekends?|weekdays?)\\s*:?$`,
  "i",
);
/** A heading that opens the meals of some days: "Segunda-feira", "Dia de treino", "Cardápio 2". */
export const isMenuHeading = (line: string) => line.length <= 48 && MENU.test(clean(line.replace(BULLET, "")));

const NUTRIENT = "carboidratos?(?: liquidos?)?|carbos?|carbs?|cho|proteinas?|proteins?|ptn|prot|gorduras?(?: totais)?|lipidios?|lip|fats?|fibras?|fib(?:er|re)|kcal|calorias?|calories|cal|energia|kj";
const NUTRIENT_NAME = new RegExp(`^(?:${NUTRIENT})$`);
export const isNutrientName = (s: string) => NUTRIENT_NAME.test(clean(fold(s)));

/** "Total: 450 kcal", "195 kcal, 15g proteína, 21g carboidratos": the numbers of a meal, not something to eat. */
export function isNutritionLine(line: string): boolean {
  const f = fold(line).replace(BULLET, "");
  if (!/\d/.test(f)) return false;
  const names = f.match(new RegExp(`(?<![a-z])(?:${NUTRIENT}|p|c|g)(?=\\s*[:=(]?\\s*\\d|(?![a-z]))`, "g")) ?? [];
  if (!/(?<![a-z])(?:kcal|kj|calorias|calories)(?![a-z])/.test(f) && names.length < 2) return false;
  const left = f
    .replace(new RegExp(`(?<![a-z])(?:${NUTRIENT})(?![a-z])`, "g"), " ")
    .replace(/(?<![a-z])(?:sub)?tota(?:l|is)(?![a-z])|(?<![a-z])(?:da|do|de|por|desta|e|a|refeicao|meal|valor|energetico|calorico|macros?|aprox\w*|vet|g|mg|p|c)(?![a-z])/g, " ");
  return !/[a-z]/.test(left);
}

/** General advice written among the meals ("Beba bastante água ao longo do dia"). */
export const isAdvice = (line: string) => line.length > 40 && !/\d/.test(line) && /^(?:beba|evite|procure|mastigue|respeite|lembre|lembrando|n[aã]o (?:pule|consuma|beba|use|esque)|importante|aten[cç][aã]o|drink|avoid|remember|please)(?![A-Za-zÀ-ÿ])/i.test(line);

export function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase("pt-BR") + s.slice(1);
}

export interface MealHeader {
  name: string;
  time?: string;
  /** Text written after the heading on the same line ("Almoço: 150 g de arroz"): the meal's first items. */
  rest: string;
  /** A numbered heading whose text may be a title ("Refeição 1: Pré-aula") or foods; this is the name it gets if no item follows. */
  title?: { fallback: string; foods: string };
}

/** What follows a heading name, without its time, separators, remarks about the workout and totals. */
function afterHeading(s: string): string {
  const t = clean(
    s
      .replace(TIME_RANGE, " ")
      .replace(/\(\s*\)/g, " ")
      .replace(/^[\s:.\-–—|·•()]+|[\s:.\-–—|·•]+$/g, ""),
  );
  if (isNutritionLine(t) || /^(?:cerca de |aprox\S* )?[^,;+]{0,24}(?:antes|depois|ap[oó]s|before|after)\b[^,;+]*(?:treino|workout|acordar|dormir)\)?$/i.test(t)) return "";
  // "(1 banana)" lost its opening bracket above
  return t.includes("(") ? t : t.replace(/\)$/, "");
}

export function mealHeader(line: string): MealHeader | undefined {
  // "07:00 – Café da manhã", "1. Almoço", "🍽 Jantar"
  const lead = LEADING_TIME.exec(line);
  const time = timeOf(line);
  const text = clean((lead ? line.slice(lead[0].length) : line).replace(lead ? /^[\s:.\-–—|)]+/ : /^\p{Extended_Pictographic}\uFE0F?\s*/u, ""));
  const numbered = MEAL_NUMBERED.exec(text) ?? MEAL_ORDINAL.exec(text);
  const at = time ? { time } : {};
  if (numbered) {
    const n = `Refeição ${Number(numbered[1])}`;
    const rest = afterHeading(numbered[2]!);
    const named = MEAL_NAMED.exec(rest);
    if (named) return { name: sentenceCase(named[1]!), ...at, rest: afterHeading(named[2]!) };
    // A short text without digits names the meal; a longer one, or one with amounts, is what it consists of.
    if (rest && rest.length <= 30 && !/\d/.test(rest)) return { name: sentenceCase(rest), ...at, rest: "", title: { fallback: n, foods: rest } };
    return { name: n, ...at, rest };
  }
  const listed = text.replace(/^\d{1,2}\s*[.)ºª°\-–]\s*/, "");
  if (COFFEE_ALONE.test(afterHeading(listed))) return { name: sentenceCase(afterHeading(listed)), ...at, rest: "" };
  const named = MEAL_NAMED.exec(listed);
  if (!named) return undefined;
  const joined = /^(?:e|ou|and|or|\/)\s+(.+)$/i.exec(afterHeading(named[2]!));
  const second = joined ? MEAL_NAMED.exec(joined[1]!) : null;
  if (second && !afterHeading(second[2]!)) return { name: sentenceCase(clean(`${named[1]} ${afterHeading(named[2]!)}`)), ...at, rest: "" };
  return { name: sentenceCase(named[1]!), ...at, rest: afterHeading(named[2]!) };
}

/** A heading with only a time for a name we know nothing about: "10:00 Intervalo da faculdade", "16h - 1 banana". */
export function timedLine(line: string): { time: string; text: string } | undefined {
  const lead = LEADING_TIME.exec(line);
  const time = lead ? timeOf(lead[0]) : undefined;
  if (!lead || !time) return undefined;
  return { time, text: clean(line.slice(lead[0].length).replace(/^[\s:.\-–—|)]+/, "")) };
}

const UNIT = "g|gr|gramas?|kg|mg|ml|l|litros?|und?\\.?|unid\\.?|unidades?(?:\\(s\\))?|fatias?|colher(?:es)?|col\\.?|conchas?|x[ií]caras?|copos?|scoops?|medidas?|por[cç](?:[aã]o|[oõ]es)|p[eé]s?|fil[eé]s?|bifes?|peda[cç]os?|potes?|sach[eê]s?|latas?|dentes?|folhas?|ramos?|gomos?|pun(?:hado)s?|pires|pratos?|escumadeiras?|pegador(?:es)?|barras?|c[aá]psulas?|comprimidos?|gotas?|slices?|cups?|oz|tbsp|tsp|pieces?|servings?";
const NUMBER = "(?:\\d+(?:[.,]\\d+)?(?:\\s*[/½¼¾]\\s*\\d*)?|[½¼¾⅓⅔]|uma?|meia|half)";
const AMOUNT_ONLY = new RegExp(`^\\(?(?:~|≈|cerca de\\s*)?${NUMBER}(?:\\s*(?:a|-|–|e)\\s*${NUMBER})?\\s*(?:(?:${UNIT})(?:\\(e?s\\))?(?![A-Za-zÀ-ÿ])(?:\\s*(?:\\(|de |d[ae] |rasas?|cheias?|m[eé]di[oa]s?|pequen[oa]s?|grandes?|americano|sopa|ch[aá]|sobremesa|caf[eé]|servir)[^+]{0,40})?|m[eé]di[oa]s?|pequen[oa]s?|grandes?)?\\)?$`, "i");
const FREE_AMOUNT = /^(?:[aà] vontade|livre|a gosto|q\.?\s?s\.?p?\.?|free|ad libitum|to taste)$/i;
/** A cell with only an amount: "100 g", "2 fatias (50 g)", "4 colheres de sopa", "à vontade". */
export const isAmount = (s: string) => AMOUNT_ONLY.test(s.trim()) || FREE_AMOUNT.test(s.trim());

/** "2 Unidade(s) (100g)" -> "2 unidades (100g)". */
const unitForm = (s: string) =>
  s
    .replace(/([a-zà-ÿ])\((e?s)\)/gi, (_, c: string, plural: string) => (/^(?:1|½|¼|¾|0[.,]\d+)(?![\d.,])/.test(s) ? c : c + plural))
    .replace(/^([\d.,/½¼¾⅓⅔]+\s*)([A-ZÀ-Ý])(?=[a-zà-ÿ]{2})/, (_, n: string, c: string) => n + c.toLocaleLowerCase("pt-BR"));

/**
 * One item from the cells of a row: "Arroz branco" + "100 g" + "4 colheres" -> "100 g de arroz branco (4 colheres)",
 * the way plans write it in a sentence.
 */
export function itemOf(food: string, amounts: readonly string[], english = false): string {
  const name = clean(food.replace(BULLET, "").replace(/[\s:;,.\-–—]+$/, ""));
  const given = amounts.map((a) => unitForm(clean(a))).filter((a) => /[\dA-Za-zÀ-ÿ½¼¾⅓⅔]/.test(a));
  if (given.length === 0 || !name) return name || given.join(" · ");
  const metric = given.findIndex((a) => new RegExp(`^${NUMBER}\\s*(?:g|gr|gramas?|kg|ml|l)\\.?$`, "i").test(a));
  const first = given[Math.max(0, metric)]!;
  const others = given.filter((a) => a !== first);
  const note = others.length ? ` (${others.join(" · ").replace(/^\((.*)\)$/, "$1")})` : "";
  if (FREE_AMOUNT.test(first) || !/^[\d½¼¾⅓⅔]/.test(first)) return `${name}, ${first.toLocaleLowerCase("pt-BR")}${note}`;
  const lower = /^[A-ZÀ-Ý][a-zà-ÿ]/.test(name) ? name.charAt(0).toLocaleLowerCase("pt-BR") + name.slice(1) : name;
  if (new RegExp(`^${NUMBER}$`, "i").test(first)) return `${first} ${lower}${note}`;
  const bracket = /^(.*?)\s*(\(.*\))$/.exec(first);
  const of = english || /\b(?:cups?|oz|tbsp|tsp|slices?|pieces?|servings?)\b/i.test(first) ? "of" : "de";
  return bracket ? `${bracket[1]} ${of} ${lower} ${bracket[2]}${note}` : `${first} ${of} ${lower}${note}`;
}
