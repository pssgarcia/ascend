import { loadFont, type Font } from "./fonts";
import { Lexer, PDF_LIMITS, PdfBudget, PdfDocument, PdfError, PdfName, PdfOp, PdfString, isStream, nameOf, type PdfDict, type PdfValue } from "./objects";

// Text extraction: runs the content streams of each page, records where each string lands, and rebuilds
// reading-order lines (top to bottom, left to right). Layout-only: no images, no OCR.

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

interface Run {
  text: string;
  x0: number;
  x1: number;
  y: number;
  /** Rendered font size (height of an em in page units). */
  size: number;
}

interface GState {
  ctm: Matrix;
  font?: Font;
  size: number;
  charSpace: number;
  wordSpace: number;
  hScale: number;
  leading: number;
  rise: number;
}

const MAX_FORM_DEPTH = 12;

/** A run as drawn, with the edges of its visible text (without the spaces around it). */
interface DrawnRun extends Run {
  ink0: number;
  ink1: number;
}

/** Fonts already built, shared by every page of a document (a font is usually used on all of them). */
type FontCache = Map<PdfDict, Map<string, Font>>;

class PageReader {
  runs: DrawnRun[] = [];

  constructor(
    private doc: PdfDocument,
    private fonts: FontCache,
    /** Pieces of text kept so far in the whole document. */
    private counter: { runs: number },
  ) {}

  private font(resources: PdfDict | undefined, name: string): Font | undefined {
    if (!resources) return undefined;
    let cache = this.fonts.get(resources);
    if (!cache) this.fonts.set(resources, (cache = new Map()));
    if (cache.has(name)) return cache.get(name);
    const fontDict = this.doc.dict(resources.get("Font"));
    const f = fontDict?.has(name) ? loadFont(this.doc, fontDict.get(name)) : undefined;
    cache.set(name, f!);
    return f;
  }

  run(content: Uint8Array, resources: PdfDict | undefined, ctm: Matrix, depth: number): void {
    const doc = this.doc;
    const lx = doc.lexer(content);
    const stack: GState[] = [];
    let gs: GState = { ctm, size: 0, charSpace: 0, wordSpace: 0, hScale: 1, leading: 0, rise: 0 };
    let tm: Matrix = IDENTITY;
    let tlm: Matrix = IDENTITY;
    let operands: PdfValue[] = [];

    const num = (i: number) => {
      const v = operands[operands.length - 1 - i];
      return typeof v === "number" ? v : 0;
    };
    const nextLine = (tx: number, ty: number) => {
      tlm = mul([1, 0, 0, 1, tx, ty], tlm);
      tm = tlm;
    };

    const show = (parts: PdfValue[]) => {
      const font = gs.font;
      if (!font || !gs.size) return;
      const start = mul([gs.size * gs.hScale, 0, 0, gs.size, 0, gs.rise], mul(tm, gs.ctm));
      let tx = 0;
      let text = "";
      let inkStart: number | undefined;
      let inkEnd = 0;
      for (const p of parts) {
        if (typeof p === "number") {
          const shift = (-p / 1000) * gs.size * gs.hScale;
          // A large negative adjustment is a word gap typed as kerning.
          if (p < -200 && text && !text.endsWith(" ")) text += " ";
          tx += shift;
          continue;
        }
        if (!(p instanceof PdfString)) continue;
        for (const g of font.decode(p.bytes)) {
          text += g.text;
          if (g.text.trim()) inkStart ??= tx;
          tx += (g.width * gs.size + gs.charSpace + (g.isSpace ? gs.wordSpace : 0)) * gs.hScale;
          if (g.text.trim()) inkEnd = tx;
        }
      }
      const end = mul([1, 0, 0, 1, tx, 0], tm);
      const xAt = (dx: number) => mul([gs.size * gs.hScale, 0, 0, gs.size, 0, gs.rise], mul(mul([1, 0, 0, 1, dx, 0], tm), gs.ctm))[4];
      const [x1, ink0, ink1] = [xAt(tx), xAt(inkStart ?? 0), xAt(inkEnd)];
      tm = end;
      if (!text) return;
      const size = Math.hypot(start[2], start[3]) || Math.abs(gs.size);
      if (++this.counter.runs > PDF_LIMITS.maxRuns) throw new PdfError("too_large");
      this.runs.push({ text, x0: start[4], x1, y: start[5], size, ink0, ink1 });
    };

    while (!lx.atEnd()) {
      const v = lx.read();
      if (v === undefined) break;
      if (!(v instanceof PdfOp)) {
        operands.push(v);
        continue;
      }
      switch (v.op) {
        case "q":
          stack.push({ ...gs });
          break;
        case "Q":
          gs = stack.pop() ?? gs;
          break;
        case "cm":
          gs.ctm = mul([num(5), num(4), num(3), num(2), num(1), num(0)], gs.ctm);
          break;
        case "BT":
          tm = tlm = IDENTITY;
          break;
        case "Tf": {
          const name = operands[operands.length - 2];
          gs.font = name instanceof PdfName ? this.font(resources, name.name) : undefined;
          gs.size = num(0);
          break;
        }
        case "Tc":
          gs.charSpace = num(0);
          break;
        case "Tw":
          gs.wordSpace = num(0);
          break;
        case "Tz":
          gs.hScale = num(0) / 100;
          break;
        case "TL":
          gs.leading = num(0);
          break;
        case "Ts":
          gs.rise = num(0);
          break;
        case "Td":
          nextLine(num(1), num(0));
          break;
        case "TD":
          gs.leading = -num(0);
          nextLine(num(1), num(0));
          break;
        case "Tm":
          tm = tlm = [num(5), num(4), num(3), num(2), num(1), num(0)];
          break;
        case "T*":
          nextLine(0, -gs.leading);
          break;
        case "Tj":
          show(operands.slice(-1));
          break;
        case "'":
          nextLine(0, -gs.leading);
          show(operands.slice(-1));
          break;
        case '"':
          gs.wordSpace = num(2);
          gs.charSpace = num(1);
          nextLine(0, -gs.leading);
          show(operands.slice(-1));
          break;
        case "TJ": {
          const arr = operands[operands.length - 1];
          if (Array.isArray(arr)) show(arr);
          break;
        }
        case "Do": {
          const name = operands[operands.length - 1];
          if (!(name instanceof PdfName) || depth >= MAX_FORM_DEPTH) break;
          const xo = doc.resolve(doc.dict(resources?.get("XObject"))?.get(name.name));
          if (!isStream(xo) || nameOf(xo.dict.get("Subtype")) !== "Form") break;
          const data = doc.decode(xo);
          if (!data) break;
          const m = doc.resolve(xo.dict.get("Matrix"));
          const fm: Matrix = Array.isArray(m) && m.length === 6 ? (m.map((x) => doc.num(x) ?? 0) as Matrix) : IDENTITY;
          const res = doc.dict(xo.dict.get("Resources")) ?? resources;
          this.run(data, res, mul(fm, gs.ctm), depth + 1);
          break;
        }
        case "BI":
          skipInlineImage(lx);
          break;
        default:
          break;
      }
      operands = [];
    }
  }
}

