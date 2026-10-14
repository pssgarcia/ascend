import type { FoodEquivalence } from "@ascend/domain";
import { fmtNum } from "../i18n";

const METRIC = /^(g|kg|ml|l)$/;

/** "160 g", "2,5 fatias", "1 média"; grams round to 5 g, counts to one decimal. */
export function foodAmount(amount: number, unit: string): string {
  if (unit === "g" || unit === "ml") return `${fmtNum(Math.round(amount / 5) * 5, 0)} ${unit}`;
  if (METRIC.test(unit)) return `${fmtNum(amount, 2)} ${unit.toUpperCase() === "L" ? "L" : unit}`;
  if (unit === "un") return fmtNum(Math.round(amount * 10) / 10, 1);
  return `${fmtNum(Math.round(amount * 10) / 10, 1)} ${unit}`;
}

/** "Arroz cozido — 100 g (max. 200g...)". */
export function foodLine(f: FoodEquivalence): string {
  return `${f.food} — ${foodAmount(f.amount, f.unit)}${f.note ? ` (${f.note})` : ""}`;
}
