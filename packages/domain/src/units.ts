// Canonical storage units are kg, meters and seconds (docs/DECISIONS.md D3). Convert only at the edges.

export const LB_PER_KG = 2.20462;
export const METERS_PER_MILE = 1609.34;

export type WeightUnit = "kg" | "lb";
export type DistanceUnit = "km" | "mi";

export const kgToLb = (kg: number) => kg * LB_PER_KG;
export const lbToKg = (lb: number) => lb / LB_PER_KG;

export function toDisplayWeight(kg: number, unit: WeightUnit): number {
  return unit === "kg" ? kg : kgToLb(kg);
}

export function fromDisplayWeight(value: number, unit: WeightUnit): number {
  return unit === "kg" ? value : lbToKg(value);
}

export function toDisplayDistance(meters: number, unit: DistanceUnit): number {
  return unit === "km" ? meters / 1000 : meters / METERS_PER_MILE;
}

export function fromDisplayDistance(value: number, unit: DistanceUnit): number {
  return unit === "km" ? value * 1000 : value * METERS_PER_MILE;
}

export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

/** "mm:ss" or "h:mm:ss" -> seconds; undefined when malformed. */
export function parseClock(text: string): number | undefined {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return undefined;
  const h = m[1] ? Number(m[1]) : 0;
  const min = Number(m[2]);
  const sec = Number(m[3]);
  if (sec > 59 || (m[1] !== undefined && min > 59)) return undefined;
  return h * 3600 + min * 60 + sec;
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}
