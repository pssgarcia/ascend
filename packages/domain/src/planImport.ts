import type { CustomExerciseInput, ExerciseDefinition } from "./catalog";
import { bilingualExerciseName } from "./exerciseNames";
import type { NewRoutineInput, PrescribedSet } from "./planning";
import { LIMITS, type Equipment, type ExerciseKind, type Muscle } from "./types";

// Import of a written training plan (for example the PDF a personal trainer sends): sections such as
// "TREINO A" followed by exercises written as "NAME (notes) 3X 6-10". Pure: works on lines of text that
// the app extracts from the file. Nothing is saved here; the user reviews every match first.

export interface PlanExercise {
  /** Text as written in the file (name, notes and set scheme), for the review screen. */
  source: string;
  /** Display name in sentence case, without notes. */
  name: string;
  /** Alternatives written as "X OU Y", each a candidate name for matching. */
  alternatives: string[];
  notes: string;
  sets: number;
  repMin?: number;
  repMax?: number;
  /** A method written in place of reps ("CLUSTER", "FALHA"...). */
  technique?: string;
}

export interface PlanRoutine {
  name: string;
  exercises: PlanExercise[];
}

export interface ParsedPlan {
  routines: PlanRoutine[];
  /** Rest between sets stated in the general instructions, in seconds (midpoint of a range). */
  restSeconds?: number;
  /** Text inside workout sections that could not be read as an exercise. */
  unread: string[];
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const LETTER = "A-Za-zÀ-ÖØ-öø-ÿ";

/** "MANGUITO POLIA" -> "Manguito polia"; text that is not all caps is kept as written. */
export function sentenceCase(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t !== t.toUpperCase()) return t;
  const lower = t.toLocaleLowerCase("pt-BR");
  return lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1);
}

const HEADER = new RegExp(`^\\s*(treino|treinamento|rotina|ficha|dia|workout|day)\\s+([A-Za-z]|\\d{1,2})(?![${LETTER}\\d])\\s*[:.\\-–—]?\\s*(.*)$`, "i");
/** "SEGUNDA — PUSH | Peito", "Terça-feira: costas", "Monday": a weekday on its own or followed by a separator. */
const DAY_HEADER = new RegExp(
  `^\\s*((?:segunda|ter[cç]a|quarta|quinta|sexta)(?:[\\s-]*feira)?|s[aá]bado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\\s*[:.\\-–—|]\\s*(.*))?\\s*$`,
  "i",
);
const END_WORDS = /^\s*(considera[cç][oõ]es|observa[cç][oõ]es|orienta[cç][oõ]es|instru[cç][oõ]es|recomenda[cç][oõ]es|regras|dicas|cardio|aer[oó]bicos?|notes|remarks)\b/i;
/** A closing heading ("Considerações", "CARDIO TODOS OS DIAS", "REGRAS DE EXECUÇÃO"); a line with a scheme is an exercise. */
const isEnd = (line: string) => END_WORDS.test(line) && !hasSpec(line);
/** "Página 2", "Pág. 2 de 5", "Page 2 of 5", "2 / 5": page numbers, left out wherever they are (not a bare number). */
const PAGE_NUMBER = /^\s*(?:(?:p[aá]g(?:ina)?|page)\.?\s*\d{1,3}(?:\s*(?:de|of|\/)\s*\d{1,3})?|\d{1,3}\s*(?:\/|de|of)\s*\d{1,3})\s*$/i;
export const isPageNumber = (line: string): boolean => PAGE_NUMBER.test(line);

/**
 * A set scheme: "3X 6-10", "2 x 12", "4x8 a 12", "1X CLUSTER", "3 séries de 10 a 12 repetições".
 * Groups: 1 the character before (no lookbehind: Hermes), 2 sets (x form), 3 min, 4 max, 5 technique,
 * 6 sets (séries form), 7 min, 8 max.
 */
