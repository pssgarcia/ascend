import type { NewRoutineInput } from "./planning";

export type StarterFocus = "full_body" | "chest_shoulders_triceps" | "back_biceps" | "legs" | "upper_body" | "lower_body";

export interface StarterExercise {
  exerciseId: string;
  sets: number;
  repRange: { min: number; max: number };
  restSeconds: number;
}

export interface StarterRoutine {
  letter: string;
  focus: StarterFocus;
  exercises: readonly StarterExercise[];
}

export interface StarterPlan {
  daysPerWeek: 2 | 3 | 4;
  routines: readonly StarterRoutine[];
}

/* @__NO_SIDE_EFFECTS__ */
const main = (slug: string, sets = 3): StarterExercise => ({ exerciseId: `lib:${slug}`, sets, repRange: { min: 8, max: 12 }, restSeconds: 90 });
/* @__NO_SIDE_EFFECTS__ */
const accessory = (slug: string, sets = 3): StarterExercise => ({ exerciseId: `lib:${slug}`, sets, repRange: { min: 10, max: 15 }, restSeconds: 60 });

/** Ready-made plans for a new account (tracker F3). They carry no loads: those come from the person's own workouts. */
export const STARTER_PLANS: readonly StarterPlan[] = [
  {
    daysPerWeek: 2,
    routines: [
      { letter: "A", focus: "full_body", exercises: [main("leg-press"), main("chest-press-machine"), main("lat-pulldown"), accessory("leg-curl-seated"), accessory("lateral-raise-dumbbell"), accessory("cable-crunch")] },
      { letter: "B", focus: "full_body", exercises: [main("dumbbell-romanian-deadlift"), main("seated-cable-row"), main("shoulder-press-machine"), accessory("leg-extension"), accessory("dumbbell-curl"), accessory("triceps-pushdown")] },
    ],
  },
  {
    daysPerWeek: 3,
    routines: [
      { letter: "A", focus: "chest_shoulders_triceps", exercises: [main("dumbbell-bench-press"), main("incline-chest-press-machine"), main("shoulder-press-machine"), accessory("lateral-raise-dumbbell"), accessory("triceps-pushdown")] },
      { letter: "B", focus: "back_biceps", exercises: [main("lat-pulldown"), main("seated-cable-row"), main("dumbbell-row"), accessory("reverse-fly-machine"), accessory("dumbbell-curl")] },
      { letter: "C", focus: "legs", exercises: [main("leg-press"), main("dumbbell-romanian-deadlift"), accessory("leg-extension"), accessory("leg-curl-seated"), accessory("standing-calf-raise")] },
    ],
  },
  {
    daysPerWeek: 4,
    routines: [
      { letter: "A", focus: "upper_body", exercises: [main("dumbbell-bench-press"), main("lat-pulldown"), main("shoulder-press-machine"), main("seated-cable-row"), accessory("triceps-pushdown"), accessory("dumbbell-curl")] },
      { letter: "B", focus: "lower_body", exercises: [main("leg-press"), main("dumbbell-romanian-deadlift"), accessory("leg-extension"), accessory("leg-curl-seated"), accessory("standing-calf-raise")] },
      { letter: "C", focus: "upper_body", exercises: [main("incline-dumbbell-press"), main("dumbbell-row"), accessory("chest-fly-machine"), accessory("lateral-raise-dumbbell"), accessory("reverse-fly-machine"), accessory("hammer-curl")] },
      { letter: "D", focus: "lower_body", exercises: [main("goblet-squat"), main("hip-thrust-machine"), accessory("leg-curl-lying"), accessory("leg-extension"), accessory("cable-crunch")] },
    ],
  },
];

export function starterRoutineInput(routine: StarterRoutine, name: string): NewRoutineInput {
  return {
    name,
    exercises: routine.exercises.map((e) => ({
      exerciseId: e.exerciseId,
      restSeconds: e.restSeconds,
      notes: "",
      sets: Array.from({ length: e.sets }, () => ({ type: "normal" as const, target: { repRange: { ...e.repRange } } })),
    })),
  };
}
