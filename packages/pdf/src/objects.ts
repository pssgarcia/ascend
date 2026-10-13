import { inflateSync, unzlibSync } from "fflate";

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

export const isDict = (v: unknown): v is PdfDict => v instanceof Map;
export const isStream = (v: unknown): v is PdfStream => typeof v === "object" && v !== null && "raw" in v && "dict" in v;
export const nameOf = (v: unknown): string | undefined => (v instanceof PdfName ? v.name : undefined);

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
  constructor(
    readonly buf: Uint8Array,
    start = 0,
  ) {
    this.pos = start;
  }

  private skipSpace(): void {
    const b = this.buf;
    while (this.pos < b.length) {
      const c = b[this.pos]!;
      if (WS.has(c)) this.pos++;
      else if (c === 0x25) {
        // comment to end of line
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
  }

  atEnd(): boolean {
    this.skipSpace();
    return this.pos >= this.buf.length;
  }

  /** Reads one value. Integers followed by `gen R` become references. Bare words become PdfOp. */
  read(): PdfValue | undefined {
    this.skipSpace();
    const b = this.buf;
    if (this.pos >= b.length) return undefined;
    const c = b[this.pos]!;
    if (c === 0x2f) return this.readName();
    if (c === 0x28) return this.readLiteral();
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2;
        return this.readDict();
      }
      return this.readHex();
    }
    if (c === 0x5b) {
      this.pos++;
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
    if (c === 0x5d || c === 0x3e || c === 0x29 || c === 0x7b || c === 0x7d) {
      // stray delimiter: skip it
      this.pos++;
      return new PdfOp(String.fromCharCode(c));
    }
    const word = this.readWord();
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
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

  readWord(): string {
    const b = this.buf;
    const start = this.pos;
    while (this.pos < b.length && !WS.has(b[this.pos]!) && !DELIM.has(b[this.pos]!)) this.pos++;
    if (this.pos === start && this.pos < b.length) this.pos++; // never stall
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
    return bytesToBinary(b, start, this.pos);
  }

  private readLiteral(): PdfString {
    const b = this.buf;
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
    return new PdfString(String.fromCharCode(...out));
  }

  private readHex(): PdfString {
    const b = this.buf;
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
  readonly text: string;

  constructor(readonly bytes: Uint8Array) {
    this.text = bytesToBinary(bytes);
    const header = this.text.indexOf("%PDF");
    if (header < 0 || header > 1024) throw new PdfError("not_pdf");
    // Scan for "n g obj" headers. Later definitions (incremental updates) win.
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    for (let m = re.exec(this.text); m; m = re.exec(this.text)) {
      const prev = m.index === 0 ? "\n" : this.text[m.index - 1]!;
      if (!/[\s>\]]/.test(prev) && m.index !== 0) continue;
      this.offsets.set(Number(m[1]), m.index + m[0].length);
    }
    // Objects stored inside object streams (PDF 1.5+).
    for (const num of [...this.offsets.keys()]) {
      const v = this.getRaw(num);
      if (isStream(v) && nameOf(v.dict.get("Type")) === "ObjStm") this.indexObjectStream(num, v);
    }
  }

  private indexObjectStream(num: number, s: PdfStream): void {
    const data = this.decode(s);
    if (!data) return;
    const n = this.num(s.dict.get("N")) ?? 0;
    const lx = new Lexer(data);
    for (let i = 0; i < n; i++) {
      const objNum = lx.read();
      lx.read(); // offset
      if (typeof objNum === "number" && !this.offsets.has(objNum)) this.inObjStm.set(objNum, { stm: num, index: i });
    }
  }

  private getRaw(num: number): PdfValue | undefined {
    if (this.cache.has(num)) return this.cache.get(num);
    const off = this.offsets.get(num);
    let value: PdfValue | undefined;
    if (off !== undefined) {
      const lx = new Lexer(this.bytes, off);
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
          const endIdx = this.text.indexOf("endstream", p);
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
    const n = this.num(s.dict.get("N")) ?? 0;
    const first = this.num(s.dict.get("First")) ?? 0;
    const lx = new Lexer(data);
    let offset = -1;
    for (let i = 0; i < n; i++) {
      lx.read();
      const o = lx.read();
      if (i === index && typeof o === "number") offset = o;
    }
    if (offset < 0) return undefined;
    return new Lexer(data, first + offset).read();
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

  /** Decoded stream bytes, or undefined when a filter is not supported. */
  decode(s: PdfStream): Uint8Array | undefined {
    const f = this.resolve(s.dict.get("Filter"));
    const filters = (Array.isArray(f) ? f : f ? [f] : []).map((x) => nameOf(this.resolve(x)));
    const parmsRaw = this.resolve(s.dict.get("DecodeParms"));
    const parmsList = Array.isArray(parmsRaw) ? parmsRaw : [parmsRaw];
    let data: Uint8Array = s.raw;
    for (let i = 0; i < filters.length; i++) {
      const name = filters[i];
      const parms = this.dict(parmsList[i] ?? undefined);
      if (name === "FlateDecode" || name === "Fl") {
        data = inflate(data);
        const predictor = this.num(parms?.get("Predictor")) ?? 1;
        if (predictor >= 10) data = undoPngPredictor(data, (this.num(parms?.get("Columns")) ?? 1) * (this.num(parms?.get("Colors")) ?? 1) * Math.ceil((this.num(parms?.get("BitsPerComponent")) ?? 8) / 8));
      } else if (name === "ASCIIHexDecode" || name === "AHx") data = asciiHex(data);
      else if (name === "ASCII85Decode" || name === "A85") data = ascii85(data);
      else return undefined;
    }
    return data;
  }

  /** The document catalog: from the trailer, else the first object typed /Catalog. */
  catalog(): PdfDict | undefined {
    const trailers: PdfDict[] = [];
    const re = /trailer\s*<</g;
    for (let m = re.exec(this.text); m; m = re.exec(this.text)) {
      const d = new Lexer(this.bytes, m.index + 7).read();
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
    const walk = (node: PdfDict | undefined, inherited: { res?: PdfValue; box?: PdfValue }) => {
      if (!node || seen.has(node) || out.length > 2000) return;
      seen.add(node);
      const res = node.get("Resources") ?? inherited.res;
      const box = node.get("MediaBox") ?? inherited.box;
      const kids = this.resolve(node.get("Kids"));
      if (Array.isArray(kids)) {
        for (const k of kids) walk(this.dict(k), { res, box });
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
  constructor(readonly code: "not_pdf" | "encrypted" | "no_text") {
    super(code === "not_pdf" ? "This file is not a PDF" : code === "encrypted" ? "This PDF is password-protected" : "This PDF has no text");
    this.name = "PdfError";
  }
}

function skipWs(b: Uint8Array, p: number): number {
  while (p < b.length && WS.has(b[p]!)) p++;
  return p;
}

function inflate(data: Uint8Array): Uint8Array {
  try {
    return unzlibSync(data);
  } catch {
    try {
      return inflateSync(data.subarray(2));
    } catch {
      return partialInflate(data);
    }
  }
}

/** Truncated or slightly damaged streams: keep whatever decompresses. */
function partialInflate(data: Uint8Array): Uint8Array {
  for (let cut = data.length - 1; cut > Math.max(2, data.length - 64); cut--) {
    try {
      return inflateSync(data.subarray(2, cut));
    } catch {
      // try shorter
    }
  }
  return new Uint8Array(0);
}

function undoPngPredictor(data: Uint8Array, rowBytes: number): Uint8Array {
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
  const out: number[] = [];
  let group: number[] = [];
  const flush = (n: number) => {
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    const bytes = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
    out.push(...bytes.slice(0, n));
    group = [];
  };
  for (const ch of s) {
    if (ch === "z" && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const c = ch.charCodeAt(0) - 33;
    if (c < 0 || c > 84) continue;
    group.push(c);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) flush(group.length - 1);
  return Uint8Array.from(out);
}
