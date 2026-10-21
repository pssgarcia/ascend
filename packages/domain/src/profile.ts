import type { Equipment } from "./types";
import type { DistanceUnit, WeightUnit } from "./units";

export type Experience = "beginner" | "intermediate" | "advanced";
export type Language = "pt" | "en";

/** User preferences, goals and constraints. Editable by the user; read by the tutor. */
export interface UserProfile {
  /** What the app calls the person ("Pedro"). Optional: older profiles and people who skipped the question have none. */
  displayName?: string;
  /** Interface and coach language. Portuguese (Brazil) is the primary language. */
  language: Language;
  weightUnit: WeightUnit;
  distanceUnit: DistanceUnit;
  defaultRestSeconds: number;
  /** 0 = Sunday ... 6 = Saturday (SPEC A5). */
  weekStartsOn: number;
  /** Warm-up sets count toward records and workout volume (SPEC A2/A3). Default off. */
  warmupSetsCount: boolean;
  /** Dumbbell exercises count both hands in volume (SPEC A2). */
  doubleDumbbellVolume: boolean;
  /** Refresh routine targets from a finished routine-based workout (SPEC R5). */
  autoUpdateRoutine: boolean;
  bodyweightKg?: number;
  goals: string[];
  experience: Experience;
  trainingDaysPerWeek?: number;
  sessionMinutes?: number;
  availableEquipment: Equipment[];
  /** Injuries, limitations, preferences. Free text the tutor must respect. */
  constraints: string[];
  notes: string;
}

export function defaultProfile(): UserProfile {
  return {
    language: "pt",
    weightUnit: "kg",
    distanceUnit: "km",
    defaultRestSeconds: 90,
    weekStartsOn: 1,
    warmupSetsCount: false,
    doubleDumbbellVolume: false,
    autoUpdateRoutine: true,
    goals: [],
    experience: "beginner",
    availableEquipment: ["barbell", "dumbbell", "machine", "none"],
    constraints: [],
    notes: "",
  };
}

/** Longest display name kept; longer input is cut. */
export const DISPLAY_NAME_MAX = 60;

/**
 * Cleans a typed name: drops control and invisible formatting characters, collapses whitespace, trims and cuts it to
 * DISPLAY_NAME_MAX. Returns undefined when nothing readable is left (the name is then cleared).
 */
export function normalizeDisplayName(raw: string | undefined | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(clean)) return undefined;
  return Array.from(clean).slice(0, DISPLAY_NAME_MAX).join("").trim();
}
