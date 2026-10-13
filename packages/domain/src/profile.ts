import type { Equipment } from "./types";
import type { DistanceUnit, WeightUnit } from "./units";

export type Experience = "beginner" | "intermediate" | "advanced";
export type Language = "pt" | "en";

/** User preferences, goals and constraints. Editable by the user; read by the tutor. */
export interface UserProfile {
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
