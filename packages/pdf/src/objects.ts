import { Inflate } from "fflate";

// Minimal PDF object model and parser: enough to find pages, fonts and content streams.
// Strings are kept as "binary strings" (one char per byte, 0-255).

export class PdfName {
  constructor(readonly name: string) {}
}

export class PdfRef {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}

export class PdfString {
  constructor(readonly bytes: string) {}
}

/** An operator or other bare word inside a content stream. */
export class PdfOp {
  constructor(readonly op: string) {}
}

export type PdfDict = Map<string, PdfValue>;

export interface PdfStream {
  dict: PdfDict;
  /** Raw (still encoded) bytes. */
  raw: Uint8Array;
}

export type PdfValue = number | boolean | null | PdfName | PdfRef | PdfString | PdfOp | PdfValue[] | PdfDict | PdfStream;

/** Hard limits that keep a hostile or damaged file from freezing or exhausting the device. */
export const PDF_LIMITS = {
  /** Larger files are refused before they are parsed. */
  maxFileBytes: 15 * 1024 * 1024,
  /** Largest decoded stream. Content streams, fonts and object streams of real documents are far smaller. */
  maxStreamBytes: 16 * 1024 * 1024,
  /** Everything decoded for one document, summed. */
  maxDocBytes: 64 * 1024 * 1024,
  /** Tokens read and bytes processed for one document (pages do not get a budget each). */
  maxOps: 10_000_000,
  /** Pieces of text kept for one document. */
  maxRuns: 500_000,
  /** Nesting of arrays and dictionaries. */
  maxDepth: 128,
  /** Wall-clock time for one document. */
  timeoutMs: 20_000,
};

/** Work done while reading one document. Throws PdfError("unreadable") when the work or the time runs out. */
export class PdfBudget {
  ops = 0;
  /** Bytes produced by stream decoding so far. */
  decoded = 0;
  private nextClock = 4096;
  private readonly deadline: number;
  constructor(timeoutMs: number = PDF_LIMITS.timeoutMs) {
    this.deadline = Date.now() + timeoutMs;
  }

  tick(n = 1): void {
    this.ops += n;
    if (this.ops > PDF_LIMITS.maxOps) throw new PdfError("unreadable");
    if (this.ops >= this.nextClock) {
      this.nextClock = this.ops + 4096;
      if (Date.now() > this.deadline) throw new PdfError("unreadable");
    }
  }
}

export const isDict = (v: unknown): v is PdfDict => v instanceof Map;
export const isStream = (v: unknown): v is PdfStream => typeof v === "object" && v !== null && "raw" in v && "dict" in v;
export const nameOf = (v: unknown): string | undefined => (v instanceof PdfName ? v.name : undefined);

const MAX_FILTERS = 8;
const MAX_TRAILERS = 16;

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

export function bytesToBinary(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = start; i < end; i += CHUNK) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, Math.min(end, i + CHUNK))));
  }
  return out;
}

/** Tokenizer and value parser over a byte buffer. */
export class Lexer {
  pos: number;
  private depth = 0;
  constructor(
    readonly buf: Uint8Array,
    start = 0,
    readonly budget: PdfBudget = new PdfBudget(),
  ) {
    this.pos = start;
  }

  /** Bytes consumed since `from` count against the budget (sixteen to one: tokens are what mostly cost). */
  private spent(from: number): void {
    const n = (this.pos - from) >> 4;
    if (n) this.budget.tick(n);
  }

