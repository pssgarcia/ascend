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

/** One exercise in a proposal preview: the name, a compact set summary ("3 × 8-12") and details (load, rest). */
export interface ExerciseLine {
  name: string;
  sets?: string;
  detail?: string;
  /** What changes for this exercise (edits to an existing routine). */
  changes: string[];
}

/** A proposal grouped by routine: a whole new routine, or the edits to one existing routine. */
export interface ProposalBlock {
  kind: "new" | "edit";
  routine: string;
  /** Folder a new routine goes into (the plan it belongs to). */
  folder?: string;
  exercises: ExerciseLine[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** "3 × 8-12" when the working sets share a target, otherwise "3 sets"; warm-ups are counted apart. */
function setSummary(sets: Array<{ type: string; target: SetTarget }>, rest: number | undefined, ctx: Ctx): Pick<ExerciseLine, "sets" | "detail"> {
  const work = sets.filter((s) => s.type !== "warmup");
  const warm = sets.length - work.length;
  const first = work[0]?.target;
  const uniform = !!first && work.every((s) => same(s.target, first));
  const reps = uniform ? (first.repRange ? `${first.repRange.min}–${first.repRange.max}` : first.reps !== undefined ? String(first.reps) : targetField("durationSeconds", first, ctx) ?? targetField("distanceMeters", first, ctx)) : undefined;
  const detail = [uniform ? targetField("weightKg", first, ctx) : undefined, warm ? tn(warm, "+{n} warm-up", "+{n} warm-ups") : undefined, rest !== undefined ? t("rest {time}", { time: formatClock(rest) }) : undefined].filter(Boolean);
  return { sets: reps ? `${work.length} × ${reps}` : tn(work.length, "{n} set", "{n} sets"), detail: detail.length ? detail.join(" · ") : undefined };
}

/** "Set 2" or "Sets 1-3" for a run of set indexes. */
const setLabel = (from: number, count: number) => (count > 1 ? t("Sets {a}-{b}", { a: from + 1, b: from + count }) : t("Set {n}", { n: from + 1 }));

/** Plain-language preview of a proposal, grouped by routine and exercise, with before -> after where known. */
export function proposalBlocks(changes: RoutineChange[], ctx: Ctx): ProposalBlock[] {
  const blocks: ProposalBlock[] = [];
  const edits = new Map<string, ProposalBlock>();
  // Exercise lines of each edited routine, by row id, so several changes to one exercise share its line.
  const lines = new Map<ProposalBlock, Map<string, ExerciseLine>>();
  const line = (block: ProposalBlock, key: string, make: () => ExerciseLine): ExerciseLine => {
    const rows = lines.get(block) ?? new Map<string, ExerciseLine>();
    lines.set(block, rows);
    const found = rows.get(key);
    if (found) return found;
    const l = make();
    rows.set(key, l);
    block.exercises.push(l);
    return l;
  };

  for (let i = 0; i < changes.length; i++) {
    const c = changes[i]!;
    if (c.op === "create_routine") {
      blocks.push({ kind: "new", routine: c.name, ...(c.folder ? { folder: c.folder } : {}), exercises: c.exercises.map((e) => ({ name: name(ctx, e.exerciseId), ...setSummary(e.sets, e.restSeconds, ctx), changes: [] })) });
      continue;
    }
    const routine = ctx.routines.find((r) => r.id === c.routineId);
    let block = edits.get(c.routineId);
    if (!block) {
      block = { kind: "edit", routine: routine?.name ?? t("routine"), exercises: [] };
      edits.set(c.routineId, block);
      blocks.push(block);
    }
    if (c.op === "add_exercise") {
      line(block, `add:${i}`, () => ({ name: name(ctx, c.exercise.exerciseId), ...setSummary(c.exercise.sets, c.exercise.restSeconds, ctx), changes: [t("New in this routine")] }));
      continue;
    }
    const row = routine?.exercises.find((e) => e.id === c.rowId);
    const ex = line(block, c.rowId, () => ({ name: row ? name(ctx, row.exerciseId) : t("exercise"), changes: [] }));
    switch (c.op) {
      case "set_set_target": {
        // Consecutive sets that get the same target read as one line ("Sets 1-3: 60 kg → 62.5 kg").
        let n = 1;
        while (i + n < changes.length) {
          const x = changes[i + n]!;
          if (x.op === "set_set_target" && x.routineId === c.routineId && x.rowId === c.rowId && x.setIndex === c.setIndex + n && same(x.target, c.target)) n += 1;
          else break;
        }
        ex.changes.push(`${setLabel(c.setIndex, n)}: ${patchText(c.target, row?.sets[c.setIndex]?.target, ctx) || t("update target")}`);
        i += n - 1;
        break;
      }
      case "add_set":
        ex.changes.push(t("Add a set ({type})", { type: L.setType(c.set.type).toLowerCase() }));
        break;
      case "remove_set":
        ex.changes.push(t("Remove set {n}", { n: c.setIndex + 1 }));
        break;
      case "set_rest":
        ex.changes.push(t("Rest {rest}", { rest: `${row ? `${formatClock(row.restSeconds)} → ` : ""}${formatClock(c.restSeconds)}` }));
        break;
      case "swap_exercise":
        ex.changes.push(t("Swap for {exercise}", { exercise: name(ctx, c.newExerciseId) }));
        break;
      case "remove_exercise":
        ex.changes.push(t("Remove from this routine"));
        break;
    }
  }
  return blocks;
}
