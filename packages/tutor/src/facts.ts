import { estimateOneRepMax, nextRepGoal, simplifiedGroup, type Muscle, type SimplifiedGroup } from "@ascend/domain";
import type { EngineProgressionRow, ExerciseSummary, RoutineSummary, SessionSummary, TrainingContext } from "./contracts";
import { sessionScore } from "./signals";

// The numbers of a coach answer (coach.md AI6). The model never types a load or a rep count: it cites a fact by id and
// the server writes the fact's text. Every fact is computed here from the recorded data and the progression method, in
// the person's language, already in the order that matters (biggest evolution first, most urgent gap first).

export type FactKind = "frequency" | "last_workout" | "bodyweight" | "muscle" | "next" | "trend" | "last_session" | "workout" | "record";

export interface Fact {
  id: string;
  kind: FactKind;
  /** What the fact is about, as an item's title: an exercise, a muscle group or a workout. */
  title: string;
  value: string;
  /** Other pieces the model may cite, as [[id.name]]. */
  forms: Record<string, string>;
  /** Why, in the person's terms; null when the data does not say. */
  why: string | null;
  /** The dates a comparison goes between, as the person reads them. */
  period?: string;
  /** Whether the plan raises the load ("next" facts). */
  raises?: boolean;
  exerciseId?: string;
  muscleGroup?: SimplifiedGroup;
  /** Position among the trends, biggest evolution first (trend facts only). */
  rank?: number;
  /** Only for the model: which way it went, or what the next workout asks for. */
  note?: string;
  /** Ids in the training context this fact comes from. Internal: never shown. */
  evidenceIds: string[];
}

export interface CoachFacts {
  facts: Fact[];
  byId: Map<string, Fact>;
  /** Fact ids that matter most for volume, frequency and balance, most important first. */
  priority: string[];
}

/** Kinds that can be a line of the answer's list. */
export const ITEM_KINDS: ReadonlySet<FactKind> = new Set(["muscle", "next", "trend", "last_session", "workout", "record"]);

/** Below this share of the planned days, how often the person trains is the main finding. */
const FREQUENCY_GAP = 0.75;
/** Fewer calendar weeks than this say nothing about a weekly plan: the first and the current one are usually partial. */
const MIN_WEEKS_TO_JUDGE = 3;

