import type { CustomExerciseInput, ExerciseDefinition } from "./catalog";
import { bilingualExerciseName } from "./exerciseNames";
import type { NewRoutineInput, PrescribedSet } from "./planning";
import { readPlanPages, type PlanLine, type PlanPage, type PlanRow } from "./planLayout";
import { findSpecs, fold, hasSpec, heading, isEnd, isExerciseLine, isGroupTitle, isSchemeLine, LETTER, LIST_MARKER, restInNote, sentenceCase, type Spec } from "./planScheme";
import { LIMITS, type Equipment, type ExerciseKind, type Muscle, type RepRange } from "./types";

export { sentenceCase };
export type { PlanPage };

// Import of a written training plan (for example the PDF a personal trainer sends): sections such as
// "TREINO A" followed by exercises written as "NAME (notes) 3X 6-10" or laid out in a table. Pure: works on the
// text that the app extracts from the file. Nothing is saved here; the user reviews every match first.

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
  /** One rep target per set, when they differ ("4x12/10/8/6"). */
  setReps?: RepRange[];
  /** Seconds each set is held ("3x 30s"), in place of reps. */
  duration?: RepRange;
  /** Rest written for this exercise, in seconds; the others use the plan's. */
  restSeconds?: number;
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

/** "Página 2", "Pág. 2 de 5", "Page 2 of 5", "2 / 5": page numbers, left out wherever they are (not a bare number). */
const PAGE_NUMBER = /^\s*(?:(?:p[aá]g(?:ina)?|page)\.?\s*\d{1,3}(?:\s*(?:de|of|\/)\s*\d{1,3})?|\d{1,3}\s*(?:\/|de|of)\s*\d{1,3})\s*$/i;
export const isPageNumber = (line: string): boolean => PAGE_NUMBER.test(line);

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

/** Longer than any exercise name: a paragraph that happens to state a scheme. */
const MAX_NAME = 90;
/** "Realizar 2 séries de 15 repetições": an instruction, not an exercise. */
const INSTRUCTION = /^(?:realizar?|realize|fazer|fa[cç]a|execut(?:ar|e)|repetir|repita|perform|do)$/i;

function buildExercise(text: string, spec: Spec): PlanExercise | undefined {
  const raw = text.replace(/\s+/g, " ").trim().replace(/^[+&\-–—|:;,.]+\s*/, "").replace(LIST_MARKER, "").trim();
  if (!/[A-Za-zÀ-ÿ]/.test(raw)) return undefined;
  const { name: bare, notes } = splitNotes(raw);
  // "NAME, qualifier" -> the qualifier is a note ("halter ou barra guiada", "banco afastado")
  const comma = bare.indexOf(",");
  const name = (comma >= 0 ? bare.slice(0, comma) : bare).replace(/[\s:;.\-–—|]+$/, "").trim();
  const qualifier = comma >= 0 ? bare.slice(comma + 1).trim() : "";
  if (!name || name.length > MAX_NAME || INSTRUCTION.test(name)) return undefined;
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
  if (spec.setReps) ex.setReps = spec.setReps;
  if (spec.duration) ex.duration = spec.duration;
  if (spec.technique) ex.technique = spec.technique;
  return ex;
}

/** An exercise from a table row; its source shows the cells as "Supino reto 3X 6-8". */
function rowExercise(row: PlanRow): PlanExercise | undefined {
  const ex = buildExercise(row.name, row.spec);
  if (!ex) return undefined;
  const target = planTarget(ex) || ex.technique;
  ex.source = `${row.name} ${ex.sets}${target ? ` x ${target}` : ""}`;
  ex.notes = [ex.notes, ...row.notes].filter(Boolean).join("\n");
  if (row.restSeconds !== undefined) ex.restSeconds = row.restSeconds;
  return ex;
}

/** Another scheme right after one ("1x15 2x12 1x10") adds sets to the same exercise. */
function addSets(ex: PlanExercise, spec: Spec): void {
  if (ex.repMin === undefined || spec.min === undefined || ex.sets + spec.sets > 20) return;
  const each = (n: number, reps: RepRange) => Array.from({ length: n }, () => ({ ...reps }));
  ex.setReps = [...(ex.setReps ?? each(ex.sets, { min: ex.repMin, max: ex.repMax ?? ex.repMin })), ...(spec.setReps ?? each(spec.sets, { min: spec.min, max: spec.max ?? spec.min }))];
  ex.sets += spec.sets;
  ex.repMin = Math.min(ex.repMin, spec.min);
  ex.repMax = Math.max(ex.repMax ?? ex.repMin, spec.max ?? spec.min);
  ex.source = `${ex.source} ${spec.text}`;
}

