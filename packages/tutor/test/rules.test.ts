import { describe, expect, it } from "vitest";
import { analyzeProgress, buildTrainingContext, ruleBasedRecommendations, type SessionSummary } from "../src";
import { BENCH, OHP, pushRoutine, runSessions, setup, sets, world } from "./fixtures";

const session = (id: string, e1rm: number | undefined, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  workoutId: id,
  date: "2026-01-01",
  workingSets: 3,
  repsPerSet: [5, 5, 5],
  volumeKg: 0,
  e1rmKg: e1rm,
  topSet: { reps: 5 },
  ...extra,
});

describe("progress signals", () => {
  it("needs three scored sessions", () => {
    expect(analyzeProgress([session("a", 80), session("b", 82)], "intermediate").kind).toBe("insufficient_data");
  });
  it("detects progress, stall, and regression", () => {
    expect(analyzeProgress([session("a", 80), session("b", 82), session("c", 85), session("d", 86)], "intermediate").kind).toBe("progressing");
    expect(analyzeProgress([session("a", 90), session("b", 90), session("c", 89), session("d", 90)], "intermediate").kind).toBe("stalled");
    expect(analyzeProgress([session("a", 90), session("b", 91), session("c", 92), session("d", 80), session("e", 81)], "intermediate").kind).toBe("regressing");
    // One weak session alone is not a trend (D101): the sessions before it are judged.
    expect(analyzeProgress([session("a", 90), session("b", 91), session("c", 92), session("d", 93), session("e", 80)], "intermediate").kind).toBe("progressing");
  });
  it("beginners are judged over 2 sessions, others over 4", () => {
    const flatTwo = [session("a", 70), session("b", 80), session("c", 85), session("d", 85)];
    expect(analyzeProgress(flatTwo, "beginner").kind).toBe("stalled");
    expect(analyzeProgress(flatTwo, "intermediate").kind).toBe("progressing");
  });
  it("falls back to reps when there is no e1RM", () => {
    const r = (id: string, reps: number) => session(id, undefined, { topSet: { reps } });
    expect(analyzeProgress([r("a", 10), r("b", 12), r("c", 14)], "intermediate").kind).toBe("progressing");
  });
});

describe("rule engine on simulated training histories", () => {
  it("steady progressor: recommends the next load after a session at the top of the range", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [
      { [BENCH]: sets(60, 8, 8, 8), [OHP]: sets(35, 10, 10, 10) },
      { [BENCH]: sets(60, 9, 8, 8), [OHP]: sets(35, 10, 10, 9) },
      { [BENCH]: sets(60, 9, 9, 9), [OHP]: sets(35, 10, 9, 9) },
      { [BENCH]: sets(60, 10, 10, 9), [OHP]: sets(35, 10, 10, 10) },
      { [BENCH]: sets(60, 10, 10, 10), [OHP]: sets(35, 10, 10, 10) },
      { [BENCH]: sets(60, 10, 10, 10), [OHP]: sets(35, 10, 10, 10) },
    ]);
    const ctx = await w.coach().buildContext();
    const recs = ruleBasedRecommendations(ctx);
    const prog = recs.find((r) => r.kind === "progression")!;
    expect(prog).toBeDefined();
    const targets = prog.changes.filter((c) => c.op === "set_set_target").map((c) => (c.op === "set_set_target" ? c.target.weightKg : 0));
    // bench 60 -> 62.5 (3 sets). The overhead press has a fixed rep target, not a range, so it has no "top" (D49).
    expect(targets.sort()).toEqual([62.5, 62.5, 62.5]);
    expect(prog.basedOn).toEqual({ [routine.id]: 1 });
    expect(prog.evidence.some((e) => e.type === "workout")).toBe(true);
    expect(prog.rationale).toMatch(/62.5 kg/);
    // The bench is progressing, so it is never deloaded (the flat fixed-rep press may be: that is a real plateau).
    const deloaded = ruleBasedRecommendations(ctx).filter((r) => r.kind === "deload").flatMap((r) => r.changes);
    expect(deloaded.filter((c) => c.op === "set_set_target" && prog.changes.some((p) => p.op === "set_set_target" && p.rowId === c.rowId))).toHaveLength(0);
  });

  it("does not progress when the top of the range was not reached on every set", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [
      { [BENCH]: sets(60, 10, 10, 10) },
      { [BENCH]: sets(60, 10, 10, 10) },
      { [BENCH]: sets(60, 10, 10, 9) },
    ]);
    const recs = ruleBasedRecommendations(await w.coach().buildContext());
    const benchChange = recs.flatMap((r) => r.changes).filter((c) => c.op === "set_set_target" && c.target.weightKg === 62.5);
    expect(benchChange).toHaveLength(0);
  });

  it("plateau: suggests a ~10% reduction for a stalled lift", async () => {
    const w = world();
    await setup(w, { experience: "intermediate" });
    const routine = await pushRoutine(w, 80, { min: 5, max: 5 });
    await runSessions(w, routine.id, [
      { [BENCH]: sets(80, 5, 5, 5) },
      { [BENCH]: sets(80, 5, 5, 4) },
      { [BENCH]: sets(80, 5, 4, 4) },
      { [BENCH]: sets(80, 5, 4, 4) },
      { [BENCH]: sets(80, 4, 4, 4) },
    ]);
    const ctx = await w.coach().buildContext();
    expect(ctx.exercises.find((e) => e.exerciseId === BENCH)!.signal.kind).toBe("stalled");
    const deload = ruleBasedRecommendations(ctx).find((r) => r.kind === "deload")!;
    expect(deload).toBeDefined();
    const weights = deload.changes.map((c) => (c.op === "set_set_target" ? c.target.weightKg : undefined));
    expect(weights).toEqual([72.5, 72.5, 72.5]);
    expect(deload.confidence).toBe("medium");
    expect(deload.rationale).toMatch(/no increase/);
  });

  it("returning after a break: a note, no load increases", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10) }, { [BENCH]: sets(60, 10, 10, 10) }, { [BENCH]: sets(60, 10, 10, 10) }]);
    w.clock.advanceDays(45);
    const recs = ruleBasedRecommendations(await w.coach().buildContext());
    expect(recs.map((r) => r.kind)).toEqual(["note"]);
    expect(recs[0]!.title).toMatch(/Ease back/);
    expect(recs[0]!.changes).toEqual([]);
  });

  it("one workout at the top of the range is enough to progress (D49)", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10) }]);
    const recs = ruleBasedRecommendations(await w.coach().buildContext());
    expect(recs.map((r) => r.kind)).toEqual(["progression"]);
  });

  it("sparse data below the top: nothing is recommended", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 9, 8) }]);
    expect(ruleBasedRecommendations(await w.coach().buildContext())).toEqual([]);
  });

  it("empty history works", async () => {
    const w = world();
    const ctx = await w.coach().buildContext();
    expect(ctx.exercises).toEqual([]);
    expect(ctx.adherence).toMatchObject({ totalWorkouts: 0, streakWeeks: 0 });
    expect(ruleBasedRecommendations(ctx)).toEqual([]);
    expect(ctx.catalog.length).toBeGreaterThan(30);
  });
});

