import { Lexer, type PdfBudget, PdfName, PdfOp, PdfString, isStream, nameOf, type PdfDict, type PdfDocument, type PdfValue } from "./objects";

// Turns the bytes of a shown string into Unicode text and glyph widths.

export interface Glyph {
  text: string;
  /** Advance in text space units per unit of font size (already scaled by the font matrix). */
  width: number;
  /** Single-byte code 32: word spacing (Tw) applies. */
  isSpace: boolean;
}

export interface Font {
  decode(bytes: string): Glyph[];
}

const ASCII_NAMES =
  "space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde".split(" ");
const LATIN1_NAMES =
  "space exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot hyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis".split(" ");

const GLYPHS = new Map<string, string>();
ASCII_NAMES.forEach((n, i) => GLYPHS.set(n, String.fromCharCode(0x20 + i)));
LATIN1_NAMES.forEach((n, i) => {
  if (!GLYPHS.has(n)) GLYPHS.set(n, String.fromCharCode(0xa0 + i));
});
for (const [n, c] of Object.entries({
  quoteright: "’", quoteleft: "‘", quotedblleft: "“", quotedblright: "”", quotesinglbase: "‚", quotedblbase: "„",
  endash: "–", emdash: "—", bullet: "•", ellipsis: "…", fi: "fi", fl: "fl", Euro: "€", minus: "−", dagger: "†",
  daggerdbl: "‡", trademark: "™", perthousand: "‰", OE: "Œ", oe: "œ", Scaron: "Š", scaron: "š", Zcaron: "Ž",
  zcaron: "ž", Ydieresis: "Ÿ", florin: "ƒ", circumflex: "ˆ", tilde: "˜", guilsinglleft: "‹", guilsinglright: "›",
  nbspace: " ", sfthyphen: "-", periodcentered: "·",
})) GLYPHS.set(n, c);

const WIN_ANSI_HIGH: Record<number, string> = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…", 0x86: "†", 0x87: "‡", 0x88: "ˆ", 0x89: "‰", 0x8a: "Š",
  0x8b: "‹", 0x8c: "Œ", 0x8e: "Ž", 0x91: "‘", 0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—",
  0x98: "˜", 0x99: "™", 0x9a: "š", 0x9b: "›", 0x9c: "œ", 0x9e: "ž", 0x9f: "Ÿ",
  // The PDF spec maps WinAnsi's unused codes to the bullet too; ReportLab writes list bullets as 0x7F.
  0x7f: "•", 0x81: "•", 0x8d: "•", 0x8f: "•", 0x90: "•", 0x9d: "•",
};

function glyphNameToText(name: string): string | undefined {
  const known = GLYPHS.get(name);
  if (known) return known;
  let m = /^uni([0-9A-Fa-f]{4,})$/.exec(name);
  if (m) {
    const hex = m[1]!;
    let s = "";
    for (let i = 0; i + 4 <= hex.length; i += 4) s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return s;
  }
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) return String.fromCodePoint(parseInt(m[1]!, 16));
  const base = name.split(".")[0]!;
  if (base !== name) return glyphNameToText(base);
  return undefined;
}

const winAnsi = (code: number): string => WIN_ANSI_HIGH[code] ?? String.fromCharCode(code);

/** UTF-16BE bytes (as a binary string) to text. */
function utf16be(bytes: string): string {
  let s = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1));
  if (bytes.length % 2) s += String.fromCharCode(bytes.charCodeAt(bytes.length - 1));
  return s;
}

const codeOf = (bytes: string): number => {
  let v = 0;
  for (let i = 0; i < bytes.length; i++) v = v * 256 + bytes.charCodeAt(i);
  return v;
};

interface CMap {
  map: Map<number, string>;
  /** Code space ranges: byte length and bounds. */
  ranges: Array<{ len: number; lo: number; hi: number }>;
}

/** Parses a ToUnicode CMap (bfchar, bfrange, codespacerange). */
export function parseToUnicode(data: Uint8Array, budget?: PdfBudget): CMap {
  const lx = new Lexer(data, 0, budget);
  const map = new Map<number, string>();
  const ranges: CMap["ranges"] = [];
  const stack: PdfValue[] = [];
  let guard = 0;
  while (!lx.atEnd() && guard++ < 2_000_000) {
    const v = lx.read();
    if (v === undefined) break;
    if (!(v instanceof PdfOp)) {
      stack.push(v);
      continue;
    }
    const op = v.op;
    if (op === "endcodespacerange") {
      for (let i = 0; i + 1 < stack.length; i += 2) {
        const lo = stack[i], hi = stack[i + 1];
        if (lo instanceof PdfString && hi instanceof PdfString) ranges.push({ len: lo.bytes.length, lo: codeOf(lo.bytes), hi: codeOf(hi.bytes) });
      }
    } else if (op === "endbfchar") {
      for (let i = 0; i + 1 < stack.length; i += 2) {
        const src = stack[i], dst = stack[i + 1];
        if (!(src instanceof PdfString)) continue;
        if (dst instanceof PdfString) map.set(codeOf(src.bytes), utf16be(dst.bytes));
        else if (dst instanceof PdfName) {
          const t = glyphNameToText(dst.name);
          if (t) map.set(codeOf(src.bytes), t);
        }
      }
    } else if (op === "endbfrange") {
      for (let i = 0; i + 2 < stack.length; i += 3) {
        const lo = stack[i], hi = stack[i + 1], dst = stack[i + 2];
        if (!(lo instanceof PdfString) || !(hi instanceof PdfString)) continue;
        const a = codeOf(lo.bytes), b = codeOf(hi.bytes);
        if (b < a || b - a > 65535) continue;
        lx.budget.tick(b - a + 1);
        if (dst instanceof PdfString) {
          const base = utf16be(dst.bytes);
          const last = base.charCodeAt(base.length - 1);
          for (let c = a; c <= b; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - a)));
        } else if (Array.isArray(dst)) {
          dst.forEach((d, k) => {
            if (d instanceof PdfString && a + k <= b) map.set(a + k, utf16be(d.bytes));
          });
        }
      }
    }
    if (op.startsWith("end") || op.startsWith("begin") || op === "def" || op === "findresource") stack.length = 0;
  }
  return { map, ranges };
}

