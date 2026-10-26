import { describe, expect, it } from "vitest";
import { BUILTIN_EXERCISES, CsvImportError, matchExercise, parseCsv, parseCsvDate, planCsvImport, readCsvRows, type ExerciseDefinition } from "../src";

const HEADER = `"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"`;
const CSV = [
  HEADER,
  `"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","Good day, ""heavy""","Bench Press (Barbell)",,"Pause, 1s",0,"warmup",40,12,,,`,
  `"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","Good day, ""heavy""","Bench Press (Barbell)",,"Pause, 1s",1,"normal",80,8,,,8`,
  `"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","Good day, ""heavy""","Bench Press (Barbell)",,"Pause, 1s",2,"dropset",60,10,,,`,
  `"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","Good day, ""heavy""","Manguito",0,"line one`,
  `line two",0,"failure",11.25,6,,,`,
  `"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","Good day, ""heavy""","Seated Calf Raise",0,"",0,"normal",50,15,,,`,
  `"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","Good day, ""heavy""","Bench Press (Barbell)",,"",0,"normal",70,10,,,`,
  `"Legs","9 out 2026, 21:03","9 out 2026, 22:10","","Front Squat (Smith Machine)",,"",0,"normal",100,5,,,`,
  `"Legs","9 out 2026, 21:03","9 out 2026, 22:10","","Running (Treadmill)",,"",0,"normal",,,2.5,900,`,
].join("\r\n");

let n = 0;
const plan = () => planCsvImport(readCsvRows(CSV), BUILTIN_EXERCISES, { newExerciseId: () => `custom-${++n}`, now: 1 });

describe("CSV workout import", () => {
  it("parses quoted fields with commas, doubled quotes and newlines", () => {
    const rows = parseCsv(`a,b\r\n"x, y","say ""hi""\nthere"\r\n`);
    expect(rows).toEqual([["a", "b"], ["x, y", 'say "hi"\nthere']]);
  });

  it("reads dates in English and Portuguese, and ISO", () => {
    expect(parseCsvDate("10 Oct 2026, 15:24")).toBe(new Date(2026, 9, 10, 15, 24).getTime());
    expect(parseCsvDate("9 out 2026, 21:03")).toBe(new Date(2026, 9, 9, 21, 3).getTime());
    expect(parseCsvDate("2026-10-10 15:24:00")).toBe(new Date(2026, 9, 10, 15, 24).getTime());
    expect(parseCsvDate("someday")).toBeUndefined();
  });

  it("rejects files that are not a workout export", () => {
    expect(() => readCsvRows("name,age\nAna,30")).toThrow(CsvImportError);
  });

  it("matches library exercises by name, ignoring a missing equipment qualifier but never a different one", () => {
    const lib = BUILTIN_EXERCISES as ExerciseDefinition[];
    expect(matchExercise("Bench Press (Barbell)", lib)?.id).toBe("lib:barbell-bench-press");
    expect(matchExercise("Seated Calf Raise", lib)?.id).toBe("lib:seated-calf-raise");
    expect(matchExercise("Supino reto (barra)", lib)?.id).toBe("lib:barbell-bench-press");
    expect(matchExercise("Front Squat (Smith Machine)", lib)).toBeUndefined();
    expect(matchExercise("Manguito", lib)).toBeUndefined();
  });

  it("builds workouts, exercise blocks, set types, supersets and notes", () => {
    const p = plan();
    expect(p.workouts.map((w) => w.title)).toEqual(["Legs", "Upper"]);
    const upper = p.workouts.find((w) => w.title === "Upper")!;
    expect(upper.notes).toBe('Good day, "heavy"');
    expect(upper.durationSeconds).toBe(102 * 60);
    expect(upper.exercises.map((e) => e.exercise.name)).toEqual(["Bench Press (Barbell)", "Rotator Cuff", "Seated Calf Raise (Machine)", "Bench Press (Barbell)"]);
    const bench = upper.exercises[0]!;
    expect(bench.notes).toBe("Pause, 1s");
    expect(bench.sets.map((s) => s.type)).toEqual(["warmup", "normal", "dropset"]);
    expect(bench.sets[1]).toEqual({ type: "normal", weightKg: 80, reps: 8, rpe: 8 });
    expect(upper.exercises[1]!.notes).toBe("line one\nline two");
    expect(upper.exercises[1]!.supersetGroup).toBe(0);
    expect(upper.exercises[2]!.supersetGroup).toBe(0);
    const legs = p.workouts.find((w) => w.title === "Legs")!;
    expect(legs.exercises[1]!.exercise.exerciseId).toBe("lib:treadmill-run");
    expect(legs.exercises[1]!.sets[0]).toEqual({ type: "normal", distanceMeters: 2500, durationSeconds: 900 });
  });

  it("creates custom exercises only for unknown titles, with inferred details", () => {
    const p = plan();
    const names = p.newExercises.map((e) => e.input.name).sort();
    expect(names).toEqual(["Front Squat (Smith Machine)", "Rotator Cuff"]);
    const smith = p.newExercises.find((e) => e.input.name === "Front Squat (Smith Machine)")!.input;
    expect(smith).toMatchObject({ kind: "weight_reps", equipment: "machine", primaryMuscle: "quadriceps" });
    // the new ids are what the workouts reference
    const ids = new Set(p.newExercises.map((e) => e.id));
    expect(p.workouts.flatMap((w) => w.exercises).filter((e) => ids.has(e.exercise.exerciseId))).toHaveLength(2);
  });

  it("gives each workout a stable id, so importing the same file twice is idempotent", () => {
    expect(plan().workouts.map((w) => w.id)).toEqual(plan().workouts.map((w) => w.id));
  });

  it("uses an existing custom exercise with the same name instead of creating another", () => {
    const mine: ExerciseDefinition = { id: "my-manguito", name: "manguito", kind: "weight_reps", equipment: "dumbbell", primaryMuscle: "shoulders", secondaryMuscles: [], aliases: [], isCustom: true, archived: false };
    const p = planCsvImport(readCsvRows(CSV), [...BUILTIN_EXERCISES, mine], { newExerciseId: () => "x", now: 1 });
    expect(p.newExercises.map((e) => e.input.name)).toEqual(["Front Squat (Smith Machine)"]);
    expect(p.matched.find((m) => m.title === "Manguito")?.exerciseId).toBe("my-manguito");
  });
});

