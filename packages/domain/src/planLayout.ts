import type { TextRun } from "./dietTables";
import { fold, hasSpec, heading, findSpecs, isEnd, isGroupTitle, LIST_MARKER, readRest, readTarget, sentenceCase, type Spec } from "./planScheme";

// Plans laid out in two dimensions: tables ("Exercício | Séries | Repetições | Descanso") and workouts side by side
// ("SEGUNDA | TERÇA | QUARTA"). Rebuilds them from where each text was drawn; every other page keeps its lines.

/** A page of a PDF: its reading-order lines and, when known, where each piece of text was drawn. */
export interface PlanPage {
  lines: readonly string[];
  runs?: readonly TextRun[];
}

/** An exercise read from a table row. */
export interface PlanRow {
  name: string;
  spec: Spec;
  restSeconds?: number;
  /** Text of the other columns (load, tempo, remarks). */
  notes: string[];
}

export interface PlanLine {
  text: string;
  row?: PlanRow;
}

/** Text drawn as one stretch: glyphs and words of a baseline without a column gap between them. */
type Piece = TextRun;

const SAME_ROW = 0.45;

function toRows<T extends Piece>(pieces: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (const p of [...pieces].sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
    const ref = rows[rows.length - 1]?.[0];
    if (ref && Math.abs(ref.y - p.y) <= SAME_ROW * Math.min(ref.size, p.size)) rows[rows.length - 1]!.push(p);
    else rows.push([p]);
  }
  for (const r of rows) r.sort((a, b) => a.x0 - b.x0);
  return rows;
}

/** Joins neighbours of a row whose gap is at most `maxGap` ems. */
function join(row: readonly Piece[], maxGap: number): Piece[] {
  const out: Piece[] = [];
  for (const r of row) {
    const last = out[out.length - 1];
    const em = last ? Math.min(last.size, r.size) : 0;
    if (last && r.text === last.text.slice(-r.text.length) && r.x1 <= last.x1 + 0.1 * em) continue; // drawn twice (fake bold)
    if (last && r.x0 - last.x1 <= maxGap * em) {
      last.text += (r.x0 - last.x1 > 0.18 * em ? " " : "") + r.text;
      last.x1 = Math.max(last.x1, r.x1);
    } else out.push({ ...r });
  }
  return out;
}

/** Reading-order lines, split where the gap is wide (the same rule as the PDF reader). */
const plainLines = (pieces: readonly Piece[]): PlanLine[] => toRows(pieces).flatMap((r) => join(r, 3).map((p) => ({ text: p.text })));

// --- table headers ---

type ColumnKind = "name" | "sets" | "reps" | "scheme" | "set" | "rest" | "load" | "tempo" | "notes" | "skip";