/** Builds a decoder for a font resource. Unknown fonts fall back to Latin-1 with an average width. */
export function loadFont(doc: PdfDocument, fontRef: PdfValue | undefined): Font {
  const font = doc.dict(fontRef);
  if (!font) return fallbackFont;
  const subtype = nameOf(doc.resolve(font.get("Subtype")));
  let cmap: CMap | undefined;
  const tu = doc.resolve(font.get("ToUnicode"));
  if (isStream(tu)) {
    const data = doc.decode(tu);
    if (data) cmap = parseToUnicode(data, doc.budget);
  }

  if (subtype === "Type0") {
    const desc = doc.dict((doc.resolve(font.get("DescendantFonts")) as PdfValue[] | undefined)?.[0]);
    const dw = doc.num(desc?.get("DW")) ?? 1000;
    const widths = new Map<number, number>();
    const w = doc.resolve(desc?.get("W"));
    if (Array.isArray(w)) {
      for (let i = 0; i < w.length; ) {
        const first = doc.num(w[i]);
        const next = doc.resolve(w[i + 1]);
        if (first === undefined) break;
        if (Array.isArray(next)) {
          doc.budget.tick(next.length);
          next.forEach((x, k) => widths.set(first + k, doc.num(x) ?? dw));
          i += 2;
        } else {
          const last = doc.num(next) ?? first;
          const width = doc.num(w[i + 2]) ?? dw;
          doc.budget.tick(Math.min(Math.max(last - first + 1, 1), 65536));
          for (let c = first; c <= last && c - first < 65536; c++) widths.set(c, width);
          i += 3;
        }
      }
    }
    const ranges = cmap?.ranges.length ? cmap.ranges : [{ len: 2, lo: 0, hi: 0xffff }];
    return {
      decode(bytes) {
        doc.budget.tick(bytes.length * ranges.length);
        const out: Glyph[] = [];
        for (let i = 0; i < bytes.length; ) {
          let len = 0;
          for (const r of ranges) {
            if (i + r.len > bytes.length) continue;
            const c = codeOf(bytes.slice(i, i + r.len));
            if (c >= r.lo && c <= r.hi) {
              len = r.len;
              break;
            }
          }
          if (!len) len = Math.min(2, bytes.length - i);
          const code = codeOf(bytes.slice(i, i + len));
          i += len;
          out.push({ text: cmap?.map.get(code) ?? "", width: (widths.get(code) ?? dw) / 1000, isSpace: len === 1 && code === 32 });
        }
        return out;
      },
    };
  }

  // Simple fonts (Type1, TrueType, Type3, MMType1)
  const fm = doc.resolve(font.get("FontMatrix"));
  const scale = subtype === "Type3" && Array.isArray(fm) ? doc.num(fm[0]) ?? 0.001 : 0.001;
  const first = doc.num(font.get("FirstChar")) ?? 0;
  const wArr = doc.resolve(font.get("Widths"));
  const descriptor = doc.dict(font.get("FontDescriptor"));
  const missing = doc.num(descriptor?.get("MissingWidth")) ?? (subtype === "Type3" ? 0 : 500);
  const widthOf = (code: number) => (Array.isArray(wArr) ? doc.num(wArr[code - first]) ?? missing : missing) * scale;

  const enc = doc.resolve(font.get("Encoding"));
  const diffs = new Map<number, string>();
  let baseEnc = nameOf(enc);
  if (enc instanceof Map) {
    baseEnc = nameOf(doc.resolve(enc.get("BaseEncoding")));
    const d = doc.resolve(enc.get("Differences"));
    if (Array.isArray(d)) {
      let code = 0;
      for (const item of d) {
        const r = doc.resolve(item);
        if (typeof r === "number") code = r;
        else if (r instanceof PdfName) {
          const t = glyphNameToText(r.name);
          if (t !== undefined) diffs.set(code, t);
          code++;
        }
      }
    }
  }
  const base = baseEnc === "MacRomanEncoding" ? macRoman : winAnsi;
  return {
    decode(bytes) {
      doc.budget.tick(bytes.length);
      const out: Glyph[] = [];
      for (let i = 0; i < bytes.length; i++) {
        const code = bytes.charCodeAt(i);
        const text = cmap?.map.get(code) ?? diffs.get(code) ?? base(code);
        out.push({ text, width: widthOf(code), isSpace: code === 32 });
      }
      return out;
    },
  };
}

const fallbackFont: Font = {
  decode: (bytes) => Array.from(bytes, (ch) => ({ text: winAnsi(ch.charCodeAt(0)), width: 0.5, isSpace: ch === " " })),
};

const MAC_HIGH =
  "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ";
const macRoman = (code: number): string => (code >= 0x80 ? MAC_HIGH[code - 0x80] ?? "" : String.fromCharCode(code));

export const _test = { glyphNameToText, utf16be };