  private skipSpace(): void {
    const b = this.buf;
    const from = this.pos;
    while (this.pos < b.length) {
      const c = b[this.pos]!;
      if (WS.has(c)) this.pos++;
      else if (c === 0x25) {
        // comment to end of line
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
    this.spent(from);
  }

  atEnd(): boolean {
    this.skipSpace();
    return this.pos >= this.buf.length;
  }

  /** Reads one value. Integers followed by `gen R` become references. Bare words become PdfOp. */
  read(): PdfValue | undefined {
    this.budget.tick();
    this.skipSpace();
    const b = this.buf;
    if (this.pos >= b.length) return undefined;
    const c = b[this.pos]!;
    if (c === 0x2f) return this.readName();
    if (c === 0x28) return this.readLiteral();
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2;
        this.enter();
        const d = this.readDict();
        this.depth--;
        return d;
      }
      return this.readHex();
    }
    if (c === 0x5b) {
      this.pos++;
      this.enter();
      const arr = this.readArray();
      this.depth--;
      return arr;
    }
    if (c === 0x5d || c === 0x3e || c === 0x29 || c === 0x7b || c === 0x7d) {
      // stray delimiter: skip it
      this.pos++;
      return new PdfOp(String.fromCharCode(c));
    }
    const word = this.readWord();
    if (/^[+-]?(\d+(?:\.\d*)?|\.\d+)$/.test(word)) {
      const n = Number(word);
      if (/^\d+$/.test(word)) {
        // maybe "num gen R"
        const save = this.pos;
        this.skipSpace();
        const w2 = this.readWord();
        if (/^\d+$/.test(w2)) {
          this.skipSpace();
          if (this.buf[this.pos] === 0x52 && (this.pos + 1 >= this.buf.length || WS.has(this.buf[this.pos + 1]!) || DELIM.has(this.buf[this.pos + 1]!))) {
            this.pos++;
            return new PdfRef(n, Number(w2));
          }
        }
        this.pos = save;
      }
      return n;
    }
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    return new PdfOp(word);
  }

  private enter(): void {
    if (++this.depth > PDF_LIMITS.maxDepth) throw new PdfError("unreadable");
  }

  private readArray(): PdfValue[] {
    const b = this.buf;
    const arr: PdfValue[] = [];
    for (;;) {
      this.skipSpace();
      if (this.pos >= b.length) return arr;
      if (b[this.pos] === 0x5d) {
        this.pos++;
        return arr;
      }
      const v = this.read();
      if (v === undefined) return arr;
      arr.push(v);
    }
  }

  readWord(): string {
    const b = this.buf;
    const start = this.pos;
    while (this.pos < b.length && !WS.has(b[this.pos]!) && !DELIM.has(b[this.pos]!)) this.pos++;
    if (this.pos === start && this.pos < b.length) this.pos++; // never stall
    this.spent(start);
    return bytesToBinary(b, start, this.pos);
  }

  private readName(): PdfName {
    this.pos++; // '/'
    const raw = this.readWordNoAdvanceGuard();
    return new PdfName(raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))));
  }

  private readWordNoAdvanceGuard(): string {
    const b = this.buf;
    const start = this.pos;
    while (this.pos < b.length && !WS.has(b[this.pos]!) && !DELIM.has(b[this.pos]!)) this.pos++;
    this.spent(start);
    return bytesToBinary(b, start, this.pos);
  }

  private readLiteral(): PdfString {
    const b = this.buf;
    const from = this.pos;
    this.pos++; // '('
    let depth = 1;
    const out: number[] = [];
    while (this.pos < b.length) {
      const c = b[this.pos++]!;
      if (c === 0x5c) {
        const n = b[this.pos++];
        if (n === undefined) break;
        switch (n) {
          case 0x6e: out.push(0x0a); break; // n
          case 0x72: out.push(0x0d); break; // r
          case 0x74: out.push(0x09); break; // t
          case 0x62: out.push(0x08); break; // b
          case 0x66: out.push(0x0c); break; // f
          case 0x0d:
            if (b[this.pos] === 0x0a) this.pos++;
            break; // line continuation
          case 0x0a:
            break;
          default:
            if (n >= 0x30 && n <= 0x37) {
              let v = n - 0x30;
              for (let k = 0; k < 2 && b[this.pos]! >= 0x30 && b[this.pos]! <= 0x37; k++) v = v * 8 + (b[this.pos++]! - 0x30);
              out.push(v & 0xff);
            } else out.push(n);
        }
        continue;
      }
      if (c === 0x28) depth++;
      else if (c === 0x29 && --depth === 0) break;
      out.push(c);
    }
    this.spent(from);
    return new PdfString(bytesToBinary(Uint8Array.from(out)));
  }

  private readHex(): PdfString {
    const b = this.buf;
    const from = this.pos;
    this.pos++; // '<'
    let hex = "";
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const c = b[this.pos++]!;
      if (!WS.has(c)) hex += String.fromCharCode(c);
    }
    this.pos++; // '>'
    if (hex.length % 2) hex += "0";
    let s = "";
    for (let i = 0; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) || 0);
    this.spent(from);
    return new PdfString(s);
  }

  private readDict(): PdfDict {
    const d: PdfDict = new Map();
    const b = this.buf;
    for (;;) {
      this.skipSpace();
      if (this.pos >= b.length) return d;
      if (b[this.pos] === 0x3e && b[this.pos + 1] === 0x3e) {
        this.pos += 2;
        return d;
      }
      const k = this.read();
      if (!(k instanceof PdfName)) {
        if (k === undefined) return d;
        continue;
      }
      const v = this.read();
      if (v === undefined) return d;
      d.set(k.name, v);
    }
  }
}

