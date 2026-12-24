import { createAppServices, type AppServices } from "@ascend/app";
import type { IdGenerator, Storage } from "@ascend/domain";
import { createMemoryStorage } from "@ascend/storage";
import { CoachService, type ModelAnswer, type PlanReader, type TrainingContext, type TutorOutput } from "../src";
import { InProcessCoach, type ModelGateway } from "../src/server";

export const BENCH = "lib:barbell-bench-press";
export const OHP = "lib:overhead-press-barbell";
export const ROW = "lib:barbell-row";
export const SQUAT = "lib:back-squat";
export const CURL = "lib:dumbbell-curl";
export const DAY = 86_400_000;

export class Clock {
  constructor(public t = Date.UTC(2026, 0, 5, 18)) {}
  now() {
    return this.t;
  }
  advance(sec: number) {
    this.t += sec * 1000;
  }
  advanceDays(d: number) {
    this.t += d * DAY;
  }
}

export interface World {
  storage: Storage;
  clock: Clock;
  app: AppServices;
  plans: PlanReader;
  coach: (gateway?: ModelGateway) => CoachService;
}

export function world(): World {
  let n = 0;
  const ids: IdGenerator = { next: () => `id-${++n}` };
  const clock = new Clock();
  const storage = createMemoryStorage();
  const app = createAppServices({ storage, clock, ids });
  const plans: PlanReader = {
    routines: () => app.routines.list(),
    programs: () => app.routines.programs(),
    profile: () => app.profile.get(),
    exercises: () => app.exercises.all(),
  };
  return {
    storage,
    clock,
    app,
    plans,
    coach: (gateway) => new CoachService({ history: storage.history, plans, recommendations: storage.recommendations, backend: gateway && new InProcessCoach(gateway), clock, ids }),
  };
}

export type SetPlan = Array<[kg: number, reps: number]>;

/** Logs one workout from a routine through the real session service (draft -> finish -> history). */
export async function train(w: World, routineId: string, plan: Record<string, SetPlan>): Promise<string> {
  const { app, clock } = w;
  const { session } = await app.session.start({ kind: "routine", routineId });
  for (let i = 0; i < session.exercises.length; i++) {
    const ex = session.exercises[i]!;
    const sets = plan[ex.exercise.exerciseId];
    if (!sets) continue;
    for (let j = 0; j < sets.length; j++) {
      if (j >= ex.sets.length) await app.session.addSet(i);
      await app.session.updateValues(i, j, { weightKg: sets[j]![0], reps: sets[j]![1] });
      clock.advance(75);
      await app.session.complete(i, j, true);
      clock.advance(90);
    }
  }
  clock.advance(600);
  const report = await app.session.finish();
  return report.workout.id;
}

export async function setup(w: World, opts: { experience?: "beginner" | "intermediate" | "advanced"; autoUpdate?: boolean; language?: "pt" | "en" } = {}) {
  await w.app.profile.save({ language: opts.language ?? "en", experience: opts.experience ?? "intermediate", autoUpdateRoutine: opts.autoUpdate ?? false, goals: ["build muscle"], trainingDaysPerWeek: 3 });
}

export async function pushRoutine(w: World, benchWeight: number, repRange = { min: 8, max: 10 }) {
  return w.app.routines.create({
    name: "Push A",
    exercises: [
      { exerciseId: BENCH, restSeconds: 120, notes: "", sets: Array.from({ length: 3 }, () => ({ type: "normal" as const, target: { repRange, weightKg: benchWeight } })) },
      { exerciseId: OHP, restSeconds: 120, notes: "", sets: Array.from({ length: 3 }, () => ({ type: "normal" as const, target: { reps: 10, weightKg: 35 } })) },
    ],
  });
}

/** Three sessions a week, each `gapDays` apart from the previous (default every ~2.3 days). */
export async function runSessions(w: World, routineId: string, sessions: Array<Record<string, SetPlan>>, gapDays = 2) {
  const ids: string[] = [];
  for (const plan of sessions) {
    ids.push(await train(w, routineId, plan));
    w.clock.advanceDays(gapDays);
  }
  return ids;
}

export const sets = (kg: number, ...reps: number[]): SetPlan => reps.map((r) => [kg, r]);

export interface BenchmarkPerson {
  w: World;
  ctx: TrainingContext;
  routineId: string;
  rows: { bench: string; ohp: string; row: string };
  workoutIds: string[];
}