const HEADER_WORDS: Array<[RegExp, ColumnKind]> = [
  [/^(?:n[o.]* de )?series? ?(?:x|e|\/|-|&) ?(?:repeticoes|repeticao|reps?)$/, "scheme"],
  [/^sets? ?(?:x|e|\/|-|&|and) ?(?:repetitions|reps?)$/, "scheme"],
  [/^(?:set|serie) ?\d$/, "set"],
  [/^(?:nome do |nome dos )?(?:exercicios?|exercises?|movimentos?|nome|atividades?)$/, "name"],
  [/^(?:n[o.]* de |qtd\.? ?(?:de )?)?(?:series?|sets?)$/, "sets"],
  [/^(?:n[o.]* de )?(?:repeticoes|repeticao|repetitions|reps?\.?)$/, "reps"],
  [/^(?:tempo de |t\. ?)?(?:descanso|intervalos?|int\.|desc\.|pausa|rest|recuperacao)(?: ?\(?(?:s|seg|segundos|min)\.?\)?)?$/, "rest"],
  [/^(?:cargas?|pesos?|weight|load|kg)(?: ?\(?kg\)?)?$/, "load"],
  [/^(?:cadencias?|velocidade|tempo(?: de)?)$/, "tempo"],
  [/^(?:obs\.?|observacoes|observacao|notas?|notes|metodos?|tecnicas?|comentarios?|dicas|detalhes|rir|rpe)$/, "notes"],
  [/^(?:grupos? muscular(?:es)?|grupamentos?(?: muscular)?|musculos?|muscles?|ordem|n[o.]*|#|equipamentos?|equipment(?: options)?|video|link|data|dia|day)$/, "skip"],
];
const headerKind = (words: string) => HEADER_WORDS.find(([re]) => re.test(words))?.[1];

interface Column {
  kind: ColumnKind;
  label: string;
  x0: number;
  x1: number;
}

/** The column titles a piece is made of ("Séries Repetições" is two), or undefined when it is something else. */
function headerColumns(p: Piece): Column[] | undefined {
  const parts = [...p.text.matchAll(/\S+/g)];
  if (parts.length > 8) return undefined;
  const at = (i: number) => p.x0 + ((p.x1 - p.x0) * i) / p.text.length;
  const out: Column[] = [];
  for (let i = 0; i < parts.length; ) {
    let n = Math.min(4, parts.length - i);
    let kind: ColumnKind | undefined;
    for (; n > 0; n--) {
      const words = fold(parts.slice(i, i + n).map((w) => w[0]).join(" ")).replace(/º|°/g, "o").replace(/[:;]$/, "");
      if ((kind = headerKind(words))) break;
    }
    if (!kind) return undefined;
    const last = parts[i + n - 1]!;
    out.push({ kind, label: p.text.slice(parts[i]!.index, last.index + last[0].length), x0: at(parts[i]!.index), x1: at(last.index + last[0].length) });
    i += n;
  }
  return out;
}

interface Header {
  /** Rows [from, to) of the page the header takes. */
  from: number;
  to: number;
  columns: Column[];
  /** Workout title written where "Exercício" would be ("TREINO A | SÉRIES | REPS"). */
  title?: string;
}

const isTargetColumn = (c: Column) => c.kind === "sets" || c.kind === "reps" || c.kind === "scheme" || c.kind === "set";

/** Column titles starting at row `i`: one row, or a few stacked ones ("Séries" over "Repetições"). */
function readHeader(rows: readonly Piece[][], i: number): Header | undefined {
  const columns: Column[] = [];
  const others: Piece[] = [];
  let to = i;
  for (; to < rows.length && to < i + 4; to++) {
    const row = rows[to]!;
    if (to > i && rows[to - 1]![0]!.y - row[0]!.y > 1.6 * row[0]!.size) break;
    const read = row.map((p) => [p, headerColumns(p)] as const);
    const known = read.flatMap(([, c]) => c ?? []);
    const unknown = read.filter(([, c]) => !c).map(([p]) => p);
    // a wrapped title leaves a letter or two on the next line ("Repetiçõe" / "s")
    const leftovers = unknown.filter((p) => !/^[a-zà-ÿ]{1,2}$/.test(p.text));
    if (known.length === 0 && leftovers.length > 0) break;
    if (leftovers.length > 1 || (leftovers.length === 1 && (others.length > 0 || known.some((c) => c.x0 < leftovers[0]!.x0)))) break;
    others.push(...leftovers);
    for (const c of known) {
      const same = columns.find((o) => c.x0 < o.x1 && c.x1 > o.x0);
      if (!same) columns.push(c);
      else {
        // stacked titles over one column: "Séries / Repetições" is a scheme, "Tempo de / Descanso" a rest
        const kinds = new Set([same.kind, c.kind]);
        same.kind = kinds.has("sets") && kinds.has("reps") ? "scheme" : same.kind === "tempo" || same.kind === "skip" ? c.kind : same.kind;
        same.label = `${same.label} ${c.label}`;
        same.x0 = Math.min(same.x0, c.x0);
        same.x1 = Math.max(same.x1, c.x1);
      }
    }
  }
  columns.sort((a, b) => a.x0 - b.x0);
  const target = columns.find(isTargetColumn);
  if (!target || columns.length < 2) return undefined;
  if (columns.some((c) => c.kind === "name")) {
    if (others.length > 0) return undefined;
    return { from: i, to, columns };
  }
  const title = others[0];
  // "SÉRIES | REPS" with nothing over the names
  if (!title && !columns.some((c) => c.kind === "reps" || c.kind === "scheme")) return undefined;
  const left = Math.min(...rows.slice(to).flat().map((p) => p.x0), target.x0 - 1);
  const name: Column = title ? { kind: "name", label: title.text, x0: title.x0, x1: title.x1 } : { kind: "name", label: "", x0: left, x1: (left + target.x0) / 2 };
  return { from: i, to, columns: [name, ...columns].sort((a, b) => a.x0 - b.x0), ...(title ? { title: title.text } : {}) };
}

// --- table rows ---

/** Shared width of two stretches, or the distance between them as a negative number. */
const closeness = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

/**
 * The column of each piece. Pieces that overlap horizontally over the whole body form one stretch, and the stretches
 * are matched to the titles from left to right: a centred title is often nearer to the numbers of its neighbour.
 * Lines of a single piece (wrapped names, a paragraph after the table) do not shape the stretches.
 */
function assignColumns(pieces: readonly Piece[], columns: readonly Column[]): Cell[] {
  const strips: Array<{ x0: number; x1: number }> = [];
  const shaping = toRows(pieces).filter((r) => r.length > 1).flat();
  for (const p of (shaping.length > 0 ? shaping : [...pieces]).sort((a, b) => a.x0 - b.x0)) {
    const last = strips[strips.length - 1];
    if (last && p.x0 < last.x1) last.x1 = Math.max(last.x1, p.x1);
    else strips.push({ x0: p.x0, x1: p.x1 });
  }
  const size = pieces[0]?.size ?? 0;
  // best[c]: the best score with the stretches so far, the last one under column c
  let best = columns.map((c) => ({ score: closeness(strips[0] ?? c, c), path: [columns.indexOf(c)] }));
  for (const strip of strips.slice(1)) {
    best = columns.map((c, i) => {
      const options = best.slice(0, i + 1).map((b, j) => ({ score: b.score - (j === i ? 3 * size : 0), path: b.path }));
      const from = options.reduce((a, b) => (b.score > a.score ? b : a));
      return { score: from.score + closeness(strip, c), path: [...from.path, i] };
    });
  }
  const path = best.reduce((a, b) => (b.score > a.score ? b : a)).path;
  // A stretch under several titles: some long text reaches the next column, so each piece goes on its own.
  const merged = strips.some((st) => columns.filter((c) => c.x0 >= st.x0 && c.x1 <= st.x1).length > 1);
  return pieces.map((p) => ({ ...p, col: merged ? columnOf(p, columns) : path[strips.reduce((b, st, i) => (closeness(p, st) > closeness(p, strips[b]!) ? i : b), 0)]! }));
}

function columnOf(p: Piece, columns: readonly Column[]): number {
  let best = 0;
  columns.forEach((c, i) => {
    if (closeness(p, c) > closeness(p, columns[best]!)) best = i;
  });
  // words under a column of numbers are the end of a long name
  const c = columns[best]!;
  const name = columns.findIndex((o) => o.kind === "name");
  if ((c.kind === "sets" || c.kind === "set") && best === name + 1 && p.x0 < c.x0 && !/\d/.test(p.text) && !/^(?:s[ée]ries?|sets?)$/i.test(p.text)) return name;
  return best;
}

const spansColumns = (p: Piece, columns: readonly Column[]) => columns.filter((c) => p.x0 < c.x0 && p.x1 > c.x1).length >= 2;

/** Where the names begin: the title may be centred over them. */
const leftOf = (name: Column, rows: readonly Piece[][]) => Math.min(name.x0, ...rows.flat().filter((p) => closeness(p, name) > 0).map((p) => p.x0));

/** Titles written beside the rows ("Dia 1" in a merged first column), each with the height where its rows begin. */
function sideTitles(rows: readonly Piece[][], columns: readonly Column[]): { titles: Array<{ text: string; from: number }>; rest: Piece[][] } | undefined {
  const name = columns.find((c) => c.kind === "name")!;
  const nameLeft = leftOf(name, rows);
  const side = rows.flat().filter((p) => p.x1 < nameLeft && !/^\d{1,2}[.)ºª°]?$/.test(p.text));
  const labels: Piece[] = [];
  for (const p of side) {
    const last = labels[labels.length - 1];
    if (last && last.y - p.y < 1.8 * p.size) Object.assign(last, { text: `${last.text} ${p.text}`, y: p.y, size: last.size });
    else labels.push({ ...p });
  }
  const starts = labels.map((l) => side.find((p) => l.text.startsWith(p.text) && p.y >= l.y)!.y);
  if (labels.length === 0 || !labels.every((l) => heading(l.text) || isGroupTitle(l.text))) return undefined;
  const rest = rows.map((r) => r.filter((p) => !side.includes(p))).filter((r) => r.length > 0);
  if (rest.length === 0) return undefined;
  const first = rest[0]![0]!;
  // A title level with the first row opens its rows; otherwise it sits in the middle of them.
  const level = starts[0]! >= first.y - SAME_ROW * first.size;
  let from = first.y + first.size;
  const titles = labels.map((l, i) => {
    const mine = level ? starts[i]! + 0.5 * l.size : from;
    from = mine - 2 * (mine - (starts[i]! + l.y) / 2);
    return { text: l.text, from: mine };
  });
  return { titles, rest };
}

interface Cell extends Piece {
  col: number;
}

const top = (p: Piece) => p.y + 0.8 * p.size;
const bottom = (p: Piece) => p.y - 0.25 * p.size;

/** Empty horizontal bands between two heights, as [upper edge, lower edge]. */
function bands(cells: readonly Piece[], upper: number, lower: number): Array<[number, number]> {
  const inside = cells.filter((c) => c.y <= upper && c.y >= lower).sort((a, b) => top(b) - top(a));
  const out: Array<[number, number]> = [];
  let edge = Infinity;
  for (const c of inside) {
    if (edge !== Infinity && edge > top(c)) out.push([edge, top(c)]);
    edge = Math.min(edge, bottom(c));
  }
  return out;
}

/** Where one row ends and the next begins: the widest empty band between their numbers. */
function boundary(cells: readonly Cell[], names: readonly Cell[], a: number, b: number, topAligned: boolean): number {
  for (const set of [cells, names]) {
    const found = bands(set, a, b);
    if (found.length === 0) continue;
    const widest = Math.max(...found.map(([u, l]) => u - l));
    const ties = found.filter(([u, l]) => u - l >= widest * 0.92);
    const mid = ([u, l]: [number, number]) => (u + l) / 2;
    const chosen = topAligned ? ties[ties.length - 1]! : ties.reduce((x, y) => (Math.abs(mid(y) - (a + b) / 2) < Math.abs(mid(x) - (a + b) / 2) ? y : x));
    return mid(chosen);
  }
  return topAligned ? b + 1 : (a + b) / 2;
}

const cellText = (cells: readonly Piece[]) =>
  toRows(cells)
    .map((r) => r.map((c) => c.text).join(" "))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

const BLANK_CELL = /^[\s\-–—_.*]*$/;

/** Names stacked in one table row (a circuit whose sets are merged over several exercises) come out one by one. */
function nameBlocks(cells: readonly Piece[]): Piece[][] {
  const rows = toRows(cells);
  const gaps = rows.slice(1).map((r, i) => rows[i]![0]!.y - r[0]!.y);
  const pitch = Math.min(...gaps);
  const out: Piece[][] = [];
  rows.forEach((r, i) => {
    const gap = i > 0 ? gaps[i - 1]! : 0;
    const single = pitch > 1.6 * r[0]!.size; // no name wraps: every line is a name
    if (i === 0 || (gap > 1.6 * r[0]!.size && (single || gap > 1.25 * pitch))) out.push([...r]);
    else out[out.length - 1]!.push(...r);
  });
  return out;
}

function specOf(columns: readonly Column[], texts: readonly string[]): { spec: Spec; extra: string[] } | undefined {
  const extra: string[] = [];
  const text = (kind: ColumnKind) => columns.map((c, i) => (c.kind === kind ? texts[i]! : "")).filter((t) => t && !BLANK_CELL.test(t));
  const make = (sets: number, target: Partial<Spec>): Spec => ({ start: 0, end: 0, text: "", sets, ...target });

  // "Set 1 | Set 2 | Set 3": the reps of each set
  const perSet = text("set").map((t) => readTarget(t)).filter((t) => t?.min !== undefined);
  if (perSet.length > 0) {
    const setReps = perSet.map((t) => ({ min: t!.min!, max: t!.max! }));
    return { spec: make(setReps.length, { min: Math.min(...setReps.map((r) => r.min)), max: Math.max(...setReps.map((r) => r.max)), setReps }), extra };
  }
  const setsText = text("sets").join(" ");
  const repsText = text("reps").join(" ");
  for (const whole of [text("scheme").join(" "), repsText, setsText]) {
    const spec = findSpecs(whole)[0];
    if (!spec) continue;
    const left = whole.slice(spec.end).trim();
    if (left) extra.push(left);
    if (whole === setsText && repsText && spec.min === undefined) extra.push(repsText);
    return { spec, extra };
  }
  const m = /^(\d{1,2})(?:\s*(?:-|–|a|à|\/)\s*(\d{1,2}))?/.exec(setsText || (repsText ? "" : text("scheme").join(" ")));
  if (!m || Number(m[1]) === 0) return undefined;
  const sets = Number(m[1]);
  if (m[2]) extra.push(`${m[1]}-${m[2]} séries`);
  const target = readTarget(repsText, sets);
  if (!target) return { spec: make(sets, {}), extra: [...extra, ...(repsText ? [repsText] : [])] };
  const { length, ...rest } = target;
  // "10 ida e 10 volta", "12 cada perna": the whole cell is the remark
  if (repsText.slice(length).replace(/[\s().]/g, "")) extra.push(repsText);
  return { spec: make(sets, rest), extra };
}

const hasLetters = (s: string) => /[A-Za-zÀ-ÿ]{2}/.test(s);

/** Text a line reader can take for the exercise: headings, page noise and fallbacks work on lines. */
const rowLine = (name: string, spec: Spec) => `${name} ${spec.sets}X ${spec.min !== undefined ? `${spec.min}-${spec.max}` : "1"}`;

/** The row where text that follows the table begins: a lone piece far below the last numbers. */
function tableEnd(rows: readonly Piece[][], columns: readonly Column[]): number {
  let widest = 0;
  let numbers = false;
  for (let i = 1; i < rows.length; i++) {
    numbers ||= rows[i - 1]!.some((p) => /^\d/.test(p.text));
    const gap = rows[i - 1]![0]!.y - rows[i]![0]!.y;
    const later = rows.slice(i).some((r) => r.some((p) => /^\d/.test(p.text) && columns[columnOf(p, columns)]!.kind !== "name"));
    if (numbers && !later && gap > Math.max(3.2 * rows[i]![0]!.size, 1.3 * widest)) return i;
    widest = Math.max(widest, gap);
  }
  return rows.length;
}

/** Reads the rows of a table body. Returns undefined when the text under the columns is not a table. */
function readBody(rows: readonly Piece[][], columns: readonly Column[]): PlanLine[] | undefined {
  const last = tableEnd(rows, columns);
  if (last < rows.length) {
    const table = readBody(rows.slice(0, last), columns);
    return table && [...table, ...plainLines(rows.slice(last).flat())];
  }
  const cells = assignColumns(rows.flat().filter((p) => !BLANK_CELL.test(p.text)), columns);
  const inKind = (...kinds: ColumnKind[]) => cells.filter((c) => kinds.includes(columns[c.col]!.kind));
  const counts = inKind("sets", "scheme").filter((c) => /^\d{1,2}(?!\d)/.test(c.text));
  const marks = counts.length > 0 ? counts : inKind("set", "reps").filter((c) => /^\d/.test(c.text));
  // a scheme on two lines ("3 Séries" / "15 a 20 Reps") is one mark
  const anchors = toRows(marks)
    .map((r) => r[0]!)
    .filter((c, i, all) => i === 0 || !(columns[c.col]!.kind === "scheme" && !hasSpec(c.text) && all[i - 1]!.y - c.y < 1.6 * c.size));
  const names = inKind("name");
  if (anchors.length === 0 || !names.some((n) => hasLetters(n.text))) return undefined;

  const aligned = (a: Piece, b: Piece) => Math.abs(a.y - b.y) <= SAME_ROW * Math.min(a.size, b.size);
  const topAligned = anchors.every((a) => names.some((n) => aligned(a, n))) && !names.some((n) => n.y > anchors[0]!.y && !aligned(n, anchors[0]!));
  const edges = [Infinity, ...anchors.slice(1).map((a, i) => boundary(cells, names, anchors[i]!.y, a.y, topAligned)), -Infinity];

  const out: PlanLine[] = [];
  anchors.forEach((anchor, i) => {
    const mine = cells.filter((c) => c.y < edges[i]! && c.y >= edges[i + 1]!);
    const texts = columns.map((_, col) => cellText(mine.filter((c) => c.col === col)));
    const read = specOf(columns, texts);
    const blocks = nameBlocks(mine.filter((c) => columns[c.col]!.kind === "name"));
    if (!read) {
      out.push(...plainLines(mine));
      return;
    }
    const rest = columns.map((c, col) => (c.kind === "rest" ? readRest(texts[col]!) : undefined)).find((r) => r !== undefined);
    const notes = columns.flatMap((c, col) => {
      const text = texts[col]!;
      if (!text || BLANK_CELL.test(text)) return [];
      if (c.kind === "notes") return [/^(?:rir|rpe)$/i.test(c.label) ? `${c.label.toUpperCase()} ${text}` : sentenceCase(text)];
      if (c.kind === "load" || c.kind === "tempo") return [`${sentenceCase(c.label)}: ${text}`];
      return c.kind === "rest" && rest === undefined ? [`${sentenceCase(c.label)}: ${text}`] : [];
    });
    // One block level with the numbers and the others not: those are rows without sets ("Esteira", "Aquecimento").
    const own = blocks.findIndex((b) => b.some((c) => aligned(c, anchor)));
    const circuit = blocks.length > 1 && (own < 0 || (blocks.length > 2 && own === (blocks.length - 1) / 2));
    blocks.forEach((b, k) => {
      const name = cellText(b).replace(LIST_MARKER, "").replace(/^\d{1,2}\s+(?=\D)/, "").trim();
      if (!hasLetters(name)) return;
      if (blocks.length > 1 && !circuit && k !== own) out.push({ text: name });
      else out.push({ text: rowLine(name, read.spec), row: { name, spec: read.spec, notes: [...read.extra, ...notes], ...(rest !== undefined ? { restSeconds: rest } : {}) } });
    });
  });
  return out;
}

/** A table body, split first by the titles written beside its rows. */
function readTable(rows: readonly Piece[][], columns: readonly Column[]): PlanLine[] | undefined {
  const side = sideTitles(rows, columns);
  if (!side) return readBody(rows, columns);
  const out = side.titles.flatMap(({ text, from }, i) => {
    const to = side.titles[i + 1]?.from ?? -Infinity;
    const mine = side.rest.filter((r) => r[0]!.y < from && r[0]!.y >= to);
    return [{ text }, ...(readBody(mine, columns) ?? plainLines(mine.flat()))];
  });
  return out.some((l) => "row" in l) ? out : undefined;
}

// --- page ---

/** The columns in use, which the next page or workout keeps when it does not repeat the titles. */
interface Carry {
  columns?: Column[];
}

/** Reads a stretch of a page with no workouts side by side: tables where there are, lines elsewhere. */
function readStretch(pieces: readonly Piece[], carry: Carry): { lines: PlanLine[]; structured: boolean } {
  const rows = toRows(pieces);
  const lines: PlanLine[] = [];
  let structured = false;
  let body: Piece[][] = [];
  let fresh = false;

  const flush = () => {
    if (body.length === 0) return;
    const plain = plainLines(body.flat());
    // Columns kept from before only count where the text is not already written as "name 3x10".
    const usable = carry.columns && (fresh || !plain.some((l) => hasSpec(l.text)));
    const table = usable ? readTable(body, carry.columns!) : undefined;
    if (table) structured = true;
    lines.push(...(table ?? plain));
    body = [];
    fresh = false;
  };

  for (let i = 0; i < rows.length; ) {
    const header = readHeader(rows, i);
    if (header) {
      flush();
      if (header.title) lines.push({ text: header.title });
      carry.columns = header.columns;
      structured = fresh = true;
      i = header.to;
      continue;
    }
    const row = rows[i]!;
    const whole = join(row, 3);
    const text = whole[0]!.text;
    const name = carry.columns?.find((c) => c.kind === "name");
    // text beside the names is a title of several rows, read with the table
    const single = whole.length === 1 && !(body.length > 0 && name && whole[0]!.x1 < leftOf(name, body));
    const prev = body[body.length - 1];
    // right under other text it is the end of a name ("Ponte de" / "Glúteos"), not a title
    const wrapped = prev !== undefined && prev[0]!.y - row[0]!.y < 1.6 * row[0]!.size && carry.columns !== undefined;
    if (single && (heading(text) || isEnd(text) || (isGroupTitle(text) && carry.columns && !wrapped))) {
      flush();
      lines.push({ text });
    } else if (row.length === 1 && carry.columns && spansColumns(row[0]!, carry.columns)) {
      // a paragraph across the columns
      flush();
      lines.push({ text });
    } else body.push(row);
    i++;
  }
  flush();
  return { lines, structured };
}

/** Workout titles side by side on one row, each opening a column. */
function columnTitles(row: readonly Piece[]): Piece[] | undefined {
  const parts = join(row, 1.2);
  const titles = parts.filter((p) => heading(p.text) || (isGroupTitle(p.text) && !headerColumns(p)));
  if (titles.length < 2 || hasSpec(parts.map((p) => p.text).join(" "))) return undefined;
  return parts.every((p) => titles.includes(p) || headerColumns(p)) ? titles : undefined;
}

/** Vertical cut before `right`: the nearest empty strip on its left that (almost) no text crosses. */
function cutBefore(left: Piece, right: Piece, pieces: readonly Piece[]): number | undefined {
  const from = left.x0 + 1;
  const step = right.size / 4;
  const allowed = Math.floor(toRows(pieces).length * 0.05);
  let clear = 0;
  for (let x = right.x0 - 0.5; x > from; x -= step) {
    clear = pieces.filter((p) => p.x0 < x && p.x1 > x).length <= allowed ? clear + 1 : 0;
    if (clear >= 3) return x + step;
  }
  return undefined;
}

function readPage(pieces: readonly Piece[], carry: Carry): { lines: PlanLine[]; structured: boolean } {
  const rows = toRows(pieces);
  const at = rows.findIndex((r) => columnTitles(r));
  if (at < 0) return readStretch(pieces, carry);
  const titles = columnTitles(rows[at]!)!;
  // The columns go on until other side-by-side titles, text across them, or a full-width table.
  const full = (r: readonly Piece[]) => join(r, 1.2).some((p) => titles.some((t, i) => i > 0 && p.x0 < (titles[i - 1]!.x0 + titles[i - 1]!.x1) / 2 && p.x1 > (t.x0 + t.x1) / 2));
  let end = at + 1;
  while (end < rows.length && !columnTitles(rows[end]!) && !full(rows[end]!)) {
    const header = readHeader(rows, end);
    if (header && header.columns.filter((c) => c.kind === "name").length === 1 && header.columns[header.columns.length - 1]!.x0 > titles[1]!.x0 && header.columns[0]!.x0 < titles[1]!.x0) {
      if (end > at + 1 && heading(join(rows[end - 1]!, 3)[0]!.text)) end--;
      break;
    }
    end++;
  }
  const region = rows.slice(at, end).flat();
  const cuts = titles.slice(1).map((t, i) => cutBefore(titles[i]!, t, region));
  const before = readStretch(rows.slice(0, at).flat(), carry);
  const after = () => readPage(rows.slice(end).flat(), carry);
  if (cuts.some((c) => c === undefined)) {
    const mid = readStretch(region, carry);
    const rest = after();
    return { lines: [...before.lines, ...mid.lines, ...rest.lines], structured: before.structured || mid.structured || rest.structured };
  }
  const edges = [-Infinity, ...(cuts as number[]), Infinity];
  const columns = titles.map((_, i) => readStretch(region.filter((p) => p.x0 >= edges[i]! && p.x0 < edges[i + 1]!), {}).lines);
  return { lines: [...before.lines, ...columns.flat(), ...after().lines], structured: true };
}

/** Far more text than a page of a plan holds; such a page keeps its lines, so that the work stays bounded. */
const MAX_PIECES = 2000;

/** The lines of each page, with tables and side-by-side workouts put in reading order. */
export function readPlanPages(pages: readonly (readonly string[] | PlanPage)[]): PlanLine[][] {
  const carry: Carry = {};
  return pages.map((page) => {
    const { lines, runs }: PlanPage = "lines" in page ? page : { lines: page };
    const plain = lines.map((text) => ({ text }));
    if (!runs?.length) return plain;
    const pieces = toRows(runs.filter((r) => r.text.trim() !== "")).flatMap((r) => join(r, 0.6));
    if (pieces.length > MAX_PIECES) return plain;
    const read = readPage(pieces, carry);
    return read.structured ? read.lines : plain;
  });
}
