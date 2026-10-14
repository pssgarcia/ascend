import {
  addDays,
  createDietProtocol,
  DIET_LIMITS,
  emptyDietDay,
  err,
  freeMealStatus,
  reviseDietProtocol,
  validateDietProtocol,
  weekStartOf,
  type DietDay,
  type DietProtocolDraft,
  type DietProtocol,
  type FreeMealStatus,
  type MealLog,
  type NewDietProtocolInput,
} from "@ascend/domain";
import type { AppDeps } from "./deps";

export interface DietWeek {
  protocol: DietProtocol;
  /** The asked day; undefined until something is logged on it. */
  day: DietDay | undefined;
  /** The seven days of that week, oldest first (missing days are not logged). */
  days: DietDay[];
  weekStart: string;
  free: FreeMealStatus | undefined;
}

/**
 * The diet tab: the protocol imported from a nutritionist's plan and the daily adherence log. The app records
 * what the user did; it never changes the protocol's numbers on its own (the user edits them, copying what the
 * nutritionist wrote, or imports a new protocol).
 */
export class DietService {
  constructor(private deps: AppDeps) {}

  /** The protocol in use: the newest one that is not archived. */
  async active(): Promise<DietProtocol | undefined> {
    const all = await this.deps.storage.diet.protocols.list();
    const live = all.filter((p) => !p.archived);
    return live[live.length - 1];
  }

  /** Saves a new protocol and archives the previous one, so past days keep resolving against it. */
  async start(input: NewDietProtocolInput): Promise<DietProtocol> {
    const protocol = createDietProtocol(input, this.deps);
    const previous = await this.active();
    await this.deps.storage.diet.protocols.save(protocol);
    if (previous) await this.deps.storage.diet.protocols.save({ ...previous, archived: true });
    return protocol;
  }

  /** Edits made by the user to the protocol in use (names, typos, a missing item). */
  async update(protocol: DietProtocol): Promise<DietProtocol> {
    const current = await this.deps.storage.diet.protocols.get(protocol.id);
    if (!current) throw err.notFound("Diet");
    validateDietProtocol(protocol);
    await this.deps.storage.diet.protocols.save(protocol);
    return protocol;
  }

  /**
   * Edits a saved protocol in place (D57): same id, start day and origin; meals and supplements keep their ids
   * so logged days keep resolving. Logged days are not rewritten.
   */
  async revise(id: string, draft: DietProtocolDraft): Promise<DietProtocol> {
    const current = await this.deps.storage.diet.protocols.get(id);
    if (!current) throw err.notFound("Diet");
    const protocol = reviseDietProtocol(current, draft, this.deps);
    await this.deps.storage.diet.protocols.save(protocol);
    return protocol;
  }

  /**
   * Deletes a protocol and every day logged under it. Returns the sync keys removed, so the cloud copy can be
   * removed too (a document only missing locally is never treated as deleted by the sync).
   */
  async remove(id: string): Promise<{ keys: string[] }> {
    if (!(await this.deps.storage.diet.protocols.get(id))) throw err.notFound("Diet");
    const days = (await this.deps.storage.diet.days.list()).filter((d) => d.protocolId === id);
    for (const d of days) await this.deps.storage.diet.days.remove(d.date);
    await this.deps.storage.diet.protocols.remove(id);
    return { keys: [`diet_protocol:${id}`, ...days.map((d) => `diet_day:${d.date}`)] };
  }

  async protocol(id: string): Promise<DietProtocol | undefined> {
    return this.deps.storage.diet.protocols.get(id);
  }

  async week(date: string, weekStartsOn: number): Promise<DietWeek | undefined> {
    const protocol = await this.active();
    if (!protocol) return undefined;
    const weekStart = weekStartOf(date, weekStartsOn);
    const days = await this.deps.storage.diet.days.list({ from: weekStart, to: addDays(weekStart, 6) });
    const day = days.find((d) => d.date === date);
    return { protocol, day: day && day.protocolId === protocol.id ? day : undefined, days, weekStart, free: freeMealStatus(protocol, days, date, weekStartsOn) };
  }

  /** Logs a meal as eaten (with the option or choices), skipped, or off plan; `null` clears it. */
  async logMeal(date: string, mealId: string, log: Omit<MealLog, "at"> | null): Promise<DietDay> {
    return this.mutate(date, (day, protocol) => {
      if (!protocol.meals.some((m) => m.id === mealId)) throw err.notFound("Meal");
      if (log) day.meals[mealId] = { ...log, at: this.deps.clock.now() };
      else delete day.meals[mealId];
    });
  }

  async addWater(date: string, deltaMl: number): Promise<DietDay> {
    return this.mutate(date, (day) => {
      day.waterMl = Math.min(DIET_LIMITS.waterMl, Math.max(0, day.waterMl + deltaMl));
    });
  }

  async setSupplement(date: string, supplementId: string, taken: boolean): Promise<DietDay> {
    return this.mutate(date, (day, protocol) => {
      if (!protocol.supplements.some((s) => s.id === supplementId)) throw err.notFound("Supplement");
      if (taken) day.supplements[supplementId] = true;
      else delete day.supplements[supplementId];
    });
  }

  /** Uses (or gives back) the week's free meal on `date`. */
  async setFreeMeal(date: string, on: boolean, weekStartsOn: number): Promise<DietDay> {
    const protocol = await this.requireActive();
    if (on) {
      const weekStart = weekStartOf(date, weekStartsOn);
      const days = await this.deps.storage.diet.days.list({ from: weekStart, to: addDays(weekStart, 6) });
      const status = freeMealStatus(protocol, days, date, weekStartsOn);
      if (!status) throw err.invalid("This diet has no free meal");
      if (!status.available && !status.usedToday) throw err.invalid(status.lost ? "The free meal was lost this week" : "This week's free meal was already used");
    }
    return this.mutate(date, (day) => {
      day.freeMeal = on;
    });
  }

  private async requireActive(): Promise<DietProtocol> {
    const p = await this.active();
    if (!p) throw err.notFound("Diet");
    return p;
  }

  private async mutate(date: string, fn: (day: DietDay, protocol: DietProtocol) => void): Promise<DietDay> {
    const protocol = await this.requireActive();
    const stored = await this.deps.storage.diet.days.get(date);
    // A day logged under a previous protocol starts over: its meal ids belong to the old plan.
    const day = stored && stored.protocolId === protocol.id ? stored : { ...emptyDietDay(date, protocol.id, this.deps.clock.now()), waterMl: stored?.waterMl ?? 0 };
    fn(day, protocol);
    day.updatedAt = this.deps.clock.now();
    await this.deps.storage.diet.days.save(day);
    return day;
  }
}