/**
 * The synthetic person of the Contract A benchmark (GitHub issue #54), shared by the offline eval (contractA.test.ts) and
 * the live one (eval/live.ts): two Push/Pull sessions, so the engine raises bench 100 -> 102.5 and holds overhead press
 * at 50 and barbell row at 80. An older workout, outside the 12 weeks, makes the gap in frequency real: this person came back.
 */
export async function benchmarkPerson(): Promise<BenchmarkPerson> {
  const w = world();
  await setup(w, { language: "pt" });
  const work = (kg: number) => Array.from({ length: 3 }, () => ({ type: "normal" as const, target: { repRange: { min: 8, max: 10 }, weightKg: kg } }));
  const before = await w.app.routines.create({ name: "Antigo", exercises: [{ exerciseId: "lib:leg-extension", restSeconds: 90, notes: "", sets: work(40) }] });
  await train(w, before.id, { "lib:leg-extension": sets(40, 10, 10, 10) });
  await w.app.routines.archive(before.id);
  w.clock.advanceDays(100);
  const routine = await w.app.routines.create({
    name: "Push/Pull",
    exercises: [
      { exerciseId: BENCH, restSeconds: 120, notes: "", sets: work(100) },
      { exerciseId: OHP, restSeconds: 120, notes: "", sets: work(50) },
      { exerciseId: ROW, restSeconds: 120, notes: "", sets: work(80) },
    ],
  });
  const rows = { bench: routine.exercises[0]!.id, ohp: routine.exercises[1]!.id, row: routine.exercises[2]!.id };
  const workoutIds = await runSessions(w, routine.id, [
    { [BENCH]: sets(100, 9, 9, 9), [OHP]: sets(50, 8, 8, 7), [ROW]: sets(80, 9, 9, 8) },
    { [BENCH]: sets(100, 10, 10, 10), [OHP]: sets(50, 8, 8, 7), [ROW]: sets(80, 9, 9, 8) },
  ]);
  return { w, ctx: await w.coach().buildContext(), routineId: routine.id, rows, workoutIds };
}

export const HACK = "lib:hack-squat";
export const LEG_PRESS = "lib:leg-press";
export const LEG_CURL = "lib:leg-curl-lying";
export const CALF = "lib:standing-calf-raise";
export const THRUST = "lib:hip-thrust";
export const PULLDOWN = "lib:lat-pulldown";
export const INCLINE = "lib:incline-dumbbell-press";
export const LATERAL_CABLE = "lib:lateral-raise-cable";

/**
 * Seven weeks of a lower and an upper day whose first and last sessions are the ones of issue #207's first example: hack
 * squat evolved most and the lat pulldown least, although the pulldown is the only one that went up in load.
 */
export async function evolutionPerson(): Promise<{ w: World; ctx: TrainingContext }> {
  const w = world();
  await setup(w, { language: "pt" });
  const row = (exerciseId: string, kg: number, min: number, max: number) => ({ exerciseId, restSeconds: 120, notes: "", sets: Array.from({ length: 3 }, () => ({ type: "normal" as const, target: { repRange: { min, max }, weightKg: kg } })) });
  const lower = await w.app.routines.create({ name: "Inferior", exercises: [row(HACK, 70, 6, 10), row(THRUST, 200, 6, 10), row("lib:leg-extension", 60, 10, 15)] });
  const upper = await w.app.routines.create({ name: "Superior", exercises: [row(PULLDOWN, 103, 8, 12), row(INCLINE, 34, 6, 10), row(LATERAL_CABLE, 15, 6, 12), row("lib:triceps-pushdown", 42.5, 8, 12)] });
  const three = (kg: number, reps: number) => sets(kg, reps, reps, reps);
  const lowerDays = [[72.5, 5, 210, 6, 60, 10], [72.5, 5, 210, 6, 60, 10], [70, 7, 200, 8, 60, 11], [70, 8, 200, 9, 60, 11], [70, 9, 200, 9, 60, 12], [70, 10, 200, 10, 60, 12]] as const;
  const upperDays = [[101, 8, 34, 7, 15, 6, 40, 10], [101, 8, 34, 7, 15, 6, 40, 10], [101, 8, 34, 7, 15, 7, 40, 11], [101, 8, 34, 7, 15, 7, 40, 12], [103, 8, 34, 7, 15, 8, 42.5, 10], [103, 8, 34, 8, 15, 8, 42.5, 10]] as const;
  for (const [i, l] of lowerDays.entries()) {
    const u = upperDays[i]!;
    await train(w, lower.id, { [HACK]: three(l[0], l[1]), [THRUST]: three(l[2], l[3]), "lib:leg-extension": three(l[4], l[5]) });
    w.clock.advanceDays(3);
    await train(w, upper.id, { [PULLDOWN]: three(u[0], u[1]), [INCLINE]: three(u[2], u[3]), [LATERAL_CABLE]: three(u[4], u[5]), "lib:triceps-pushdown": three(u[6], u[7]) });
    w.clock.advanceDays(4);
  }
  return { w, ctx: await w.coach().buildContext() };
}

