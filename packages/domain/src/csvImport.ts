import type { CustomExerciseInput, ExerciseDefinition } from "./catalog";
import { toSnapshot } from "./catalog";
import { bilingualExerciseName } from "./exerciseNames";
import type { CompletedExercise, CompletedSet, CompletedWorkout } from "./history";
import { LIMITS, type Equipment, type ExerciseKind, type Muscle, type SetType } from "./types";

// Import of a workout-log CSV with one row per set and these columns (the common export format of
// workout-tracking apps): title, start_time, end_time, description, exercise_title, superset_id,
// exercise_notes, set_index, set_type, weight_kg, reps, distance_km, duration_seconds, rpe.
// Pure: parsing and planning only. Writing goes through the app layer.

export const CSV_COLUMNS = ["title", "start_time", "end_time", "exercise_title", "set_index", "set_type"] as const;

export interface CsvSetRow {
  title: string;
  start: string;
  end: string;
  description: string;
  exercise: string;
  supersetId: string;
  exerciseNotes: string;
  setIndex: number;
  setType: string;
  weightKg?: number;
  reps?: number;
  distanceKm?: number;
  durationSeconds?: number;
  rpe?: number;
}

export class CsvImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvImportError";
  }
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else if (c === "\r" && t[i + 1] === "\n") {
        // CRLF inside a quoted field becomes a plain newline
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(field);
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const num = (s: string | undefined): number | undefined => {
  if (s === undefined) return undefined;
  const v = s.trim().replace(",", ".");
  if (v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const lbsToKg = (lb: number | undefined) => (lb === undefined ? undefined : Math.round(lb * 0.45359237 * 100) / 100);
const milesToKm = (mi: number | undefined) => (mi === undefined ? undefined : mi * 1.609344);

export function readCsvRows(text: string): CsvSetRow[] {
  const rows = parseCsv(text);
  const head = rows.shift()?.map((h) => h.trim().toLowerCase());
  if (!head) throw new CsvImportError("The file is empty");
  const missing = CSV_COLUMNS.filter((c) => !head.includes(c));
  if (missing.length > 0) throw new CsvImportError(`This is not a workout export: missing column(s) ${missing.join(", ")}`);
  const ix = (name: string) => head.indexOf(name);
  const get = (r: string[], name: string) => (ix(name) >= 0 ? (r[ix(name)] ?? "") : "");
  return rows.map((r) => ({
    title: get(r, "title").trim(),
    start: get(r, "start_time").trim(),
    end: get(r, "end_time").trim(),
    description: get(r, "description"),
    exercise: get(r, "exercise_title").trim(),
    supersetId: get(r, "superset_id").trim(),
    exerciseNotes: get(r, "exercise_notes"),
    setIndex: num(get(r, "set_index")) ?? 0,
    setType: get(r, "set_type").trim().toLowerCase(),
    // Exports in pounds or miles use other columns; convert so loads are never dropped silently.
    weightKg: num(get(r, "weight_kg")) ?? lbsToKg(num(get(r, "weight_lbs")) ?? num(get(r, "weight_lb"))),
    reps: num(get(r, "reps")),
    distanceKm: num(get(r, "distance_km")) ?? milesToKm(num(get(r, "distance_miles")) ?? num(get(r, "distance_mi"))),
    durationSeconds: num(get(r, "duration_seconds")),
    rpe: num(get(r, "rpe")),
  }));
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, fev: 1, mar: 2, apr: 3, abr: 3, may: 4, mai: 4, jun: 5, jul: 6, aug: 7, ago: 7, sep: 8, sept: 8, set: 8, oct: 9, out: 9, nov: 10, dec: 11, dez: 11,
};

/**
 * "10 Oct 2026, 15:24" (also Portuguese month abbreviations, optional seconds) or ISO "2026-10-10 15:24[:00]".
 * Interpreted in the device's local time zone, which is how the exporting app wrote it.
 */
export function parseCsvDate(s: string): number | undefined {
  const t = s.trim().toLowerCase();
  let m = /^(\d{1,2})\s+([a-zç.]+)\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (m) {
    const month = MONTHS[m[2]!.replace(/\.$/, "").slice(0, 4)] ?? MONTHS[m[2]!.slice(0, 3)];
    if (month === undefined) return undefined;
    return new Date(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)).getTime();
  }
  m = /^(\d{4})-(\d{2})-(\d{2})[ t](\d{2}):(\d{2})(?::(\d{2}))?/.exec(t);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)).getTime();
  return undefined;
}

const SET_TYPE: Record<string, SetType> = { normal: "normal", warmup: "warmup", "warm-up": "warmup", failure: "failure", dropset: "dropset", "drop set": "dropset", drop: "dropset" };

