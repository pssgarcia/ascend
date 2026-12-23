import { builtinNamePt, type ExerciseDefinition } from "@ascend/domain";
import { getLang, t } from "../i18n";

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
/** A workout started without a routine is stored as "Workout" (packages/domain/src/finish.ts). */
export const workoutTitle = (w: { title: string }): string => (w.title === "Workout" ? t("Workout") : w.title);
export const defName = (d: ExerciseDefinition): string => (getLang() === "pt" ? (d.namePt ?? d.name) : d.name);

// One collator per language: `localeCompare(other, locale)` builds a new one on every call, which is slow on Hermes.
const collators = new Map<string, Intl.Collator>();
const collator = (): Intl.Collator => {
  const locale = getLang() === "pt" ? "pt-BR" : "en";
  let c = collators.get(locale);
  if (!c) collators.set(locale, (c = new Intl.Collator(locale)));
  return c;
};

/** Alphabetical by the name shown in the app language (the domain sorts by the English name). */
export const byDisplayName = (defs: readonly ExerciseDefinition[]): ExerciseDefinition[] => {
  const { compare } = collator();
  return defs.map((d) => ({ d, name: defName(d) })).sort((a, b) => compare(a.name, b.name)).map((x) => x.d);
};
