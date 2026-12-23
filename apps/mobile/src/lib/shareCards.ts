import {
  toDisplayWeight,
  workoutVolume,
  type CompletedExercise,
  type CompletedWorkout,
  type Muscle,
  type RoutineEvolution,
  type UserProfile,
} from "@ascend/domain";
import { fmtDate, fmtNum, t, tn } from "../i18n";
import { formatDuration, formatWeightUnit } from "./format";
import { workoutTitle } from "./names";
import { heaviestRecord, plateNames, platesOf, workoutLines, type Plate, type PlateTone } from "./pile";
import { isBetter } from "./praise";

// What each picture of a shared workout says (docs/specs/pro.md 2.5). Pure: the drawing is in src/ui/shareShapes.ts.

export interface Stat {
  value: string;
  label: string;
  tone?: PlateTone;
}

/** Things whose weight people can picture, in kg: a fridge, an upright piano, a small car, a city bus. */
export const OBJECTS = [
  { id: "fridge", kg: 100 },
  { id: "piano", kg: 250 },
  { id: "car", kg: 1100 },
  { id: "bus", kg: 12000 },
] as const;
export type ObjectId = (typeof OBJECTS)[number]["id"];

export type ShareCard =
  | { kind: "pile"; plates: Plate[]; value: string; unit: string; text: string; tone: PlateTone }
  | { kind: "exercises"; title: string; rows: Array<{ sets: string; name: string }>; more?: string; primary: Muscle[]; secondary: Muscle[] }
  | { kind: "numbers"; stats: Stat[] }
  | { kind: "record"; exercise: string; weight: string }
  | { kind: "progress"; exercise: string; since: string; before: Stat; today: Stat; gain: string; plates: { before: number; added: number } }
  | { kind: "total"; value: string; unit: string; text: string; object: ObjectId; count: number }
  | { kind: "growth"; value: string; text: string; points: Array<{ at: number; value: number }>; from: string; to: string }
  | { kind: "simple"; stats: Stat[] };

export interface ShareDeck {
  title: string;
  date: string;
  cards: ShareCard[];
  /** The workout in words, to paste in a chat. */
  text: string;
  /** What the page behind the link shows and cannot work out by itself (docs/specs/pro.md 2.6). */
  facts: { volumeKg: number; records: string[] };
}

const MAX_ROWS = 7;
const WEEK_MS = 7 * 86_400_000;
const PROGRESS_WEEKS = 12;
const MAX_DRAWN_PLATES = 11;

function pileCard(lines: ReturnType<typeof workoutLines>["lines"], sets: number, profile: UserProfile): ShareCard {
  const compared = lines.filter((l) => l.comparison);
  const better = compared.filter((l) => isBetter(l.comparison)).length;
  const heaviest = heaviestRecord(lines, profile);
  const plates = platesOf(lines, profile, { shared: true });
  if (heaviest) {
    const [exercise] = plateNames([heaviest.exercise]);
    return { kind: "pile", plates, value: fmtNum(toDisplayWeight(heaviest.weightKg, profile.weightUnit), 2), unit: profile.weightUnit, text: t("My record: {exercise}", { exercise: exercise! }), tone: "record" };
  }
  if (better > 0) return { kind: "pile", plates, value: String(better), unit: t("of {n}", { n: compared.length }), text: tn(compared.length, "exercise above my last workout", "exercises above my last workout"), tone: "up" };
  return { kind: "pile", plates, value: String(sets), unit: sets === 1 ? t("set") : t("sets"), text: t("One more workout in the bank"), tone: "plain" };
}

const topWeight = (e: CompletedExercise) => Math.max(0, ...e.sets.filter((s) => s.type !== "warmup").map((s) => s.weightKg ?? 0));

/** The load that grew the most since the first workout of the last 12 weeks, only when today is the heaviest of them. */
function progressCard(all: CompletedWorkout[], workout: CompletedWorkout, profile: UserProfile): ShareCard | undefined {
  const earlier = all.filter((w) => !w.deleted && w.id !== workout.id && w.endedAt < workout.endedAt && w.endedAt > workout.endedAt - PROGRESS_WEEKS * WEEK_MS).sort((a, b) => a.endedAt - b.endedAt);
  const [best] = workout.exercises
    .filter((e) => e.exercise.kind === "weight_reps")
    .flatMap((exercise) => {
      const today = topWeight(exercise);
      const past = earlier.flatMap((w) => w.exercises.filter((e) => e.exercise.exerciseId === exercise.exercise.exerciseId).map((e) => ({ at: w.endedAt, kg: topWeight(e) }))).filter((p) => p.kg > 0);
      const [first] = past;
      return first && today > first.kg && past.every((p) => p.kg <= today) ? [{ exercise, first, today }] : [];
    })
    .sort((a, b) => b.today / b.first.kg - a.today / a.first.kg);
  if (!best) return undefined;
  const { exercise, first, today } = best;
  const gain = today - first.kg;
  // One plate is the gain itself, or a bigger slice when that would need too many plates.
  const slice = Math.max(Math.min(gain, first.kg), today / MAX_DRAWN_PLATES);
  const weeks = Math.max(1, Math.round((workout.endedAt - first.at) / WEEK_MS));
  const day = (at: number) => fmtDate(at, { day: "numeric", month: "short" });
  return {
    kind: "progress",
    exercise: plateNames([exercise])[0]!,
    since: tn(weeks, "{n} week", "{n} weeks"),
    before: { value: formatWeightUnit(first.kg, profile.weightUnit), label: day(first.at) },
    today: { value: formatWeightUnit(today, profile.weightUnit), label: day(workout.endedAt) },
    gain: `+${formatWeightUnit(gain, profile.weightUnit)}`,
    plates: { before: Math.max(1, Math.round(first.kg / slice)), added: Math.min(MAX_DRAWN_PLATES - 1, Math.max(1, Math.round(gain / slice))) },
  };
}

