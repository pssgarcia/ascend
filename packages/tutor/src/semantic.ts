import { checkSwapCompatibility, type ExerciseDefinition } from "@ascend/domain";
import type { EngineProgressionRow, SwapProposalOutput, TrainingContext, TutorOutput } from "./contracts";
import type { GuardrailIssue } from "./guardrails";

// Server-side semantic validation of a parsed coach answer (Contract A, spec section 5). The schema already stops the
// model from emitting anything that looks like a load, a set count or a rep target; this checks what the schema
// cannot: that the ids it cites exist, that no load contradicts the engine, that no lab values are invented, and that
// a swap is wanted and compatible. The model gets one chance to repair hard issues; swaps are dropped, never repaired.

export interface SemanticResult {
  /** The answer to return: identical to the input except that a swap that failed its checks is null. */
  output: TutorOutput;
  /** Problems that make the answer unusable (fabricated evidence, a load that contradicts the engine, invented labs). */
  hard: GuardrailIssue[];
  /** Codes of what was dropped or looked unsupported but did not block the answer. Never text from the model. */
  flags: string[];
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Every free-text field of the answer that reaches the user. */
export function answerTexts(o: TutorOutput): string[] {
  const a = o.analysis;
  return [
    o.message,
    ...(o.followUp ? [o.followUp.question, ...(o.followUp.options ?? [])] : []),
    ...a.insights.map((x) => x.text),
    ...(a.volumeFrequency ? [...a.volumeFrequency.observations.map((x) => x.text), ...a.volumeFrequency.imbalances] : []),
    ...a.potentialIssues.map((x) => x.text),
    ...a.recommendations.map((x) => x.text),
    ...(o.swapProposal ? [o.swapProposal.rationale, ...o.swapProposal.assumptions] : []),
  ];
}

const sentences = (text: string) => text.split(/(?<=[.!?;\n])\s+/).filter(Boolean);

const plain = (s: string) => fold(s).replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The question lives only in followUp: when the last sentence of the message is (a normalized variant of, or contains,
 * or is contained in) that question, it is removed. Never returns an empty message: if nothing else is left, the
 * original is kept.
 */
export function stripRepeatedQuestion(message: string, followUp: { question: string } | null | undefined): string {
  if (!followUp) return message;
  const q = plain(followUp.question);
  const parts = sentences(message.trim());
  if (!q || parts.length < 2) return message;
  const last = plain(parts[parts.length - 1]!);
  const [short, long] = last.length <= q.length ? [last, q] : [q, last];
  if (!last || short.length < 8 || !long.includes(short)) return message;
  return parts.slice(0, -1).join(" ").trim() || message;
}

/** Numbers written before "kg" in a text: "102.5 kg", "102,5kg", "11.800 kg" (thousands separator). */
export function kgMentions(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(\d+(?:[.,]\d+)*)\s*kg\b/gi)) {
    let raw = m[1]!;
    if (/^\d{1,3}(\.\d{3})+$/.test(raw) || /^\d{1,3}(,\d{3})+$/.test(raw)) raw = raw.replace(/[.,]/g, "");
    else raw = raw.replace(",", ".");
    const n = Number(raw);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ids and recorded numbers in the context
// ---------------------------------------------------------------------------

/** Ids the coach may cite: workouts, exercises, routines and routine rows of this context. */
export function contextIds(ctx: TrainingContext): Set<string> {
  const ids = new Set<string>();
  for (const w of ctx.recentWorkouts) ids.add(w.id);
  for (const e of ctx.exercises) {
    ids.add(e.exerciseId);
    for (const s of e.recent) ids.add(s.workoutId);
  }
  for (const r of ctx.routines) {
    ids.add(r.id);
    for (const row of r.exercises) {
      ids.add(row.rowId);
      ids.add(row.exerciseId);
    }
  }
  for (const c of ctx.catalog) ids.add(c.id);
  return ids;
}

function collectNumbers(v: unknown, out: Set<number>): void {
  if (typeof v === "number" && Number.isFinite(v)) out.add(v);
  else if (Array.isArray(v)) for (const x of v) collectNumbers(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) collectNumbers(x, out);
}

/** Every number in the context and the engine output: what a kg value in the answer may legitimately be. */
function recordedNumbers(ctx: TrainingContext, engine: EngineProgressionRow[]): Set<number> {
  const out = new Set<number>();
  collectNumbers({ ...ctx, catalog: undefined, deterministicProgression: undefined }, out);
  collectNumbers(engine, out);
  return out;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.051;
const has = (set: Set<number>, v: number) => [...set].some((x) => near(x, v));

/** Weights recorded or prescribed for one exercise, plus what the engine says for it. */
function exerciseWeights(ctx: TrainingContext, exerciseId: string, rows: EngineProgressionRow[]): Set<number> {
  const out = new Set<number>();
  const ex = ctx.exercises.find((e) => e.exerciseId === exerciseId);
  for (const s of ex?.recent ?? []) {
    collectNumbers([s.topSet?.weightKg, s.minWeightKg, s.e1rmKg], out);
  }
  collectNumbers(ex?.records, out);
  for (const r of ctx.routines) for (const row of r.exercises) if (row.exerciseId === exerciseId) for (const set of row.sets) collectNumbers(set.target.weightKg, out);
  for (const r of rows) if (r.exerciseId === exerciseId) collectNumbers([r.fromKg, r.toKg], out);
  return out;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

type Evidenced = { text: string; evidenceIds: string[] };

function evidencedFields(o: TutorOutput): Array<{ where: string; ids: string[] }> {
  const a = o.analysis;
  const out: Array<{ where: string; ids: string[] }> = [];
  a.insights.forEach((x: Evidenced, i) => out.push({ where: `analysis.insights[${i}]`, ids: x.evidenceIds }));
  a.volumeFrequency?.observations.forEach((x: Evidenced, i) => out.push({ where: `analysis.volumeFrequency.observations[${i}]`, ids: x.evidenceIds }));
  a.potentialIssues.forEach((x: Evidenced, i) => out.push({ where: `analysis.potentialIssues[${i}]`, ids: x.evidenceIds }));
  a.recommendations.forEach((x, i) => out.push({ where: `analysis.recommendations[${i}]`, ids: x.evidenceIds }));
  return out;
}

/** evidenceIds must be ids that appear in the context. A label like "training_context" is not an id. */
function checkEvidenceIds(o: TutorOutput, ctx: TrainingContext, hard: GuardrailIssue[]): void {
  const known = contextIds(ctx);
  for (const f of evidencedFields(o)) {
    const bad = f.ids.filter((id) => !known.has(id));
    if (bad.length) hard.push({ code: "unknown_evidence_id", message: `${f.where}: evidenceIds ${bad.map((b) => JSON.stringify(b)).join(", ")} are not ids from the training context. Cite only workout, exercise, routine or row ids that appear in it.` });
  }
}

/**
 * A load stated for an exercise the engine has a row for must be the engine's. In a sentence naming that exercise, a
 * kg value that is not one of its recorded/engine weights, is not any recorded weight in the context and lies within
 * 25% of the engine's load, reads as a competing prescription. (Heuristic by design: the engine's own numbers are
 * shown to the user separately, and this only decides whether to ask the model to correct itself.)
 */
function checkLoadConflicts(o: TutorOutput, ctx: TrainingContext, rows: EngineProgressionRow[], hard: GuardrailIssue[]): void {
  const recorded = recordedNumbers(ctx, rows);
  const names = new Map<string, string>();
  for (const e of ctx.exercises) names.set(e.exerciseId, e.name);
  for (const r of ctx.routines) for (const row of r.exercises) names.set(row.exerciseId, row.name);
  const reported = new Set<string>();
  for (const text of answerTexts(o)) {
    for (const sentence of sentences(text)) {
      const folded = fold(sentence);
      const values = kgMentions(sentence);
      if (values.length === 0) continue;
      for (const row of rows) {
        const name = names.get(row.exerciseId);
        const ref = row.toKg ?? row.fromKg;
        if (!name || !ref || ref <= 0 || !folded.includes(fold(name))) continue;
        const allowed = exerciseWeights(ctx, row.exerciseId, rows);
        for (const v of values) {
          if (has(allowed, v) || has(recorded, v) || Math.abs(v - ref) / ref > 0.25) continue;
          const key = `${row.rowId}:${v}`;
          if (reported.has(key)) continue;
          reported.add(key);
          hard.push({ code: "load_conflict", message: `"${name}": the text says ${v} kg, but the engine recommends ${row.kind === "hold" ? "holding" : row.kind === "deload" ? "reducing to" : "increasing to"} ${ref} kg. Explain the engine's number; never state another load.` });
        }
      }
    }
  }
}

const LAB_TERMS = [
  "testosteron", "estrogen", "cortisol", "colesterol", "cholesterol", "ldl", "hdl", "triglicer", "glicemia", "glicose", "glucose", "hemoglobina", "hba1c", "ferritina", "insulina", "tsh", "creatinina", "vitamina d", "vitamin d", "pressao arterial", "blood pressure", "gordura corporal", "body fat", "% de gordura", "percentual de gordura", "bf%", "circunferencia", "cintura", "waist", "dobras cutaneas", "skinfold", "bioimpedancia", "exame de sangue", "blood test",
];

/** A lab value or body measurement stated with a number. The profile carries goals, constraints and bodyweight only. */
function checkInventedLabs(o: TutorOutput, hard: GuardrailIssue[]): void {
  for (const text of answerTexts(o)) {
    for (const sentence of sentences(text)) {
      const folded = fold(sentence);
      const term = LAB_TERMS.find((t) => folded.includes(t));
      if (term && /\d/.test(sentence) && !/\?\s*$/.test(sentence.trim())) {
        hard.push({ code: "invented_measurement", message: `A number is stated next to "${term}", but no lab values or body measurements were provided. Do not state values that are not in the training context; ask for them instead.` });
        return;
      }
    }
  }
}

function contextDates(ctx: TrainingContext): Set<string> {
  const dates = new Set<string>([ctx.generatedAt.slice(0, 10)]);
  for (const w of ctx.recentWorkouts) dates.add(w.date);
  for (const e of ctx.exercises) {
    if (e.lastPerformed) dates.add(e.lastPerformed);
    for (const s of e.recent) dates.add(s.date);
    for (const r of Object.values(e.records)) if (r) dates.add(r.date);
  }
  return dates;
}

/** Soft checks: kg values and dates that do not appear in the supplied records (sums and averages are legitimate). */
function softChecks(o: TutorOutput, ctx: TrainingContext, rows: EngineProgressionRow[], flags: string[]): void {
  const recorded = recordedNumbers(ctx, rows);
  const dates = contextDates(ctx);
  let unknownKg = 0;
  let unknownDate = 0;
  for (const text of answerTexts(o)) {
    for (const v of kgMentions(text)) if (!has(recorded, v)) unknownKg++;
    for (const m of text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) if (!dates.has(m[1]!)) unknownDate++;
  }
  if (unknownKg) flags.push(`unverified_kg:${unknownKg}`);
  if (unknownDate) flags.push(`unknown_date:${unknownDate}`);
}

// ---------------------------------------------------------------------------
// Swap
// ---------------------------------------------------------------------------

const SWAP_INTENT = /\b(troc\w*|troqu\w*|substitu\w*|swap\w*|replac\w*|alternativ\w*|variac\w*|variation\w*|em vez|no lugar|instead|sem (equipamento|halter\w*|barra|maquina|polia|banco)|nao tenho|n[aã]o tenho|don'?t have|indispon\w*|unavailable|trocar)\b/i;
const PAIN = /\b(dor|dores|doi|doendo|doeu|machuc\w*|les(a|o)\w*|injur\w*|pain\w*|hurt\w*|incomod\w*|desconforto|discomfort|tendin\w*)\b/i;

/** The user asked for a swap, or the profile states a pain / equipment constraint that makes one reasonable. */
export function swapSolicited(request: string, ctx: Pick<TrainingContext, "profile">): boolean {
  const q = fold(request);
  if (SWAP_INTENT.test(q) || PAIN.test(q)) return true;
  return ctx.profile.constraints.some((c) => PAIN.test(fold(c)) || /\b(equipament|equipment|sem acesso|no access)\b/i.test(fold(c)));
}

/** Exercise definitions the server can reconstruct from the context (it has no catalog of its own). */
function definitionsFromContext(ctx: TrainingContext): Map<string, Pick<ExerciseDefinition, "id" | "kind" | "primaryMuscle" | "equipment" | "archived">> {
  const defs = new Map<string, Pick<ExerciseDefinition, "id" | "kind" | "primaryMuscle" | "equipment" | "archived">>();
  const put = (id: string, kind: string, equipment: string, primaryMuscle: string) =>
    defs.set(id, { id, kind: kind as ExerciseDefinition["kind"], equipment: equipment as ExerciseDefinition["equipment"], primaryMuscle: primaryMuscle as ExerciseDefinition["primaryMuscle"], archived: false });
  for (const c of ctx.catalog) put(c.id, c.kind, c.equipment, c.primaryMuscle);
  for (const e of ctx.exercises) put(e.exerciseId, e.kind, e.equipment, e.primaryMuscle);
  return defs;
}

/** Why a swap proposal cannot stand, from the context alone; empty when it can. The app checks again with its own data. */
export function swapIssues(swap: SwapProposalOutput, ctx: TrainingContext): string[] {
  const routine = ctx.routines.find((r) => r.id === swap.routineId);
  if (!routine) return ["unknown_routine"];
  const row = routine.exercises.find((e) => e.rowId === swap.rowId);
  if (!row) return ["unknown_row"];
  if (row.exerciseId !== swap.currentExerciseId) return ["current_mismatch"];
  const defs = definitionsFromContext(ctx);
  const current = defs.get(row.exerciseId);
  const proposed = defs.get(swap.proposedExerciseId);
  if (!proposed) return ["unknown_exercise"];
  if (!current) return ["current_unverifiable"];
  const used = new Set<string>([...ctx.routines.flatMap((r) => r.exercises.map((e) => e.exerciseId)), ...ctx.exercises.map((e) => e.exerciseId)]);
  return checkSwapCompatibility({ current, proposed, availableEquipment: ctx.profile.availableEquipment, usedExerciseIds: used }).map((i) => i.code);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Validates a parsed coach answer against the context it was produced from. `rows` is the engine output the answer
 * must agree with (recomputed by the server, never taken from the request).
 */
export function validateCoachOutput(output: TutorOutput, ctx: TrainingContext, request: string, rows: EngineProgressionRow[] = ctx.deterministicProgression.recommendations): SemanticResult {
  const hard: GuardrailIssue[] = [];
  const flags: string[] = [];
  checkEvidenceIds(output, ctx, hard);
  checkLoadConflicts(output, ctx, rows, hard);
  checkInventedLabs(output, hard);
  softChecks(output, ctx, rows, flags);

  let result: TutorOutput = { ...output, message: stripRepeatedQuestion(output.message, output.followUp) };
  if (output.swapProposal) {
    if (!swapSolicited(request, ctx)) {
      flags.push("swap_dropped:unsolicited");
      result = { ...result, swapProposal: null };
    } else {
      const issues = swapIssues(output.swapProposal, ctx);
      if (issues.length) {
        flags.push(...issues.map((c) => `swap_dropped:${c}`));
        result = { ...result, swapProposal: null };
      }
    }
  }
  return { output: result, hard, flags };
}
