import { beforeAll, describe, expect, it } from "vitest";
import type { RoutineChange, SetTarget } from "@ascend/domain";
import { historyEvidence, validateDraft, type RecommendationDraft, type TrainingContext } from "../src";
import { BENCH, OHP, pushRoutine, runSessions, setup, sets, world, type World } from "./fixtures";

// validateDraft guards the rule engine's drafts (the only writer of loads, sets and reps). The AI coach's output has
// its own contract and checks: see contractA.test.ts.

const T = (p: SetTarget = {}): Partial<SetTarget> => p;

let w: World;
let ctx: TrainingContext;
let routineId: string;
let rowBench: string;
let workoutId: string;

beforeAll(async () => {
  w = world();
  await setup(w);
  const routine = await pushRoutine(w, 60);
  const ids = await runSessions(w, routine.id, [{ [BENCH]: sets(60, 10, 10, 10) }, { [BENCH]: sets(60, 10, 10, 10) }, { [BENCH]: sets(60, 10, 10, 10) }]);
  workoutId = ids[0]!;
  routineId = routine.id;
  rowBench = routine.exercises[0]!.id;
  ctx = await w.coach().buildContext();
});

function draft(over: Partial<RecommendationDraft> = {}): RecommendationDraft {
  return {
    kind: "progression",
    title: "Bench to 62.5",
    summary: "s",
    rationale: "Hit 10 reps on all sets.",
    confidence: "high",
    assumptions: [],
    evidence: [{ type: "workout", workoutId }],
    changes: [{ op: "set_set_target", routineId, rowId: rowBench, setIndex: 0, target: T({ weightKg: 62.5 }) }],
    basedOn: { [routineId]: 1 },
    ...over,
  };
}

const target = (t: Partial<SetTarget>): RoutineChange[] => [{ op: "set_set_target", routineId, rowId: rowBench, setIndex: 0, target: t }];

async function issues(d: RecommendationDraft, c: TrainingContext = ctx) {
  return (await validateDraft(d, c, historyEvidence(w.storage.history))).map((i) => i.code);
}