/**
 * The owner's own question (2026-12-24): leg press up in load, hack squat and hip thrust down in load and well up in reps,
 * a leg curl that held steady, and a calf raise with too many reps to estimate from.
 */
export async function lighterLoadPerson(): Promise<{ w: World; ctx: TrainingContext }> {
  const w = world();
  await setup(w, { language: "pt" });
  const row = (exerciseId: string, kg: number, min: number, max: number) => ({ exerciseId, restSeconds: 120, notes: "", sets: Array.from({ length: 3 }, () => ({ type: "normal" as const, target: { repRange: { min, max }, weightKg: kg } })) });
  const lower = await w.app.routines.create({ name: "Inferior", exercises: [row(LEG_PRESS, 60, 6, 10), row(HACK, 70, 6, 10), row(THRUST, 200, 6, 10), row(LEG_CURL, 37.5, 8, 12), row(CALF, 50, 12, 20)] });
  const three = (kg: number, reps: number) => sets(kg, reps, reps, reps);
  const days = [[50, 9, 72.5, 5, 210, 6, 40, 10, 60, 15], [50, 9, 72.5, 5, 210, 6, 40, 10, 60, 15], [60, 7, 70, 8, 200, 8, 37.5, 11, 50, 19], [60, 8, 70, 10, 200, 10, 37.5, 12, 50, 20]] as const;
  for (const d of days) {
    await train(w, lower.id, { [LEG_PRESS]: three(d[0], d[1]), [HACK]: three(d[2], d[3]), [THRUST]: three(d[4], d[5]), [LEG_CURL]: three(d[6], d[7]), [CALF]: three(d[8], d[9]) });
    w.clock.advanceDays(7);
  }
  return { w, ctx: await w.coach().buildContext() };
}

/**
 * The people of the live benchmark (eval/checks.ts): `shoulder` is the first one with shoulder pain in the profile only, and
 * `calves` the second one with the same, whose routines have no calf exercise.
 */
export async function benchmarkContexts(): Promise<Record<"benchmark" | "evolution" | "shoulder" | "calves" | "lighter", TrainingContext>> {
  const benchmark = (await benchmarkPerson()).ctx;
  const evolution = (await evolutionPerson()).ctx;
  const calves = { ...evolution, profile: { ...evolution.profile, constraints: ["Dor no ombro direito"] } };
  return { lighter: (await lighterLoadPerson()).ctx, benchmark, evolution, calves, shoulder: { ...benchmark, profile: { ...benchmark.profile, constraints: ["Dor no ombro direito"] } } };
}

/** Hash of everything recorded: workouts (including deleted) and their revisions. */
export async function historySnapshot(storage: Storage): Promise<string> {
  const workouts = await storage.history.listWorkouts({ includeDeleted: true });
  const revisions = (await Promise.all(workouts.map((x) => storage.history.listRevisions(x.id)))).flat();
  return JSON.stringify({ workouts, revisions });
}

/** Makes any write to history throw. Installed after seeding to prove a code path never writes history. */
export function forbidHistoryWrites(storage: Storage): void {
  const fail = () => {
    throw new Error("HISTORY WRITE ATTEMPTED");
  };
  storage.history.append = fail as never;
  storage.history.applyRevision = fail as never;
}

/** A valid answer as the model writes it; override only what a test is about. */
export function modelAnswer(over: Partial<ModelAnswer> = {}): ModelAnswer {
  return { conclusion: "Here is what I see.", items: [], nextStep: null, followUp: null, swapProposal: null, evidenceIds: [], ...over };
}

/** A valid answer as the server sends it to the app. */
export function coachOutput(over: Partial<TutorOutput> = {}): TutorOutput {
  const message = over.message ?? "Here is what I see.";
  return {
    message,
    answer: { caution: null, conclusion: message, items: [], nextStep: null },
    followUp: null,
    analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] },
    swapProposal: null,
    ...over,
  };
}

/** What a Pro account has left after one question (the quota fields the server sends with every answer). */
export const QUOTA = { left: 9, left_30d: 149, bonus_left: 0, renews_at: "2026-11-27T03:00:00.000Z" };