const SPEC_SOURCE =
  `(^|[^${LETTER}\\d])` +
  `(?:(\\d{1,2})\\s*[xX×]\\s*(?:(\\d{1,3})(?:\\s*(?:-|–|—|a|à|ate|até)\\s*(\\d{1,3}))?(?!\\s*(?:s|seg|segundos|min|kg|%)(?![${LETTER}]))|(cluster|falha|m[aá]x(?:imo)?|amrap|drop[\\s-]?set|rest[\\s-]?pause))` +
  `|(\\d{1,2})\\s*s[ée]ries?\\s*(?:de\\s*)?(\\d{1,3})(?:\\s*(?:-|–|a|até|ate)\\s*(\\d{1,3}))?)` +
  `(?:\\s*(?:reps?|repeti[cç][oõ]es|rep)(?![${LETTER}]))?` +
  `(?![${LETTER}\\d])`;

interface Spec {
  start: number;
  end: number;
  text: string;
  sets: number;
  min?: number;
  max?: number;
  technique?: string;
}

function findSpecs(text: string): Spec[] {
  const re = new RegExp(SPEC_SOURCE, "gi");
  const out: Spec[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index + m[1]!.length;
    const min = m[3] ?? m[7];
    const max = m[4] ?? m[8];
    const spec: Spec = { start, end: m.index + m[0].length, text: m[0].slice(m[1]!.length).trim(), sets: Number(m[2] ?? m[6]) };
    if (min !== undefined) {
      const a = Number(min);
      const b = max !== undefined ? Number(max) : a;
      spec.min = Math.min(a, b);
      spec.max = Math.max(a, b);
    }
    if (m[5]) spec.technique = sentenceCase(m[5]);
    out.push(spec);
  }
  return out;
}

const hasSpec = (s: string) => findSpecs(s).length > 0;

/** Removes one leading "(...)" group (balanced) and returns it with the rest. */
function takeParenthetical(s: string): { paren?: string; rest: string } {
  const t = s.trimStart();
  if (!t.startsWith("(")) return { rest: s };
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "(") depth++;
    else if (t[i] === ")" && --depth === 0) return { paren: t.slice(1, i).trim(), rest: t.slice(i + 1) };
  }
  return { paren: t.slice(1).trim(), rest: "" };
}

/** Splits "NAME (a) MORE NAME (b)" into the name and the bracketed notes. */
function splitNotes(s: string): { name: string; notes: string[] } {
  const notes: string[] = [];
  let name = "";
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") {
      if (depth === 0) {
        name += " ";
        cur = "";
      } else cur += ch;
      depth++;
    } else if (ch === ")" && depth > 0) {
      depth--;
      if (depth === 0) notes.push(cur.trim());
      else cur += ch;
    } else if (depth > 0) cur += ch;
    else name += ch;
  }
  if (depth > 0 && cur.trim()) notes.push(cur.trim());
  return { name: name.replace(/\s+/g, " ").trim(), notes: notes.filter(Boolean) };
}

const LIST_MARKER = /^\s*(?:\d{1,2}\s*[.)\-–]|[-–•*·]|[a-z]\))\s+/i;

const OR = /\s+(?:ou|or)\s+/i;
const words = (s: string) => fold(s).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const isEquipmentWord = (w: string) => EQUIP_WORDS[stem(w)] !== undefined || EQUIP_WORDS[w] !== undefined;
const onlyEquipment = (s: string) => {
  const ws = words(s).filter((w) => !STOP.has(w));
  return ws.length > 0 && ws.every(isEquipmentWord);
};

/**
 * Names to try when matching: each "X OU Y" option, where an option made only of equipment borrows the
 * movement from the first one ("ELEVAÇÃO LATERAL HALTER OU MÁQUINA" -> "Elevação lateral máquina"),
 * and equipment options written after a comma ("SUPINO INCLINADO, HALTER OU BARRA GUIADA").
 */
