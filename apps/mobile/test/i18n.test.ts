import fs from "fs";
import path from "path";
import pt from "../src/i18n/pt";
import { setLang, t, tn, fmtNum, missingTranslations } from "../src/i18n";
import { L } from "../src/i18n/labels";

const ROOTS = ["src", "app"];
const lit = String.raw`("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')`;
const unq = (q: string) => q.slice(1, -1).replace(/\\(["'\\])/g, "$1").replace(/\\n/g, "\n");

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) return sources(p);
    return /\.tsx?$/.test(f.name) && !p.endsWith(path.join("i18n", "pt.ts")) ? [p] : [];
  });
}

function usedKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const root of ROOTS) {
    for (const file of sources(path.join(__dirname, "..", root))) {
      const src = fs.readFileSync(file, "utf8");
      for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.])t\(\s*` + lit, "g"))) keys.set(unq(m[1]!), file);
      for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.])tn\(\s*[^,]+,\s*` + lit + String.raw`\s*,\s*` + lit, "g"))) {
        keys.set(unq(m[1]!), file);
        keys.set(unq(m[2]!), file);
      }
    }
  }
  return keys;
}

describe("Portuguese is complete", () => {
  afterEach(() => setLang("en"));

  it("has a translation for every t() literal in the app", () => {
    const missing = [...usedKeys()].filter(([k]) => !(k in pt)).map(([k, f]) => `${k}  (${path.basename(f)})`);
    expect(missing).toEqual([]);
  });

  it("keeps the same placeholders as the English source", () => {
    const bad = Object.entries(pt).filter(([k, v]) => {
      const a = [...k.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
      const b = [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
      return a !== b;
    });
    expect(bad.map(([k]) => k)).toEqual([]);
  });

  it("translates, interpolates and formats numbers in pt-BR", () => {
    setLang("pt");
    expect(t("Workout")).toBe("Treino");
    expect(tn(2, "{n} set", "{n} sets")).toBe("2 séries");
    expect(fmtNum(62.5)).toBe("62,5");
    expect(L.muscle("chest")).toBe("Peito");
    expect(missingTranslations()).toEqual([]);
  });

  it("falls back to English source text", () => {
    setLang("en");
    expect(t("Workout")).toBe("Workout");
    expect(fmtNum(62.5)).toBe("62.5");
  });
});