/** Moves the rest written among an exercise's remarks to its own field. */
function takeRest(ex: PlanExercise): void {
  if (ex.technique && ex.repMin === undefined) return; // "Cluster, descanso 20 s": part of the method
  const kept: string[] = [];
  for (const note of ex.notes.split("\n")) {
    const rest = restInNote(note);
    if (rest && ex.restSeconds === undefined) ex.restSeconds = rest.seconds;
    if (!rest?.only) kept.push(note);
  }
  ex.notes = kept.join("\n");
}

/** Parses the exercises of one stretch of text (its lines joined), adding them to `out`. */
function parseText(text: string, out: PlanExercise[], unread: string[]): void {
  let cursor = 0;
  // Brackets right after a scheme explain that exercise ("1X CLUSTER (CARGA 6-8, ...)").
  const attach = (s: string): string => {
    const prev = out[out.length - 1];
    for (let p = takeParenthetical(s); prev && p.paren !== undefined; p = takeParenthetical(s)) {
      if (p.paren) {
        prev.notes = [prev.notes, sentenceCase(p.paren)].filter(Boolean).join("\n");
        prev.source = `${prev.source} (${p.paren})`;
      }
      s = p.rest;
    }
    return s;
  };
  for (const m of findSpecs(text)) {
    let before = attach(text.slice(cursor, m.start));
    // A new list item starts the exercise; what came before it was something else.
    const item = before.search(/\n[ \t]*(?:[•●○▪■]|\d{1,2}[.)]\s)[^\n]*(?:\n(?![ \t]*(?:[•●○▪■]|\d{1,2}[.)]\s))[^\n]*)*$/);
    if (item > 0 && before.slice(0, item).trim()) {
      unread.push(before.slice(0, item).trim());
      before = before.slice(item);
    }
    cursor = m.end;
    const prev = out[out.length - 1];
    const ex = buildExercise(before, m);
    if (ex) out.push(ex);
    else if (prev && /^[\s+,;/|&e-]*$/.test(before)) addSets(prev, m);
    else if (before.trim()) unread.push(before.trim());
  }
  const tail = attach(text.slice(cursor));
  if (tail.trim()) unread.push(tail.trim());
}

/** Rest stated before the first exercise of a workout ("Descanso: 60 s") holds for all of it. */
const sectionRest = (line: string) => restInNote(line.replace(/^\(|\)$/g, ""));

/** Parses the exercises of one section. */
function parseSection(lines: readonly PlanLine[], unread: string[]): PlanExercise[] {
  const out: PlanExercise[] = [];
  let text: string[] = [];
  let rest: number | undefined;
  const flush = () => {
    if (text.length > 0) parseText(text.join("\n"), out, unread);
    text = [];
  };
  lines.forEach((line, i) => {
    if (line.row) {
      flush();
      const ex = rowExercise(line.row);
      if (ex) out.push(ex);
      return;
    }
    const between = text.length === 0 || hasSpec(text[text.length - 1]!) || /\)$/.test(text[text.length - 1]!);
    const next = lines[i + 1];
    // "PEITO" above the chest exercises of the workout
    if (between && next && isGroupTitle(line.text.replace(/:$/, "")) && !hasSpec(line.text) && !isSchemeLine(next.text)) return;
    const stated = out.length === 0 && text.length === 0 ? sectionRest(line.text) : undefined;
    if (stated?.only) rest = stated.seconds;
    else text.push(line.text);
  });
  flush();
  for (const ex of out) {
    takeRest(ex);
    if (rest !== undefined && ex.restSeconds === undefined) ex.restSeconds = rest;
  }
  return out;
}

const REMARK = /^\s*[-–•*●▪]?\s*(?:(?:obs|nota|dica|carga|peso|cad[eê]ncia|t[eé]cnica|m[eé]todo|execu[cç][aã]o|tempo|rpe|rir|descanso|intervalo|rest|pausa|tempo de descanso)\s*[.:]|(?:descanso|intervalo|rest)\s+(?:de\s+)?\d)/i;
/** What follows a scheme on its line and belongs to that exercise: "- 60s", "cada perna", "com pausa", "| RIR 2". */
const TRAILING_REMARK = new RegExp(`^\\s*(?:[-–—|,;:•·/@]|\\+\\s*\\d|\\d|[a-zà-ÿ]|(?:com|cada|carga|descanso|intervalo|rest|rir|rpe|obs|int)(?![${LETTER}]))`);
const bracket = (s: string) => `(${s.replace(/^[\s\-–—|,;:•·●▪/@]+/, "").replace(/[()]/g, " ").replace(/\s+/g, " ").trim()})`;

