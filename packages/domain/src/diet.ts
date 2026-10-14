import { err } from "./errors";
import type { Clock, IdGenerator } from "./ports";
import type { EpochMs } from "./types";

// Diet tracking (BACKLOG "Dieta"). Ascend follows a protocol written by a nutritionist and measures adherence;
// it never prescribes or changes the numbers (diet prescription is restricted to nutritionists in Brazil).
// Pure rules: no I/O. Dates are local calendar days written "YYYY-MM-DD".

export type DietPhase = "cut" | "maintenance" | "bulk";

export interface MacroTargets {
  kcal?: number;
  carbsG?: number;
  proteinG?: number;
  fatG?: number;
  fiberG?: number;
}

/** One complete way to eat a meal ("Opção A: 2 ovos, 1 banana"). */
export interface DietOption {
  label: string;
  /** "Tigela", "Lanche rápido": the name the protocol gives the option. */
  title?: string;
  items: string[];
}

/** "CARBO (ESCOLHA 1): 160 g de arroz OU 200 g de batata-doce". */
export interface DietChoiceGroup {
  label: string;
  choices: string[];
}

export interface DietMeal {
  id: string;
  name: string;
  /** "07:00" when the protocol gives a time. */
  time?: string;
  options: DietOption[];
  groups: DietChoiceGroup[];
  /** Items eaten regardless of the option ("salada à vontade"). */
  fixed: string[];
}

export interface DietSupplement {
  id: string;
  name: string;
  /** Dose as written ("4.000 UI", "2 cápsulas"); used when there is no per-kg rule. */
  dose: string;
  timing?: string;
  /** "1 g a cada 10 kg": amount per `perKg` kilograms of bodyweight. */
  perKg?: { amount: number; perKg: number; unit: string };
}

export interface FoodEquivalence {
  food: string;
  amount: number;
  /** "g", "ml", or a count word from the protocol ("fatias", "média", "un"). */
  unit: string;
  /** "max. 200g por causa dos gases". */
  note?: string;
}

/** Foods that replace each other in the stated amounts (one portion each). */
export interface EquivalenceGroup {
  label: string;
  items: FoodEquivalence[];
}

export interface CookingLoss {
  method: string;
  /** Weight lost when cooking, in percent of the raw weight. */
  lossPct: number;
}

export interface FreeMealRule {
  perWeek: number;
  /** How many of the day's last meals it replaces. */
  replacesLastMeals: number;
  /** The token is lost when a meal is eaten off plan during the week. */
  lostIfOffPlan: boolean;
}

export interface DietProtocol {
  id: string;
  name: string;
  phase?: DietPhase;
  targets: MacroTargets;
  waterMl?: number;
  meals: DietMeal[];
  supplements: DietSupplement[];
  freeMeal?: FreeMealRule;
  equivalences: EquivalenceGroup[];
  cookingLoss: CookingLoss[];
  /** First day the protocol applies. */
  startsOn: string;
  createdAt: EpochMs;
  source: "pdf" | "manual";
  /** Replaced by a newer protocol; kept so old days still resolve. */
  archived?: boolean;
}

export type MealStatus = "done" | "skipped" | "off";

export interface MealLog {
  status: MealStatus;
  /** Index of the option eaten, for meals with options. */
  option?: number;
  /** Choice index per group, for meals with "choose 1" groups. */
  picks?: number[];
  at: EpochMs;
}

/** What happened on one day. Created on first interaction; a day without a record is simply "not logged". */
export interface DietDay {
  date: string;
  protocolId: string;
  meals: Record<string, MealLog>;
  waterMl: number;
  supplements: Record<string, boolean>;
  freeMeal: boolean;
  updatedAt: EpochMs;
}

export const DIET_LIMITS = { meals: 12, optionsPerMeal: 8, itemsPerOption: 20, supplements: 30, waterMl: 10_000 } as const;

export type NewDietProtocolInput = Omit<DietProtocol, "id" | "createdAt" | "meals" | "supplements" | "equivalences" | "cookingLoss"> & {
  meals: Array<Omit<DietMeal, "id">>;
  supplements: Array<Omit<DietSupplement, "id">>;
  equivalences?: EquivalenceGroup[];
  cookingLoss?: CookingLoss[];
};

export function createDietProtocol(input: NewDietProtocolInput, deps: { clock: Clock; ids: IdGenerator }): DietProtocol {
  const p: DietProtocol = {
    ...input,
    name: input.name.trim(),
    id: deps.ids.next(),
    createdAt: deps.clock.now(),
    meals: input.meals.map((m) => ({ ...m, name: m.name.trim(), id: deps.ids.next() })),
    supplements: input.supplements.map((s) => ({ ...s, name: s.name.trim(), id: deps.ids.next() })),
    equivalences: input.equivalences ?? [],
    cookingLoss: input.cookingLoss ?? [],
  };
  validateDietProtocol(p);
  return p;
}

/** A meal or supplement being edited: `id` is set when it came from the saved protocol. */
export type DietMealDraft = Omit<DietMeal, "id"> & { id?: string };
export type DietSupplementDraft = Omit<DietSupplement, "id"> & { id?: string };

