import type { ActiveSession, SetValues } from "@ascend/domain";
import { fmtTime, t } from "../i18n";
import { setSummary } from "../lib/format";
import { exerciseName } from "../lib/names";

type Units = Parameters<typeof setSummary>[2];

export interface WorkoutNotice {
  title: string;
  body: string;
}

/**
 * Text of the ongoing "workout in progress" notification: the next set to do (as Hevy-like apps show it in the
 * notification shade), or the end of the rest. Pure, so it is tested without the notifications module.
 */
export function workoutNotice(
  session: ActiveSession,
  opts: { restEndsAt?: number; placeholder: (i: number, j: number) => SetValues; units: Units },
): WorkoutNotice {
  const i = session.exercises.findIndex((e) => e.sets.some((s) => !s.completed));
  const fallbackTitle = session.title || session.routineRef?.nameAtTime || t("Workout");
  if (i < 0) {
    return { title: fallbackTitle, body: session.exercises.length > 0 ? t("All sets done. Finish when you are ready.") : t("Workout in progress") };
  }
  const ex = session.exercises[i]!;
  const j = ex.sets.findIndex((s) => !s.completed);
  const set = ex.sets[j]!;
  const values = { ...opts.placeholder(i, j), ...definedValues(set.values) };
  const summary = setSummary(ex.exercise.kind, values, opts.units);
  const position = t("Set {n}/{total}", { n: j + 1, total: ex.sets.length });
  const next = summary ? `${position} - ${summary}` : position;
  return {
    title: exerciseName(ex.exercise.exerciseId, ex.exercise.name),
    body: opts.restEndsAt !== undefined ? t("Resting until {time} · next: {set}", { time: fmtTime(opts.restEndsAt), set: next }) : next,
  };
}

function definedValues(v: SetValues): SetValues {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) as SetValues;
}
