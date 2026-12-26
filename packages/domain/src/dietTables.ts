import type { EquivalenceGroup, FoodEquivalence } from "./diet";
import { BULLET, isAmount, mealHeader, SECTION_END } from "./dietGrammar";
import { readDietPages } from "./dietLayout";
import { sentenceCase } from "./planScheme";

// Food equivalence tables from a diet PDF, read by position. As plain lines these tables come out scrambled
// (columns interleave, a row of weights sits apart from the row of names), so this works on the positioned
// text the PDF reader keeps. Two layouts are read:
//   - columns under headings ("CARBOIDRATOS | PROTEÍNAS"), one food per entry ("100g de arroz cozido"), with
//     continuation lines ("(crua)") and side notes ("(max. 200g por causa dos gases)");
//   - a grid of cards, an amount over each name ("200g" over "Laranja ou / Mexerica").
// A chain written with "=" ("1 ovo = 25g de mussarela = 40g de requeijão light") is a group of its own.
// Only pages that talk about equivalences/substitutions are read. Pure: no I/O.

/** A piece of text and where it was drawn (PDF units; y grows upwards). Same shape as the PDF reader's runs. */
export interface TextRun {
  text: string;
  x0: number;
  x1: number;
  y: number;
  size: number;
}

export interface PositionedPage {
  lines: string[];
  runs: TextRun[];
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const num = (s: string) => Number(s.replace(",", "."));

/** Sentence case for headings and foods: "PROTEíNAS" -> "Proteínas", "arroz cozido" -> "Arroz cozido". */
const name = (s: string) => {
  const t = sentenceCase(s);
  const lower = t === s && /[A-ZÀ-Ý]{3}/.test(t) && !/[a-zà-ÿ]{2}/.test(t) ? t.toLocaleLowerCase("pt-BR") : t;
  return lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1);
};

/** Glues the runs of one baseline that touch into segments ("1", "0", "0g" -> "100g"). */
function segments(runs: readonly TextRun[]): TextRun[] {
  const sorted = runs.filter((r) => r.text.trim()).sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const out: TextRun[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - r.y) < 0.3 * r.size && r.x0 >= last.x0 && r.x0 - last.x1 < 0.6 * r.size) {
      // Drawn twice (fake bold): skip the copy.
      if (r.text === last.text.slice(-r.text.length) && r.x1 <= last.x1 + 0.1 * r.size) continue;
      last.text += (r.x0 - last.x1 > 0.15 * r.size ? " " : "") + r.text;
      last.x1 = Math.max(last.x1, r.x1);
    } else out.push({ ...r });
  }
  for (const s of out) s.text = s.text.replace(/\s+/g, " ").trim();
  return out;
}

const sameRow = (a: TextRun, b: TextRun) => Math.abs(a.y - b.y) < 0.4 * Math.min(a.size, b.size);
const center = (r: TextRun) => (r.x0 + r.x1) / 2;

/** "200g", "1 média", "350 ml". */
const AMOUNT = /^(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l|[a-zà-ÿ]{3,12})$/i;

/** "100g de arroz cozido" / "2 fatias de pao de forma" / "1 ovo" -> amount, unit and food. */
export function parseFoodAmount(text: string): FoodEquivalence | undefined {
  const t = text.replace(/\s+/g, " ").trim();
  const metric = /^(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l)(?![a-zà-ÿ])\s*(?:de\s+)?(.+)$/i.exec(t);
  if (metric) return { amount: num(metric[1]!), unit: metric[2]!.toLowerCase(), food: name(metric[3]!) };
  const counted = /^(\d+(?:[.,]\d+)?)\s+([a-zà-ÿ]+)\s+de\s+(.+)$/i.exec(t);
  if (counted) return { amount: num(counted[1]!), unit: counted[2]!.toLowerCase(), food: name(counted[3]!) };
  const units = /^(\d+(?:[.,]\d+)?)\s+(.+)$/i.exec(t);
  if (units) return { amount: num(units[1]!), unit: "un", food: name(units[2]!) };
  return undefined;
}