function alternativesOf(name: string, qualifier: string): string[] {
  const parts = name.split(OR).filter(Boolean);
  const movement = (parts[0] ?? "")
    .split(/\s+/)
    .filter((w) => !isEquipmentWord(fold(w)))
    .join(" ");
  const alts = parts.map((p, i) => (i > 0 && onlyEquipment(p) ? `${movement} ${p}` : p));
  const qparts = qualifier.split(OR).filter(Boolean);
  if (qparts.length > 0 && qparts.every(onlyEquipment)) for (const q of qparts) alts.push(`${movement} ${q}`);
  const self = fold(name);
  return [...new Set(alts.map(sentenceCase))].filter((a) => fold(a) !== self);
}

function buildExercise(text: string, spec: Spec): PlanExercise | undefined {
  const raw = text.replace(/\s+/g, " ").replace(LIST_MARKER, "").trim();
  if (!/[A-Za-zÀ-ÿ]/.test(raw)) return undefined;
  const { name: bare, notes } = splitNotes(raw);
  // "NAME, qualifier" -> the qualifier is a note ("halter ou barra guiada", "banco afastado")
  const comma = bare.indexOf(",");
  const name = (comma >= 0 ? bare.slice(0, comma) : bare).replace(/[\s:;.\-–—|]+$/, "").trim();
  const qualifier = comma >= 0 ? bare.slice(comma + 1).trim() : "";
  if (!name) return undefined;
  const ex: PlanExercise = {
    source: `${raw} ${spec.text}`.trim(),
    name: sentenceCase(name),
    alternatives: alternativesOf(name, qualifier),
    notes: [spec.technique, ...[qualifier, ...notes].filter(Boolean).map(sentenceCase)].filter(Boolean).join("\n"),
    sets: Math.max(1, Math.min(spec.sets, 20)),
  };
  if (spec.min !== undefined) {
    ex.repMin = spec.min;
    ex.repMax = spec.max ?? spec.min;
  }
  if (spec.technique) ex.technique = spec.technique;
  return ex;
}

/** Parses the exercises of one section (its lines joined). */
function parseSection(text: string, unread: string[]): PlanExercise[] {
  const out: PlanExercise[] = [];
  let cursor = 0;
  for (const m of findSpecs(text)) {
    let before = text.slice(cursor, m.start);
    cursor = m.end;
    // Brackets right after the previous scheme explain that exercise ("1X CLUSTER (CARGA 6-8, ...)").
    const prev = out[out.length - 1];
    for (let p = takeParenthetical(before); prev && p.paren !== undefined; p = takeParenthetical(before)) {
      prev.notes = [prev.notes, sentenceCase(p.paren)].filter(Boolean).join("\n");
      prev.source = `${prev.source} (${p.paren})`;
      before = p.rest;
    }
    const ex = buildExercise(before, m);
    if (ex) out.push(ex);
    else if (before.trim()) unread.push(before.trim());
  }
  let tail = text.slice(cursor);
  const last = out[out.length - 1];
  for (let p = takeParenthetical(tail); last && p.paren !== undefined; p = takeParenthetical(tail)) {
    last.notes = [last.notes, sentenceCase(p.paren)].filter(Boolean).join("\n");
    last.source = `${last.source} (${p.paren})`;
    tail = p.rest;
  }
  if (tail.trim()) unread.push(tail.trim());
  return out;
}