import { bilingualExerciseName, csvRoutineCandidates, planCsvRoutines } from "../src";

describe("bilingual exercise names", () => {
  it("translates known names both ways, with the equipment qualifier", () => {
    expect(bilingualExerciseName("Seated Lateral Raise (Dumbbell)")).toEqual({ en: "Seated Lateral Raise (Dumbbell)", pt: "Elevação lateral sentado (halteres)" });
    expect(bilingualExerciseName("Preacher Curl (Barbell)")).toEqual({ en: "Preacher Curl (Barbell)", pt: "Rosca Scott (barra)" });
    expect(bilingualExerciseName("Manguito")).toEqual({ en: "Rotator Cuff", pt: "Manguito" });
    expect(bilingualExerciseName("Rosca martelo (halteres)")).toEqual({ en: "Hammer Curl (Dumbbell)", pt: "Rosca martelo (halteres)" });
    expect(bilingualExerciseName("Seated Cable Row - V Grip (Cable)").pt).toBe("Remada sentada (triângulo, polia)");
  });

  it("keeps unknown names, translating only a known qualifier", () => {
    expect(bilingualExerciseName("Zercher Thing")).toEqual({ en: "Zercher Thing", pt: "Zercher Thing" });
    expect(bilingualExerciseName("Zercher Thing (Barbell)")).toEqual({ en: "Zercher Thing (Barbell)", pt: "Zercher Thing (barra)" });
  });

  it("gives imported custom exercises both names", () => {
    const p = plan();
    const smith = p.newExercises.find((e) => e.input.name === "Front Squat (Smith Machine)")!.input;
    expect(smith.namePt).toBe("Agachamento frontal (Smith)");
    const manguito = p.newExercises.find((e) => e.input.namePt === "Manguito")!.input;
    expect(manguito.name).toBe("Rotator Cuff");
    expect(manguito.aliases).toContain("Manguito");
  });
});

describe("routines from a workout log", () => {
  it("lists titles newest first and flags the recent ones", () => {
    const c = csvRoutineCandidates(plan(), 0);
    expect(c.map((x) => [x.title, x.count, x.recent])).toEqual([["Upper", 1, true], ["Legs", 1, false]]);
    expect(c[0]).toMatchObject({ exercises: 4, sets: 6 });
  });

  it("copies exercises, sets, set types, weights, reps and notes of the latest workout per title", () => {
    const p = plan();
    const r = planCsvRoutines(p, ["Upper"], 90);
    expect(r.routines).toHaveLength(1);
    const upper = r.routines[0]!;
    expect(upper.name).toBe("Upper");
    expect(upper.exercises.map((e) => e.exerciseId)[0]).toBe("lib:barbell-bench-press");
    expect(upper.exercises[0]!.notes).toBe("Pause, 1s");
    expect(upper.exercises[0]!.restSeconds).toBe(90);
    expect(upper.exercises[0]!.sets).toEqual([
      { type: "warmup", target: { reps: 12, weightKg: 40 } },
      { type: "normal", target: { reps: 8, weightKg: 80 } },
      { type: "dropset", target: { reps: 10, weightKg: 60 } },
    ]);
    // only the custom exercises this routine uses are created
    expect(r.newExercises.map((e) => e.input.namePt)).toEqual(["Manguito"]);
  });
});

describe("CSV units and limits", () => {
  it("converts pound and mile columns instead of dropping them", () => {
    const csv = [
      '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_lbs","reps","distance_miles","duration_seconds","rpe"',
      '"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","","Bench Press (Barbell)",,"",0,"normal",225,5,,,',
      '"Run","9 Oct 2026, 7:00","9 Oct 2026, 7:30","","Running (Treadmill)",,"",0,"normal",,,2,1800,',
    ].join("\n");
    const p = planCsvImport(readCsvRows(csv), BUILTIN_EXERCISES, { newExerciseId: () => "x", now: 1 });
    const upper = p.workouts.find((w) => w.title === "Upper")!;
    expect(upper.exercises[0]!.sets[0]!.weightKg).toBeCloseTo(102.06, 2);
    const run = p.workouts.find((w) => w.title === "Run")!;
    expect(run.exercises[0]!.sets[0]!.distanceMeters).toBe(3219);
  });
});