describe("guardrails on engine drafts", () => {
  it("accepts a sane draft", async () => {
    expect(await issues(draft())).toEqual([]);
  });

  it("rejects a draft with no evidence or an empty rationale", async () => {
    expect(await issues(draft({ evidence: [] }))).toContain("no_evidence");
    expect(await issues(draft({ rationale: "  " }))).toContain("empty_text");
    expect(await issues(draft({ changes: [] }))).toContain("no_changes");
  });

  it("rejects evidence that does not resolve against recorded history", async () => {
    expect(await issues(draft({ evidence: [{ type: "workout", workoutId: "invented" }] }))).toContain("unresolved_evidence");
    expect(await issues(draft({ evidence: [{ type: "record", exerciseId: "lib:unicorn", prType: "best_weight" }] }))).toContain("unresolved_evidence");
  });

  it("rejects unknown routines and rows", async () => {
    expect(await issues(draft({ changes: [{ op: "set_rest", routineId: "ghost", rowId: rowBench, restSeconds: 90 }] }))).toContain("unknown_routine");
    expect(await issues(draft({ changes: [{ op: "set_rest", routineId, rowId: "ghost", restSeconds: 90 }] }))).toContain("unknown_row");
  });

  it("rejects dangerous weight jumps and drops", async () => {
    expect(await issues(draft({ changes: target({ weightKg: 90 }) }))).toContain("weight_jump");
    expect(await issues(draft({ changes: target({ weightKg: 20 }) }))).toContain("weight_drop");
    expect(await issues(draft({ changes: target({ weightKg: 66 }) }))).toEqual([]);
    expect(await issues(draft({ changes: target({ weightKg: 600 }) }))).toContain("bad_value");
  });

  it("checks set indexes against the sets left by earlier changes in the same draft", async () => {
    const rm: RoutineChange = { op: "remove_set", routineId, rowId: rowBench, setIndex: 0 };
    const at = (setIndex: number): RoutineChange => ({ op: "set_set_target", routineId, rowId: rowBench, setIndex, target: T({ weightKg: 62.5 }) });
    expect(await issues(draft({ changes: [rm, at(2)] }))).toContain("bad_index");
    expect(await issues(draft({ changes: [rm, at(1)] }))).toEqual([]);
  });

  it("applies the weight-jump limit to added sets too", async () => {
    const add = (weightKg: number) => draft({ changes: [{ op: "add_set", routineId, rowId: rowBench, set: { type: "normal", target: T({ reps: 8, weightKg }) } }] });
    expect(await issues(add(300))).toContain("weight_jump");
    expect(await issues(add(62.5))).toEqual([]);
  });

  it("rejects impossible reps, RPE and rest", async () => {
    expect(await issues(draft({ changes: target({ reps: 0 }) }))).toContain("bad_value");
    expect(await issues(draft({ changes: target({ repRange: { min: 12, max: 8 } }) }))).toContain("bad_value");
    expect(await issues(draft({ changes: target({ rpe: 11 }) }))).toContain("bad_value");
    expect(await issues(draft({ changes: [{ op: "set_rest", routineId, rowId: rowBench, restSeconds: 5 }] }))).toContain("bad_value");
    expect(await issues(draft({ changes: [{ op: "set_rest", routineId, rowId: rowBench, restSeconds: 5000 }] }))).toContain("bad_value");
  });

  it("rejects set structure abuse", async () => {
    expect(await issues(draft({ changes: [{ op: "set_set_target", routineId, rowId: rowBench, setIndex: 9, target: T({ weightKg: 61 }) }] }))).toContain("bad_index");
    const manySets = Array.from({ length: 8 }, (): RoutineChange => ({ op: "add_set", routineId, rowId: rowBench, set: { type: "normal", target: T({ reps: 8 }) } }));
    expect(await issues(draft({ changes: manySets }))).toContain("too_many_sets");
    const removeAll = [0, 1, 2].map((i): RoutineChange => ({ op: "remove_set", routineId, rowId: rowBench, setIndex: i }));
    expect(await issues(draft({ changes: removeAll }))).toContain("bad_value");
  });

  it("only allows exercises from the equipment-filtered catalog", async () => {
    const add = (exerciseId: string) => draft({ kind: "modify_routine", changes: [{ op: "add_exercise", routineId, exercise: { exerciseId, restSeconds: 90, sets: [{ type: "normal", target: T({ reps: 10 }) }] } }] });
    expect(await issues(add("lib:lat-pulldown"))).toEqual([]);
    expect(await issues(add("lib:made-up-exercise"))).toContain("unknown_exercise");
    await w.app.profile.save({ availableEquipment: ["dumbbell"] });
    const dumbbellOnly = await w.coach().buildContext();
    expect(await issues(add("lib:barbell-row"), dumbbellOnly)).toContain("unknown_exercise");
    // The bench press is logged, so it stays available even though barbells are not listed.
    expect(dumbbellOnly.catalog.map((c) => c.id)).toContain(BENCH);
    await w.app.profile.save({ availableEquipment: ["barbell", "dumbbell", "machine", "none"] });
  });

  it("exercises already in a routine are in the catalog whatever their equipment; unused ones still follow the filter", async () => {
    const cable = await w.app.exercises.createCustom({ name: "Cable fly", kind: "weight_reps", equipment: "other", primaryMuscle: "chest" });
    const unused = await w.app.exercises.createCustom({ name: "Band pull-apart", kind: "weight_reps", equipment: "resistance_band", primaryMuscle: "shoulders" });
    await w.app.routines.revise(routineId, (d) => void d.exercises.push({ id: "row-cable", exerciseId: cable.id, restSeconds: 60, notes: "", sets: [{ type: "normal", target: { reps: 12 } }] }));
    const ids = (await w.coach().buildContext()).catalog.map((c) => c.id);
    expect(ids).toContain(cable.id);
    expect(ids).not.toContain(unused.id);
  });

  it("validates brand-new routines", async () => {
    const create = (exs: number) =>
      draft({
        kind: "new_routine",
        evidence: [{ type: "profile", field: "goals" }],
        changes: [{ op: "create_routine", name: "Pull", exercises: Array.from({ length: exs }, () => ({ exerciseId: OHP, restSeconds: 90, sets: [{ type: "normal" as const, target: T({ reps: 8, weightKg: 40 }) }] })) }],
      });
    expect(await issues(create(4))).toEqual([]);
    expect(await issues(create(0))).toContain("bad_value");
    expect(await issues(create(20))).toContain("bad_value");
  });
});