/** The editable part of a saved protocol (identity, start day and origin are not editable). */
export type DietProtocolDraft = Omit<NewDietProtocolInput, "startsOn" | "source" | "meals" | "supplements"> & {
  meals: DietMealDraft[];
  supplements: DietSupplementDraft[];
};

/**
 * Applies the user's edits to a saved protocol in place: same id, creation time, start day, origin and archive
 * flag. Meals and supplements that came from the protocol keep their ids, so days already logged keep pointing
 * at them; new ones (or ids that are unknown or repeated) get fresh ids. Logged days are not touched here.
 */
export function reviseDietProtocol(stored: DietProtocol, draft: DietProtocolDraft, deps: { ids: IdGenerator }): DietProtocol {
  const keep = (known: Set<string>, used: Set<string>, id: string | undefined): string => {
    const next = id !== undefined && known.has(id) && !used.has(id) ? id : deps.ids.next();
    used.add(next);
    return next;
  };
  const mealIds = new Set(stored.meals.map((m) => m.id));
  const supplementIds = new Set(stored.supplements.map((s) => s.id));
  const usedMeals = new Set<string>();
  const usedSupplements = new Set<string>();
  const p: DietProtocol = {
    id: stored.id,
    createdAt: stored.createdAt,
    startsOn: stored.startsOn,
    source: stored.source,
    ...(stored.archived ? { archived: true } : {}),
    name: draft.name.trim(),
    ...(draft.phase ? { phase: draft.phase } : {}),
    targets: { ...draft.targets },
    ...(draft.waterMl !== undefined ? { waterMl: draft.waterMl } : {}),
    meals: draft.meals.map((m) => ({ ...m, name: m.name.trim(), id: keep(mealIds, usedMeals, m.id) })),
    supplements: draft.supplements.map((s) => ({ ...s, name: s.name.trim(), id: keep(supplementIds, usedSupplements, s.id) })),
    ...(draft.freeMeal ? { freeMeal: draft.freeMeal } : {}),
    equivalences: draft.equivalences ?? [],
    cookingLoss: draft.cookingLoss ?? [],
  };
  validateDietProtocol(p);
  return p;
}

/**
 * The option and choices of a meal log, valid for the meal as it is now. Logs keep indices; after the meal is
 * edited an index may be out of range (an option or choice removed), so it falls back to the first one.
 */
export function mealChoice(m: DietMeal, log: Pick<MealLog, "option" | "picks"> | undefined): Pick<MealLog, "option" | "picks"> {
  const inRange = (i: number | undefined, n: number) => (i !== undefined && Number.isInteger(i) && i >= 0 && i < n ? i : 0);
  if (m.options.length > 0) return { option: inRange(log?.option, m.options.length) };
  if (m.groups.length > 0) return { picks: m.groups.map((g, i) => inRange(log?.picks?.[i], g.choices.length)) };
  return {};
}