/** "Séries: 4" / "4 séries" on one line and the reps on the next. */
const SETS_ONLY = /^\s*(?:s[ée]ries?|sets?)\s*:?\s*\d{1,2}\s*$|(?:^|\s)\d{1,2}\s*(?:s[ée]ries|sets?)\s*$/i;
const REPS_ONLY = /^\s*(?:(?:repeti[cç][oõ]es|reps?)\s*:?\s*\d|\d{1,3}(?:\s*(?:-|–|a|à|\/)\s*\d{1,3})*\s*(?:repeti[cç][oõ]es|reps?)(?![A-Za-zÀ-ÿ]))/i;

/** Evens out the ways of writing an exercise, so that each reads "name, scheme, (remarks)". */
function tidyLines(source: readonly PlanLine[]): PlanLine[] {
  const joined: PlanLine[] = [];
  for (const line of source) {
    const last = joined[joined.length - 1];
    if (last && !last.row && !line.row && SETS_ONLY.test(last.text) && REPS_ONLY.test(line.text)) {
      const at = last.text.search(/(?:s[ée]ries?|sets?)\s*:?\s*\d{1,2}\s*$|\d{1,2}\s*(?:s[ée]ries|sets?)\s*$/i);
      const sets = /\d{1,2}/.exec(last.text.slice(at))![0];
      joined[joined.length - 1] = { text: `${last.text.slice(0, at)}${sets}X ${line.text.trim().replace(/^[^\d]+/, "")}` };
    } else joined.push(line);
  }

  // "4x12 Supino reto": the scheme comes first all through the plan
  const schemeFirst = (l: PlanLine) => {
    if (l.row) return undefined;
    const text = l.text.replace(LIST_MARKER, "");
    const [spec, second] = findSpecs(text);
    if (!spec || second || spec.start !== 0) return undefined;
    const name = text.slice(spec.end).replace(/^[\s\-–—|:.,]*(?:(?:de|of)\s+)?/i, "");
    return new RegExp(`^[${LETTER}]{3}`).test(name) && !REMARK.test(name) && !/^(?:com|cada|carga|por)\b/i.test(name) ? `${name} ${spec.text}` : undefined;
  };
  const flipped = joined.map(schemeFirst);
  const count = flipped.filter(Boolean).length;
  const flip = count >= 2 && count > joined.filter((l) => l.row || isExerciseLine(l.text)).length;
  const lines = flip ? joined.map((l, i) => (flipped[i] ? { text: flipped[i]! } : l)) : joined;

  const out: PlanLine[] = [];
  let remark = false;
  lines.forEach((line, i) => {
    const { text } = line;
    if (line.row || heading(text) || isEnd(text)) {
      remark = false;
      out.push(line);
      return;
    }
    if (remark && /^\s*[a-zà-ÿ(]/.test(text) && !hasSpec(text)) {
      const last = out[out.length - 1]!;
      last.text = `${last.text.slice(0, -1)} ${bracket(text).slice(1)}`;
      return;
    }
    const specs = findSpecs(text);
    if (specs.length === 0 && REMARK.test(text)) {
      remark = true;
      out.push({ text: bracket(text) });
      return;
    }
    remark = false;
    const end = specs[specs.length - 1]?.end;
    const tail = end === undefined ? "" : text.slice(end);
    const next = lines[i + 1];
    if (end !== undefined && TRAILING_REMARK.test(tail) && !(next && !next.row && isSchemeLine(next.text)) && /[\dA-Za-zÀ-ÿ]/.test(tail)) {
      out.push({ text: `${text.slice(0, end)} ${bracket(tail)}` });
    } else out.push(line);
  });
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

interface MarkedLine extends PlanLine {
  /** Repeated at the edge of most pages. */
  noise: boolean;
  /** The next line of the page is a set scheme with no name before it ("2X 8-12"): this line is its exercise. */
  schemeNext: boolean;
}

/** Lines of every page, without page numbers, each marked as page noise or not. */
function markLines(pages: readonly PlanLine[][]): MarkedLine[] {
  const noise = repeatedLines(pages.map((page) => page.map((l) => l.text)));
  return pages.flatMap((page) => {
    const lines = tidyLines(page.filter((l) => !isPageNumber(l.text)));
    return lines.map((line, i) => {
      const next = lines[i + 1];
      return { ...line, noise: !line.row && noise.has(fold(line.text).trim()), schemeNext: next !== undefined && !next.row && isSchemeLine(next.text) };
    });
  });
}

/** Text without its repeats, in reading order. */
const unique = (lines: readonly string[]) => [...new Map(lines.map((l) => [fold(l).trim(), l.trim()] as const)).values()];

const REST = /(?:descans\w*|intervalo|rest)[\s:]+(?:de\s+|entre\s+(?:as\s+)?(?:s[ée]ries\s*:?\s*)?(?:deve\s+ser\s+)?(?:de\s+)?)?(\d{1,3})\s*(s|seg\w*|"|''|min\w*)?\s*(?:(?:a|e|-|–|\/|até|ate)\s*(\d{1,3})\s*(s|seg\w*|"|''|min\w*)?)?/i;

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
  lines: PlanLine[];
}

