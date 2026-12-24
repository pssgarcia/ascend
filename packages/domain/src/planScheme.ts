import type { RepRange } from "./types";

// The vocabulary of a written training plan: set schemes, rest times, workout headings. Works on plain text and is
// shared by the line reader (planImport.ts) and the table reader (planLayout.ts).

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export const LETTER = "A-Za-zÀ-ÖØ-öø-ÿ";

/** "MANGUITO POLIA" -> "Manguito polia"; text that is not all caps is kept as written. */
export function sentenceCase(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t !== t.toUpperCase()) return t;
  const lower = t.toLocaleLowerCase("pt-BR");
  return lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1);
}

/** "1. ", "2) ", "01 - ", "• ", "A1. ": what a list puts before an exercise. */
export const LIST_MARKER = /^\s*(?:(?:\d{1,2}|[A-H]\d)\s*(?:[ºª°]\s*)?[.)\-–:]\s*(?=[^\d\s])|[A-H]\d\s+|[-–•*·●○▪■□◦‣➢➤►▶✓✔]\s*|[a-z]\)\s+)/i;

// --- set schemes ---

export interface Spec {
  start: number;
  end: number;
  text: string;
  sets: number;
  min?: number;
  max?: number;
  /** One rep target per set, when the plan writes them apart ("4x12/10/8/6"). */
  setReps?: RepRange[];
  /** Sets held for a time ("3x 30s"), in seconds. */
  duration?: RepRange;
  technique?: string;
}

const SETS_WORD = "(?:s[ée]ries?|sets?)";
const REPS_WORD = `(?:repeti[cç](?:[oõ]es|[aã]o)|repetitions?|reps?)(?![${LETTER}])\\.?`;
/**
 * What announces a scheme: "3x", "3 séries de", "3 sets x", "4 séries | ", "Séries: 3 Repetições:".
 * Groups: 1 the character before (no lookbehind: Hermes), 2 sets, 3 sets (labelled form).
 */
const HEAD_SOURCE =
  `(^|[^${LETTER}\\d])` +
  `(?:(\\d{1,2})\\s*(?:[x×]\\s*|${SETS_WORD}(?![${LETTER}])\\s*(?:[x×:|•·,;/\\-–—]\\s*)?(?:(?:de|of|com|with)\\s+)?)(?:${REPS_WORD}\\s*[:=]\\s*)?` +
  `|${SETS_WORD}\\s*[:=]\\s*(\\d{1,2})[\\s|•·,;/\\-–—]*${REPS_WORD}\\s*[:=]?\\s*)`;

const TO = "(?:-|–|—|\\/|a|à|ate|até|to)";
const NOT_IN_WORD = `(?![${LETTER}\\d])`;
const REP_LIST = new RegExp(`^\\(?\\s*(\\d{1,3}(?:\\s*([/,\\-–+])\\s*\\d{1,3})(?:\\s*\\2\\s*\\d{1,3})+)\\s*\\)?(?:\\s*${REPS_WORD})?${NOT_IN_WORD}`, "i");
const REP_PAIR = new RegExp(`^(\\d{1,3})\\s*\\/\\s*(\\d{1,3})(?:\\s*${REPS_WORD})?${NOT_IN_WORD}`, "i");
const REP_RANGE = new RegExp(`^(\\()?\\s*(\\d{1,3})(?:\\s*${TO}\\s*(\\d{1,3}))?(?:\\s*${REPS_WORD})?(?:\\s*\\))?`, "i");
const METHOD = new RegExp(`^(?:at[ée]\\s+(?:a\\s+|o\\s+)?|to\\s+)?(cluster|falha|failure|m[aá]x(?:imo|ima)?|amrap|drop[\\s-]?set|rest[\\s-]?pause)${NOT_IN_WORD}(?:\\s*${REPS_WORD})?`, "i");
const TIME_UNIT = new RegExp(`^\\s*(s|segs?\\.?|segundos?|secs?|seconds?|min|mins|minutos?|minutes?|"|”|''|’’|´´|″)${NOT_IN_WORD}`, "i");
const NOT_REPS = new RegExp(`^\\s*(?:(?:kg|kgs|lbs?|km|m)(?![${LETTER}])|%)`, "i");