const GROUPS: Array<{ id: SimplifiedGroup; pt: string; en: string }> = [
  { id: "legs", pt: "Pernas", en: "Legs" },
  { id: "back", pt: "Costas", en: "Back" },
  { id: "chest", pt: "Peito", en: "Chest" },
  { id: "shoulders", pt: "Ombros", en: "Shoulders" },
  { id: "arms", pt: "Braços", en: "Arms" },
  { id: "core", pt: "Core", en: "Core" },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function writer(pt: boolean) {
  const num = (n: number) => {
    const [whole, decimals] = String(Math.round(n * 100) / 100).split(".");
    const grouped = whole!.replace(/\B(?=(\d{3})+$)/g, pt ? "." : ",");
    return decimals ? `${grouped}${pt ? "," : "."}${decimals}` : grouped;
  };
  const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
  return {
    num,
    kg: (n: number) => `${num(n)} kg`,
    reps: (n: number) => plural(n, "rep", "reps"),
    sets: (n: number) => (pt ? plural(n, "série", "séries") : plural(n, "set", "sets")),
    workouts: (n: number) => (pt ? plural(n, "treino", "treinos") : plural(n, "workout", "workouts")),
    weeks: (n: number) => (pt ? plural(n, "semana", "semanas") : plural(n, "week", "weeks")),
    days: (n: number) => (pt ? plural(n, "dia", "dias") : plural(n, "day", "days")),
    exercises: (n: number) => (pt ? plural(n, "exercício", "exercícios") : plural(n, "exercise", "exercises")),
    date: (iso: string) => {
      const [, m, d] = iso.split("-");
      return pt ? `${d}/${m}` : `${MONTHS[Number(m) - 1]} ${Number(d)}`;
    },
  };
}
type Writer = ReturnType<typeof writer>;

/** "72,5 kg x 5", or "50 kg x 8, 8, 7" when the sets differ. */
function performance(w: Writer, weightKg: number | undefined, reps: number[]): string {
  const count = reps.length > 0 && reps.every((r) => r === reps[0]) ? String(reps[0]) : reps.join(", ");
  if (weightKg === undefined || weightKg <= 0) return reps.length > 1 && count.includes(",") ? count : w.reps(reps[0] ?? 0);
  return count ? `${w.kg(weightKg)} x ${count}` : w.kg(weightKg);
}

function topSetText(w: Writer, s: SessionSummary): string | undefined {
  const top = s.topSet;
  if (!top) return undefined;
  if (top.reps !== undefined) return performance(w, top.weightKg, [top.reps]);
  if (top.durationSeconds !== undefined) return `${w.num(top.durationSeconds)} s`;
  if (top.distanceMeters !== undefined) return `${w.num(top.distanceMeters)} m`;
  return undefined;
}

/** One comparable number per session, so exercises can be ordered by how much they evolved. Undefined: not rankable. */
function strength(s: SessionSummary): number | undefined {
  if (s.e1rmKg !== undefined && s.e1rmKg > 0) return s.e1rmKg;
  const reps = s.topSet?.reps;
  // Without a load, reps go through the same curve as loaded ones: 6 to 8 reps weighs the same with or without a bar.
  return reps === undefined || reps <= 0 ? undefined : estimateOneRepMax(s.topSet?.weightKg || 1, reps);
}

/** Relative evolution between two sessions. A heavier load is progress even when the reps drop with it (D49/D50). */
function evolution(from: SessionSummary, to: SessionSummary): number | undefined {
  const a = strength(from);
  const b = strength(to);
  if (a === undefined || b === undefined) return undefined;
  const change = b / a - 1;
  // Equal top sets: the other sets decide, just enough to order it above or below no change at all.
  const total = (s: SessionSummary) => s.repsPerSet.slice(0, Math.min(from.repsPerSet.length, to.repsPerSet.length)).reduce((x, y) => x + y, 0);
  if (change === 0) return Math.sign(total(to) - total(from)) * 0.002;
  const load = [from.topSet?.weightKg, to.topSet?.weightKg];
  return load[0] && load[1] && load[1] > load[0] ? Math.max(change, load[1] / load[0] - 1) : change;
}

/** Less load with more reps is not evolution: a lighter set is easier to repeat, and an estimate does not settle it (AI24). */
function lighterForReps(from: SessionSummary, to: SessionSummary): boolean {
  const [a, b] = [from.topSet, to.topSet];
  return from.e1rmKg !== undefined && to.e1rmKg !== undefined && !!a?.weightKg && !!b?.weightKg && b.weightKg < a.weightKg && (b.reps ?? 0) > (a.reps ?? 0);
}

function comparisonWhy(w: Writer, pt: boolean, from: SessionSummary, to: SessionSummary): string | null {
  const reps = [from.topSet?.reps, to.topSet?.reps];
  if (reps[0] === undefined || reps[1] === undefined) return null;
  const load = Math.sign((to.topSet?.weightKg ?? 0) - (from.topSet?.weightKg ?? 0));
  const diff = reps[1] - reps[0];
  const gained = pt ? `${w.reps(Math.abs(diff))} a ${diff > 0 ? "mais" : "menos"}` : `${w.reps(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"}`;
  const loaded = (from.topSet?.weightKg ?? 0) > 0 || (to.topSet?.weightKg ?? 0) > 0;
  if (load === 0) {
    if (diff === 0) return pt ? "sem mudança" : "no change";
    return loaded ? (pt ? `${gained} com a mesma carga` : `${gained} at the same load`) : gained;
  }
  const heavier = load > 0 ? (pt ? "mais carga" : "more load") : pt ? "menos carga" : "less load";
  if (lighterForReps(from, to)) return pt ? `carga menor e ${gained}` : `lighter load and ${gained}`;
  return diff === 0 ? (pt ? `${heavier}, mesmas reps` : `${heavier}, same reps`) : pt ? `${heavier} e ${gained}` : `${heavier} and ${gained}`;
}

/** The same top set twice: what changed, if anything, is in the other sets (8, 8, 7 → 8, 8, 8 is progress, D50). */
function otherSets(w: Writer, pt: boolean, from: SessionSummary, to: SessionSummary): { from: string; to: string; why: string; gained: number } | undefined {
  const uniform = (s: SessionSummary) => s.minWeightKg === s.topSet?.weightKg && s.repsPerSet.length > 0;
  const n = Math.min(from.repsPerSet.length, to.repsPerSet.length);
  if (!uniform(from) || !uniform(to) || from.minWeightKg !== to.minWeightKg) return undefined;
  const [a, b] = [from.repsPerSet.slice(0, n), to.repsPerSet.slice(0, n)];
  const gained = b.reduce((x, y) => x + y, 0) - a.reduce((x, y) => x + y, 0);
  if (gained === 0) return undefined;
  const why = pt ? `${w.reps(Math.abs(gained))} a ${gained > 0 ? "mais" : "menos"} no total das séries` : `${w.reps(Math.abs(gained))} ${gained > 0 ? "more" : "fewer"} across the sets`;
  return { from: performance(w, from.minWeightKg, a), to: performance(w, to.minWeightKg, b), why, gained };
}

type Row = RoutineSummary["exercises"][number];
const rangeOf = (set: Row["sets"][number]) => (set.target as { repRange?: { min: number; max: number } }).repRange;

/** The load and reps of the next workout, by the same goals the workout screen shows (D50). */
function nextWorkout(w: Writer, pt: boolean, d: EngineProgressionRow, row: Row, ex: ExerciseSummary, ctx: TrainingContext): Pick<Fact, "value" | "forms" | "why"> {
  const planned = row.sets.filter((s) => s.type === "normal");
  const last = ex.recent[ex.recent.length - 1];
  const uniform = last !== undefined && last.minWeightKg !== undefined && last.minWeightKg === last.topSet?.weightKg;
  const done = last && uniform ? last.repsPerSet.slice(0, planned.length) : [];
  const load = d.toKg ?? (uniform ? last?.minWeightKg : undefined);
  const before = done.length ? performance(w, last!.minWeightKg, done) : last ? topSetText(w, last) : undefined;

  let goals: number[] = [];
  if (d.rule === "double_progression" || d.rule === "hold") {
    const all = planned.map((set, i) => {
      const range = rangeOf(set);
      const reps = done[i];
      return range && reps !== undefined ? nextRepGoal({ range, previous: { reps, weightKg: last!.minWeightKg }, weightKg: load, loaded: true }) : undefined;
    });
    if (all.every((g): g is number => g !== undefined)) goals = all;
  }
  const after = load === undefined ? (goals.length ? performance(w, undefined, goals) : undefined) : performance(w, load, goals);
  const value = before && after ? `${before} → ${after}` : (after ?? before ?? "");
  return { value, forms: { ...(load !== undefined ? { load: w.kg(load) } : {}), ...(before ? { from: before } : {}), ...(after ? { to: after } : {}) }, why: nextWhy(w, pt, d, planned, done, ex, ctx) };
}

function nextWhy(w: Writer, pt: boolean, d: EngineProgressionRow, planned: Row["sets"], done: number[], ex: ExerciseSummary, ctx: TrainingContext): string | null {
  const tops = planned.map((s) => rangeOf(s)?.max);
  const top = tops.every((t): t is number => t !== undefined) && tops.length ? Math.max(...tops) : undefined;
  switch (d.rule) {
    case "double_progression":
      if (top === undefined) return null;
      if (done.length > 1 && done.every((r) => r === done[0])) return pt ? `você fez ${w.reps(done[0]!)} nas ${done.length} séries do último treino` : `you did ${w.reps(done[0]!)} on all ${done.length} sets last time`;
      return pt ? `você chegou a ${w.reps(top)} em todas as séries do último treino` : `you reached ${w.reps(top)} on every set last time`;
    case "hold": {
      if (top === undefined || done.length < planned.length) return null;
      const short = done.flatMap((r, i) => (r < top ? [{ set: i, missing: top - r }] : []));
      if (short.length === 0) return null;
      if (short.length > 1) return pt ? `falta chegar a ${w.reps(top)} em todas as séries` : `you still have to reach ${w.reps(top)} on every set`;
      const { set, missing } = short[0]!;
      const where = set === done.length - 1 ? (pt ? "na última série" : "on the last set") : pt ? `na ${set + 1}ª série` : `on set ${set + 1}`;
      return pt ? `${missing === 1 ? "faltou" : "faltaram"} ${w.reps(missing)} ${where}` : `you were ${w.reps(missing)} short ${where}`;
    }
    case "plateau_deload":
      if (ex.signal.kind === "regressing") return pt ? "os 2 últimos treinos ficaram abaixo do seu melhor recente" : "the last 2 workouts were below your recent best";
      return pt ? "foram 3 treinos seguidos com a mesma carga, sem evoluir" : "3 workouts in a row at the same load without progress";
    case "ease_back": {
      const days = ctx.adherence.daysSinceLastWorkout;
      return days === undefined ? null : pt ? `faz ${w.days(days)} desde o seu último treino` : `it has been ${w.days(days)} since your last workout`;
    }
  }
}

const NEXT_NOTE: Record<EngineProgressionRow["rule"], string> = {
  double_progression: "raise the load",
  hold: "keep the load, aim for more reps",
  plateau_deload: "lower the load and build back up",
  ease_back: "come back gradually after the break, no load increase",
};

/** Every fact the coach may cite. Pure function of the context (with `deterministicProgression` already recomputed). */
export function buildFacts(ctx: TrainingContext): CoachFacts {
  const pt = ctx.profile.language !== "en";
  const w = writer(pt);
  const facts: Fact[] = [];
  const counts: Record<string, number> = {};
  const add = (prefix: string, fact: Omit<Fact, "id" | "forms" | "why"> & Partial<Pick<Fact, "forms" | "why">>): Fact => {
    counts[prefix] = (counts[prefix] ?? 0) + 1;
    const full: Fact = { forms: {}, why: null, ...fact, id: `${prefix}${counts[prefix]}` };
    facts.push(full);
    return full;
  };

  const priority: string[] = [];
  const perWeek = ctx.adherence.workoutsPerWeek;
  const total = perWeek.reduce((a, b) => a + b, 0);
  const plan = ctx.profile.trainingDaysPerWeek;
  if (perWeek.length) {
    const early = perWeek.length < MIN_WEEKS_TO_JUDGE;
    const short = !early && plan !== undefined && total / perWeek.length < plan * FREQUENCY_GAP;
    const done = `${w.workouts(total)} ${pt ? "em" : "in"} ${w.weeks(perWeek.length)}`;
    const f = add("F", {
      kind: "frequency",
      title: pt ? "Frequência" : "Frequency",
      value: plan === undefined ? done : pt ? `${done}, contra ${w.num(plan)} por semana planejados` : `${done}, against ${w.num(plan)} a week planned`,
      ...(plan === undefined ? {} : { note: early ? "too early to compare with the plan" : short ? "well below the plan" : "in line with the plan" }),
      evidenceIds: [],
    });
    if (short) priority.push(f.id);
  }
  const days = ctx.adherence.daysSinceLastWorkout;
  if (days !== undefined) add("D", { kind: "last_workout", title: pt ? "Último treino" : "Last workout", value: days === 0 ? (pt ? "hoje" : "today") : pt ? `há ${w.days(days)}` : `${w.days(days)} ago`, evidenceIds: [] });
  if (ctx.profile.bodyweightKg !== undefined) add("B", { kind: "bodyweight", title: pt ? "Peso corporal" : "Bodyweight", value: w.kg(ctx.profile.bodyweightKg), evidenceIds: [] });

  const setsOf = (g: SimplifiedGroup) => ctx.setsPerMuscleGroup[g] ?? 0;
  const muscles = GROUPS.map((g) => ({
    sets: setsOf(g.id),
    fact: add("M", { kind: "muscle", title: pt ? g.pt : g.en, value: `${w.sets(setsOf(g.id))} ${pt ? "em 28 dias" : "in 28 days"}`, muscleGroup: g.id, evidenceIds: [] }),
  }));
  const average = muscles.reduce((a, m) => a + m.sets, 0) / muscles.length;
  priority.push(...muscles.filter((m) => m.sets < average / 2 || m.sets === 0).sort((a, b) => a.sets - b.sets).map((m) => m.fact.id));

  const byExercise = new Map(ctx.exercises.map((e) => [e.exerciseId, e]));
  const rowCount = new Map<string, number>();
  for (const d of ctx.deterministicProgression.recommendations) rowCount.set(d.exerciseId, (rowCount.get(d.exerciseId) ?? 0) + 1);
  for (const d of ctx.deterministicProgression.recommendations) {
    const routine = ctx.routines.find((r) => r.id === d.routineId);
    const row = routine?.exercises.find((e) => e.rowId === d.rowId);
    const ex = byExercise.get(d.exerciseId);
    if (!routine || !row || !ex) continue;
    const next = nextWorkout(w, pt, d, row, ex, ctx);
    if (!next.value) continue;
    add("N", { kind: "next", title: rowCount.get(d.exerciseId)! > 1 ? `${row.name} (${routine.name})` : row.name, ...next, raises: d.rule === "double_progression", note: NEXT_NOTE[d.rule], exerciseId: d.exerciseId, evidenceIds: [d.routineId, d.rowId, d.exerciseId] });
  }

  const compare = (ex: ExerciseSummary, from: SessionSummary, to: SessionSummary) => {
    let a = topSetText(w, from);
    let b = topSetText(w, to);
    let why = comparisonWhy(w, pt, from, to);
    const rest = a === b ? otherSets(w, pt, from, to) : undefined;
    if (rest) ({ from: a, to: b, why } = rest);
    const period = pt ? `De ${w.date(from.date)} a ${w.date(to.date)}` : `${w.date(from.date)} to ${w.date(to.date)}`;
    return a && b ? { period, value: `${a} → ${b}`, forms: { from: a, to: b }, why, title: ex.name, exerciseId: ex.exerciseId, evidenceIds: [ex.exerciseId, from.workoutId, to.workoutId] } : undefined;
  };
  const trends = ctx.exercises.flatMap((ex) => {
    const scored = ex.recent.filter((s) => sessionScore(s) !== undefined);
    const from = scored[0];
    const to = scored[scored.length - 1];
    if (!from || !to || from === to) return [];
    const c = compare(ex, from, to);
    const lighter = lighterForReps(from, to);
    return c ? [{ c, change: lighter ? 0 : evolution(from, to), lighter, muscle: GROUPS.find((g) => g.id === simplifiedGroup(ex.primaryMuscle as Muscle)) }] : [];
  });
  trends.sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity));
  trends.forEach(({ c, change, lighter, muscle }, i) => {
    const direction = lighter ? "lighter load, more reps: NOT evolution, and not a loss either; never count it as progress" : change === undefined ? "not comparable with the others" : change > 0.001 ? "got stronger" : change < -0.001 ? "went down" : "unchanged";
    add("T", { kind: "trend", ...c, rank: i + 1, note: `${direction}${muscle ? `; ${pt ? muscle.pt.toLowerCase() : muscle.en.toLowerCase()}` : ""}` });
  });

  const lastWorkout = ctx.recentWorkouts[ctx.recentWorkouts.length - 1];
  for (const ex of lastWorkout ? ctx.exercises : []) {
    const to = ex.recent[ex.recent.length - 1];
    const from = ex.recent[ex.recent.length - 2];
    if (!to || to.workoutId !== lastWorkout!.id) continue;
    const c = from && compare(ex, from, to);
    const alone = topSetText(w, to);
    if (c) add("L", { kind: "last_session", ...c, note: "previous time → last workout" });
    else if (alone) add("L", { kind: "last_session", title: ex.name, value: alone, exerciseId: ex.exerciseId, note: "first time in the period", evidenceIds: [ex.exerciseId, to.workoutId] });
  }

  for (const x of [...ctx.recentWorkouts].reverse()) {
    add("W", { kind: "workout", title: `${x.title} (${w.date(x.date)})`, value: `${w.exercises(x.exerciseCount)}, ${w.kg(x.volumeKg)} ${pt ? "de volume" : "of volume"}`, evidenceIds: [x.id] });
  }
  for (const ex of ctx.exercises) {
    const weight = ex.records.best_weight;
    const reps = ex.records.best_reps;
    const best = weight ? { value: w.kg(weight.value), date: weight.date } : reps ? { value: w.reps(reps.value), date: reps.date } : undefined;
    if (best) add("R", { kind: "record", title: ex.name, value: `${best.value} ${pt ? "em" : "on"} ${w.date(best.date)}`, forms: { record: best.value }, exerciseId: ex.exerciseId, evidenceIds: [ex.exerciseId] });
  }
  return { facts, byId: new Map(facts.map((f) => [f.id, f])), priority };
}