export function validateDietProtocol(p: DietProtocol): void {
  if (!p.name) throw err.invalid("The diet needs a name");
  if (!isDate(p.startsOn)) throw err.invalid("Invalid start date");
  if (p.meals.length === 0) throw err.invalid("The diet needs at least one meal");
  if (p.meals.length > DIET_LIMITS.meals) throw err.limit("Meals", DIET_LIMITS.meals);
  if (p.supplements.length > DIET_LIMITS.supplements) throw err.limit("Supplements", DIET_LIMITS.supplements);
  for (const m of p.meals) {
    if (!m.name) throw err.invalid("Every meal needs a name");
    if (m.options.length > DIET_LIMITS.optionsPerMeal) throw err.limit("Options", DIET_LIMITS.optionsPerMeal);
    if (m.options.some((o) => o.items.length > DIET_LIMITS.itemsPerOption)) throw err.limit("Items", DIET_LIMITS.itemsPerOption);
    if (m.groups.some((g) => g.choices.length === 0)) throw err.invalid("A choice group needs at least one choice");
  }
  for (const [k, v] of Object.entries(p.targets)) if (v !== undefined && !(v >= 0)) throw err.invalid(`Invalid target: ${k}`);
  if (p.waterMl !== undefined && !(p.waterMl > 0 && p.waterMl <= DIET_LIMITS.waterMl)) throw err.invalid("Invalid water target");
  for (const c of p.cookingLoss) if (!(c.lossPct >= 0 && c.lossPct < 100)) throw err.invalid("Cooking loss must be between 0 and 100%");
  if (p.freeMeal && !(p.freeMeal.perWeek >= 0 && p.freeMeal.replacesLastMeals >= 1)) throw err.invalid("Invalid free meal rule");
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

/** Local calendar day of a moment, given the device's offset from UTC in minutes. */
export function dietDate(at: EpochMs, tzOffsetMinutes: number): string {
  return new Date(at + tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** First day of the week containing `date`. */
export function weekStartOf(date: string, weekStartsOn: number): string {
  return addDays(date, -((weekday(date) - weekStartsOn + 7) % 7));
}

// ---------------------------------------------------------------------------
// Adherence
// ---------------------------------------------------------------------------

export function emptyDietDay(date: string, protocolId: string, now: EpochMs): DietDay {
  return { date, protocolId, meals: {}, waterMl: 0, supplements: {}, freeMeal: false, updatedAt: now };
}

/** Meals the free meal replaces: the last N of the day. */
export function freeMealMealIds(p: DietProtocol): string[] {
  const n = p.freeMeal?.replacesLastMeals ?? 0;
  return n > 0 ? p.meals.slice(-n).map((m) => m.id) : [];
}

export type MealOutcome = MealStatus | "free" | "pending";

export function mealOutcome(p: DietProtocol, day: DietDay | undefined, mealId: string): MealOutcome {
  if (day?.freeMeal && freeMealMealIds(p).includes(mealId)) return "free";
  return day?.meals[mealId]?.status ?? "pending";
}

export interface DayAdherence {
  /** Meals eaten as planned, the free meal included. */
  onPlan: number;
  skipped: number;
  off: number;
  pending: number;
  total: number;
  /** onPlan / total, 0..1. */
  ratio: number;
}

export function dayAdherence(p: DietProtocol, day: DietDay | undefined): DayAdherence {
  const a = { onPlan: 0, skipped: 0, off: 0, pending: 0, total: p.meals.length, ratio: 0 };
  for (const m of p.meals) {
    const o = mealOutcome(p, day, m.id);
    if (o === "done" || o === "free") a.onPlan += 1;
    else if (o === "skipped") a.skipped += 1;
    else if (o === "off") a.off += 1;
    else a.pending += 1;
  }
  a.ratio = a.total ? a.onPlan / a.total : 0;
  return a;
}

/** The first meal of the day not logged yet (the free meal counts as logged). */
export function nextDietMeal(p: DietProtocol, day: DietDay | undefined): DietMeal | undefined {
  return p.meals.find((m) => mealOutcome(p, day, m.id) === "pending");
}

export interface FreeMealStatus {
  perWeek: number;
  usedThisWeek: number;
  usedToday: boolean;
  /** A meal eaten off plan this week, which voids the token when the rule says so. */
  lost: boolean;
  /** The user may mark today as the free meal. */
  available: boolean;
}

/** Free-meal token for the week of `date`. `days` may hold any days; only that week's count. */
export function freeMealStatus(p: DietProtocol, days: DietDay[], date: string, weekStartsOn: number): FreeMealStatus | undefined {
  const rule = p.freeMeal;
  if (!rule) return undefined;
  const from = weekStartOf(date, weekStartsOn);
  const to = addDays(from, 6);
  const week = days.filter((d) => d.date >= from && d.date <= to && d.protocolId === p.id);
  const usedThisWeek = week.filter((d) => d.freeMeal).length;
  const usedToday = week.some((d) => d.date === date && d.freeMeal);
  const lost = rule.lostIfOffPlan && week.some((d) => Object.values(d.meals).some((m) => m.status === "off"));
  return { perWeek: rule.perWeek, usedThisWeek, usedToday, lost, available: !usedToday && !lost && usedThisWeek < rule.perWeek };
}

// ---------------------------------------------------------------------------
// Numbers derived from the protocol (never new prescriptions)
// ---------------------------------------------------------------------------

/** Dose of a supplement for the current bodyweight, rounded to half a unit. Undefined when it needs a weight we do not have. */
export function supplementDose(s: DietSupplement, bodyweightKg: number | undefined): { amount: number; unit: string } | undefined {
  if (!s.perKg) return undefined;
  if (!(bodyweightKg && bodyweightKg > 0)) return undefined;
  return { amount: Math.round(((bodyweightKg / s.perKg.perKg) * s.perKg.amount) * 2) / 2, unit: s.perKg.unit };
}

/** Energy implied by the macro targets (4/4/9 kcal per gram). */
export function macroKcal(t: MacroTargets): number | undefined {
  if (t.carbsG === undefined || t.proteinG === undefined || t.fatG === undefined) return undefined;
  return Math.round(t.carbsG * 4 + t.proteinG * 4 + t.fatG * 9);
}

/** When the macros do not add up to the stated kcal (more than 1.5% apart), both numbers; otherwise undefined. */
export function macroMismatch(t: MacroTargets): { stated: number; fromMacros: number } | undefined {
  const fromMacros = macroKcal(t);
  if (fromMacros === undefined || !t.kcal) return undefined;
  return Math.abs(fromMacros - t.kcal) / t.kcal > 0.015 ? { stated: t.kcal, fromMacros } : undefined;
}

export function cookedWeight(rawG: number, lossPct: number): number {
  return Math.round(rawG * (1 - lossPct / 100));
}

export function rawWeightFor(cookedG: number, lossPct: number): number {
  return Math.round(cookedG / (1 - lossPct / 100));
}

/** Amount of `to` equivalent to `amount` of `from`, from the protocol's equivalence group. */
export function swapAmount(group: EquivalenceGroup, from: number, amount: number, to: number): number | undefined {
  const a = group.items[from];
  const b = group.items[to];
  if (!a || !b || !(a.amount > 0) || !(amount >= 0)) return undefined;
  return (amount / a.amount) * b.amount;
}
