import { fmtDate, fmtNum, fmtTime, getLang, t } from "../i18n";
import { L } from "../i18n/labels";
import {
  fromDisplayDistance,
  fromDisplayWeight,
  formatClock,
  parseClock,
  roundTo,
  toDisplayDistance,
  toDisplayWeight,
  type ExerciseKind,
  type SetTarget,
  type SetValues,
  type UserProfile,
  type WeightUnit,
} from "@ascend/domain";

export type FieldKey = "weight" | "reps" | "distance" | "duration" | "metric";
type Units = Pick<UserProfile, "weightUnit" | "distanceUnit">;

/** Which inputs each exercise kind shows, in order. */
export const FIELDS_BY_KIND: Record<ExerciseKind, FieldKey[]> = {
  weight_reps: ["weight", "reps"],
  reps_only: ["reps"],
  bodyweight_reps: ["weight", "reps"],
  bodyweight_assisted_reps: ["weight", "reps"],
  duration: ["duration"],
  weight_duration: ["weight", "duration"],
  distance_duration: ["distance", "duration"],
  short_distance_weight: ["weight", "distance"],
  floors_duration: ["metric", "duration"],
  steps_duration: ["metric", "duration"],
};

export function fieldLabel(field: FieldKey, kind: ExerciseKind, profile: Units): string {
  switch (field) {
    case "weight":
      return kind === "bodyweight_reps" ? `+${profile.weightUnit}` : kind === "bodyweight_assisted_reps" ? `-${profile.weightUnit}` : profile.weightUnit;
    case "reps":
      return t("reps");
    case "distance":
      return kind === "short_distance_weight" ? "m" : profile.distanceUnit;
    case "duration":
      return t("time");
    case "metric":
      return kind === "floors_duration" ? t("floors") : t("steps");
  }
}

export function displayWeight(kg: number | undefined, unit: WeightUnit): string {
  return kg === undefined ? "" : fmtNum(roundTo(toDisplayWeight(kg, unit), 2), 2);
}

export function formatWeightUnit(kg: number, unit: WeightUnit): string {
  return `${fmtNum(roundTo(toDisplayWeight(kg, unit), 2), 2)} ${unit}`;
}

/** Value -> input text for one field. */
export function toFieldText(field: FieldKey, kind: ExerciseKind, v: SetValues, profile: Units): string {
  switch (field) {
    case "weight":
      return v.weightKg === undefined ? "" : fmtNum(roundTo(toDisplayWeight(v.weightKg, profile.weightUnit), 2), 2, false);
    case "reps":
      return v.reps === undefined ? "" : String(v.reps);
    case "distance":
      if (v.distanceMeters === undefined) return "";
      return kind === "short_distance_weight" ? fmtNum(roundTo(v.distanceMeters, 2), 2, false) : fmtNum(roundTo(toDisplayDistance(v.distanceMeters, profile.distanceUnit), 3), 3, false);
    case "duration":
      return v.durationSeconds === undefined ? "" : formatClock(v.durationSeconds);
    case "metric":
      return v.customMetric === undefined ? "" : fmtNum(v.customMetric, 2, false);
  }
}

/** Input text -> patch. Returns undefined for invalid text, null to clear the value. */
export function fromFieldText(field: FieldKey, kind: ExerciseKind, text: string, profile: Units): Partial<SetValues> | undefined | null {
  const t = text.trim();
  if (t === "") return null;
  if (field === "duration") {
    const secs = parseClock(t);
    return secs === undefined ? undefined : { durationSeconds: secs };
  }
  const n = parseLocalNumber(t);
  if (n === undefined || n < 0) return undefined;
  switch (field) {
    case "weight":
      return { weightKg: fromDisplayWeight(n, profile.weightUnit) };
    case "reps":
      return Number.isInteger(n) ? { reps: n } : undefined;
    case "distance":
      return { distanceMeters: kind === "short_distance_weight" ? n : fromDisplayDistance(n, profile.distanceUnit) };
    case "metric":
      return { customMetric: n };
    default:
      return undefined;
  }
}

