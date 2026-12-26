import { BULLET, clean, DAY_NAME, fold, groupHeader, isAmount, isMenuHeading, isNutrientName, isNutritionLine, itemOf, mealHeader, optionHeader, OR_SEPARATOR, SECTION_END, substitutesHeader, TIME_ONLY, timeOf } from "./dietGrammar";
import type { TextRun } from "./dietTables";
import { assignColumns, cellText, closeness, join, toRows, type Cell, type Piece, type Stretch } from "./textLayout";

// Diets laid out in two dimensions: tables ("Refeição | Horário | Alimentos | Quantidade | Substituições"), a week in
// columns and meals side by side. They are written back as the lines a plain plan would have ("Almoço (12:30)",
// "100 g de arroz"), so one importer (dietImport.ts) reads every file. A page without them keeps its lines.

export interface DietPage {
  lines: readonly string[];
  /** Where each piece of text was drawn, when known. */
  runs?: readonly TextRun[];
}

type ColumnKind = "meal" | "time" | "food" | "amount" | "subs" | "option" | "day" | "mealTitle" | "notes" | "skip";

interface Column extends Stretch {
  kind: ColumnKind;
  label: string;
}

const UNIT_NOTE = "(?: ?\\(?(?:g|gr|gramas?|ml|g/ml|g ou ml|kcal|unid\\.?|%)\\)?)?";
const HEADER_WORDS: Array<[RegExp, ColumnKind]> = [
  [/^(?:refeicao|refeicoes|meals?|dias?(?: da semana)?|days?)$/, "meal"],
  [/^(?:horarios?|hora|time)$/, "time"],
  [/^(?:alimentos?|alimentacao|preparac(?:ao|oes)|itens|item|cardapio|descricao|composicao|foods?|o que comer|alimentos?(?: ?\/ ?| e | ou )(?:preparac(?:ao|oes)|bebidas?|quantidades?))$/, "food"],
  [new RegExp(`^(?:quantidades?|qtde?s?\\.?|quant\\.?|peso|gramas?|gramatura|porc(?:ao|oes)|amounts?|quantity|qty|servings?|serving size|portion)${UNIT_NOTE}$`), "amount"],
  [/^(?:medidas? ?(?:caseiras?|cas\.?)?|unidades?|household measures?)$/, "amount"],
  [/^(?:(?:opc(?:ao|oes) de |lista de )?substituic(?:ao|oes)|substitutos?|equivalentes?|trocas?|alternativas?|substitut(?:es?|ions?)|swaps?)$/, "subs"],
  [/^(?:opcao|option|sugestao|cardapio) ?(?:\d{1,2}|[a-h])$/, "option"],
  [/^(?:obs\.?|observac(?:ao|oes)|notas?|notes|modo de preparo|preparo)$/, "notes"],
  [new RegExp(`^(?:kcal|calorias?|cal\\.?|calories|energia|vet|carboidratos?|carbos?|carbs?\\.?|cho|proteinas?|proteins?|ptn|prot\\.?|gorduras?|gord\\.?|lipidios?|lip\\.?|fats?|fibras?|fiber|macros|grupos?(?: alimentar(?:es)?)?|n[o.]*|#)${UNIT_NOTE}$`), "skip"],
];

function headerKind(text: string): ColumnKind | undefined {
  const words = clean(fold(text)).replace(/[:;]$/, "");
  const known = HEADER_WORDS.find(([re]) => re.test(words))?.[1];
  if (known) return known;
  if (DAY_NAME.test(words)) return "day";
  const meal = mealHeader(text);
  return meal && !meal.rest ? "mealTitle" : undefined;
}

interface Header {
  to: number;
  columns: Column[];
  /** Meal written where "Alimento" would be ("ALMOÇO | QUANTIDADE | SUBSTITUIÇÃO"). */
  meal?: string;
}

const count = (columns: readonly Column[], ...kinds: ColumnKind[]) => columns.filter((c) => kinds.includes(c.kind)).length;

function isTableHeader(columns: readonly Column[]): boolean {
  if (columns.length < 2) return false;
  if (count(columns, "day") >= 3) return true;
  if (count(columns, "mealTitle") >= 2) return count(columns, "time", "meal") > 0;
  if (count(columns, "food") > 0) return count(columns, "amount", "subs", "time", "meal") > 0;
  return count(columns, "option") >= 2 || (count(columns, "meal", "time") > 0 && count(columns, "option") > 0);
}

