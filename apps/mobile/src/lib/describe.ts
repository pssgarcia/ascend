import { formatClock, roundTo, toDisplayDistance, toDisplayWeight, type Routine, type RoutineChange, type SetTarget, type UserProfile } from "@ascend/domain";
import { fmtNum, t, tn } from "../i18n";
import { L } from "../i18n/labels";

interface Ctx {
  routines: Routine[];
  /** Exercise id -> name in the app language. */
  names: Record<string, string>;
  profile: Pick<UserProfile, "weightUnit" | "distanceUnit">;
}

function targetField(key: keyof SetTarget, tg: SetTarget | undefined, ctx: Ctx): string | undefined {
  if (!tg) return undefined;
  switch (key) {
    case "weightKg":
      return tg.weightKg === undefined ? undefined : `${fmtNum(roundTo(toDisplayWeight(tg.weightKg, ctx.profile.weightUnit), 2))} ${ctx.profile.weightUnit}`;
    case "reps":
      return tg.reps === undefined ? undefined : tn(tg.reps, "{n} rep", "{n} reps");
    case "repRange":
      return tg.repRange ? t("{a}-{b} reps", { a: tg.repRange.min, b: tg.repRange.max }) : undefined;
    case "durationSeconds":
      return tg.durationSeconds === undefined ? undefined : formatClock(tg.durationSeconds);
    case "distanceMeters":
      return tg.distanceMeters === undefined ? undefined : `${fmtNum(roundTo(toDisplayDistance(tg.distanceMeters, ctx.profile.distanceUnit), 2))} ${ctx.profile.distanceUnit}`;
    case "rpe":
      return tg.rpe === undefined ? undefined : `RPE ${tg.rpe}`;
    default:
      return undefined;
  }
}

function patchText(target: SetTarget, before: SetTarget | undefined, ctx: Ctx): string {
  const parts: string[] = [];
  for (const key of Object.keys(target) as Array<keyof SetTarget>) {
    const after = targetField(key, target, ctx);
    if (after === undefined) continue;
    const was = targetField(key, before, ctx);
    parts.push(was ? `${was} → ${after}` : after);
  }
  return parts.join(", ");
}

const name = (ctx: Ctx, id: string) => ctx.names[id] ?? id;

/** Plain-language description of one proposed change, with before -> after where the routine is known. */
export function describeChange(c: RoutineChange, ctx: Ctx): string {
  if (c.op === "create_routine") {
    const list = c.exercises.map((e) => `${name(ctx, e.exerciseId)} (${tn(e.sets.length, "{n} set", "{n} sets")})`).join(", ");
    return t('Create routine "{name}": {list}', { name: c.name, list });
  }
  const routine = ctx.routines.find((r) => r.id === c.routineId);
  const rname = routine?.name ?? t("routine");
  if (c.op === "add_exercise") {
    return t("{routine}: add {exercise} ({sets}, rest {rest})", { routine: rname, exercise: name(ctx, c.exercise.exerciseId), sets: tn(c.exercise.sets.length, "{n} set", "{n} sets"), rest: formatClock(c.exercise.restSeconds) });
  }
  const row = routine?.exercises.find((e) => e.id === c.rowId);
  const ex = row ? name(ctx, row.exerciseId) : t("exercise");
  switch (c.op) {
    case "set_set_target": {
      const before = row?.sets[c.setIndex]?.target;
      return `${rname} · ${ex} · ${t("set {n}", { n: c.setIndex + 1 })}: ${patchText(c.target, before, ctx) || t("update target")}`;
    }
    case "add_set":
      return t("{routine} · {exercise}: add a set ({type})", { routine: rname, exercise: ex, type: L.setType(c.set.type).toLowerCase() });
    case "remove_set":
      return t("{routine} · {exercise}: remove set {n}", { routine: rname, exercise: ex, n: c.setIndex + 1 });
    case "set_rest":
      return t("{routine} · {exercise}: rest {rest}", { routine: rname, exercise: ex, rest: `${row ? `${formatClock(row.restSeconds)} → ` : ""}${formatClock(c.restSeconds)}` });
    case "swap_exercise":
      return t("{routine} · swap {a} for {b}", { routine: rname, a: ex, b: name(ctx, c.newExerciseId) });
    case "remove_exercise":
      return t("{routine}: remove {exercise}", { routine: rname, exercise: ex });
  }
}

/** Groups consecutive identical set-target changes on one exercise to keep long proposals readable. */
export function describeChanges(changes: RoutineChange[], ctx: Ctx): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < changes.length) {
    const c = changes[i]!;
    if (c.op === "set_set_target") {
      let n = 0;
      while (i + n < changes.length) {
        const x = changes[i + n]!;
        if (x.op === "set_set_target" && x.routineId === c.routineId && x.rowId === c.rowId && JSON.stringify(x.target) === JSON.stringify(c.target)) n += 1;
        else break;
      }
      if (n > 1) {
        const routine = ctx.routines.find((r) => r.id === c.routineId);
        const row = routine?.exercises.find((e) => e.id === c.rowId);
        const ex = row ? name(ctx, row.exerciseId) : t("exercise");
        out.push(`${routine?.name ?? t("routine")} · ${ex} · ${tn(n, "{n} set", "{n} sets")}: ${patchText(c.target, row?.sets[c.setIndex]?.target, ctx)}`);
        i += n;
        continue;
      }
    }
    out.push(describeChange(c, ctx));
    i += 1;
  }
  return out;
}