describe("training context", () => {
  it("is bounded, JSON-serializable and respects equipment", async () => {
    const w = world();
    await w.app.profile.save({ availableEquipment: ["dumbbell"], constraints: ["left shoulder pain on overhead work"] });
    const ctx = await w.coach().buildContext();
    expect(() => JSON.stringify(ctx)).not.toThrow();
    expect(ctx.catalog.every((c) => c.equipment === "dumbbell" || c.equipment === "none")).toBe(true);
    expect(ctx.profile.constraints).toEqual(["left shoulder pain on overhead work"]);
  });

  it("summarizes recent sessions, records and adherence", async () => {
    const w = world();
    await setup(w);
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 8, 8, 8) }, { [BENCH]: sets(62.5, 8, 7, 6) }, { [BENCH]: sets(62.5, 8, 8, 7) }]);
    const ctx = await w.coach().buildContext();
    const bench = ctx.exercises.find((e) => e.exerciseId === BENCH)!;
    expect(bench.sessions).toBe(3);
    expect(bench.recent).toHaveLength(3);
    expect(bench.records.best_weight!.value).toBe(62.5);
    expect(bench.recent[2]!.repsPerSet).toEqual([8, 8, 7]);
    expect(ctx.adherence.totalWorkouts).toBe(3);
    expect(ctx.recentWorkouts).toHaveLength(3);
    expect(buildTrainingContext({ workouts: [], routines: [], programs: [], profile: (await w.app.profile.get()), exercises: [], now: 0 }).catalog).toEqual([]);
  });
});

describe("Portuguese (primary language)", () => {
  it("the default profile is Portuguese and the context carries it with Portuguese exercise names", async () => {
    const w = world();
    expect((await w.app.profile.get()).language).toBe("pt");
    const ctx = await w.coach().buildContext();
    expect(ctx.profile.language).toBe("pt");
    expect(ctx.catalog.find((c) => c.id === BENCH)!.name).toBe("Supino reto (barra)");
  });

  it("rule-based suggestions are written in Portuguese with the Portuguese exercise name", async () => {
    const w = world();
    await setup(w, { language: "pt" });
    const routine = await pushRoutine(w, 60);
    await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10) }, { [BENCH]: sets(60, 10, 10, 10) }, { [BENCH]: sets(60, 10, 10, 10) }]);
    const prog = ruleBasedRecommendations(await w.coach().buildContext()).find((r) => r.kind === "progression")!;
    expect(prog.title).toBe("Evoluir: Push A");
    expect(prog.rationale).toContain("Supino reto (barra): as 3 séries de trabalho chegaram a 10 repetições com 60 kg");
    expect(prog.rationale).toMatch(/62,5 kg/);
    expect(prog.rationale).toMatch(/dupla progressão/);
  });

  it("the plateau and break messages are in Portuguese too", async () => {
    const w = world();
    await setup(w, { language: "pt" });
    const routine = await pushRoutine(w, 80, { min: 5, max: 5 });
    await runSessions(w, routine.id, [{ [BENCH]: sets(80, 5, 5, 5) }, { [BENCH]: sets(80, 5, 5, 4) }, { [BENCH]: sets(80, 5, 4, 4) }, { [BENCH]: sets(80, 5, 4, 4) }, { [BENCH]: sets(80, 4, 4, 4) }]);
    const deload = ruleBasedRecommendations(await w.coach().buildContext()).find((r) => r.kind === "deload")!;
    expect(deload.title).toBe("Reiniciar exercícios estagnados em Push A");
    expect(deload.rationale).toMatch(/sem aumento/);
    expect(deload.rationale).toMatch(/72,5 kg/);
    w.clock.advanceDays(45);
    const note = ruleBasedRecommendations(await w.coach().buildContext()).find((r) => r.kind === "note")!;
    expect(note.title).toBe("Volte com calma depois da pausa");
  });
});