const CAPITAL = /^[A-ZÀ-ÖØ-Þ]/;

/**
 * Plans without "Treino A" style headings ("PUSH | Peito e tríceps", "Superiores"): a short line that starts with
 * a capital, has no scheme and no list marker, and is followed by an exercise written on one line with its scheme;
 * or a muscle group or split followed by an exercise whose scheme is on the line below.
 */
function implicitSections(lines: readonly PlanLine[]): { sections: Section[]; outside: string[] } {
  const sections: Section[] = [];
  const outside: string[] = [];
  let current: Section | undefined;
  let closed: Section | undefined;
  lines.forEach((line, i) => {
    const t = line.text.trim();
    const [next, after] = [lines[i + 1], lines[i + 2]];
    const opens =
      !line.row && t.length <= 60 && CAPITAL.test(t) && !LIST_MARKER.test(t) && !hasSpec(t) && next !== undefined &&
      (isExerciseLine(next.text) || (isGroupTitle(t.replace(/:$/, "")) && !hasSpec(next.text) && after !== undefined && isSchemeLine(after.text)));
    if (opens) {
      current = { name: sentenceCase(t.replace(/:$/, "")), lines: [] };
      sections.push(current);
      closed = undefined;
    } else if (isEnd(line.text)) {
      closed = current ?? closed;
      current = undefined;
      outside.push(line.text);
    } else if (current) current.lines.push(line);
    else if (closed && isExerciseLine(line.text)) {
      current = closed;
      current.lines.push(line);
    } else outside.push(line.text);
  });
  return { sections, outside };
}

/** A list of exercises with no title at all is one workout; fewer lines than this are not a plan. */
const MIN_UNTITLED = 3;
function untitledSection(lines: readonly PlanLine[]): Section[] {
  const isExercise = (l: PlanLine | undefined, next: PlanLine | undefined) => !!l && (!!l.row || isExerciseLine(l.text) || (!!next && !next.row && isSchemeLine(next.text)));
  const found = lines.map((l, i) => isExercise(l, lines[i + 1]));
  if (found.filter(Boolean).length < MIN_UNTITLED) return [];
  const end = lines.findIndex((l, i) => i > found.indexOf(true) && isEnd(l.text) && !found.slice(i).includes(true));
  return [{ name: "Treino", lines: lines.slice(found.indexOf(true), end < 0 ? undefined : end) }];
}

/** A workout printed twice is kept once; different ones with the same title are numbered. */
function distinct(routines: readonly PlanRoutine[]): PlanRoutine[] {
  const seen = new Map<string, string[]>();
  return routines.flatMap((r) => {
    const content = JSON.stringify(r.exercises);
    const same = seen.get(r.name) ?? [];
    if (same.includes(content)) return [];
    seen.set(r.name, [...same, content]);
    return [same.length === 0 ? r : { ...r, name: `${r.name.slice(0, LIMITS.maxTitle - 5)} (${same.length + 1})` }];
  });
}

/** Routines of the sections that have exercises; text of the others (schedules, cardio, rules) counts as outside. */
function readSections(sections: readonly Section[], outside: string[]): { routines: PlanRoutine[]; unread: string[] } {
  const unread: string[] = [];
  const routines: PlanRoutine[] = [];
  for (const s of sections) {
    const local: string[] = [];
    const exercises = parseSection(s.lines, local);
    if (exercises.length === 0) {
      outside.push(...s.lines.map((l) => l.text));
      continue;
    }
    unread.push(...local);
    routines.push({ name: s.name.slice(0, LIMITS.maxTitle), exercises: exercises.slice(0, LIMITS.maxExercises) });
  }
  return { routines: distinct(routines), unread };
}