/** Column titles starting at row `i`, which may wrap into a second row ("Medida" over "caseira"). */
function readHeader(rows: readonly Piece[][], i: number): Header | undefined {
  const read = (cells: readonly Piece[]): Header | undefined => {
    const columns: Column[] = [];
    let meal: string | undefined;
    for (const c of cells) {
      const kind = headerKind(c.text);
      if (!kind) return undefined;
      columns.push({ kind, label: clean(c.text), x0: c.x0, x1: c.x1 });
    }
    const titles = columns.filter((c) => c.kind === "mealTitle");
    if (titles.length === 1 && count(columns, "food", "meal") === 0 && titles[0] === columns[0] && count(columns, "amount", "subs") > 0) {
      meal = titles[0]!.label;
      titles[0]!.kind = "food";
    }
    return isTableHeader(columns) ? { to: i + 1, columns, ...(meal ? { meal } : {}) } : undefined;
  };
  const row = rows[i]!;
  const next = rows[i + 1];
  if (next && row[0]!.y - next[0]!.y < 1.7 * row[0]!.size) {
    const stacked = row.map((p) => ({ ...p }));
    let fits = true;
    for (const p of next) {
      const over = stacked.find((s) => closeness(s, p) > 0);
      if (over) Object.assign(over, { text: `${over.text} ${p.text}`, x0: Math.min(over.x0, p.x0), x1: Math.max(over.x1, p.x1) });
      else fits = false;
    }
    const both = fits ? read(stacked) : undefined;
    if (both) return { ...both, to: i + 2 };
  }
  return read(row);
}

// --- cells ---