// ---------------------------------------------------------------------------
// Document: object table, resolution, stream decoding
// ---------------------------------------------------------------------------

export class PdfDocument {
  private offsets = new Map<number, number>();
  private cache = new Map<number, PdfValue>();
  private inObjStm = new Map<number, { stm: number; index: number }>();
  /** Offsets of the objects of each object stream, in order (-1 when unreadable). */
  private objStmOffsets = new Map<number, number[]>();
  /** Decoded streams, so a form or font used on every page is decoded once. */
  private decoded = new Map<PdfStream, Uint8Array | undefined>();
  /** Where the last search for "endstream" started and what it found. */
  private endSearch = { from: 0, to: -2 };
  readonly text: string;
  readonly budget: PdfBudget;

  constructor(
    readonly bytes: Uint8Array,
    budget: PdfBudget = new PdfBudget(),
  ) {
    this.budget = budget;
    if (bytes.length > PDF_LIMITS.maxFileBytes) throw new PdfError("too_large");
    this.text = bytesToBinary(bytes);
    const header = this.text.indexOf("%PDF");
    if (header < 0 || header > 1024) throw new PdfError("not_pdf");
    this.scanObjectHeaders();
    if (this.offsets.size === 0) throw new PdfError("unreadable");
    // Objects stored inside object streams (PDF 1.5+).
    for (const num of [...this.offsets.keys()]) {
      const v = this.getRaw(num);
      if (isStream(v) && nameOf(v.dict.get("Type")) === "ObjStm") this.indexObjectStream(num, v);
    }
  }

