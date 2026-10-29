import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { PDF_LIMITS, PdfError, extractPdfLayoutAsync, extractPdfPages } from "../src";

// Small PDFs written by hand, covering the structures real exporters use (Canva, Word, Google Docs):
// simple fonts with WinAnsi, Type0/Identity-H fonts with ToUnicode, compressed streams, form XObjects,
// object streams, inherited resources.

/** An object body, a stream, or a free slot (for objects that live in an object stream). */
type Obj = string | { dict: string; data: Uint8Array } | undefined;

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function buildPdf(objects: Obj[], trailerExtra = ""): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const push = (b: Uint8Array) => {
    chunks.push(b);
    size += b.length;
  };
  push(latin1("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"));
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(o === undefined ? -1 : size);
    if (o === undefined) return;
    if (typeof o === "string") push(latin1(`${i + 1} 0 obj\n${o}\nendobj\n`));
    else {
      push(latin1(`${i + 1} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n`));
      push(o.data);
      push(latin1("\nendstream\nendobj\n"));
    }
  });
  const xref = size;
  let x = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) x += off < 0 ? "0000000000 65535 f \n" : `${String(off).padStart(10, "0")} 00000 n \n`;
  push(latin1(`${x}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${xref}\n%%EOF\n`));
  const out = new Uint8Array(size);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const flate = (s: string) => ({ dict: "/Filter /FlateDecode", data: zlibSync(latin1(s)) });

describe("extractPdfPages", () => {
  it("reads simple fonts with WinAnsi accents, in reading order whatever the drawing order", () => {
    const content = [
      "BT /F1 12 Tf 72 680 Td (2X 8-12) Tj ET",
      "BT /F1 12 Tf 72 700 Td (MANGUITO POLIA) Tj ET",
      "BT /F1 14 Tf 72 740 Td (TREINO A) Tj ET",
      "BT /F1 12 Tf 72 660 Td (ELEVA\\307\\303O LATERAL) Tj 0 -20 Td (3X 6-10) Tj ET",
    ].join("\n");
    const pdf = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 595 842] >>",
      "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      { dict: "", data: latin1(content) },
    ]);
    expect(extractPdfPages(pdf)).toEqual([["TREINO A", "MANGUITO POLIA", "2X 8-12", "ELEVAÇÃO LATERAL", "3X 6-10"]]);
  });

  it("reads WinAnsi's unused codes as bullets, as ReportLab writes list markers", () => {
    const pdf = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 595 842] >>",
      "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      { dict: "", data: latin1("BT /F1 12 Tf 72 700 Td (\\177 Remada baixa \\227 2 \\327 10\\22612) Tj ET") },
    ]);
    expect(extractPdfPages(pdf)).toEqual([["• Remada baixa — 2 × 10–12"]]);
  });

  it("decodes Type0 fonts through ToUnicode, inside compressed form XObjects, and joins runs on one line", () => {
    // glyph ids: 1 T, 2 R, 3 E, 4 I, 5 N, 6 O, 7 space, 8 A, 9 Ç, 10 Ã, 11-13 digits 0-2
    const cmap = flate(
      [
        "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
        "1 begincodespacerange <0000> <FFFF> endcodespacerange",
        "6 beginbfchar <0001> <0054> <0002> <0052> <0003> <0045> <0004> <0049> <0005> <004E> <0006> <004F> endbfchar",
        "2 beginbfrange <0007> <0009> [<0020> <0041> <00C7>] <000B> <000D> <0030> endbfrange",
        "1 beginbfchar <000A> <00C3> endbfchar",
        "endcmap CMapName currentdict /CMap defineresource pop end end",
      ].join("\n"),
    );
    const form = flate(
      [
        "BT /F2 20 Tf 0 0 Td [<0001000200030004> -50 <00050006>] TJ ET", // a small kerning is not a word gap
        "BT /F2 20 Tf 120 0 Td [<0008>] TJ ET", // drawn apart on the same baseline: a separate word
        "BT /F2 20 Tf 0 -30 Td [<0009000A00030007000B000C000D>] TJ ET",
      ].join("\n"),
    );
    const page = flate("q 1 0 0 1 100 600 cm /Fm1 Do Q");
    const pdf = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Fm1 4 0 R >> >> /Contents 5 0 R >>",
      { dict: `/Type /XObject /Subtype /Form /BBox [0 0 500 500] /Matrix [1 0 0 1 0 0] /Resources << /Font << /F2 6 0 R >> >> ${form.dict}`, data: form.data },
      page,
      "<< /Type /Font /Subtype /Type0 /BaseFont /Sans /Encoding /Identity-H /DescendantFonts [7 0 R] /ToUnicode 8 0 R >>",
      "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Sans /DW 600 /W [1 [620 640] 3 5 600] >>",
      cmap,
    ]);
    expect(extractPdfPages(pdf)).toEqual([["TREINO A", "ÇÃE 012"]]);
  });

  it("finds objects stored in object streams and keeps one array per page", () => {
    const font = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
    const page = "<< /Type /Page /Parent 2 0 R /Contents 3 0 R >>";
    const header = `4 0 5 ${font.length + 1} `;
    const stm = flate(`${header}${font} ${page}`);
    const pdf = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [5 0 R 7 0 R] /Count 2 /Resources << /Font << /F1 4 0 R >> >> >>",
      { dict: "", data: latin1("BT /F1 10 Tf 50 50 Td (Pagina um) Tj ET") },
      undefined,
      undefined,
      { dict: `/Type /ObjStm /N 2 /First ${header.length} ${stm.dict}`, data: stm.data },
      "<< /Type /Page /Parent 2 0 R /Contents 8 0 R >>",
      { dict: "", data: latin1("BT /F1 10 Tf 50 50 Td (Pagina dois) Tj ET") },
    ]);
    expect(extractPdfPages(pdf)).toEqual([["Pagina um"], ["Pagina dois"]]);
  });

  it("puts a space where TJ uses a large gap instead of a space glyph", () => {
    const pdf = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      { dict: "", data: latin1("BT /F1 12 Tf 10 10 Td [(ROSCA) -400 (SCOTT) -20 (!)] TJ ET") },
    ]);
    expect(extractPdfPages(pdf)).toEqual([["ROSCA SCOTT!"]]);
  });

  it("rejects files that are not PDFs, encrypted PDFs and PDFs without text", () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof PdfError ? e.code : String(e);
      }
      return "ok";
    };
    expect(code(() => extractPdfPages(latin1("title,start_time\nA,B\n")))).toBe("not_pdf");
    const objs: Obj[] = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
      { dict: "", data: latin1("0 0 100 100 re f") },
    ];
    expect(code(() => extractPdfPages(buildPdf(objs, "/Encrypt 9 0 R ")))).toBe("encrypted");
    expect(code(() => extractPdfPages(buildPdf(objs)))).toBe("no_text");
  });
});