// ---------------------------------------------------------------------------
// Exercise matching
// ---------------------------------------------------------------------------

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const base = (s: string) => norm(s).replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
const hasQualifier = (s: string) => /\(.*\)/.test(s);

/**
 * Finds the exercise a CSV title refers to: exact name (English, Portuguese or alias), then the same name
 * without the bracketed equipment when only one side has it ("Seated Calf Raise" = "Seated Calf Raise (Machine)").
 * Two different qualifiers ("Squat (Machine)" vs "Squat (Barbell)") never match.
 */
export function matchExercise(title: string, library: readonly ExerciseDefinition[]): ExerciseDefinition | undefined {
  const n = norm(title);
  const names = (e: ExerciseDefinition) => [e.name, e.namePt ?? "", ...e.aliases].filter(Boolean);
  const live = library.filter((e) => !e.archived);
  const exact = live.find((e) => names(e).some((x) => norm(x) === n));
  if (exact) return exact;
  const b = base(title);
  const candidates = live.filter((e) => names(e).some((x) => base(x) === b && (!hasQualifier(x) || !hasQualifier(title))));
  return candidates.length === 1 ? candidates[0] : undefined;
}

const has = (s: string, ...words: string[]) => words.some((w) => s.includes(w));

/** Best-effort details for an exercise that is not in the library, from its title and logged values. */
export function inferCustomExercise(title: string, rows: readonly CsvSetRow[]): CustomExerciseInput {
  const n = norm(title);
  const anyWeight = rows.some((r) => (r.weightKg ?? 0) > 0);
  const anyDistance = rows.some((r) => (r.distanceKm ?? 0) > 0);
  const anyDuration = rows.some((r) => (r.durationSeconds ?? 0) > 0);
  const anyReps = rows.some((r) => (r.reps ?? 0) > 0);
  const kind: ExerciseKind = anyDistance ? "distance_duration" : anyDuration && !anyReps ? (anyWeight ? "weight_duration" : "duration") : anyWeight ? "weight_reps" : "reps_only";

  const equipment: Equipment = has(n, "barbell", "ez bar", "t bar", "smith")
    ? has(n, "smith") ? "machine" : "barbell"
    : has(n, "dumbbell")
      ? "dumbbell"
      : has(n, "kettlebell")
        ? "kettlebell"
        : has(n, "cable", "machine", "pulldown", "pushdown", "press (machine", "iso lateral")
          ? "machine"
          : has(n, "band")
            ? "resistance_band"
            : has(n, "plate")
              ? "plate"
              : anyWeight
                ? "other"
                : "none";

  const primaryMuscle: Muscle = has(n, "calf")
    ? "calves"
    : has(n, "abduction")
      ? "abductors"
      : has(n, "adduction")
        ? "adductors"
        : has(n, "hip thrust", "glute")
          ? "glutes"
          : has(n, "leg curl", "romanian", "straight leg deadlift", "stiff")
            ? "hamstrings"
            : has(n, "squat", "leg press", "leg extension", "lunge")
              ? "quadriceps"
              : has(n, "deadlift", "back extension", "hyperextension")
                ? "lower_back"
                : has(n, "crunch", "leg raise", "toes to bar", "sit up", "plank")
                  ? "abdominals"
                  : has(n, "wrist", "reverse curl", "forearm")
                    ? "forearms"
                    : has(n, "triceps", "pushdown", "skullcrusher", "skull crusher")
                      ? "triceps"
                      : has(n, "curl")
                        ? "biceps"
                        : has(n, "pulldown", "pull up", "pullup", "chin up", "straight arm")
                          ? "lats"
                          : has(n, "row")
                            ? "upper_back"
                            : has(n, "shrug")
                              ? "traps"
                              : has(n, "rear delt", "reverse fly", "shoulder", "lateral raise", "front raise", "overhead press", "military", "face pull", "manguito", "rotator")
                                ? "shoulders"
                                : has(n, "bench", "chest", "fly", "crossover", "dip", "push up")
                                  ? "chest"
                                  : "other";
  const names = bilingualExerciseName(title);
  const aliases = [title, names.en, names.pt].filter((x, i, all) => all.indexOf(x) === i && x !== names.en);
  return { name: names.en.slice(0, LIMITS.maxCustomExerciseName), namePt: names.pt, kind, equipment, primaryMuscle, aliases };
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

export interface CsvImportPlan {
  workouts: CompletedWorkout[];
  /** Exercises to create first; their ids are already used by `workouts`. */
  newExercises: Array<{ id: string; input: CustomExerciseInput }>;
  matched: Array<{ title: string; exerciseId: string }>;
  rowsSkipped: number;
  warnings: string[];
}

/** Stable id from the workout's start and title, so importing the same file twice adds nothing. */
export function csvWorkoutId(start: string, title: string): string {
  const s = `${start}|${title}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0;
    h2 = Math.imul(h2 ^ s.charCodeAt(i), 2246822519) >>> 0;
  }
  return `csv-${h1.toString(36)}${h2.toString(36)}`;
}

export function planCsvImport(
  rows: readonly CsvSetRow[],
  library: readonly ExerciseDefinition[],
  opts: { newExerciseId: () => string; now: number },
): CsvImportPlan {
  const warnings: string[] = [];
  let rowsSkipped = 0;

  // Resolve every distinct exercise title once.
  const byTitle = new Map<string, ExerciseDefinition>();
  const newExercises: CsvImportPlan["newExercises"] = [];
  const matched: CsvImportPlan["matched"] = [];
  for (const title of [...new Set(rows.map((r) => r.exercise).filter(Boolean))]) {
    const hit = matchExercise(title, library);
    if (hit) {
      byTitle.set(title, hit);
      matched.push({ title, exerciseId: hit.id });
      continue;
    }
    const input = inferCustomExercise(title, rows.filter((r) => r.exercise === title));
    const id = opts.newExerciseId();
    newExercises.push({ id, input });
    byTitle.set(title, { id, ...input, secondaryMuscles: [], aliases: input.aliases ?? [], isCustom: true, archived: false });
  }

  // Group rows into workouts (same start + title), keeping file order.
  const groups = new Map<string, CsvSetRow[]>();
  for (const r of rows) {
    if (!r.start || !r.exercise) {
      rowsSkipped += 1;
      continue;
    }
    const key = `${r.start}|${r.title}`;
    const g = groups.get(key) ?? [];
    g.push(r);
    groups.set(key, g);
  }

  const workouts: CompletedWorkout[] = [];
  for (const g of groups.values()) {
    const first = g[0]!;
    const startedAt = parseCsvDate(first.start);
    if (startedAt === undefined) {
      warnings.push(`Unreadable date "${first.start}"; workout "${first.title}" skipped`);
      rowsSkipped += g.length;
      continue;
    }
    const endedAt = Math.max(startedAt, parseCsvDate(first.end) ?? startedAt);
    const exercises: CompletedExercise[] = [];
    const supersets = new Map<string, number>();
    let last: { title: string; setIndex: number } | undefined;
    let skippingBlock = false;
    let totalSets = 0; // LIMITS.maxSets is a per-workout total
    for (const r of g) {
      const def = byTitle.get(r.exercise)!;
      // A new block starts when the exercise changes or its set numbering restarts.
      const newBlock = !last || last.title !== r.exercise || r.setIndex <= last.setIndex;
      last = { title: r.exercise, setIndex: r.setIndex };
      if (newBlock) {
        skippingBlock = exercises.length >= LIMITS.maxExercises;
        if (skippingBlock) warnings.push(`"${first.title}" has more than ${LIMITS.maxExercises} exercises; the rest were skipped`);
      }
      if (skippingBlock) {
        rowsSkipped += 1;
        continue;
      }
      if (newBlock) {
        let supersetGroup: number | undefined;
        if (r.supersetId) {
          if (!supersets.has(r.supersetId)) supersets.set(r.supersetId, supersets.size);
          supersetGroup = supersets.get(r.supersetId);
        }
        exercises.push({ exercise: toSnapshot(def), restSeconds: 0, notes: r.exerciseNotes.trim(), ...(supersetGroup !== undefined ? { supersetGroup } : {}), sets: [] });
      }
      const ex = exercises[exercises.length - 1]!;
      if (totalSets >= LIMITS.maxSets) {
        rowsSkipped += 1;
        continue;
      }
      totalSets += 1;
      const set: CompletedSet = { type: SET_TYPE[r.setType] ?? "normal" };
      if (r.weightKg !== undefined && r.weightKg >= 0) set.weightKg = r.weightKg;
      if (r.reps !== undefined && r.reps >= 0) set.reps = Math.round(r.reps);
      if (r.distanceKm !== undefined && r.distanceKm > 0) set.distanceMeters = Math.round(r.distanceKm * 1000);
      if (r.durationSeconds !== undefined && r.durationSeconds > 0) set.durationSeconds = Math.round(r.durationSeconds);
      if (r.rpe !== undefined && r.rpe >= 1 && r.rpe <= 10) set.rpe = r.rpe;
      ex.sets.push(set);
    }
    const kept = exercises.filter((e) => e.sets.length > 0);
    if (kept.length === 0) continue;
    workouts.push({
      id: csvWorkoutId(first.start, first.title),
      title: (first.title || "Workout").slice(0, LIMITS.maxTitle),
      notes: first.description.trim(),
      startedAt,
      endedAt,
      durationSeconds: Math.round((endedAt - startedAt) / 1000),
      exercises: kept,
      createdAt: opts.now,
      schemaVersion: 1,
    });
  }
  workouts.sort((a, b) => a.endedAt - b.endedAt);
  return { workouts, newExercises, matched, rowsSkipped, warnings };
}

// ---------------------------------------------------------------------------
// Routines from a workout log
// ---------------------------------------------------------------------------

export interface CsvRoutineCandidate {
  title: string;
  /** Times a workout with this title was logged. */
  count: number;
  lastAt: number;
  exercises: number;
  sets: number;
  /** Used within `recentDays` of the newest workout in the file: probably a routine still in use. */
  recent: boolean;
}

/** Workout titles in the file, newest first, as candidates for routines. */
export function csvRoutineCandidates(plan: Pick<CsvImportPlan, "workouts">, recentDays = 30): CsvRoutineCandidate[] {
  const latest = new Map<string, { w: CompletedWorkout; count: number }>();
  for (const w of plan.workouts) {
    const cur = latest.get(w.title);
    if (!cur) latest.set(w.title, { w, count: 1 });
    else latest.set(w.title, { w: w.endedAt > cur.w.endedAt ? w : cur.w, count: cur.count + 1 });
  }
  const newest = Math.max(0, ...plan.workouts.map((w) => w.endedAt));
  return [...latest.entries()]
    .map(([title, { w, count }]) => ({
      title,
      count,
      lastAt: w.endedAt,
      exercises: w.exercises.length,
      sets: w.exercises.reduce((n, e) => n + e.sets.length, 0),
      recent: newest - w.endedAt <= recentDays * 86_400_000,
    }))
    .sort((a, b) => b.lastAt - a.lastAt);
}

export interface CsvRoutinePlan {
  routines: Array<{ name: string; exercises: Array<{ exerciseId: string; restSeconds: number; notes: string; supersetGroup?: number; sets: Array<{ type: SetType; target: { reps?: number; weightKg?: number; distanceMeters?: number; durationSeconds?: number } }> }> }>;
  /** Only the custom exercises the chosen routines use. */
  newExercises: CsvImportPlan["newExercises"];
}

/**
 * One routine per chosen title, copied from the most recent workout with that title: same exercises in the
 * same order, same number of sets, set types, weights, reps and exercise notes. Rest times are not in the
 * file, so every exercise gets `defaultRestSeconds`.
 */
export function planCsvRoutines(plan: CsvImportPlan, titles: readonly string[], defaultRestSeconds: number): CsvRoutinePlan {
  const wanted = new Set(titles);
  const latest = new Map<string, CompletedWorkout>();
  for (const w of plan.workouts) {
    if (!wanted.has(w.title)) continue;
    const cur = latest.get(w.title);
    if (!cur || w.endedAt > cur.endedAt) latest.set(w.title, w);
  }
  // Notes often live only on some sessions ("8 a 12"): fall back to the most recent non-empty note for
  // that exercise among workouts with the same title, then among all workouts.
  const noteFor = (title: string, exerciseId: string): string => {
    const ws = plan.workouts.filter((w) => w.title === title).sort((x, y) => y.endedAt - x.endedAt);
    for (const w of ws) for (const e of w.exercises) if (e.exercise.exerciseId === exerciseId && e.notes.trim()) return e.notes.trim();
    // then any workout: notes like a rep range belong to the exercise more than to the routine
    const any = [...plan.workouts].sort((x, y) => y.endedAt - x.endedAt);
    for (const w of any) for (const e of w.exercises) if (e.exercise.exerciseId === exerciseId && e.notes.trim()) return e.notes.trim();
    return "";
  };
  const routines: CsvRoutinePlan["routines"] = titles
    .filter((t) => latest.has(t))
    .map((title) => {
      const w = latest.get(title)!;
      return {
        name: title,
        exercises: w.exercises.map((e) => ({
          exerciseId: e.exercise.exerciseId,
          restSeconds: defaultRestSeconds,
          notes: e.notes.trim() || noteFor(title, e.exercise.exerciseId),
          ...(e.supersetGroup !== undefined ? { supersetGroup: e.supersetGroup } : {}),
          sets: e.sets.map((s) => ({
            type: s.type,
            target: {
              ...(s.reps !== undefined ? { reps: s.reps } : {}),
              ...(s.weightKg !== undefined ? { weightKg: s.weightKg } : {}),
              ...(s.distanceMeters !== undefined ? { distanceMeters: s.distanceMeters } : {}),
              ...(s.durationSeconds !== undefined ? { durationSeconds: s.durationSeconds } : {}),
            },
          })),
        })),
      };
    });
  const used = new Set(routines.flatMap((r) => r.exercises.map((e) => e.exerciseId)));
  return { routines, newExercises: plan.newExercises.filter((e) => used.has(e.id)) };
}