/** Lines printed at the top or bottom of most pages (a trainer's registration, a page footer). */
function repeatedLines(pages: readonly string[][]): Set<string> {
  const counts = new Map<string, number>();
  for (const page of pages) {
    const edges = new Set([...page.slice(0, 3), ...page.slice(-3)].map((l) => fold(l).trim()));
    for (const l of edges) if (l) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const min = Math.max(3, Math.ceil(pages.length / 2));
  return new Set([...counts].filter(([l, n]) => n >= min && !hasSpec(l)).map(([l]) => l));
}

interface PageLine {
  line: string;
  /** Repeated at the edge of most pages. */
  noise: boolean;
  /** The next line of the page is a set scheme with no name before it ("2X 8-12"): this line is its exercise. */
  schemeNext: boolean;
}

/** Lines of every page, without page numbers, each marked as page noise or not. */
function pageLines(pages: readonly string[][]): PageLine[] {
  const noise = repeatedLines(pages);
  return pages.flatMap((page) => {
    const lines = page.filter((line) => !isPageNumber(line));
    return lines.map((line, i) => {
      const next = lines[i + 1];
      return { line, noise: noise.has(fold(line).trim()), schemeNext: next !== undefined && hasSpec(next) && !isExerciseLine(next) };
    });
  });
}

/** Text without its repeats, in reading order. */
const unique = (lines: readonly string[]) => [...new Map(lines.map((l) => [fold(l).trim(), l.trim()] as const)).values()];

const REST = /descans\w*[\s:]+(?:de\s+|entre\s+)?(\d{1,3})\s*(s|seg\w*|"|''|min\w*)?\s*(?:(?:a|e|-|–|até|ate)\s*(\d{1,3})\s*(s|seg\w*|"|''|min\w*)?)?/i;

function restFrom(text: string): number | undefined {
  const m = REST.exec(text.replace(/\s+/g, " "));
  if (!m) return undefined;
  const unit = (m[4] ?? m[2] ?? "s").toLowerCase();
  const toSec = (v: number) => (unit.startsWith("min") ? v * 60 : v);
  const a = toSec(Number(m[1]));
  const b = m[3] !== undefined ? toSec(Number(m[3])) : a;
  const mid = Math.round((a + b) / 2 / 5) * 5;
  return mid >= 10 && mid <= 600 ? mid : undefined;
}

interface Section {
  name: string;
  lines: string[];
}

/** A section title from a heading line ("TREINO A – Peito", "Segunda – Push"), plus scheme text written on it. */
function heading(line: string): { title: string; carry?: string } | undefined {
  const h = HEADER.exec(line);
  const d = h ? undefined : DAY_HEADER.exec(line);
  if (!h && !d) return undefined;
  const label = h ? `${sentenceCase(h[1]!.toUpperCase())} ${h[2]!.toUpperCase()}` : sentenceCase(d![1]!.toUpperCase());
  const rest = ((h ? h[3] : d![2]) ?? "").trim();
  if (hasSpec(rest)) return { title: label, carry: rest };
  // "PULL | Costas e bíceps" -> "Pull · Costas e bíceps"; a long subtitle keeps its first part.
  const parts = rest
    .split(/\s*\|\s*/)
    .filter(Boolean)
    .map((p) => sentenceCase(p).replace(/^./, (c) => c.toLocaleUpperCase("pt-BR")));
  const sub = parts.join(" · ").length <= 60 ? parts.join(" · ") : (parts[0] ?? "");
  return { title: sub && sub.length <= 60 ? `${label} – ${sub}` : label };
}

/** A line with an exercise name and its scheme ("• Remada baixa — 2 × 10–12"), not a scheme alone. */
function isExerciseLine(line: string): boolean {
  const spec = findSpecs(line)[0];
  return !!spec && /[A-Za-zÀ-ÿ]{2}/.test(line.slice(0, spec.start).replace(LIST_MARKER, ""));
}

const CAPITAL = /^[A-ZÀ-ÖØ-Þ]/;

/**
 * Plans without "Treino A" style headings ("PUSH | Peito e tríceps", "Superiores"): a short line that starts with
 * a capital, has no scheme and no list marker, and is followed by an exercise written on one line with its scheme.
 */
function implicitSections(lines: readonly string[]): { sections: Section[]; outside: string[] } {
  const sections: Section[] = [];
  const outside: string[] = [];
  let current: Section | undefined;
  let closed: Section | undefined;
  lines.forEach((line, i) => {
    const t = line.trim();
    const next = lines[i + 1];
    if (t.length <= 60 && CAPITAL.test(t) && !LIST_MARKER.test(t) && !hasSpec(t) && next !== undefined && isExerciseLine(next)) {
      current = { name: sentenceCase(t), lines: [] };
      sections.push(current);
      closed = undefined;
    } else if (isEnd(line)) {
      closed = current ?? closed;
      current = undefined;
      outside.push(line);
    } else if (current) current.lines.push(line);
    else if (closed && isExerciseLine(line)) {
      current = closed;
      current.lines.push(line);
    } else outside.push(line);
  });
  return { sections, outside };
}

