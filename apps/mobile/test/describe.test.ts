import type { Routine, RoutineChange } from "@ascend/domain";
import { setLang } from "../src/i18n";
import { proposalBlocks } from "../src/lib/describe";

beforeAll(() => setLang("en"));

const ctx = (routines: Routine[] = []) => ({
  routines,
  names: { "lib:bench": "Bench press", "lib:row": "Row", "lib:fly": "Fly" } as Record<string, string>,
  profile: { weightUnit: "kg" as const, distanceUnit: "km" as const },
});

describe("proposal preview", () => {
  it("shows a new routine as one row per exercise with a compact set summary", () => {
    const change: RoutineChange = {
      op: "create_routine",
      name: "Upper A",
      exercises: [
        { exerciseId: "lib:bench", restSeconds: 90, sets: [{ type: "warmup", target: { reps: 12, weightKg: 20 } }, ...[0, 1, 2].map(() => ({ type: "normal" as const, target: { repRange: { min: 8, max: 12 }, weightKg: 40 } }))] },
        { exerciseId: "lib:row", restSeconds: 60, sets: [{ type: "normal", target: { reps: 10 } }, { type: "normal", target: { reps: 8 } }] },
      ],
    };
    expect(proposalBlocks([change], ctx())).toEqual([
      {
        kind: "new",
        routine: "Upper A",
        exercises: [
          { name: "Bench press", sets: "3 × 8–12", detail: "40 kg · +1 warm-up · rest 1:30", changes: [] },
          { name: "Row", sets: "2 sets", detail: "rest 1:00", changes: [] },
        ],
      },
    ]);
  });

  it("carries the plan folder of a new routine", () => {
    const change: RoutineChange = { op: "create_routine", name: "Push", folder: "Push/Pull/Legs 3x", exercises: [{ exerciseId: "lib:bench", restSeconds: 90, sets: [{ type: "normal", target: { reps: 10 } }] }] };
    expect(proposalBlocks([change], ctx())[0]).toMatchObject({ kind: "new", routine: "Push", folder: "Push/Pull/Legs 3x" });
  });

  it("groups edits by routine and exercise, and runs of sets into one line", () => {
    const routine = {
      id: "r1",
      name: "Push A",
      exercises: [{ id: "row1", exerciseId: "lib:bench", restSeconds: 60, sets: [0, 1, 2].map(() => ({ type: "normal", target: { weightKg: 60 } })) }],
    } as unknown as Routine;
    const changes: RoutineChange[] = [
      ...[0, 1, 2].map((setIndex) => ({ op: "set_set_target" as const, routineId: "r1", rowId: "row1", setIndex, target: { weightKg: 62.5 } })),
      { op: "set_rest", routineId: "r1", rowId: "row1", restSeconds: 120 },
      { op: "add_exercise", routineId: "r1", exercise: { exerciseId: "lib:fly", restSeconds: 60, sets: [{ type: "normal", target: { reps: 15 } }] } },
    ];
    expect(proposalBlocks(changes, ctx([routine]))).toEqual([
      {
        kind: "edit",
        routine: "Push A",
        exercises: [
          { name: "Bench press", changes: ["Sets 1-3: 60 kg → 62.5 kg", "Rest 1:00 → 2:00"] },
          { name: "Fly", sets: "1 × 15", detail: "rest 1:00", changes: ["New in this routine"] },
        ],
      },
    ]);
  });
});