/**
 * Reads a training plan from its pages: lines of text, or lines with the position of each piece of text, which is
 * what lets tables and workouts side by side be read. A section starts at a heading such as "TREINO A" (also
 * "Rotina 1", "Dia B", "Workout A", or a weekday: "SEGUNDA — PUSH") and ends at the next heading or at a closing
 * heading ("Considerações"). When no such heading leads to exercises, short title lines right above exercise lines
 * are taken as headings instead, and a plan with no title at all is one workout. Text outside sections is only used to find the rest interval.
 */
export function parseTrainingPlan(pages: readonly (readonly string[] | PlanPage)[]): ParsedPlan {
  const all = markLines(readPlanPages(pages));
  const sections: Section[] = [];
  let outside: string[] = [];
  let current: Section | undefined;
  // The section a closing line ended: an exercise right after the closing line ("Cardio 10 min de aquecimento",
  // then "Supino 3x10") shows the line was a note inside the workout, so the section goes on.
  let closed: Section | undefined;
  // Page noise left out of the workouts. A line right before a scheme of its own is the exercise's name (a
  // warm-up that opens every workout), not noise, so it stays when it is inside a section.
  const dropped: string[] = [];
  for (const line of all) {
    const { text } = line;
    if (line.noise && !(current && line.schemeNext)) {
      if (current) dropped.push(text);
      continue;
    }
    const h = line.row ? undefined : heading(text);
    if (h) {
      current = { name: h.title, lines: h.carry ? [{ text: h.carry }] : [] };
      sections.push(current);
      closed = undefined;
      continue;
    }
    if (isEnd(text)) {
      closed = current ?? closed;
      current = undefined;
      outside.push(text);
      continue;
    }
    if (current) current.lines.push(line);
    else if (closed && isExerciseLine(text)) {
      current = closed;
      current.lines.push(line);
    } else outside.push(text);
  }
  let read = readSections(sections, outside);
  let left = dropped;
  if (read.routines.length === 0) {
    const kept = all.filter((l) => !l.noise || l.schemeNext);
    const implicit = implicitSections(kept);
    outside = implicit.outside;
    read = readSections(implicit.sections, outside);
    if (read.routines.length === 0) read = readSections(untitledSection(kept), outside);
    left = all.filter((l) => l.noise && !l.schemeNext).map((l) => l.text);
  }
  const rest = restFrom(outside.join(" ")) ?? restFrom(read.unread.join(" "));
  // What was left out is shown too, so a name that was taken for page noise can be added back in the review.
  const unread = read.routines.length > 0 ? [...read.unread, ...unique(left)] : read.unread;
  return { routines: read.routines, ...(rest !== undefined ? { restSeconds: rest } : {}), unread };
}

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
  [/\blat pull ?down\b/g, "puxada"],
  [/\bpull down\b/g, "pulldown"],
  [/\b(?:puxada (?:frontal|alta$|pela frente)|pulley (?:costas|frente|frontal))/g, "puxada frente"],
  [/\b(crucifixo|rosca|voador) invertid[oa]\b/g, "$1 inverso"],
  [/\b(?:triceps )?rosca francesa\b|\btriceps francesa\b/g, "triceps frances"],
  [/\bremada em pe\b/g, "remada alta"],
  [/\bstiff\b/g, "stiff"],
];

interface Tokens {
  core: Set<string>;
  equip: Set<string>;
}