/** "EQUIVALÊNCIAS DE FRUTAS" -> "Frutas"; "EQUIVALÊNCIAS NUTRICIONAIS" -> undefined. */
function labelFromTitle(title: string | undefined): string | undefined {
  const m = title ? /equival[eê]ncias?\s+(?:de|das|dos)\s+(.+)$/i.exec(title) : null;
  return m ? name(m[1]!) : undefined;
}

/** "CARBOIDRATOS", "PROTEíNAS" (a stray lowercase accent is common in designed PDFs). */
const isHeading = (s: TextRun) => s.text.length <= 30 && !/\d/.test(s.text) && /[A-ZÀ-Ý]{3}/.test(s.text) && !/[a-zà-ÿ]{2}/.test(s.text);

/** Columns under headings on one row. Returns undefined when the page is not laid out that way. */
function readColumns(segs: TextRun[]): EquivalenceGroup[] | undefined {
  const headerRow = segs.find((s, i) => isHeading(s) && segs.some((o, j) => j !== i && sameRow(o, s) && isHeading(o)));
  if (!headerRow) return undefined;
  const headers = segs.filter((s) => sameRow(s, headerRow) && isHeading(s)).sort((a, b) => a.x0 - b.x0);
  const bounds = headers.slice(1).map((h, i) => (center(headers[i]!) + center(h)) / 2);
  const columnOf = (s: TextRun) => bounds.filter((b) => center(s) > b).length;
  const crosses = (s: TextRun) => bounds.some((b) => s.x0 < b && s.x1 > b);

  const below = segs.filter((s) => s.y < headerRow.y - 0.4 * headerRow.size);
  const end = below.findIndex(crosses); // a paragraph across the columns ends the table
  const body = end < 0 ? below : below.slice(0, end);

  const groups: EquivalenceGroup[] = [];
  const chains: EquivalenceGroup[] = [];
  headers.forEach((h, c) => {
    const cells = body.filter((s) => columnOf(s) === c);
    type Entry = { text: string; note: string; x: number };
    const entries: Entry[] = [];
    let chain: Entry | undefined;
    for (const s of cells) {
      const last = entries[entries.length - 1];
      if (/^\d/.test(s.text) && !(chain && /=\s*$/.test(chain.text))) {
        const e = { text: s.text, note: "", x: s.x0 };
        entries.push(e);
        chain = s.text.includes("=") ? e : undefined;
      } else if (last) {
        // Text well to the right of where the entry starts is a side note; otherwise it continues the entry.
        if (s.x0 > last.x + 4 * s.size) last.note = `${last.note} ${s.text}`.trim();
        else last.text = `${last.text} ${s.text}`;
      }
    }
    const items: FoodEquivalence[] = [];
    for (const e of entries) {
      if (e.text.includes("=")) {
        const chainItems = e.text
          .split("=")
          .map((p) => parseFoodAmount(p))
          .filter((x): x is FoodEquivalence => !!x);
        if (chainItems.length >= 2) chains.push({ label: chainItems[0]!.food, items: chainItems });
        continue;
      }
      const f = parseFoodAmount(e.text);
      if (!f) continue;
      if (e.note) f.note = e.note.replace(/^\(|\)$/g, "");
      items.push(f);
    }
    if (items.length >= 2) groups.push({ label: name(h.text), items });
  });
  return [...groups, ...chains];
}