const isMinutes = (unit: string) => /^m/i.test(unit);
const range = (a: number, b = a): RepRange => ({ min: Math.min(a, b), max: Math.max(a, b) });

type Target = Pick<Spec, "min" | "max" | "setReps" | "duration" | "technique">;

/** The target of a scheme at the start of `s` ("10-12", "12/10/8", "30s", "falha"), and how much of `s` it takes. */
export function readTarget(s: string, sets?: number): (Target & { length: number }) | undefined {
  const list = REP_LIST.exec(s) ?? (sets === 2 ? REP_PAIR.exec(s) : null);
  if (list && !TIME_UNIT.test(s.slice(list[0].length)) && !NOT_REPS.test(s.slice(list[0].length))) {
    const reps = (list[0].match(/\d{1,3}/g) ?? []).map(Number);
    const all = range(Math.min(...reps), Math.max(...reps));
    const each = sets === undefined || sets === reps.length ? { setReps: reps.map((n) => range(n)) } : {};
    return { ...all, ...each, length: list[0].length };
  }
  const m = REP_RANGE.exec(s);
  if (m && Number(m[2]) > 0) {
    const after = s.slice(m[0].length);
    const r = range(Number(m[2]), Number(m[3] ?? m[2]));
    const unit = TIME_UNIT.exec(after);
    if (unit) {
      const k = isMinutes(unit[1]!) ? 60 : 1;
      return { duration: { min: r.min * k, max: r.max * k }, length: m[0].length + unit[0].length };
    }
    if (!NOT_REPS.test(after) && !new RegExp(`^[${LETTER}\\d]`).test(after)) return { ...r, length: m[0].trimEnd().length };
    return undefined;
  }
  const t = METHOD.exec(s);
  return t ? { technique: sentenceCase(t[1]!), length: t[0].length } : undefined;
}

export function findSpecs(text: string): Spec[] {
  const re = new RegExp(HEAD_SOURCE, "gi");
  const out: Spec[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const sets = Number(m[2] ?? m[3]);
    const at = m.index + m[0].length;
    const target = sets > 0 ? readTarget(text.slice(at), sets) : undefined;
    if (!target) {
      // Not a scheme: look again from right after the number, so "5x 3x10" still finds the second one.
      re.lastIndex = m.index + Math.max(1, m[1]!.length + 1);
      continue;
    }
    const { length, ...rest } = target;
    const start = m.index + m[1]!.length;
    const end = at + length;
    out.push({ start, end, text: text.slice(start, end).trim(), sets, ...rest });
    re.lastIndex = end;
  }
  return out;
}

export const hasSpec = (s: string) => findSpecs(s).length > 0;

const hasWord = (s: string) => new RegExp(`[${LETTER}]{2}`).test(s);

/** A line with an exercise name and its scheme ("• Remada baixa — 2 × 10–12"), not a scheme alone. */
export function isExerciseLine(line: string): boolean {
  const spec = findSpecs(line)[0];
  return !!spec && hasWord(line.slice(0, spec.start).replace(LIST_MARKER, ""));
}

/** A scheme with no name before it ("2X 8-12"). */
export const isSchemeLine = (line: string) => hasSpec(line) && !isExerciseLine(line);

// --- rest ---

const SEC = `(?:s|segs?\\.?|segundos?|secs?|seconds?|"|”|''|’’|´´|″)`;
const MIN = `(?:min|mins|minutos?|minutes?|m|'|’|´|′)`;
const REST_WORD = "(?:tempo\\s+de\\s+)?(?:descanso|descansar|intervalo|rest|pausa|int\\.|desc\\.)";
/** Groups: 1-2 minutes and seconds ("1min30s", 1'30", "1:30"), 3 value, 4 unit, 5 second value, 6 unit. */
const TIME_SOURCE = `(?:(\\d)\\s*(?:${MIN}|:)\\s*(?:e\\s*)?(\\d{2})(?:\\s*${SEC})?|(\\d{1,3})\\s*(${SEC}|${MIN})?(?:\\s*(?:-|–|—|\\/|a|e|à|até|ate|to)\\s*(\\d{1,3})\\s*(${SEC}|${MIN})?)?)(?![${LETTER}\\d])`;

