import { err } from "./errors";
import type { IdGenerator } from "./ports";
import {
  EQUIPMENT,
  EXERCISE_KINDS,
  LIMITS,
  MUSCLES,
  type Equipment,
  type ExerciseKind,
  type ExerciseSnapshot,
  type Muscle,
  type SimplifiedGroup,
} from "./types";

export interface ExerciseDefinition {
  id: string;
  name: string;
  /** Portuguese name (built-in exercises). Search matches both names. */
  namePt?: string;
  kind: ExerciseKind;
  equipment: Equipment;
  primaryMuscle: Muscle;
  secondaryMuscles: Muscle[];
  /** Alternate names used by search. */
  aliases: string[];
  isCustom: boolean;
  archived: boolean;
}

export function toSnapshot(def: ExerciseDefinition): ExerciseSnapshot {
  return {
    exerciseId: def.id,
    name: def.name,
    kind: def.kind,
    equipment: def.equipment,
    primaryMuscle: def.primaryMuscle,
    secondaryMuscles: [...def.secondaryMuscles],
  };
}

/** SPEC C4: custom exercises cannot use the floors/steps kinds. */
export const CUSTOM_EXERCISE_KINDS: readonly ExerciseKind[] = EXERCISE_KINDS.filter(
  (k) => k !== "floors_duration" && k !== "steps_duration",
);

export interface CustomExerciseInput {
  name: string;
  /** Portuguese display name, when known (imports fill it so the app can show either language). */
  namePt?: string;
  kind: ExerciseKind;
  equipment: Equipment;
  primaryMuscle: Muscle;
  secondaryMuscles?: Muscle[];
  aliases?: string[];
}

function validateCommon(input: { name: string; equipment: Equipment; primaryMuscle: Muscle; secondaryMuscles?: Muscle[] }) {
  const name = input.name.trim();
  if (!name) throw err.invalid("Exercise name is required");
  if (name.length > LIMITS.maxCustomExerciseName) throw err.invalid(`Exercise name is limited to ${LIMITS.maxCustomExerciseName} characters`);
  if (!EQUIPMENT.includes(input.equipment)) throw err.invalid("Unknown equipment");
  if (!MUSCLES.includes(input.primaryMuscle)) throw err.invalid("Unknown primary muscle");
  for (const m of input.secondaryMuscles ?? []) if (!MUSCLES.includes(m)) throw err.invalid("Unknown secondary muscle");
  return name;
}

export function createCustomExercise(input: CustomExerciseInput, ids: IdGenerator): ExerciseDefinition {
  const name = validateCommon(input);
  if (!CUSTOM_EXERCISE_KINDS.includes(input.kind)) throw err.invalid("This exercise kind is not available for custom exercises");
  return {
    id: ids.next(),
    name,
    ...(input.namePt?.trim() && input.namePt.trim() !== name ? { namePt: input.namePt.trim().slice(0, LIMITS.maxCustomExerciseName) } : {}),
    kind: input.kind,
    equipment: input.equipment,
    primaryMuscle: input.primaryMuscle,
    secondaryMuscles: (input.secondaryMuscles ?? []).filter((m) => m !== input.primaryMuscle),
    aliases: input.aliases ?? [],
    isCustom: true,
    archived: false,
  };
}

/** Kind is immutable after creation (SPEC C3); built-in exercises cannot be edited. */
export function updateCustomExercise(
  existing: ExerciseDefinition,
  patch: Partial<Pick<CustomExerciseInput, "name" | "equipment" | "primaryMuscle" | "secondaryMuscles" | "aliases">>,
): ExerciseDefinition {
  if (!existing.isCustom) throw err.invalid("Built-in exercises cannot be edited");
  const merged = { ...existing, ...patch };
  const name = validateCommon(merged);
  return { ...merged, name, secondaryMuscles: merged.secondaryMuscles.filter((m) => m !== merged.primaryMuscle) };
}

export function archiveExercise(existing: ExerciseDefinition, archived = true): ExerciseDefinition {
  return { ...existing, archived };
}

/** Suggested kind for the create form (evidence: weight_reps for loaded equipment, reps_only for none). */
export function suggestKind(equipment: Equipment, primaryMuscle: Muscle): ExerciseKind {
  if (["barbell", "dumbbell", "kettlebell", "plate"].includes(equipment)) return "weight_reps";
  if (equipment === "none" && !["full_body", "cardio", "other"].includes(primaryMuscle)) return "reps_only";
  return "weight_reps";
}

// ---------------------------------------------------------------------------
// Search (SPEC C5)
// ---------------------------------------------------------------------------