function objectText(id: ObjectId, n: number, exact: boolean): string {
  const things = {
    fridge: () => tn(n, "{n} fridge", "{n} fridges"),
    piano: () => tn(n, "{n} piano", "{n} pianos"),
    car: () => tn(n, "{n} car", "{n} cars"),
    bus: () => tn(n, "{n} bus", "{n} buses"),
  }[id]();
  return exact ? t("That is the weight of {things}!", { things }) : t("That is more than the weight of {things}!", { things });
}

function totalCard(volumeKg: number, profile: UserProfile): ShareCard | undefined {
  const object = OBJECTS.filter((o) => o.kg <= volumeKg).at(-1);
  if (!object) return undefined;
  const count = Math.floor(volumeKg / object.kg);
  return {
    kind: "total",
    value: fmtNum(Math.round(toDisplayWeight(volumeKg, profile.weightUnit))),
    unit: profile.weightUnit,
    text: objectText(object.id, count, volumeKg < count * object.kg * 1.1),
    object: object.id,
    count,
  };
}

/** Every picture this workout can be shared as. One with nothing to say is left out. */
export function shareDeckOf(all: CompletedWorkout[], workout: CompletedWorkout, profile: UserProfile, evolution?: RoutineEvolution): ShareDeck {
  const { lines } = workoutLines(all, workout, profile);
  const names = plateNames(workout.exercises);
  const sets = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  const volumeKg = workoutVolume(workout, { includeWarmups: profile.warmupSetsCount, doubleDumbbell: profile.doubleDumbbellVolume, bodyweightKg: profile.bodyweightKg });
  const volume = fmtNum(Math.round(toDisplayWeight(volumeKg, profile.weightUnit)));
  const compared = lines.filter((l) => l.comparison);
  const better = compared.filter((l) => isBetter(l.comparison)).length;
  const records = lines.filter((l) => l.record).length;
  const heaviest = heaviestRecord(lines, profile);
  const title = workoutTitle(workout);
  const date = fmtDate(workout.endedAt, { day: "numeric", month: "short" });

  const count = workout.exercises.length;
  const shown = count > MAX_ROWS ? MAX_ROWS - 1 : count;
  const primary: Muscle[] = [...new Set(workout.exercises.map((e) => e.exercise.primaryMuscle))].filter((m) => m !== "cardio" && m !== "other");
  const secondary = [...new Set(workout.exercises.flatMap((e) => e.exercise.secondaryMuscles))].filter((m) => !primary.includes(m));

  const time: Stat = { value: formatDuration(workout.durationSeconds), label: t("of training") };
  const setStat: Stat = { value: String(sets), label: sets === 1 ? t("set") : t("sets") };
  const numbers: Stat[] = [time];
  if (volumeKg > 0) numbers.push({ value: volume, label: t("{unit} in total", { unit: profile.weightUnit }) });
  numbers.push(setStat, better > 0 ? { value: `${better}/${compared.length}`, label: tn(compared.length, "exercise went up", "exercises went up"), tone: "up" } : { value: String(count), label: count === 1 ? t("exercise") : t("exercises") });
  if (records > 0) numbers.push({ value: String(records), label: records === 1 ? t("record") : t("records"), tone: "record" });

  const cards: Array<ShareCard | undefined> = [
    pileCard(lines, sets, profile),
    primary.length > 0
      ? {
          kind: "exercises",
          title: tn(count, "{n} exercise", "{n} exercises"),
          rows: workout.exercises.slice(0, shown).map((e, i) => ({ sets: `${e.sets.length}×`, name: names[i]! })),
          more: count > shown ? tn(count - shown, "{n} more exercise", "{n} more exercises") : undefined,
          primary,
          secondary,
        }
      : undefined,
    { kind: "numbers", stats: numbers },
    heaviest && { kind: "record", exercise: plateNames([heaviest.exercise])[0]!, weight: formatWeightUnit(heaviest.weightKg, profile.weightUnit) },
    progressCard(all, workout, profile),
    totalCard(volumeKg, profile),
    evolution && evolution.gain > 0 && evolution.points.length > 1
      ? {
          kind: "growth",
          value: `+${fmtNum(evolution.gain * 100, evolution.gain < 0.1 ? 1 : 0)}%`,
          text: tn(evolution.weeks, "stronger in {n} week", "stronger in {n} weeks"),
          points: evolution.points,
          from: fmtDate(evolution.points[0]!.at, { day: "numeric", month: "short" }),
          to: date,
        }
      : undefined,
    { kind: "simple", stats: [time, ...(volumeKg > 0 ? [{ value: formatWeightUnit(Math.round(volumeKg), profile.weightUnit), label: t("lifted in total") }] : []), setStat] },
  ];

  const plates = platesOf(lines, profile, { shared: true, all: true });
  return {
    title,
    date,
    cards: cards.filter((c) => c !== undefined),
    text: [`${title} · ${date}`, ...workout.exercises.map((e, i) => `${e.sets.length}× ${names[i]}${plateNote(plates, names[i]!)}`)].join("\n"),
    facts: { volumeKg, records: lines.filter((l) => l.record === "best_weight").map((l) => l.exercise.exercise.exerciseId) },
  };
}

const plateNote = (plates: Plate[], name: string): string => {
  const plate = plates.find((p) => p.name === name);
  return plate && plate.tone !== "plain" ? ` (${plate.value})` : "";
};
