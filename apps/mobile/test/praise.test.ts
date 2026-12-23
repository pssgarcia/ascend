import type { ExerciseComparison } from "@ascend/domain";
import { setLang } from "../src/i18n";
import { praiseFor, type PraiseFacts } from "../src/lib/praise";

// What the end of a workout says to the person (docs/specs/pro.md 2.4).

const c = (...outcomes: Array<ExerciseComparison["outcome"]>) => outcomes.map((outcome): ExerciseComparison => ({ outcome }));
const facts = (over: Partial<PraiseFacts> = {}): PraiseFacts => ({ workouts: 7, fromRoutine: true, previousAt: Date.UTC(2026, 11, 16, 12), comparisons: c("same", "same"), ...over });

beforeEach(() => setLang("en"));

describe("praise", () => {
  it("celebrates only what is rare", () => {
    expect(praiseFor(facts({ workouts: 1, previousAt: undefined, comparisons: [] }))).toMatchObject({ title: "Your first workout is done!", big: true });
    expect(praiseFor(facts({ workouts: 50 }))).toMatchObject({ title: "50 workouts done!", big: true });
    expect(praiseFor(facts({ heaviest: { exercise: "Squat", weight: "100 kg" } }))).toMatchObject({ body: "Squat: 100 kg, the heaviest you have logged.", big: true });
    expect(praiseFor(facts({ comparisons: c("more_reps", "more_load") }))).toMatchObject({ title: "You beat yourself in everything!", big: true });
    expect(praiseFor(facts({ comparisons: c("more_reps") })).big).toBe(false);
  });

  it("measures its words by how many exercises went up", () => {
    expect(praiseFor(facts({ comparisons: c("more_reps", "more_load", "same") }))).toMatchObject({ title: "You came back better!", big: false });
    const one = praiseFor(facts({ comparisons: c("more_reps", "same", "below") }));
    expect(one).toEqual({ title: "One more step forward!", body: "You went further in 1 exercise than on December 16, and every rep counts.", big: false });
  });

  it("calls it the best workout only when most exercises went up with the record", () => {
    const heaviest = { exercise: "Squat", weight: "100 kg" };
    expect(praiseFor(facts({ heaviest, comparisons: c("more_load", "more_reps", "same") })).title).toBe("You have never trained as well as today!");
    expect(praiseFor(facts({ heaviest, comparisons: c("more_load", "below", "below") })).title).toBe("New weight record!");
  });

  it("does not dress up a workout below the last one", () => {
    expect(praiseFor(facts({ comparisons: c("below", "same") }))).toMatchObject({ title: "You showed up, and that counts.", big: false });
  });

  it("knows when there is nothing to compare with", () => {
    expect(praiseFor(facts({ previousAt: undefined, comparisons: [] })).title).toBe("This is your starting point!");
    expect(praiseFor(facts({ fromRoutine: false, previousAt: undefined, comparisons: [] }))).toEqual({ title: "One more in the bank!", big: false });
  });
});