  /**
   * Finds every "n g obj" header, later definitions (incremental updates) winning. Linear in the file: it looks
   * for the word "obj" and reads the two numbers backwards from it, so a long run of digits costs nothing.
   */
  private scanObjectHeaders(): void {
    const t = this.text;
    const space = (i: number) => {
      const c = t.charCodeAt(i);
      return c === 0x20 || (c >= 0x09 && c <= 0x0d) || c === 0xa0;
    };
    const digit = (i: number) => {
      const c = t.charCodeAt(i);
      return c >= 0x30 && c <= 0x39;
    };
    for (let at = t.indexOf("obj"); at >= 0; at = t.indexOf("obj", at + 3)) {
      this.budget.tick();
      const after = t.charCodeAt(at + 3);
      if ((after >= 0x30 && after <= 0x39) || (after >= 0x41 && after <= 0x5a) || (after >= 0x61 && after <= 0x7a) || after === 0x5f) continue;
      let p = at;
      while (p > 0 && space(p - 1)) p--;
      if (p === at) continue;
      const genEnd = p;
      while (p > 0 && digit(p - 1)) p--;
      if (genEnd - p < 1 || genEnd - p > 5) continue;
      const numEnd = p;
      while (p > 0 && space(p - 1)) p--;
      if (p === numEnd) continue;
      const end = p;
      while (p > 0 && digit(p - 1)) p--;
      if (end - p < 1 || end - p > 10) continue;
      if (p > 0 && !/[\s>\]]/.test(t[p - 1]!)) continue;
      this.offsets.set(Number(t.slice(p, end)), at + 3);
    }
  }

  /** Index of the first "endstream" at or after `from`, or -1. Remembers the last answer so that many streams sharing one end (or none) do not each rescan the file. */
  private findEndstream(from: number): number {
    const last = this.endSearch;
    if (from >= last.from && (last.to === -1 || (last.to >= 0 && from <= last.to))) return last.to;
    const to = this.text.indexOf("endstream", from);
    this.endSearch = { from, to };
    return to;
  }

  private indexObjectStream(num: number, s: PdfStream): void {
    const data = this.decode(s);
    if (!data) return;
    const n = Math.min(this.num(s.dict.get("N")) ?? 0, data.length);
    const lx = new Lexer(data, 0, this.budget);
    const offsets: number[] = [];
    for (let i = 0; i < n; i++) {
      const objNum = lx.read();
      const offset = lx.read();
      offsets.push(typeof offset === "number" ? offset : -1);
      if (typeof objNum === "number" && !this.offsets.has(objNum)) this.inObjStm.set(objNum, { stm: num, index: i });
    }
    this.objStmOffsets.set(num, offsets);
  }

  /** A lexer that counts its work against this document's budget. */
  lexer(buf: Uint8Array, start = 0): Lexer {
    return new Lexer(buf, start, this.budget);
  }

  private getRaw(num: number): PdfValue | undefined {
    if (this.cache.has(num)) return this.cache.get(num);
    const off = this.offsets.get(num);
    let value: PdfValue | undefined;
    if (off !== undefined) {
      const lx = this.lexer(this.bytes, off);
      value = lx.read();
      if (isDict(value)) {
        // stream?
        const save = lx.pos;
        lx.pos = skipWs(this.bytes, lx.pos);
        if (lx.readWord() === "stream") {
          let p = lx.pos;
          if (this.bytes[p] === 0x0d) p++;
          if (this.bytes[p] === 0x0a) p++;
          let len = this.num(value.get("Length"));
          const endIdx = this.findEndstream(p);
          if (len === undefined || len < 0 || p + len > this.bytes.length || (endIdx >= 0 && p + len > endIdx)) len = endIdx >= 0 ? endIdx - p : this.bytes.length - p;
          value = { dict: value, raw: this.bytes.subarray(p, p + len) };
        } else lx.pos = save;
      }
    } else {
      const loc = this.inObjStm.get(num);
      if (loc) value = this.readFromObjStm(loc.stm, loc.index);
    }
    this.cache.set(num, value ?? null);
    return value;
  }

  private readFromObjStm(stmNum: number, index: number): PdfValue | undefined {
    const s = this.getRaw(stmNum);
    if (!isStream(s)) return undefined;
    const data = this.decode(s);
    if (!data) return undefined;
    const first = this.num(s.dict.get("First")) ?? 0;
    const offset = this.objStmOffsets.get(stmNum)?.[index] ?? -1;
    if (offset < 0) return undefined;
    return this.lexer(data, first + offset).read();
  }

  resolve(v: PdfValue | undefined, depth = 0): PdfValue | undefined {
    if (v instanceof PdfRef) return depth > 32 ? undefined : this.resolve(this.getRaw(v.num), depth + 1);
    return v;
  }

  get(d: PdfDict | undefined, key: string): PdfValue | undefined {
    return d ? this.resolve(d.get(key)) : undefined;
  }

  dict(v: PdfValue | undefined): PdfDict | undefined {
    const r = this.resolve(v);
    if (isDict(r)) return r;
    if (isStream(r)) return r.dict;
    return undefined;
  }

  num(v: PdfValue | undefined): number | undefined {
    const r = this.resolve(v);
    return typeof r === "number" ? r : undefined;
  }

  /** Decoded stream bytes, or undefined when a filter is not supported. Decoded once per stream. */
  decode(s: PdfStream): Uint8Array | undefined {
    if (this.decoded.has(s)) return this.decoded.get(s);
    const data = this.decodeFilters(s);
    this.decoded.set(s, data);
    return data;
  }

  /** Counts a decoded stream against the document total; throws when the total gets out of hand. */
  private charge(n: number): void {
    this.budget.decoded += n;
    if (this.budget.decoded > PDF_LIMITS.maxDocBytes || n > PDF_LIMITS.maxStreamBytes) throw new PdfError("too_large");
  }

  private decodeFilters(s: PdfStream): Uint8Array | undefined {
    const f = this.resolve(s.dict.get("Filter"));
    if (Array.isArray(f) && f.length > MAX_FILTERS) throw new PdfError("unreadable");
    const filters = (Array.isArray(f) ? f : f ? [f] : []).map((x) => nameOf(this.resolve(x)));
    const parmsRaw = this.resolve(s.dict.get("DecodeParms"));
    const parmsList = Array.isArray(parmsRaw) ? parmsRaw : [parmsRaw];
    let data: Uint8Array = s.raw;
    for (let i = 0; i < filters.length; i++) {
      const name = filters[i];
      const parms = this.dict(parmsList[i] ?? undefined);
      if (name === "FlateDecode" || name === "Fl") {
        data = inflate(data, PDF_LIMITS.maxDocBytes - this.budget.decoded, this.budget);
        const predictor = this.num(parms?.get("Predictor")) ?? 1;
        if (predictor >= 10) data = undoPngPredictor(data, (this.num(parms?.get("Columns")) ?? 1) * (this.num(parms?.get("Colors")) ?? 1) * Math.ceil((this.num(parms?.get("BitsPerComponent")) ?? 8) / 8));
      } else if (name === "ASCIIHexDecode" || name === "AHx") data = asciiHex(data);
      else if (name === "ASCII85Decode" || name === "A85") data = ascii85(data);
      else return undefined;
      this.charge(data.length);
    }
    return data;
  }

  /** The document catalog: from the trailer, else the first object typed /Catalog. */
  catalog(): PdfDict | undefined {
    const trailers: PdfDict[] = [];
    const re = /trailer\s*<</g;
    const at: number[] = [];
    for (let m = re.exec(this.text); m; m = re.exec(this.text)) at.push(m.index + 7);
    // Only the latest trailers matter (incremental updates stack them up, newest last).
    for (const p of at.slice(-MAX_TRAILERS)) {
      const d = this.lexer(this.bytes, p).read();
      if (isDict(d)) trailers.push(d);
    }
    for (const t of trailers.reverse()) {
      if (t.has("Encrypt")) throw new PdfError("encrypted");
      const c = this.dict(t.get("Root"));
      if (c) return c;
    }
    for (const num of this.offsets.keys()) {
      const v = this.getRaw(num);
      const d = isStream(v) ? v.dict : isDict(v) ? v : undefined;
      if (d && nameOf(d.get("Type")) === "XRef") {
        if (d.has("Encrypt")) throw new PdfError("encrypted");
        const c = this.dict(d.get("Root"));
        if (c) return c;
      }
    }
    for (const num of [...this.offsets.keys(), ...this.inObjStm.keys()]) {
      const v = this.getRaw(num);
      if (isDict(v) && nameOf(v.get("Type")) === "Catalog") return v;
    }
    return undefined;
  }

  /** Page dictionaries in order, with inherited Resources and MediaBox filled in. */
  pages(): PdfDict[] {
    const out: PdfDict[] = [];
    const root = this.dict(this.catalog()?.get("Pages"));
    const seen = new Set<PdfDict>();
    const walk = (node: PdfDict | undefined, inherited: { res?: PdfValue; box?: PdfValue }, depth = 0) => {
      if (!node || seen.has(node) || out.length > 2000 || depth > PDF_LIMITS.maxDepth) return;
      this.budget.tick();
      seen.add(node);
      const res = node.get("Resources") ?? inherited.res;
      const box = node.get("MediaBox") ?? inherited.box;
      const kids = this.resolve(node.get("Kids"));
      if (Array.isArray(kids)) {
        for (const k of kids) walk(this.dict(k), { res, box }, depth + 1);
        return;
      }
      const page: PdfDict = new Map(node);
      if (res !== undefined) page.set("Resources", res);
      if (box !== undefined) page.set("MediaBox", box);
      out.push(page);
    };
    walk(root, {});
    return out;
  }
}