function secondsOf(m: RegExpExecArray, at: number): { seconds: number; unit: boolean } | undefined {
  const [min, sec, a, ua, b, ub] = [1, 2, 3, 4, 5, 6].map((i) => m[at + i - 1]);
  let value: number;
  if (min !== undefined) value = Number(min) * 60 + Number(sec);
  else {
    const minutes = (u: string | undefined) => !!u && new RegExp(`^${MIN}$`, "i").test(u);
    const unit = ub ?? ua;
    const first = Number(a) * (minutes(ua ?? unit) ? 60 : 1);
    value = b === undefined ? first : (first + Number(b) * (minutes(unit) ? 60 : 1)) / 2;
  }
  const seconds = Math.round(value / 5) * 5;
  return seconds >= 10 && seconds <= 600 ? { seconds, unit: min !== undefined || !!(ua ?? ub) } : undefined;
}

/** Seconds of a "Descanso" cell: "60s", "90/120 segundos", "1'30\"", "1 a 2 min", "60". A range gives its middle. */
export function readRest(cell: string): number | undefined {
  const m = new RegExp(TIME_SOURCE, "i").exec(cell);
  return m ? secondsOf(m, 1)?.seconds : undefined;
}

const PURE_REST = new RegExp(`^[\\s\\-–—|,;:•·/@]*(${REST_WORD})?[\\s:]*(?:de\\s+)?${TIME_SOURCE}\\s*(?:de\\s+|of\\s+)?(descanso|intervalo|rest|pausa)?(?:\\s+entre\\s+(?:as\\s+)?s[ée]ries)?[\\s.;]*$`, "i");
const NAMED_REST = new RegExp(`(?:^|[^${LETTER}])${REST_WORD}[\\s:]+(?:de\\s+|entre\\s+(?:as\\s+)?(?:s[ée]ries\\s*:?\\s*(?:de\\s+)?)?)?${TIME_SOURCE}`, "i");

/** The rest stated in a remark about an exercise; `only`: the remark says nothing else. */
export function restInNote(note: string): { seconds: number; only: boolean } | undefined {
  const pure = PURE_REST.exec(note);
  if (pure) {
    const r = secondsOf(pure, 2);
    if (r && (r.unit || pure[1] || pure[8])) return { seconds: r.seconds, only: true };
  }
  const named = NAMED_REST.exec(note);
  const r = named ? secondsOf(named, 1) : undefined;
  return r ? { seconds: r.seconds, only: false } : undefined;
}

// --- headings ---