/** The facts as the model reads them. */
export function factsForModel({ facts, priority }: CoachFacts): unknown {
  return {
    priority,
    facts: facts.map((f) => ({ id: f.id, kind: f.kind, title: f.title, value: f.value, ...(Object.keys(f.forms).length ? { forms: f.forms } : {}), ...(f.why ? { why: f.why } : {}), ...(f.period ? { period: f.period } : {}), ...(f.note ? { note: f.note } : {}) })),
  };
}

/** The only facts a text may say in numbers: none of them is a load. Loads are shown by the list, next to their exercise (coach.md AI6). */
const TEXT_KINDS: ReadonlySet<FactKind> = new Set(["frequency", "last_workout", "bodyweight", "muscle"]);

const REFERENCE = /\[\[\s*([A-Z]\d+)(?:\.([a-z]+))?\s*\]\]/g;
export const withoutReferences = (text: string): string => text.replace(REFERENCE, " ");

/** Writes the facts a text cites. `unknown` lists references that name no fact, or a piece the fact does not have. */
export function fillReferences(text: string, facts: CoachFacts): { text: string; cited: Fact[]; unknown: string[]; loads: string[] } {
  const cited: Fact[] = [];
  const unknown: string[] = [];
  const loads: string[] = [];
  const filled = text.replace(REFERENCE, (whole, id: string, form?: string) => {
    const fact = facts.byId.get(id);
    const value = fact && (form === undefined || form === "value" ? fact.value : form === "why" ? fact.why : form === "title" ? fact.title : fact.forms[form]);
    if (!fact || !value) {
      unknown.push(whole);
      return whole;
    }
    if (form !== "title" && !TEXT_KINDS.has(fact.kind)) loads.push(whole);
    cited.push(fact);
    return value;
  });
  if (/\[\[|\]\]/.test(filled) && !unknown.length) unknown.push(filled.match(/\[\[[^\]]*\]{0,2}|\]\]/)![0]);
  return { text: filled, cited, unknown, loads };
}