// Hostile or damaged files: each must be refused quickly, without freezing or exhausting memory (ASC-04).
describe("limits on hostile files", () => {
  const MB = 2 ** 20;

  /** The error code a read ends with, how long it took and how much memory it left behind. */
  function attempt(bytes: Uint8Array, options?: { timeoutMs?: number }) {
    const mem = () => process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
    const before = mem();
    const t0 = performance.now();
    let error: unknown;
    try {
      extractPdfPages(bytes, options);
    } catch (e) {
      error = e;
    }
    return { error, ms: performance.now() - t0, growthMb: (mem() - before) / MB };
  }
  const refused = (r: ReturnType<typeof attempt>, ...codes: string[]) => {
    expect(r.error).toBeInstanceOf(PdfError);
    expect(codes).toContain((r.error as PdfError).code);
    expect(r.ms).toBeLessThan(500);
    expect(r.growthMb).toBeLessThan(100);
  };

  /** One page whose only content stream is `stream`. */
  const onePage = (stream: { dict: string; data: Uint8Array }) =>
    buildPdf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>", stream]);

  it("does not scan a long run of digits in quadratic time", () => {
    refused(attempt(latin1("%PDF-1.4\n" + "1".repeat(MB))), "unreadable", "too_large");
    refused(attempt(latin1("%PDF-1.4\n" + "1 ".repeat(MB / 2))), "unreadable", "too_large");
    refused(attempt(latin1("%PDF-1.4\n" + "1 0 obj ".repeat(MB / 8))), "unreadable", "too_large", "no_text");
  });

  it("tokenizes a long digit word inside an object in linear time", () => {
    const run = "1".repeat(200_000) + "a";
    const r = attempt(latin1(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages ${run} >>\nendobj\ntrailer << /Root 1 0 R >>\n`));
    expect(r.ms).toBeLessThan(500);
    expect(r.growthMb).toBeLessThan(100);
  });

  it("refuses a Flate bomb instead of inflating it", () => {
    for (const mb of [50, 100]) {
      const bomb = zlibSync(new Uint8Array(mb * MB).fill(0x20));
      expect(bomb.length).toBeLessThan(mb * MB * 0.002);
      refused(attempt(onePage({ dict: "/Filter /FlateDecode", data: bomb })), "too_large");
    }
  });

  it("refuses a bomb hidden behind a second filter", () => {
    const ascii85 = (d: Uint8Array) => {
      let out = "";
      for (let i = 0; i < d.length; i += 4) {
        const n = Math.min(4, d.length - i);
        let v = 0;
        for (let k = 0; k < 4; k++) v = v * 256 + (k < n ? d[i + k]! : 0);
        const g = [0, 0, 0, 0, 0].map((_, k) => String.fromCharCode(33 + (Math.floor(v / 85 ** (4 - k)) % 85)));
        out += g.slice(0, n + 1).join("");
      }
      return latin1(out + "~>");
    };
    const bomb = ascii85(zlibSync(new Uint8Array(60 * MB).fill(0x20)));
    refused(attempt(onePage({ dict: "/Filter [/ASCII85Decode /FlateDecode]", data: bomb })), "too_large");
  });

  it("refuses deeply nested arrays and dictionaries", () => {
    for (const open of ["[", "<<"]) {
      refused(attempt(latin1("%PDF-1.4\n1 0 obj\n" + open.repeat(200_000) + "\nendobj\n")), "unreadable");
    }
  });

  it("does not rescan the file for the end of every stream", () => {
    let body = "%PDF-1.4\n";
    for (let i = 1; i <= 50_000; i++) body += `${i} 0 obj<<>>stream\n`;
    const r = attempt(latin1(body));
    expect(r.error).toBeInstanceOf(PdfError);
    expect(r.ms).toBeLessThan(500);
  });

  it("refuses a file over the size limit before parsing it", () => {
    const big = new Uint8Array(PDF_LIMITS.maxFileBytes + 1);
    big.set(latin1("%PDF-1.4\n"));
    refused(attempt(big), "too_large");
  });

  it("stops a document that takes longer than its time limit", async () => {
    // 2000 pages sharing one content stream of a million operators: cheap to store, expensive to run.
    const content = latin1("q Q ".repeat(250_000));
    const kids = Array.from({ length: 2000 }, (_, i) => `${i + 5} 0 R`).join(" ");
    const objs: Obj[] = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${kids}] /Count 2000 >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      { dict: "", data: content },
      ...Array.from({ length: 2000 }, () => "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>"),
    ];
    const pdf = buildPdf(objs);
    const r = attempt(pdf, { timeoutMs: 100 });
    expect(r.error).toBeInstanceOf(PdfError);
    expect((r.error as PdfError).code).toBe("unreadable");
    expect(r.ms).toBeLessThan(1500);
    const t0 = performance.now();
    await expect(extractPdfLayoutAsync(pdf, { timeoutMs: 100 })).rejects.toMatchObject({ code: "unreadable" });
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it("decodes a stream used by many pages once, whatever the pages add up to", () => {
    const text = "BT /F1 12 Tf 72 700 Td (hello) Tj ET";
    const stream = flate(" ".repeat(2 * MB) + text); // 40 pages x 2 MB would pass the 64 MB document limit if decoded per page
    const kids = Array.from({ length: 40 }, (_, i) => `${i + 5} 0 R`).join(" ");
    const objs: Obj[] = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${kids}] /Count 40 >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      stream,
      ...Array.from({ length: 40 }, () => "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>"),
    ];
    const pages = extractPdfPages(buildPdf(objs));
    expect(pages).toHaveLength(40);
    expect(pages.every((p) => p.join(" ") === "hello")).toBe(true);
  });

  it("keeps what decodes from a truncated stream", () => {
    const text = "BT /F1 12 Tf 72 700 Td (kept) Tj ET " + "0 0 m ".repeat(2000);
    const good = zlibSync(latin1(text));
    const cut = good.subarray(0, good.length - 6); // truncated: no checksum, last block cut
    const pdf = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
      { dict: "/Filter /FlateDecode", data: cut },
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]);
    expect(extractPdfPages(pdf)[0]).toEqual(["kept"]);
  });
});