const HEADER = new RegExp(
  `^\\s*(?:(treino|treinamento|rotina|ficha|dia|workout|day|s[ée]rie(?=\\s+[A-Za-z]))\\s*[:\\-–]?(?:\\s+|(?=\\d))([A-Za-z]|\\d{1,2})|(\\d{1,2})\\s*[ºª°]\\s*(dia|treino))(?![${LETTER}\\d])\\s*[:.\\-–—]?\\s*(.*)$`,
  "i",
);
const WEEKDAY = "(?:(?:segunda|ter[cç]a|quarta|quinta|sexta)(?:[\\s-]*feira)?|s[aá]bado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
/** "SEGUNDA — PUSH | Peito", "Terça-feira: costas", "Segunda e quinta (Peito)", "Monday": groups 1 days, 2 the rest. */
const DAY_HEADER = new RegExp(`^\\s*(${WEEKDAY}(?:\\s*(?:e|and|&|/|,)\\s*${WEEKDAY})*)(?![${LETTER}])\\s*(.*)$`, "i");
/** "Push / Pull / Legs (Day 1)": the workout's number closes the line. */
const TRAILING_DAY = /^\s*[^\d(][^(]{0,48}\(\s*(?:dia|day|treino|workout)\s+(?:[A-Za-z]|\d{1,2})\s*\)\s*$/i;

/** Muscle groups and splits: the words a workout or a block of one is titled with, folded. */
const GROUP_WORDS = new Set(
  (
    "peito peitoral costas dorsal dorsais ombro ombros deltoide deltoides trapezio biceps triceps braco bracos antebraco antebracos perna pernas quadriceps " +
    "posterior posteriores anterior coxa coxas gluteo gluteos panturrilha panturrilhas abdomen abdominal abdominais core lombar adutor adutores abdutor abdutores " +
    "superior superiores inferior inferiores membros corpo inteiro todo completo push pull leg legs upper lower full body fullbody chest back shoulder shoulders " +
    "arm arms glute glutes quad quads hamstrings calves abs"
  ).split(" "),
);
const GLUE_WORDS = new Set("e and de do da dos das com with dia day treino workout enfase foco em".split(" "));

/** "PEITO E TRÍCEPS", "Push", "Treino de pernas", "Leg day", "Superior A": a title made only of muscle groups or splits. */
export function isGroupTitle(line: string): boolean {
  const t = line.trim();
  if (t.length > 60 || !/^[A-ZÀ-ÖØ-Þ]/.test(t)) return false;
  const ws = fold(t).split(/[^a-z0-9]+/).filter(Boolean);
  // a letter or number may close it ("Superior A", "Push 2")
  if (ws.length > 1 && /^(?:[a-h]|\d)$/.test(ws[ws.length - 1]!)) ws.pop();
  return ws.some((w) => GROUP_WORDS.has(w)) && ws.every((w) => GROUP_WORDS.has(w) || GLUE_WORDS.has(w));
}

const capitalize = (s: string) => s.replace(/^./, (c) => c.toLocaleUpperCase("pt-BR"));

function titled(label: string, rest: string): { title: string; carry?: string } {
  if (hasSpec(rest)) return { title: label, carry: rest };
  // "PULL | Costas e bíceps" -> "Pull · Costas e bíceps"; a long subtitle keeps its first part.
  const parts = rest
    .replace(/^\((.*)\)$/, "$1")
    .split(/\s*\|\s*/)
    .filter(Boolean)
    .map((p) => capitalize(sentenceCase(p)));
  const sub = parts.join(" · ").length <= 60 ? parts.join(" · ") : (parts[0] ?? "");
  return { title: sub && sub.length <= 60 ? `${label} – ${sub}` : label };
}

/** A section title from a heading line ("TREINO A – Peito", "Segunda – Push"), plus scheme text written on it. */
export function heading(line: string): { title: string; carry?: string } | undefined {
  const h = HEADER.exec(line);
  if (h) return titled(`${sentenceCase((h[1] ?? h[4])!.toUpperCase())} ${(h[2] ?? h[3])!.toUpperCase()}`, h[5]!.replace(/^de treino(?![A-Za-zÀ-ÿ])/i, "").trim());
  const d = DAY_HEADER.exec(line);
  if (d) {
    const rest = d[2]!.trim();
    const sub = /^[:.\-–—|]\s*(.*)$/.exec(rest)?.[1] ?? (/^\(.*\)$/.test(rest) || isGroupTitle(rest) ? rest : undefined);
    if (rest === "" || sub !== undefined) return titled(sentenceCase(d[1]!.toUpperCase()), sub ?? "");
  }
  if (TRAILING_DAY.test(line) && !hasSpec(line)) return { title: sentenceCase(line) };
  const letter = /^\s*([A-H])\s*[-–—:)]\s*(.+)$/.exec(line);
  if (letter && isGroupTitle(letter[2]!)) return titled(`Treino ${letter[1]}`, letter[2]!.trim());
  if (/^\s*(?:treino|workout|rotina)\b/i.test(line) && isGroupTitle(line)) return { title: sentenceCase(line) };
  return undefined;
}

const END_WORDS =
  /^\s*(considera[cç][oõ]es|observa[cç][oõ]es|orienta[cç][oõ]es|instru[cç][oõ]es|recomenda[cç][oõ]es|regras|dicas|notas\s*:|cardio|aer[oó]bicos?|notes|remarks)(?![A-Za-zÀ-ÿ])/i;
/** A closing heading ("Considerações", "CARDIO TODOS OS DIAS", "REGRAS DE EXECUÇÃO"); a line with a scheme is an exercise. */
export const isEnd = (line: string) => END_WORDS.test(line) && !hasSpec(line);
