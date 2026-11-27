import { createAppServices, type AppServices } from "@ascend/app";
import type { IdGenerator, Storage } from "@ascend/domain";
import { createMemoryStorage } from "@ascend/storage";
import { CoachService, type PlanReader, type TrainingContext, type TutorOutput } from "../src";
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
 * at 50 and barbell row at 80.
 */
export async function benchmarkPerson(): Promise<BenchmarkPerson> {
  const w = world();
  await setup(w, { language: "pt" });
  const work = (kg: number) => Array.from({ length: 3 }, () => ({ type: "normal" as const, target: { repRange: { min: 8, max: 10 }, weightKg: kg } }));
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

/** A valid Contract A answer; override only what a test is about. */
export function coachOutput(over: Partial<TutorOutput> = {}): TutorOutput {
  return {
    message: "Here is what I see.",
    followUp: null,
    analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] },
    swapProposal: null,
    ...over,
  };
}

/** What a Pro account has left after one question (the quota fields the server sends with every answer). */
export const QUOTA = { left: 9, left_30d: 149, bonus_left: 0, renews_at: "2026-11-27T03:00:00.000Z" };