export const FIELD_TO_VALUE_KEY: Record<FieldKey, keyof SetValues> = {
  weight: "weightKg",
  reps: "reps",
  distance: "distanceMeters",
  duration: "durationSeconds",
  metric: "customMetric",
};

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}min`;
  if (m > 0) return `${m}min`;
  return `${s}s`;
}

export function formatDate(ms: number): string {
  return fmtDate(ms, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function formatDateShort(ms: number): string {
  return fmtDate(ms, { day: "numeric", month: "short" });
}

export function formatTime(ms: number): string {
  return fmtTime(ms);
}

/** "80 kg x 8" style summary of a set for lists. */
export function setSummary(kind: ExerciseKind, s: SetValues, profile: Units): string {
  const parts: string[] = [];
  const fields = FIELDS_BY_KIND[kind];
  const w = s.weightKg !== undefined ? formatWeightUnit(s.weightKg, profile.weightUnit) : undefined;
  if (fields.includes("weight") && fields.includes("reps")) {
    if (w !== undefined && (s.weightKg ?? 0) > 0) parts.push(kind === "bodyweight_assisted_reps" ? `-${w}` : kind === "bodyweight_reps" ? `+${w}` : w);
    if (s.reps !== undefined) parts.push(`${parts.length ? "x " : ""}${s.reps}${parts.length ? "" : ` ${t("reps")}`}`);
    return parts.join(" ");
  }
  if (s.reps !== undefined) parts.push(`${s.reps} ${t("reps")}`);
  if (w !== undefined && fields.includes("weight")) parts.push(w);
  if (s.distanceMeters !== undefined) {
    parts.push(kind === "short_distance_weight" ? `${fmtNum(roundTo(s.distanceMeters, 1), 1)} m` : `${fmtNum(roundTo(toDisplayDistance(s.distanceMeters, profile.distanceUnit), 2))} ${profile.distanceUnit}`);
  }
  if (s.durationSeconds !== undefined) parts.push(formatClock(s.durationSeconds));
  if (s.customMetric !== undefined) parts.push(`${s.customMetric} ${kind === "floors_duration" ? t("floors") : t("steps")}`);
  return parts.join(" · ");
}

/** Sets of one exercise in a line: "20 kg x 12, 11, 10" when they share the load, set by set otherwise. */
export function setsLine(kind: ExerciseKind, sets: readonly SetValues[], profile: Units): string {
  const [first] = sets;
  const oneLoad = !!first && FIELDS_BY_KIND[kind].includes("reps") && sets.every((s) => s.reps !== undefined && (s.weightKg ?? 0) === (first.weightKg ?? 0));
  if (!oneLoad) return sets.map((s) => setSummary(kind, s, profile)).join(", ");
  if (!first.weightKg) return `${sets.map((s) => s.reps).join(", ")} ${t("reps")}`;
  return [setSummary(kind, first, profile), ...sets.slice(1).map((s) => s.reps)].join(", ");
}

/** Muscle or equipment label in the app language. */
export const MUSCLE_LABEL = (m: string) => L.muscle(m);
export const EQUIPMENT_LABEL = (e: string) => L.equipment(e);

export function repsText(tg: SetTarget): string {
  if (tg.repRange) return `${tg.repRange.min}-${tg.repRange.max}`;
  return tg.reps === undefined ? "" : String(tg.reps);
}

/** Display text of one field of a routine target (empty when the target leaves it open). */
export function targetText(field: FieldKey, kind: ExerciseKind, target: SetTarget, profile: Units): string {
  if (field === "reps") return repsText(target);
  if (field === "weight") return target.weightKg === undefined ? "" : fmtNum(roundTo(toDisplayWeight(target.weightKg, profile.weightUnit), 2), 2, false);
  if (field === "duration") return target.durationSeconds === undefined ? "" : formatClock(target.durationSeconds);
  if (field === "distance") return target.distanceMeters === undefined ? "" : fmtNum(kind === "short_distance_weight" ? target.distanceMeters : roundTo(toDisplayDistance(target.distanceMeters, profile.distanceUnit), 3), 3, false);
  return target.customMetric === undefined ? "" : String(target.customMetric);
}

/** Rest length as "30s", "1min 50s" or "2min"; zero is "Off". */
export function formatRest(seconds: number): string {
  if (!seconds) return t("Off");
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${s}s`;
  return s ? `${m}min ${s}s` : `${m}min`;
}

/** Rest choices offered by the picker: off, then every 5 seconds up to 5 minutes. */
export const REST_OPTIONS: number[] = [0, ...Array.from({ length: 60 }, (_, i) => (i + 1) * 5)];

/**
 * Reads a number typed with either decimal separator. With both "." and "," the last one is the decimal
 * separator; one separator repeated ("1.000.000") is grouping; a single one is the decimal separator.
 */
export function parseLocalNumber(text: string): number | undefined {
  let t = text.trim().replace(/\s/g, "");
  if (!t) return undefined;
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? "." : ",";
    const group = dec === "." ? "," : ".";
    t = t.split(group).join("").replace(dec, ".");
  } else {
    const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : undefined;
    if (sep && t.split(sep).length > 2) t = t.split(sep).join("");
    else if (sep) t = t.replace(sep, ".");
  }
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** Price in reais, whatever the app language. */
export function formatBrl(cents: number): string {
  const text = (cents / 100).toFixed(2);
  return `R$\u00a0${getLang() === "pt" ? text.replace(".", ",") : text}`;
}