const top = (p: Piece) => p.y + 0.8 * p.size;
const bottom = (p: Piece) => p.y - 0.25 * p.size;
const startsLower = (s: string) => /^[a-zà-ÿ(]/.test(s);
const DANGLING = /(?:\s(?:de|do|da|dos|das|ou|e|com|sem|em|para|or|of|with|and)|[,(+/])$/i;

const isStructure = (s: string) =>
  BULLET.test(s) || !!optionHeader(s) || !!groupHeader(s) || !!mealHeader(s) || !!substitutesHeader(s) || OR_SEPARATOR.test(s) || SECTION_END.test(fold(s)) || TIME_ONLY.test(s);

/** Whether `line` is the end of `prev`, wrapped by the width of the column (`right` is its edge). */
function continues(prev: Piece, line: Piece, right: number): boolean {
  if (prev.y - line.y > 1.9 * line.size || isStructure(line.text)) return false;
  if (DANGLING.test(prev.text)) return true;
  const word = line.text.split(" ")[0]!;
  const width = ((line.x1 - line.x0) * (word.length + 1)) / Math.max(1, line.text.length);
  const fitted = prev.x1 + width <= right;
  if (fitted) return false;
  const shouting = !/[a-zà-ÿ]/.test(prev.text + line.text);
  return startsLower(line.text) || (shouting && !/^\d/.test(line.text));
}

/** The entries written in a cell, one per line or bullet, with wrapped lines put back together. */
function entries(cells: readonly Piece[], right = Math.max(...cells.map((c) => c.x1))): Piece[] {
  const out: Piece[] = [];
  let last: Piece | undefined;
  for (const r of toRows(cells)) {
    const line = join(r, 100)[0]!;
    if (last && continues(last, line, right)) out[out.length - 1]!.text += ` ${line.text}`;
    else out.push({ ...line });
    last = line;
  }
  return out;
}

const texts = (cells: readonly Piece[], right?: number) => (cells.length ? entries(cells, right).map((e) => clean(e.text)) : []);

// --- table rows ---

/**
 * The logical rows of a table: text lines separated by the wider empty bands. Lines closer than that belong to one
 * row, unless each starts its own amount.
 */
function tableRows(cells: readonly Cell[], columns: readonly Column[]): Cell[][] {
  const lines = toRows(cells);
  const kind = (c: Cell) => columns[c.col]!.kind;
  const opens = (r: readonly Cell[]) => r.some((c) => kind(c) === "food") && r.some((c) => kind(c) === "amount" && isAmount(c.text));
  const gaps: number[] = [];
  let edge = Infinity;
  for (const r of lines) {
    const up = Math.max(...r.map(top));
    gaps.push(edge - up);
    edge = Math.min(edge, ...r.map(bottom));
  }
  const inner = gaps.slice(1).filter((g) => g > 0);
  const least = Math.min(...inner);
  const most = Math.max(...inner);
  const limit = inner.length > 0 && most > Math.max(1.6 * least, least + 0.3 * (cells[0]?.size ?? 0)) ? (least + most) / 2 : 0;
  const out: Cell[][] = [];
  let hasOpened = false;
  lines.forEach((r, i) => {
    if (i === 0 || gaps[i]! > limit || (opens(r) && hasOpened)) {
      out.push([...r]);
      hasOpened = opens(r);
    } else {
      out[out.length - 1]!.push(...r);
      hasOpened ||= opens(r);
    }
  });
  if (limit > 0) return out;
  // Every line stands alone: the end of a wrapped name goes back to its row.
  const merged: Cell[][] = [];
  const right = columns.map((_, col) => Math.max(...cells.filter((c) => c.col === col).map((c) => c.x1)));
  for (const r of out) {
    const prev = merged[merged.length - 1];
    const wraps =
      prev !== undefined &&
      r.every((c) => {
        const over = prev.filter((p) => p.col === c.col).sort((a, b) => a.y - b.y)[0];
        return over !== undefined && continues(over, c, right[c.col]!);
      });
    if (wraps) prev.push(...r);
    else merged.push(r);
  }
  return merged;
}

interface Label {
  text: string;
  /** Height where its rows begin. */
  from: number;
}

/** Sharing out the lines costs titles x lines²; a table beyond this takes its titles as level with their rows. */
const MAX_WORK = 4_000_000;

const middle = (up: number, low: number) => (up + low) / 2;

/**
 * The titles written in a merged first column and the height where the rows of each begin. The lines of the table are
 * shared out, in order, so that each title is in the middle of its rows or level with the first of them, whichever
 * fits the whole table better.
 */
function rowLabels(side: readonly Piece[], content: readonly Piece[], pageEnds: readonly number[]): Label[] {
  const blocks: Piece[][] = [];
  for (const r of toRows(side)) {
    const line = join(r, 100)[0]!;
    const prev = blocks[blocks.length - 1];
    const above = prev?.[prev.length - 1];
    const own = !!mealHeader(line.text) || DAY_NAME.test(line.text);
    const alreadyNamed = prev !== undefined && !TIME_ONLY.test(prev.map((p) => p.text).join(" "));
    if (above && above.y - line.y < 1.8 * line.size && !(own && alreadyNamed)) prev.push(line);
    else blocks.push([line]);
  }
  const labels = blocks.map((b) => ({ text: clean(b.map((p) => p.text).join(" ")), up: Math.max(...b.map(top)), low: Math.min(...b.map(bottom)) }));
  // Lines whose heights overlap (cells centred in the row) cannot be told apart.
  const lines: Array<{ up: number; low: number }> = [];
  for (const r of toRows(content)) {
    const up = Math.max(...r.map(top));
    const low = Math.min(...r.map(bottom));
    const prev = lines[lines.length - 1];
    if (prev && up > prev.low) prev.low = Math.min(prev.low, low);
    else lines.push({ up, low });
  }
  if (labels.length === 0 || lines.length === 0) return [];
  if (labels.length * lines.length ** 2 > MAX_WORK) return labels.map((l) => ({ text: l.text, from: l.up }));
  const size = side[0]!.size;
  const share = (cost: (label: (typeof labels)[number], first: number, last: number) => number) => {
    // best[i]: cheapest way to give lines [0, i) to the labels so far; lines above the first title are a last resort
    let best = Array.from({ length: lines.length + 1 }, (_, i) => ({ cost: i === 0 ? 0 : 30 * size, starts: [] as number[] }));
    for (const label of labels) {
      best = best.map((_, end) => {
        let found = { cost: Infinity, starts: [] as number[] };
        for (let start = 0; start < end; start++) {
          const total = best[start]!.cost + cost(label, start, end - 1);
          if (total < found.cost) found = { cost: total, starts: [...best[start]!.starts, start] };
        }
        return found;
      });
    }
    return best[lines.length]!;
  };
  const levelWith = (l: (typeof labels)[number], a: number) => Math.abs(lines[a]!.up - l.up);
  // Cut by the end of the page, a title in the middle of its rows moves to the first or last one there.
  const cut = labels.map((l) =>
    pageEnds.some((y) => {
      const between = (from: number, to: number) => lines.some((o) => o.up < from && o.low > to);
      return l.low >= y ? !between(l.low, y - 0.1 * size) : !between(y, l.up);
    }),
  );
  const centred = share((l, a, b) => Math.min(Math.abs(middle(lines[a]!.up, lines[b]!.low) - middle(l.up, l.low)), cut[labels.indexOf(l)] ? levelWith(l, a) + size : Infinity));
  const level = share(levelWith);
  const chosen = centred.cost <= level.cost ? centred : level;
  if (chosen.cost === Infinity) return labels.map((l) => ({ text: l.text, from: l.up + 0.5 * size }));
  return labels.map((l, i) => ({ text: l.text, from: lines[chosen.starts[i]!]!.up }));
}

/** The heading line of a meal cell: "Almoço (12:30)", or a numbered one when the name is not a known meal. */
function mealLine(text: string, time: string | undefined, n: number): string {
  const when = timeOf(text) ?? timeOf(time ?? "");
  const tail = when ? ` (${when})` : "";
  const known = mealHeader(text);
  if (known) return `${text}${timeOf(text) ? "" : tail}`;
  const name = clean(text.replace(/[([]?\d{1,2}\s*(?::\s*\d{2}|h\s*\d{0,2})\s*[)\]]?/gi, ""));
  return name ? `Refeição ${n}: ${name}${tail}` : `Refeição ${n}${tail}`;
}

const CHOICE_LABEL = 40;
/** A food and its substitutes as a "choose 1" line. */
function withSubstitutes(food: string, item: string, subs: readonly string[]): string {
  const swaps = subs
    .flatMap((s) => s.split(/\s*(?:;|\s\/\s|\b(?:ou|or)\b)\s*/i))
    .map((s) => clean(s.replace(BULLET, "")))
    .filter((s) => /[A-Za-zÀ-ÿ]{2}/.test(s));
  if (swaps.length === 0) return item;
  const label = clean(food.replace(BULLET, "").replace(/\(.*$/, "")).slice(0, CHOICE_LABEL);
  return `${label} (escolha 1): ${[item, ...swaps].join("; ")}`;
}

/** Items of the rows under one meal. */
function foodLines(cells: readonly Cell[], columns: readonly Column[]): string[] {
  const inKind = (row: readonly Cell[], ...kinds: ColumnKind[]) => row.filter((c) => kinds.includes(columns[c.col]!.kind));
  const right = (kind: ColumnKind) => Math.max(...inKind(cells, kind).map((c) => c.x1));
  const english = columns.some((c) => /^(?:foods?|amounts?|quantity|qty|servings?)/i.test(c.label));
  const out: string[] = [];
  for (const row of tableRows(cells, columns)) {
    const food = inKind(row, "food");
    const notes = clean(cellText(inKind(row, "notes")));
    const subs = texts(inKind(row, "subs"), right("subs"));
    const amountCells = columns.flatMap((c, col) => (c.kind === "amount" ? [row.filter((p) => p.col === col)] : [])).filter((c) => c.length > 0);
    const note = notes ? ` (${notes.replace(/^\((.*)\)$/, "$1")})` : "";
    if (food.length === 0) {
      const rest = [...amountCells.map(cellText), ...subs];
      if (rest.length > 0) out.push(...rest);
      continue;
    }
    if (amountCells.length > 0) {
      const name = cellText(food);
      if (/^(?:sub)?total\b/i.test(name)) continue;
      out.push(withSubstitutes(name, itemOf(name, amountCells.map(cellText), english), subs) + note);
      continue;
    }
    const names = entries(food, right("food"));
    const foods = names.map((e) => clean(e.text));
    if (subs.length === 0) out.push(...foods);
    else if (foods.length === 1) out.push(withSubstitutes(foods[0]!, foods[0]!, subs));
    else {
      // each substitute beside its own food, or one list for the whole meal
      const lines = entries(inKind(row, "subs"), right("subs"));
      const beside = lines.length === names.length && lines.every((l, i) => Math.abs(l.y - names[i]!.y) < 0.6 * l.size);
      if (beside) foods.forEach((f, i) => out.push(withSubstitutes(f, f, [subs[i]!])));
      else out.push(...foods, `Substituições: ${subs.map((s) => s.replace(BULLET, "")).join("; ")}`);
    }
    if (note) out.push(`Obs.: ${notes}`);
  }
  return out;
}

interface State {
  columns?: Column[];
  /** Meals without a known name are numbered through the file. */
  meals: number;
  /** Heights where a page ends and the next begins. */
  pageEnds: readonly number[];
}

const placeByOverlap = (p: Piece, columns: readonly Column[]) => columns.reduce((b, c, i) => (closeness(p, c) > closeness(p, columns[b]!) ? i : b), 0);

function readBody(rows: readonly Piece[][], header: readonly Column[], state: State): string[] | undefined {
  let columns = [...header];
  const pieces = rows.flat();
  if (pieces.length === 0) return [];
  // The corner over the row titles is often blank.
  const grid = count(columns, "day", "option", "mealTitle") >= 2;
  if (grid && count(columns, "meal", "time") === 0) {
    const first = Math.min(...columns.map((c) => c.x0));
    const side = pieces.filter((p) => p.x1 < first + 0.3 * p.size && (mealHeader(p.text) || DAY_NAME.test(p.text) || TIME_ONLY.test(p.text)));
    if (side.length > 0) columns = [{ kind: "meal", label: "", x0: Math.min(...side.map((p) => p.x0)), x1: Math.max(...side.map((p) => p.x1)) }, ...columns];
  }
  const cells = assignColumns(pieces, columns, placeByOverlap);
  const inKind = (...kinds: ColumnKind[]) => cells.filter((c) => kinds.includes(columns[c.col]!.kind));
  const contentKinds: ColumnKind[] = ["food", "amount", "subs", "option", "day", "mealTitle", "notes"];
  const content = inKind(...contentKinds);
  if (content.length === 0) return undefined;
  const side = inKind("meal");
  const times = inKind("time");
  const labels = rowLabels(side.length > 0 ? side : times, content, state.pageEnds);
  const timeAt = (from: number, to: number) => (side.length > 0 ? cellText(times.filter((t) => t.y < from && t.y >= to)) : undefined);
  const within = (from: number, to: number) => content.filter((c) => c.y < from && c.y >= to);

  const out: string[] = [];
  const block = (mine: readonly Cell[]) => {
    const options = columns.map((c, col) => ({ c, col })).filter(({ c }) => c.kind === "option");
    if (options.length === 0) return foodLines(mine, columns);
    return options.flatMap(({ c, col }) => {
      const lines = texts(mine.filter((p) => p.col === col), Math.max(...cells.filter((p) => p.col === col).map((p) => p.x1)));
      return lines.length > 0 ? [`${c.label}:`, ...lines] : [];
    });
  };
  const dayColumns = columns.map((c, col) => ({ c, col })).filter(({ c }) => c.kind === "day" || c.kind === "mealTitle");
  const cellLines = (from: number, to: number, col: number) => texts(cells.filter((p) => p.col === col && p.y < from && p.y >= to), Math.max(...cells.filter((p) => p.col === col).map((p) => p.x1)));
  const spans = labels.map((l, i) => ({ ...l, to: labels[i + 1]?.from ?? -Infinity }));

  if (dayColumns.length > 0) {
    const byDay = dayColumns[0]!.c.kind === "day";
    if (spans.length === 0) {
      // The meals are written inside each day.
      if (!byDay) return undefined;
      const under = (col: number) => toRows(cells.filter((p) => p.col === col));
      return dayColumns.flatMap(({ c, col }) => [c.label, ...readRows(under(col), { meals: state.meals, pageEnds: state.pageEnds })]);
    }
    const number = state.meals;
    if (byDay) {
      for (const { c, col } of dayColumns) {
        out.push(c.label);
        spans.forEach((s, i) => {
          const items = cellLines(s.from, s.to, col);
          if (items.length > 0) out.push(mealLine(s.text, timeAt(s.from, s.to), number + i + 1), ...items);
        });
      }
    } else {
      for (const s of spans) {
        out.push(s.text);
        for (const { c, col } of dayColumns) {
          const items = cellLines(s.from, s.to, col);
          if (items.length > 0) out.push(c.label, ...items);
        }
      }
    }
    state.meals += spans.length;
    return out;
  }

  // Rows above the first title go on from the page before.
  out.push(...block(within(Infinity, spans[0]?.from ?? -Infinity)));
  for (const s of spans) {
    state.meals += 1;
    out.push(mealLine(s.text, timeAt(s.from, s.to), state.meals), ...block(within(s.from, s.to)));
  }
  return out;
}

// --- page ---

/** Reading-order lines: a food with its amount far on the right is one item, and wrapped lines are put together. */
function plainLines(rows: readonly Piece[][]): string[] {
  const out: Piece[] = [];
  const right = Math.max(...rows.flat().map((p) => p.x1));
  let last: Piece | undefined;
  /** A line that ends in ":"; what is indented under it is its list, even when the bullets are drawings. */
  let intro: Piece | undefined;
  for (const r of rows) {
    // "Carboidratos | 45% | 236 g" is one statement; bare numbers after an amount are the nutrients of a food.
    const cells = join(r, isNutrientName(r[0]!.text) ? 1000 : 3);
    const parts = cells.length > 2 && isAmount(cells[1]!.text) ? cells.filter((p, i) => i < 2 || !/^[\d.,]+$/.test(p.text)) : cells;
    const listed = intro !== undefined && parts[0]!.x0 > intro.x0 + 0.8 * intro.size;
    if (!listed) intro = /:$/.test(parts[parts.length - 1]!.text) ? parts[0] : undefined;
    const amounts = parts.slice(1);
    const first = parts[0]!;
    if (amounts.length > 0 && amounts.every((a) => isAmount(a.text)) && !mealHeader(first.text) && /[A-Za-zÀ-ÿ]{3}/.test(first.text) && !isNutritionLine(parts.map((p) => p.text).join(" "))) {
      last = { ...first, text: itemOf(first.text, amounts.map((a) => a.text)), x1: amounts[amounts.length - 1]!.x1 };
      out.push(last);
      last = undefined;
      continue;
    }
    if (parts.length === 1 && last && Math.abs(first.x0 - last.x0) < 3 * first.size && startsLower(first.text) && continues(last, first, right)) {
      out[out.length - 1]!.text += ` ${first.text}`;
      last = first;
      continue;
    }
    out.push(...parts.map((p, i) => ({ ...p, text: listed && i === 0 && !isStructure(p.text) ? `• ${p.text}` : p.text })));
    last = parts.length === 1 ? first : undefined;
  }
  return out.map((p) => clean(p.text));
}

const isMealTitle = (p: Piece) => {
  const h = mealHeader(p.text);
  return !!h && (!h.rest || !!h.title);
};

/** The number or time a meal title carries, to tell which way a grid of meals is read. */
const order = (text: string): number | undefined => {
  const t = timeOf(text);
  if (t) return Number(t.replace(":", ""));
  const n = /\d{1,2}/.exec(text);
  return n ? Number(n[0]) : undefined;
};
const ascending = (list: readonly (number | undefined)[]) => list.every((v, i) => v !== undefined && (i === 0 || v > list[i - 1]!));

/** Where a second column begins when the text of the first flows into it, with every meal title in the first. */
function nextColumn(rows: readonly Piece[][], titles: ReadonlyArray<{ p: Piece; i: number }>): number | undefined {
  const size = titles[0]!.p.size;
  const left = titles[0]!.p.x0;
  const all = rows.flatMap((r, i) => r.map((p) => ({ p, i })));
  const right = all.filter(({ p }) => p.x0 > left + 10 * size);
  const x = right.map(({ p }) => p.x0).sort((a, b) => a - b)[0];
  if (x === undefined || right.length < 2 || right.some(({ p }) => isAmount(p.text) || p.x0 > x + 3 * size)) return undefined;
  if (all.some(({ p, i }) => i >= titles[0]!.i && p.x0 < x - size && p.x1 > x - size)) return undefined;
  const lastTitle = titles[titles.length - 1]!.i;
  const orphan = !all.some(({ p, i }) => i > lastTitle && p.x0 < x - size);
  const alone = right.filter(({ i }) => rows[i]!.length === 1).length;
  return orphan || alone * 2 >= right.length ? x : undefined;
}

/** Meals side by side: each block of the grid in reading order, or undefined when the page has one column. */
function sideBySide(rows: readonly Piece[][]): { from: number; to: number; blocks: Piece[][] } | undefined {
  const joined = rows.map((r) => join(r, 1.2));
  const pick = (is: (p: Piece) => boolean) => joined.flatMap((r, i) => r.filter(is).map((p) => ({ p, i })));
  const days = pick((p) => isMenuHeading(p.text));
  // Days side by side, each with its meals under it, come before the meals inside them.
  const titles = joined.some((r) => r.filter((p) => isMenuHeading(p.text)).length > 1) ? days : pick(isMealTitle);
  if (titles.length < 2) return undefined;
  const size = titles[0]!.p.size;
  const starts: number[] = [];
  for (const x of titles.map((t) => t.p.x0).sort((a, b) => a - b)) if (starts.length === 0 || x - starts[starts.length - 1]! > 5 * size) starts.push(x);
  const flowing = starts.length < 2 ? nextColumn(joined, titles) : undefined;
  if (flowing !== undefined) starts.push(flowing);
  if (starts.length < 2) return undefined;
  let from = titles[0]!.i;
  // Text that flows into the next column may begin above the first title.
  while (from > 0 && joined[from - 1]!.every((p) => p.x0 >= starts[1]! - size)) from--;
  // Each cut runs through the empty strip on the left of the next column.
  const lastTitle = titles[titles.length - 1]!.i;
  const cuts: number[] = [];
  let to = rows.length;
  for (const x of starts.slice(1)) {
    const near = joined.slice(from, lastTitle + 1).flat();
    const inColumn = near.filter((p) => p.x0 >= x - 3 * size);
    const cut = Math.min(x, ...inColumn.map((p) => p.x0)) - 0.2 * size;
    if (near.some((p) => p.x0 < cut && p.x1 > cut)) return undefined;
    cuts.push(cut);
    const crossed = joined.findIndex((r, i) => i > lastTitle && r.some((p) => p.x0 < cut && p.x1 > cut));
    if (crossed >= 0) to = Math.min(to, crossed);
  }
  const ended = joined.findIndex((r, i) => i > lastTitle && r.length === 1 && SECTION_END.test(fold(r[0]!.text)));
  if (ended >= 0) to = Math.min(to, ended);
  const column = (p: Stretch) => cuts.filter((c) => p.x0 >= c).length;
  const columns = starts.map((_, c) => rows.slice(from, to).flatMap((r, i) => r.filter((p) => column(p) === c).map((p) => ({ p, i: i + from }))));
  // A grid: rows that open a meal in more than one column.
  const bands = [...new Set(titles.map((t) => t.i))].filter((i) => titles.filter((t) => t.i === i).length > 1);
  const down = columns.map((c) => c.map((x) => x.p));
  if (bands[0] !== from || flowing !== undefined) return { from, to, blocks: down };
  const across = bands.flatMap((b, k) => columns.map((c) => c.filter((x) => x.i >= b && x.i < (bands[k + 1] ?? Infinity)).map((x) => x.p)));
  const numbers = (blocks: Piece[][]) => blocks.flatMap((b) => toRows(b).flatMap((r) => join(r, 1.2).filter(isMealTitle)).map((p) => order(p.text)));
  const downFirst = ascending(numbers(down)) && !ascending(numbers(across));
  return { from, to, blocks: downFirst ? down : across };
}

const spansColumns = (p: Piece, columns: readonly Column[]) => columns.filter((c) => p.x0 < c.x0 && p.x1 > c.x1).length >= 2;

function readRows(rows: readonly Piece[][], state: State): string[] {
  const lines: string[] = [];
  let body: Piece[][] = [];
  let fresh = false;

  const plain = (stretch: readonly Piece[][]) => {
    if (stretch.length === 0) return;
    // A day that begins further down the page opens its own block.
    const day = stretch.findIndex((r, i) => i > 0 && join(r, 3).filter((p) => isMenuHeading(p.text)).length > 0);
    if (day > 0) {
      plain(stretch.slice(0, day));
      plain(stretch.slice(day));
      return;
    }
    const cards = sideBySide(stretch);
    if (!cards) {
      lines.push(...plainLines(stretch));
      return;
    }
    lines.push(...(cards.from > 0 ? plainLines(stretch.slice(0, cards.from)) : []));
    for (const b of cards.blocks) if (b.length > 0) lines.push(...readRows(toRows(b), { meals: state.meals, pageEnds: [] }));
    plain(stretch.slice(cards.to));
  };
  const pageOf = (r: readonly Piece[]) => state.pageEnds.filter((y) => r[0]!.y < y).length;
  const plainPages = (stretch: readonly Piece[][]) => {
    for (const page of new Set(stretch.map(pageOf))) plain(stretch.filter((r) => pageOf(r) === page));
  };
  const flush = () => {
    if (body.length === 0) return;
    const shaped = body.filter((r) => r.length > 1).length >= body.length / 3;
    const table = state.columns && (fresh || shaped) ? readBody(body, state.columns, state) : undefined;
    if (table) lines.push(...table);
    else plainPages(body);
    body = [];
    fresh = false;
  };

  for (let i = 0; i < rows.length; ) {
    const header = readHeader(rows, i);
    if (header) {
      const same = state.columns?.map((c) => c.label).join("|") === header.columns.map((c) => c.label).join("|");
      if (same && !header.meal && body.length > 0 && pageOf(rows[i]!) !== pageOf(body[body.length - 1]!)) {
        i = header.to; // titles repeated at the top of the next page
        continue;
      }
      flush();
      if (header.meal) lines.push(header.meal);
      state.columns = header.columns;
      fresh = true;
      i = header.to;
      continue;
    }
    const row = rows[i]!;
    i++;
    if (!state.columns) {
      body.push(row);
      continue;
    }
    const whole = join(row, 3);
    const only = whole.length === 1 ? whole[0]! : undefined;
    const titled = count(state.columns, "meal") === 0 && count(state.columns, "day", "mealTitle") === 0;
    const title = only && ((titled && isMealTitle(only)) || isMenuHeading(only.text));
    const ends = only && ((SECTION_END.test(fold(only.text)) && !substitutesInRow(only.text)) || spansColumns(only, state.columns));
    if (title || ends) {
      flush();
      if (ends) delete state.columns;
      lines.push(clean(only.text));
    } else body.push(row);
  }
  flush();
  return lines;
}

/** "Substituições: ..." under a row belongs to the meal; the bare word opens a section. */
const substitutesInRow = (text: string) => !!substitutesHeader(text)?.items;

/** Far more text than a page of a plan holds; such a page keeps its lines, so that the work stays bounded. */
const MAX_PIECES = 2000;

/**
 * The lines of the file, with tables, weeks in columns and side-by-side meals written out one meal at a time. The
 * pages are read as one long page, because a table (and a meal of it) goes on from one to the next.
 */
export function readDietPages(pages: readonly (readonly string[] | DietPage)[], isNoise: (line: string) => boolean): string[] {
  const state: State = { meals: 0, pageEnds: [] };
  const out: string[] = [];
  let rows: Piece[][] = [];
  let ends: number[] = [];
  const flush = () => {
    if (rows.length > 0) out.push(...readRows(rows, Object.assign(state, { pageEnds: ends })));
    rows = [];
    ends = [];
  };
  for (const page of pages) {
    const { lines, runs }: DietPage = "lines" in page ? page : { lines: page };
    const mine = toRows((runs ?? []).filter((r) => r.text.trim() !== ""))
      .map((r) => {
        const noise = join(r, 3).filter((p) => isNoise(clean(p.text)));
        return join(r, 0.6).filter((p) => !noise.some((n) => p.x0 >= n.x0 && p.x1 <= n.x1));
      })
      .filter((r) => r.length > 0);
    if (mine.length === 0 || mine.reduce((n, r) => n + r.length, 0) > MAX_PIECES) {
      flush();
      out.push(...lines.filter((l) => !isNoise(clean(l))));
      continue;
    }
    const end = rows.length > 0 ? Math.min(...rows[rows.length - 1]!.map(bottom)) : 0;
    const first = Math.max(...mine[0]!.map(top));
    const shift = rows.length > 0 ? end - 0.9 * mine[0]![0]!.size - first : 0;
    if (rows.length > 0) ends.push(end);
    rows.push(...mine.map((r) => r.map((p) => ({ ...p, y: p.y + shift }))));
  }
  flush();
  return out;
}