/** Cards in a grid: a row of amounts with the names right under each. */
function readGrid(segs: TextRun[], label: string): EquivalenceGroup | undefined {
  const rows: TextRun[][] = [];
  for (const s of segs) {
    if (!AMOUNT.test(s.text)) continue;
    const row = rows.find((r) => sameRow(r[0]!, s));
    if (row) row.push(s);
    else rows.push([s]);
  }
  const amountRows = rows.filter((r) => r.length >= 2).sort((a, b) => b[0]!.y - a[0]!.y);
  if (amountRows.length === 0) return undefined;
  const items: FoodEquivalence[] = [];
  amountRows.forEach((row, i) => {
    const top = row[0]!.y;
    const next = amountRows[i + 1]?.[0]!.y ?? -Infinity;
    const width = Math.max(...row.map((r) => r.x1)) - Math.min(...row.map((r) => r.x0));
    const names = segs.filter((s) => s.y < top - 0.3 * s.size && s.y > next && !AMOUNT.test(s.text) && s.x1 - s.x0 < width / 2 && top - s.y < 4 * row[0]!.size);
    for (const amount of [...row].sort((a, b) => a.x0 - b.x0)) {
      const mine = names.filter((n) => row.reduce((best, a) => (Math.abs(center(a) - center(n)) < Math.abs(center(best) - center(n)) ? a : best)) === amount);
      if (mine.length === 0) continue;
      const m = AMOUNT.exec(amount.text)!;
      const unit = m[2]!.toLowerCase();
      items.push({ amount: num(m[1]!), unit, food: name(mine.map((n) => n.text).join(" ")) });
    }
  });
  return items.length >= 2 ? { label, items } : undefined;
}

/** "Arroz branco - 100 g", "Tapioca: 2 colheres de sopa" -> amount, unit and food. */
function foodThenAmount(text: string): FoodEquivalence | undefined {
  const m = /^([^\d]{3,60}?)\s*(?:[-–—:=]|\()\s*(\d.*?)\)?$/.exec(text);
  if (!m || !isAmount(m[2]!)) return undefined;
  const amount = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(m[2]!)!;
  return { amount: num(amount[1]!), unit: amount[2]?.toLowerCase() || "un", food: name(m[1]!) };
}

/**
 * Exchange lists after the meals: a heading ("Carboidratos", "Grupo das frutas") and one food per line, also from a
 * table with the columns "Alimento | Quantidade".
 */
function readLists(lines: readonly string[]): EquivalenceGroup[] {
  const out: EquivalenceGroup[] = [];
  let on = false;
  let label = "";
  let items: FoodEquivalence[] = [];
  const close = () => {
    if (items.length >= 2) out.push({ label: label || "Equivalências", items });
    items = [];
  };
  for (const raw of lines) {
    const line = raw.replace(BULLET, "").trim();
    const f = fold(line);
    if (/^(?:lista|tabela|grupos?|opcoes)?.{0,20}(?:equivalen|substitui)/.test(f) && line.length < 70 && !/\d/.test(line)) {
      close();
      on = true;
      label = labelFromTitle(line) ?? "";
      continue;
    }
    if (!on) continue;
    if (mealHeader(line)?.rest === "" || SECTION_END.test(f)) {
      close();
      on = false;
      continue;
    }
    const food = foodThenAmount(line) ?? (/^\d/.test(line) ? parseFoodAmount(line) : undefined);
    if (food) items.push(food);
    else if (line.length <= 40 && !/\d/.test(line)) {
      close();
      label = name(line.replace(/:$/, ""));
    }
  }
  close();
  return out;
}

export function parseEquivalenceTables(pages: readonly PositionedPage[]): EquivalenceGroup[] {
  const out: EquivalenceGroup[] = [];
  for (const page of pages) {
    if (!page.lines.some((l) => /equivalen|substitui/.test(fold(l)))) continue;
    const segs = segments(page.runs);
    const title = page.lines.find((l) => /equivalen|substitui/.test(fold(l)));
    const columns = readColumns(segs);
    if (columns && columns.length > 0) {
      out.push(...columns);
      continue;
    }
    const grid = readGrid(segs, labelFromTitle(title) ?? "Equivalências");
    if (grid) out.push(grid);
  }
  return out.length > 0 ? out : readLists(readDietPages(pages, () => false));
}