/** Routines of the sections that have exercises; text of the others (schedules, cardio, rules) counts as outside. */
function readSections(sections: readonly Section[], outside: string[]): { routines: PlanRoutine[]; unread: string[] } {
  const unread: string[] = [];
  const routines: PlanRoutine[] = [];
  for (const s of sections) {
    const local: string[] = [];
    const exercises = parseSection(s.lines.join("\n"), local);
    if (exercises.length === 0) {
      outside.push(...s.lines);
      continue;
    }
    unread.push(...local);
    routines.push({ name: s.name.slice(0, LIMITS.maxTitle), exercises: exercises.slice(0, LIMITS.maxExercises) });
  }
  return { routines, unread };
}

/**
 * Reads a training plan from the lines of each page. A section starts at a heading such as "TREINO A" (also
 * "Rotina 1", "Dia B", "Workout A", or a weekday: "SEGUNDA — PUSH") and ends at the next heading or at a closing
 * heading ("Considerações"). When no such heading leads to exercises, short title lines right above exercise lines
 * are taken as headings instead. Text outside sections is only used to find the rest interval.
 */
export function parseTrainingPlan(pages: readonly string[][]): ParsedPlan {
  const all = pageLines(pages);
  const sections: Section[] = [];
  let outside: string[] = [];
  let current: Section | undefined;
  // The section a closing line ended: an exercise right after the closing line ("Cardio 10 min de aquecimento",
  // then "Supino 3x10") shows the line was a note inside the workout, so the section goes on.
  let closed: Section | undefined;
  // Page noise left out of the workouts. A line right before a scheme of its own is the exercise's name (a
  // warm-up that opens every workout), not noise, so it stays when it is inside a section.
  const dropped: string[] = [];
  for (const { line, noise, schemeNext } of all) {
    if (noise && !(current && schemeNext)) {
      if (current) dropped.push(line);
      continue;
    }
    const h = heading(line);
    if (h) {
      current = { name: h.title, lines: h.carry ? [h.carry] : [] };
      sections.push(current);
      closed = undefined;
      continue;
    }
    if (isEnd(line)) {
      closed = current ?? closed;
      current = undefined;
      outside.push(line);
      continue;
    }
    if (current) current.lines.push(line);
    else if (closed && isExerciseLine(line)) {
      current = closed;
      current.lines.push(line);
    } else outside.push(line);
  }
  let read = readSections(sections, outside);
  let left = dropped;
  if (read.routines.length === 0) {
    const kept = all.filter((l) => !l.noise || l.schemeNext);
    const implicit = implicitSections(kept.map((l) => l.line));
    outside = implicit.outside;
    read = readSections(implicit.sections, outside);
    left = all.filter((l) => l.noise && !l.schemeNext).map((l) => l.line);
  }
  const rest = restFrom(outside.join(" "));
  // What was left out is shown too, so a name that was taken for page noise can be added back in the review.
  const unread = read.routines.length > 0 ? [...read.unread, ...unique(left)] : read.unread;
  return { routines: read.routines, ...(rest !== undefined ? { restSeconds: rest } : {}), unread };
}

// ---------------------------------------------------------------------------
// Matching against the library
// ---------------------------------------------------------------------------

const STOP = new Set(["de", "da", "do", "das", "dos", "na", "no", "nas", "nos", "com", "em", "e", "a", "o", "the", "with", "on", "and", "para", "pra", "ao"]);