export class PdfError extends Error {
  constructor(readonly code: "not_pdf" | "encrypted" | "no_text" | "too_large" | "unreadable") {
    super(
      code === "not_pdf"
        ? "This file is not a PDF"
        : code === "encrypted"
          ? "This PDF is password-protected"
          : code === "too_large"
            ? "This PDF is too large to read"
            : code === "unreadable"
              ? "This PDF could not be read"
              : "This PDF has no text",
    );
    this.name = "PdfError";
  }
}

function skipWs(b: Uint8Array, p: number): number {
  while (p < b.length && WS.has(b[p]!)) p++;
  return p;
}

/** Marks the output cap being hit, to tell it from damaged data. */
class InflateOverflow extends Error {}

/** Input fed to the inflater at a time: bounds how much output one step can produce (about 1000:1). */
const INFLATE_STEP = 2048;

/**
 * Flate-decodes at most `room` bytes (and never more than the stream limit); a bigger result throws
 * PdfError("too_large"). Truncated or damaged data keeps whatever decoded before the damage.
 */
function inflate(data: Uint8Array, room: number, budget: PdfBudget): Uint8Array {
  const cap = Math.min(PDF_LIMITS.maxStreamBytes, room);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const z = new Inflate((chunk) => {
    total += chunk.length;
    if (total > cap) throw new InflateOverflow();
    chunks.push(chunk);
  });
  try {
    // skip the two-byte zlib header; the trailing checksum is not needed
    for (let i = 2; i < data.length; i += INFLATE_STEP) {
      budget.tick();
      z.push(data.subarray(i, Math.min(data.length, i + INFLATE_STEP)));
    }
  } catch (e) {
    if (e instanceof InflateOverflow) throw new PdfError("too_large");
    if (e instanceof PdfError) throw e;
    // damaged or finished stream: keep what came out
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function undoPngPredictor(data: Uint8Array, rowBytes: number): Uint8Array {
  if (!(rowBytes >= 1) || rowBytes > data.length) return data;
  const stride = rowBytes + 1;
  const rows = Math.floor(data.length / stride);
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const type = data[r * stride]!;
    for (let i = 0; i < rowBytes; i++) {
      const raw = data[r * stride + 1 + i]!;
      const left = i > 0 ? out[r * rowBytes + i - 1]! : 0;
      const up = r > 0 ? out[(r - 1) * rowBytes + i]! : 0;
      const ul = r > 0 && i > 0 ? out[(r - 1) * rowBytes + i - 1]! : 0;
      let v = raw;
      if (type === 1) v = raw + left;
      else if (type === 2) v = raw + up;
      else if (type === 3) v = raw + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - ul;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - ul);
        v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
      }
      out[r * rowBytes + i] = v & 0xff;
    }
  }
  return out;
}

function asciiHex(data: Uint8Array): Uint8Array {
  const s = bytesToBinary(data).replace(/[^0-9a-fA-F>]/g, "");
  const hex = s.split(">")[0]!;
  const out = new Uint8Array(Math.ceil(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt((hex.slice(i * 2, i * 2 + 2) + "0").slice(0, 2), 16);
  return out;
}

function ascii85(data: Uint8Array): Uint8Array {
  const s = bytesToBinary(data).replace(/\s/g, "").replace(/^<~/, "").split("~>")[0]!;
  const out = new Uint8Array(Math.min(s.length * 4, PDF_LIMITS.maxStreamBytes));
  let o = 0;
  let group: number[] = [];
  const put = (...bytes: number[]) => {
    if (o + bytes.length > out.length) throw new PdfError("too_large");
    for (const b of bytes) out[o++] = b;
  };
  const flush = (n: number) => {
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    put(...[(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff].slice(0, n));
    group = [];
  };
  for (const ch of s) {
    if (ch === "z" && group.length === 0) {
      put(0, 0, 0, 0);
      continue;
    }
    const c = ch.charCodeAt(0) - 33;
    if (c < 0 || c > 84) continue;
    group.push(c);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) flush(group.length - 1);
  return out.slice(0, o);
}
