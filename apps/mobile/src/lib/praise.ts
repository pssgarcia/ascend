import type { ExerciseComparison } from "@ascend/domain";
import { fmtDate, t, tn } from "../i18n";

export interface Praise {
  title: string;
  body?: string;
  /** Rare enough for confetti. */
  big: boolean;
}

export interface PraiseFacts {
  /** Finished workouts on record, this one included. */
  workouts: number;
  fromRoutine: boolean;
  /** When the previous workout of the routine was; undefined on its first one. */
  previousAt?: number;
  comparisons: ExerciseComparison[];
  /** An exercise lifted heavier than ever before, with the load already formatted. */
  heaviest?: { exercise: string; weight: string };
}

export const isBetter = (c: ExerciseComparison | undefined): boolean => c?.outcome === "more_load" || c?.outcome === "more_reps";

const isMilestone = (n: number) => n === 10 || n === 25 || (n > 0 && n % 50 === 0);

/**
 * What the summary says to the person (docs/specs/pro.md 2.4). Every line states something the log proves, the rarest
 * first, and a workout below the last one is never dressed up as a win.
 */
export function praiseFor({ workouts, fromRoutine, previousAt, comparisons, heaviest }: PraiseFacts): Praise {
  if (workouts === 1) return { title: t("Your first workout is done!"), body: t("This is where it starts. From here on, you race against yourself."), big: true };
  if (isMilestone(workouts)) return { title: t("{n} workouts done!", { n: workouts }), body: t("One at a time. This is what consistency looks like."), big: true };
  const better = comparisons.filter(isBetter).length;
  const mostWentUp = better > 0 && better * 2 >= comparisons.length;
  if (heaviest) return { title: mostWentUp ? t("You have never trained as well as today!") : t("New weight record!"), body: t("{exercise}: {weight}, the heaviest you have logged.", heaviest), big: true };

  if (better > 1 && better === comparisons.length) return { title: t("You beat yourself in everything!"), body: t("Not one exercise stayed where it was."), big: true };
  if (better > 0 && previousAt !== undefined) {
    const date = fmtDate(previousAt, { day: "numeric", month: "long" });
    if (mostWentUp) return { title: t("You came back better!"), body: tn(better, "You went further in {n} exercise than on {date}. This is how strength is built.", "You went further in {n} exercises than on {date}. This is how strength is built.", { date }), big: false };
    return { title: t("One more step forward!"), body: tn(better, "You went further in {n} exercise than on {date}, and every rep counts.", "You went further in {n} exercises than on {date}, and every rep counts.", { date }), big: false };
  }
  if (comparisons.length > 0) return { title: t("You showed up, and that counts."), body: t("Not every workout goes up. The ones who get there are the ones who come back."), big: false };
  if (fromRoutine && previousAt === undefined) return { title: t("This is your starting point!"), body: t("Next time you do this routine, you will see here what you beat."), big: false };
  return { title: t("One more in the bank!"), big: false };
}
