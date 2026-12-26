import type { TextRun } from "./dietTables";

// Geometry of text drawn on a page, shared by the readers of training plans and diets (rows, columns, cells).

/** Text drawn as one stretch: glyphs and words of a baseline without a column gap between them. */
export type Piece = TextRun;

export const SAME_ROW = 0.45;

export function toRows<T extends Piece>(pieces: readonly T[]): T[][] {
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
export function join(row: readonly Piece[], maxGap: number): Piece[] {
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

/** A horizontal extent. */
export interface Stretch {
  x0: number;
  x1: number;
}

/** Shared width of two stretches, or the distance between them as a negative number. */
export const closeness = (a: Stretch, b: Stretch) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

export interface Cell extends Piece {
  col: number;
}

/**
 * The column of each piece. Pieces that overlap horizontally over the whole body form one stretch, and the stretches
 * are matched to the titles from left to right: a centred title is often nearer to the numbers of its neighbour.
 * `place` picks the column of a piece on its own, when a stretch lies under several titles.
 * Lines of a single piece (wrapped names, a paragraph after the table) do not shape the stretches.
 */
export function assignColumns<C extends Stretch>(pieces: readonly Piece[], columns: readonly C[], place: (p: Piece, columns: readonly C[]) => number): Cell[] {
  const strips: Stretch[] = [];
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
  return pieces.map((p) => ({ ...p, col: merged ? place(p, columns) : path[strips.reduce((b, st, i) => (closeness(p, st) > closeness(p, strips[b]!) ? i : b), 0)]! }));
}

export const cellText = (cells: readonly Piece[]) =>
  toRows(cells)
    .map((r) => r.map((c) => c.text).join(" "))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