function skipInlineImage(lx: Lexer): void {
  const b = lx.buf;
  // advance to "ID", then to whitespace + "EI" + whitespace/end
  for (;;) {
    const v = lx.read();
    if (v === undefined) return;
    if (v instanceof PdfOp && v.op === "ID") break;
  }
  const from = lx.pos + 1;
  let p = from;
  while (p + 2 < b.length) {
    if ((b[p] === 0x20 || b[p] === 0x0a || b[p] === 0x0d) && b[p + 1] === 0x45 && b[p + 2] === 0x49 && (p + 3 >= b.length || b[p + 3]! <= 0x20)) {
      lx.pos = p + 3;
      lx.budget.tick(p - from);
      return;
    }
    p++;
  }
  lx.budget.tick(p - from);
  lx.pos = b.length;
}

/** Groups runs into reading-order lines. Runs far apart on the same baseline become separate lines. */
export function linesFromRuns(runs: readonly Run[]): string[] {
  const sorted = runs.filter((r) => r.text.trim() !== "").sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const rows: Run[][] = [];
  for (const r of sorted) {
    const row = rows[rows.length - 1];
    if (row) {
      const ref = row[0]!;
      if (Math.abs(ref.y - r.y) <= 0.45 * Math.min(ref.size, r.size)) {
        row.push(r);
        continue;
      }
    }
    rows.push([r]);
  }
  const lines: string[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x0 - b.x0);
    let line = "";
    let prev: Run | undefined;
    for (const r of row) {
      if (prev) {
        // the same text drawn twice (fake bold, shadows)
        if (r.text === prev.text && Math.abs(r.x0 - prev.x0) < 0.2 * r.size) continue;
        const gap = r.x0 - prev.x1;
        const em = Math.min(r.size, prev.size);
        if (gap > 3 * em) {
          lines.push(clean(line));
          line = "";
        } else if (gap > 0.18 * em && !line.endsWith(" ") && !r.text.startsWith(" ")) line += " ";
      }
      line += r.text;
      prev = r;
    }
    lines.push(clean(line));
  }
  return lines.filter((l) => l !== "");
}