export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trimPlural(word: string): string {
  if (word.length > 3 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function tokens(text: string): string[] {
  return normalizeText(text).split(" ").filter(Boolean).map(trimPlural);
}

export interface SearchOptions {
  query?: string;
  /** Keeps exercises whose PRIMARY muscle is one of these (a bench press is not a shoulder exercise). */
  muscles?: Muscle[];
  equipment?: Equipment[];
  includeArchived?: boolean;
  limit?: number;
}

interface SearchIndex {
  nameTokens: string[];
  aliasTokens: string[];
  nameNorm: string;
  namePtNorm?: string;
  metaNorm: string;
}

/**
 * Normalizing text (accents, plurals) is the costly part of a search, and the library does not change, so each
 * definition is indexed once. Definitions are immutable (edits return a new object), so a WeakMap never goes stale.
 */
const searchIndex = new WeakMap<ExerciseDefinition, SearchIndex>();
function indexFor(def: ExerciseDefinition): SearchIndex {
  let idx = searchIndex.get(def);
  if (!idx) {
    idx = {
      nameTokens: [...tokens(def.name), ...(def.namePt ? tokens(def.namePt) : [])],
      aliasTokens: def.aliases.flatMap(tokens),
      nameNorm: normalizeText(`${def.name} ${def.namePt ?? ""}`),
      namePtNorm: def.namePt ? normalizeText(def.namePt) : undefined,
      metaNorm: normalizeText(`${def.primaryMuscle} ${def.equipment}`),
    };
    searchIndex.set(def, idx);
  }
  return idx;
}

// One collator for every comparison: `localeCompare` builds a new one per call, which is slow on Hermes.
let collator: Intl.Collator | undefined;
const compareNames = (a: string, b: string): number => (collator ??= new Intl.Collator()).compare(a, b);

export function searchExercises(list: readonly ExerciseDefinition[], opts: SearchOptions = {}): ExerciseDefinition[] {
  const q = tokens(opts.query ?? "");
  const phrase = q.join(" ");
  const scored: Array<{ def: ExerciseDefinition; score: number }> = [];
  for (const def of list) {
    if (def.archived && !opts.includeArchived) continue;
    if (opts.muscles?.length && !opts.muscles.includes(def.primaryMuscle)) continue;
    if (opts.equipment?.length && !opts.equipment.includes(def.equipment)) continue;
    if (q.length === 0) {
      scored.push({ def, score: 0 });
      continue;
    }
    const { nameTokens, aliasTokens, nameNorm, namePtNorm, metaNorm } = indexFor(def);
    let score = 0;
    let allMatched = true;
    for (const t of q) {
      if (nameTokens.some((n) => n === t)) score += 4;
      else if (nameTokens.some((n) => n.startsWith(t))) score += 3;
      else if (aliasTokens.some((n) => n.startsWith(t))) score += 2;
      else if (nameNorm.includes(t)) score += 1;
      else if (metaNorm.includes(t)) score += 0.5;
      else {
        allMatched = false;
        break;
      }
    }
    if (!allMatched) continue;
    if (nameNorm.startsWith(phrase) || namePtNorm?.startsWith(phrase)) score += 5;
    scored.push({ def, score });
  }
  scored.sort((a, b) => b.score - a.score || compareNames(a.def.name, b.def.name));
  const out = scored.map((s) => s.def);
  return opts.limit ? out.slice(0, opts.limit) : out;
}

/** Recently used exercise ids from the last `lastWorkouts` workouts, unique, capped (evidence: 10 / 25). */
export function recentExerciseIds(
  workoutsNewestFirst: ReadonlyArray<{ exercises: ReadonlyArray<{ exercise: { exerciseId: string } }> }>,
  lastWorkouts = 10,
  cap = 25,
): string[] {
  const seen = new Set<string>();
  for (const w of workoutsNewestFirst.slice(0, lastWorkouts)) {
    for (const e of w.exercises) {
      seen.add(e.exercise.exerciseId);
      if (seen.size >= cap) return [...seen];
    }
  }
  return [...seen];
}

// ---------------------------------------------------------------------------
// Simplified muscle groups (SPEC C2, A6)
// ---------------------------------------------------------------------------

const GROUP_OF: Partial<Record<Muscle, SimplifiedGroup>> = {
  abdominals: "core",
  lower_back: "back",
  shoulders: "shoulders",
  traps: "shoulders",
  neck: "shoulders",
  biceps: "arms",
  triceps: "arms",
  forearms: "arms",
  quadriceps: "legs",
  hamstrings: "legs",
  glutes: "legs",
  calves: "legs",
  abductors: "legs",
  adductors: "legs",
  lats: "back",
  upper_back: "back",
  chest: "chest",
};

export function simplifiedGroup(muscle: Muscle): SimplifiedGroup | undefined {
  return GROUP_OF[muscle];
}

/** Muscles that make up a simplified group (the picker's group chips filter by these). */
export function groupMuscles(group: SimplifiedGroup): Muscle[] {
  return MUSCLES.filter((m) => GROUP_OF[m] === group);
}