function tokenize(name: string): Tokens {
  let t = fold(name).replace(/[^a-z0-9]+/g, " ").trim();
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

/** What a gym means by a name written without its equipment, where the library has several equally good matches. */
const USUAL_EXERCISE: Record<string, string> = {
  "supino": "lib:barbell-bench-press",
  "supino reto": "lib:barbell-bench-press",
  "supino inclinado": "lib:incline-barbell-bench-press",
  "crucifixo": "lib:dumbbell-fly",
  "crucifixo inclinado": "lib:incline-dumbbell-fly",
  "desenvolvimento": "lib:overhead-press-dumbbell",
  "remada unilateral": "lib:dumbbell-row",
  "rosca scott": "lib:ez-preacher-curl",
  "rosca inversa": "lib:reverse-curl",
  "rosca invertida": "lib:reverse-curl",
  "agachamento": "lib:back-squat",
  "elevacao pelvica": "lib:hip-thrust",
  "pullover": "lib:dumbbell-pullover",
  "good morning": "lib:good-morning",
  "bench press": "lib:barbell-bench-press",
  "incline bench press": "lib:incline-barbell-bench-press",
  "squat": "lib:back-squat",
  "deadlift": "lib:deadlift-barbell",
  "overhead press": "lib:overhead-press-barbell",
  "shoulder press": "lib:overhead-press-dumbbell",
  "lateral raise": "lib:lateral-raise-dumbbell",
  "standing calf raise": "lib:standing-calf-raise",
  "goblet squat": "lib:goblet-squat",
};

/**
 * Settles a tie over a name with no equipment ("Supino reto"): the version the person logs most, then one they
 * created, then the usual one. Equipment written anywhere in the plan's text leaves the choice to the person.
 */
function settleTie(ex: Pick<PlanExercise, "name" | "alternatives" | "notes">, results: ExerciseMatch[], used: ReadonlyMap<string, number>): void {
  const usual = USUAL_EXERCISE[words(ex.name).join(" ")];
  if (!usual || ex.alternatives.length > 0 || words(ex.notes).some(isEquipmentWord)) return;
  const best = Math.max(...results.map((r) => r.score));
  const times = (r: ExerciseMatch) => used.get(r.exercise.id) ?? 0;
  const tied = results.filter((r) => r.exercise.id === usual || r.score >= best - 0.1);
  const chosen =
    tied.filter((r) => times(r) > 0).sort((a, b) => times(b) - times(a))[0] ?? tied.find((r) => r.exercise.isCustom) ?? tied.find((r) => r.exercise.id === usual);
  if (chosen) chosen.score = Math.round((best + 0.05) * 1000) / 1000;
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
  settleTie(ex, results, used);
  // on a tie the user's own exercise comes first
  return results
    .sort((a, b) => b.score - a.score || Number(b.exercise.isCustom) - Number(a.exercise.isCustom) || a.exercise.name.localeCompare(b.exercise.name))
    .slice(0, limit);
}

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

const repsText = (r: RepRange) => (r.min === r.max ? `${r.min}` : `${r.min}-${r.max}`);

/** The target as written in notes: "6-10 reps", "12/10/8 reps", "30-45 s"; empty for a method. */
export function planTarget(ex: Pick<PlanExercise, "repMin" | "repMax" | "setReps" | "duration">): string {
  if (ex.duration) return `${repsText(ex.duration)} s`;
  if (ex.repMin === undefined) return "";
  return `${ex.setReps ? ex.setReps.map(repsText).join("/") : repsText({ min: ex.repMin, max: ex.repMax ?? ex.repMin })} reps`;
}

/** Prescribed sets of a plan exercise: N sets (cluster sets when the technique is "Cluster", else normal) with the rep range (or the single rep count, or the time to hold). */
export function planSets(ex: Pick<PlanExercise, "sets" | "repMin" | "repMax" | "setReps" | "duration" | "technique">): PrescribedSet[] {
  const type = /^cluster$/i.test(ex.technique?.trim() ?? "") ? ("cluster" as const) : ("normal" as const);
  return Array.from({ length: ex.sets }, (_, i) => {
    if (ex.duration) return { type, target: { durationSeconds: ex.duration.min } };
    if (ex.repMin === undefined) return { type, target: {} };
    const { min, max } = ex.setReps?.[i] ?? { min: ex.repMin, max: ex.repMax ?? ex.repMin };
    return { type, target: min === max ? { reps: min } : { repRange: { min, max } } };
  });
}

/**
 * Exercise notes for a routine built from the plan: the rep target goes first, so it survives even when the logged
 * reps do not show it ("5-9 reps (effort) - Control the arm"). `effort` is the intensity guidance shown after a
 * rep target; exercises without one (a method such as "CLUSTER", or a time) keep their notes as written.
 */
export function planNotes(ex: Pick<PlanExercise, "notes" | "repMin" | "repMax" | "setReps" | "duration">, effort?: string): string {
  const target = planTarget(ex);
  const head = target && effort && !ex.duration ? `${target} (${effort})` : target;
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
      restSeconds: e.restSeconds ?? restSeconds,
      notes: planNotes(e, effort).slice(0, LIMITS.maxExerciseNotes),
      sets: planSets(e),
    })),
  };
}
