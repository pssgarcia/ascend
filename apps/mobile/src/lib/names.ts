import { builtinNamePt, type ExerciseDefinition } from "@ascend/domain";
import { getLang } from "../i18n";

// Custom exercises can carry both names (imports fill them). Snapshots in workouts only keep the name they
// were saved with, so keep a small id -> names map for display; AppProvider refreshes it.
let custom = new Map<string, { name: string; namePt?: string }>();

export function setCustomExerciseNames(defs: readonly ExerciseDefinition[]): void {
  custom = new Map(defs.filter((d) => d.isCustom).map((d) => [d.id, { name: d.name, namePt: d.namePt }]));
}

/** Exercise name in the app language. Built-ins have Portuguese names; custom ones when they were given one. */
export const exerciseName = (id: string, fallback: string): string => {
  const c = custom.get(id);
  if (getLang() === "pt") return builtinNamePt(id) ?? c?.namePt ?? c?.name ?? fallback;
  return c?.name ?? fallback;
};
export const defName = (d: ExerciseDefinition): string => (getLang() === "pt" ? (d.namePt ?? d.name) : d.name);

/** Alphabetical by the name shown in the app language (the domain sorts by the English name). */
export const byDisplayName = (defs: readonly ExerciseDefinition[]): ExerciseDefinition[] =>
  [...defs].sort((a, b) => defName(a).localeCompare(defName(b), getLang() === "pt" ? "pt-BR" : "en"));