const clean = (s: string) =>
  s
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    // eslint-disable-next-line no-control-regex -- PDF text can carry control characters; they become spaces.
    .replace(/[\u0000-\u0008\u000B-\u001F  -​]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");

/**
 * Text of a PDF, one array of lines per page, in reading order. Throws PdfError for files that are not PDFs,
 * are encrypted, have no extractable text (scanned images), are over the size limit (`too_large`) or are too
 * damaged, deep or heavy to read within the work and time limits (`unreadable`).
 */
export function extractPdfPages(bytes: Uint8Array, options?: PdfReadOptions): string[][] {
  return extractPdfLayout(bytes, options).map((p) => p.lines);
}

export interface PdfPageLayout {
  /** Reading-order lines, as extractPdfPages returns them. */
  lines: string[];
  /** Every piece of text with where it was drawn (PDF units, y grows upwards); for reading tables by column. */
  runs: Run[];
}

export interface PdfReadOptions {
  /** Wall-clock limit for the whole document, in milliseconds (default 20 seconds). */
  timeoutMs?: number;
}

export interface PdfAsyncReadOptions extends PdfReadOptions {
  /** Called between pages, when the work has run a while, so that the caller can let the UI breathe. */
  yieldToUi?: () => Promise<void>;
}

/** Reads one document page by page; the work and time budgets cover the document, not each page. */
class LayoutReader {
  private doc: PdfDocument;
  private pages: PdfDict[];
  private fonts: FontCache = new Map();
  private counter = { runs: 0 };

  constructor(bytes: Uint8Array, options: PdfReadOptions | undefined) {
    this.doc = new PdfDocument(bytes, new PdfBudget(options?.timeoutMs));
    this.pages = this.doc.pages();
  }

  get count(): number {
    return this.pages.length;
  }

  page(i: number): PdfPageLayout {
    const doc = this.doc;
    const page = this.pages[i]!;
    const reader = new PageReader(doc, this.fonts, this.counter);
    const contents = doc.resolve(page.get("Contents"));
    const streams = Array.isArray(contents) ? contents.map((c) => doc.resolve(c)) : [contents];
    const parts: Uint8Array[] = [];
    for (const s of streams) {
      if (!isStream(s)) continue;
      const d = doc.decode(s);
      if (d) parts.push(d, Uint8Array.of(0x0a));
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    const all = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      all.set(p, off);
      off += p.length;
    }
    reader.run(all, doc.dict(page.get("Resources")), IDENTITY, 0);
    const runs = reader.runs.filter((r) => r.text.trim() !== "").map((r) => ({ text: clean(r.text), x0: r.ink0, x1: r.ink1, y: r.y, size: r.size }));
    return { lines: linesFromRuns(reader.runs), runs };
  }
}

const finish = (out: PdfPageLayout[]): PdfPageLayout[] => {
  if (out.every((p) => p.lines.length === 0)) throw new PdfError("no_text");
  return out;
};

/** Like extractPdfPages, keeping the position of each piece of text as well. */
export function extractPdfLayout(bytes: Uint8Array, options?: PdfReadOptions): PdfPageLayout[] {
  const reader = new LayoutReader(bytes, options);
  const out: PdfPageLayout[] = [];
  for (let i = 0; i < reader.count; i++) out.push(reader.page(i));
  return finish(out);
}

/**
 * Same result as extractPdfLayout, but gives `yieldToUi` a turn between pages once the work has run for a few
 * milliseconds, so that a long document does not freeze the screen. Same limits and errors.
 */
export async function extractPdfLayoutAsync(bytes: Uint8Array, options?: PdfAsyncReadOptions): Promise<PdfPageLayout[]> {
  const yieldToUi = options?.yieldToUi;
  let last = Date.now();
  const breathe = async () => {
    if (yieldToUi && Date.now() - last > YIELD_AFTER_MS) {
      await yieldToUi();
      last = Date.now();
    }
  };
  const reader = new LayoutReader(bytes, options);
  const out: PdfPageLayout[] = [];
  for (let i = 0; i < reader.count; i++) {
    await breathe();
    out.push(reader.page(i));
  }
  return finish(out);
}

export async function extractPdfPagesAsync(bytes: Uint8Array, options?: PdfAsyncReadOptions): Promise<string[][]> {
  return (await extractPdfLayoutAsync(bytes, options)).map((p) => p.lines);
}

const YIELD_AFTER_MS = 12;

export type { Run, Run as PdfRun };