/** Equipment words, folded and stemmed, mapped to one family. */
const EQUIP_WORDS: Record<string, string> = {
  halter: "dumbbell", haltere: "dumbbell", dumbbell: "dumbbell",
  barr: "barbell", barbell: "barbell",
  polia: "cable", poli: "cable", cabo: "cable", cable: "cable", cross: "cable", crossover: "cable", pulley: "cable", cord: "cable", rope: "cable",
  maquin: "machine", machine: "machine", aparelh: "machine",
  articulad: "plate", plate: "plate", loaded: "plate",
  smith: "smith", guiad: "smith",
  kettlebell: "kettlebell",
  elastic: "band", band: "band", faix: "band",
};

const EQUIP_OF_DEF: Partial<Record<Equipment, string>> = {
  barbell: "barbell", dumbbell: "dumbbell", machine: "machine", plate: "plate", kettlebell: "kettlebell", resistance_band: "band",
};

/** Light stemmer shared by both sides: plurals and o/a endings. */
function stem(w: string): string {
  let s = w;
  if (s.length > 4 && s.endsWith("es") && !s.endsWith("ses")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s")) s = s.slice(0, -1);
  if (s.length > 4 && (s.endsWith("o") || s.endsWith("a"))) s = s.slice(0, -1);
  return s;
}

const ATTACHMENT_WORDS = new Set(["cord", "rope"]);

/** "barra fixa" is an exercise, not the barbell. */
const PHRASES: Array<[RegExp, string]> = [
  [/\bbarra fixa\b/g, "barrafixa"],
  [/\bpull ?up\b/g, "barrafixa"],
  [/\bleg press\b/g, "legpress"],
  [/\bhack squat\b/g, "agachamento hack"],
  [/\bt[ -]?bar\b/g, "tbar"],
  // in Brazilian gyms "pulldown" alone is the straight-arm movement; the English "lat pulldown" is a "puxada"
  [/\blat pulldown\b/g, "puxada"],
  [/\bstiff\b/g, "stiff"],
];

interface Tokens {
  core: Set<string>;
  equip: Set<string>;
}

function tokenize(name: string): Tokens {
  let t = fold(name).replace(/[^a-z0-9]+/g, " ");
  for (const [re, rep] of PHRASES) t = t.replace(re, rep);
  const core = new Set<string>();
  const equip = new Set<string>();
  for (const w of t.split(" ")) {
    if (!w || STOP.has(w)) continue;
    const s = stem(w);
    const e = EQUIP_WORDS[s] ?? EQUIP_WORDS[w];
    if (e) equip.add(e);
    else core.add(s);
    // the rope is a cable attachment, but it also names a variant ("tríceps corda" is not the bar pushdown)
    if (ATTACHMENT_WORDS.has(s)) core.add("rope");
    // "crossover" names the cable station and the fly done on it
    if (s === "cross" || s === "crossover") core.add("crossover");
  }
  return { core, equip };
}

/** `explicit`: the candidate name itself states its equipment (not just inherited from the exercise). */
function similarity(q: Tokens, c: Tokens, explicit = true): number {
  if (q.core.size === 0 || c.core.size === 0) return 0;
  let overlap = 0;
  for (const w of q.core) if (c.core.has(w)) overlap++;
  if (overlap === 0) return 0;
  let score = 0.7 * (overlap / q.core.size) + 0.3 * (overlap / c.core.size);
  if (q.equip.size > 0 && c.equip.size > 0) {
    const shared = [...q.equip].some((e) => c.equip.has(e));
    // a different equipment is a different exercise: never good enough to be chosen without asking
    score += shared ? 0.1 : -0.45;
  } else if (q.equip.size !== c.equip.size) score -= q.equip.size === 0 && explicit ? 0.08 : 0.03;
  return score;
}

export interface ExerciseMatch {
  exercise: ExerciseDefinition;
  score: number;
}

/** Score at or above which the best candidate is chosen without asking. */
export const AUTO_MATCH_SCORE = 0.7;

/**
 * The exercise to preselect for a plan exercise, if one stands out: score at least AUTO_MATCH_SCORE and
 * clearly ahead of the next different candidate. Otherwise the review screen proposes a new exercise.
 */
export function autoMatch(matches: readonly ExerciseMatch[]): ExerciseDefinition | undefined {
  const [first, second] = matches;
  if (!first || first.score < AUTO_MATCH_SCORE) return undefined;
  if (second && first.score - second.score < 0.03) return undefined;
  return first.exercise;
}

/**
 * Library exercises that fit a plan exercise, best first. Every name of an exercise (English, Portuguese,
 * aliases) is tried against the full name and each alternative. `used` (exercise id -> times logged) favours
 * exercises the user actually does, so their history gives the weights.
 */
export function matchPlanExercise(
  ex: Pick<PlanExercise, "name" | "alternatives" | "notes">,
  library: readonly ExerciseDefinition[],
  used: ReadonlyMap<string, number> = new Map(),
  limit = 6,
): ExerciseMatch[] {
  const queries = [ex.name, ...ex.alternatives].map(tokenize);
  const results: ExerciseMatch[] = [];
  for (const def of library) {
    if (def.archived) continue;
    let best = 0;
    for (const n of [def.name, def.namePt ?? "", ...def.aliases]) {
      if (!n) continue;
      const c = tokenize(n);
      const explicit = c.equip.size > 0;
      const defEquip = EQUIP_OF_DEF[def.equipment];
      if (!explicit && defEquip) c.equip.add(defEquip);
      for (const q of queries) best = Math.max(best, similarity(q, c, explicit));
    }
    if (best <= 0.3) continue;
    const times = used.get(def.id) ?? 0;
    const bonus = times > 0 ? Math.min(0.08, 0.02 * Math.log2(1 + times)) : 0;
    results.push({ exercise: def, score: Math.round((best + bonus) * 1000) / 1000 });
  }
  // on a tie the user's own exercise comes first
  return results
    .sort((a, b) => b.score - a.score || Number(b.exercise.isCustom) - Number(a.exercise.isCustom) || a.exercise.name.localeCompare(b.exercise.name))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// New exercises and routines
// ---------------------------------------------------------------------------

const has = (s: string, ...words: string[]) => words.some((w) => s.includes(w));
/** Equipment written as a trailing noun, which the library puts in brackets ("Crucifixo (máquina)"). */
const EQUIP_NOUNS = new Set(["polia", "maquina", "halter", "halteres", "barra", "smith", "corda", "cabo"]);

/** Details for an exercise the library does not have, from its Portuguese (or English) name. */
export function inferPlanExercise(name: string): CustomExerciseInput {
  const n = fold(name);
  const equipment: Equipment = has(n, "articulad", "plate")
    ? "plate"
    : has(n, "maquina", "polia", "cabo", "cross", "pulley", "pulldown", "puxada", "panturrilha", "cadeira", "mesa", "leg press", "voador", "hack", "smith", "guiad", "machine", "cable")
      ? "machine"
      : has(n, "halter", "dumbbell")
        ? "dumbbell"
        : has(n, "barra fixa", "paralela", "flexao", "prancha")
          ? "none"
          : has(n, "barra", "stiff", "terra", "barbell")
            ? "barbell"
            : has(n, "kettlebell")
              ? "kettlebell"
              : has(n, "elastic", "band")
                ? "resistance_band"
                : "other";
  const primaryMuscle: Muscle = has(n, "panturrilha", "calf")
    ? "calves"
    : has(n, "abdutor", "abducao", "abduction")
      ? "abductors"
      : has(n, "adutor", "aducao", "adduction")
        ? "adductors"
        : has(n, "pelvic", "gluteo", "hip thrust", "coice", "glute")
          ? "glutes"
          : has(n, "flexora", "stiff", "terra romeno", "leg curl", "romanian")
            ? "hamstrings"
            : has(n, "agachamento", "leg press", "extensora", "hack", "afundo", "passada", "bulgaro", "horizontal", "squat", "lunge")
              ? "quadriceps"
              : has(n, "abdominal", "prancha", "infra", "crunch", "plank")
                ? "abdominals"
                : has(n, "triceps", "frances", "testa")
                  ? "triceps"
                  : has(n, "rosca", "biceps", "curl")
                    ? "biceps"
                    : has(n, "voador invertido", "crucifixo invers", "manguito", "elevacao lateral", "elevacao frontal", "desenvolvimento", "deltoide", "face pull", "lateral raise", "shoulder")
                      ? "shoulders"
                      : has(n, "puxada", "pulldown", "barra fixa", "pull", "high row", "lat ")
                        ? "lats"
                        : has(n, "remada", "row")
                          ? "upper_back"
                          : has(n, "encolhimento", "shrug")
                            ? "traps"
                            : has(n, "supino", "crucifixo", "voador", "crossover", "peck", "flexao", "bench", "chest", "fly")
                              ? "chest"
                              : has(n, "lombar", "hiperextens")
                                ? "lower_back"
                                : "other";
  const kind: ExerciseKind = equipment === "none" && primaryMuscle !== "abdominals" ? "bodyweight_reps" : equipment === "none" ? "reps_only" : "weight_reps";
  // "Desenvolvimento máquina" -> "Desenvolvimento (máquina)": the library's style, and the glossary can translate it
  const ws = sentenceCase(name).split(" ");
  const last = ws[ws.length - 1] ?? "";
  const before = fold(ws[ws.length - 2] ?? "");
  const display = ws.length > 1 && EQUIP_NOUNS.has(fold(last)) && !STOP.has(before) && before !== "ou" && !/\(/.test(name) ? `${ws.slice(0, -1).join(" ")} (${last})` : sentenceCase(name);
  const names = bilingualExerciseName(display);
  const pt = names.pt;
  const en = names.en;
  return {
    name: en.slice(0, LIMITS.maxCustomExerciseName),
    namePt: pt.slice(0, LIMITS.maxCustomExerciseName),
    kind,
    equipment,
    primaryMuscle,
    aliases: [display].filter((x) => x !== en && x !== pt),
  };
}

/** Prescribed sets of a plan exercise: N sets (cluster sets when the technique is "Cluster", else normal) with the rep range (or the single rep count). */
export function planSets(ex: Pick<PlanExercise, "sets" | "repMin" | "repMax" | "technique">): PrescribedSet[] {
  const target =
    ex.repMin === undefined ? {} : ex.repMax !== undefined && ex.repMax !== ex.repMin ? { repRange: { min: ex.repMin, max: ex.repMax } } : { reps: ex.repMin };
  const type = /^cluster$/i.test(ex.technique?.trim() ?? "") ? ("cluster" as const) : ("normal" as const);
  return Array.from({ length: ex.sets }, () => ({ type, target: { ...target } }));
}

/**
 * Exercise notes for a routine built from the plan: the rep target goes first, so it survives even when the logged
 * reps do not show it ("5-9 reps (effort) - Control the arm"). `effort` is the intensity guidance shown after a
 * rep target; exercises without one (a method such as "CLUSTER") keep their notes as written.
 */
export function planNotes(ex: Pick<PlanExercise, "notes" | "repMin" | "repMax">, effort?: string): string {
  const target = ex.repMin === undefined ? "" : ex.repMax !== undefined && ex.repMax !== ex.repMin ? `${ex.repMin}-${ex.repMax} reps` : `${ex.repMin} reps`;
  const head = target && effort ? `${target} (${effort})` : target;
  return [head, ex.notes].filter(Boolean).join(" - ");
}

/** One routine of a reviewed plan: each exercise already resolved to a library (or new) exercise id. */
export function planRoutineInput(
  routine: { name: string; exercises: Array<PlanExercise & { exerciseId: string }> },
  restSeconds: number,
  folderId?: string,
  effort?: string,
): NewRoutineInput {
  return {
    name: routine.name.trim().slice(0, LIMITS.maxTitle),
    ...(folderId ? { folderId } : {}),
    exercises: routine.exercises.map((e) => ({
      exerciseId: e.exerciseId,
      restSeconds,
      notes: planNotes(e, effort).slice(0, LIMITS.maxExerciseNotes),
      sets: planSets(e),
    })),
  };
}
