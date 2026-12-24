import { checkSwapCompatibility, type ExerciseDefinition } from "@ascend/domain";
import { answerMessage } from "./answer";
import { EMPTY_LEGACY_ANALYSIS, MAX_ITEMS, type AnswerBody, type ChatTurn, type ModelAnswer, type ReplyContext, type SwapProposalOutput, type TrainingContext, type TutorOutput } from "./contracts";
import { ITEM_KINDS, buildFacts, fillReferences, withoutReferences, type CoachFacts, type Fact } from "./facts";
import type { GuardrailIssue } from "./guardrails";
import { mentionsPain, painOnRecord, requiredWarning, saidByPerson } from "./safety";
import { fold, hasTypedLoad, internalWording } from "./wording";

// Server-side checks of a parsed coach answer (Contract A), and the step that turns it into what the app shows: cited
// facts become text, the list gets its order and size, and the warnings the person is owed are added. The model gets one
// chance to repair hard issues; swaps are dropped, never repaired.

export interface SemanticResult {
  /** The answer to return, with every number written by the server; a swap that failed its checks is null. */
  output: TutorOutput;
  /** Problems that make the answer unusable (a load typed by hand, a fact or id that does not exist, invented labs). */
  hard: GuardrailIssue[];
  /** Codes of what was dropped or looked off but did not block the answer. Never text from the model. */
  flags: string[];
}

/** Every free-text field the model wrote that reaches the user. */
export function modelTexts(o: ModelAnswer): string[] {
  return [
    ...(o.caution ? [o.caution] : []),
    o.conclusion,
    ...o.items.flatMap((i) => (i.reason ? [i.reason] : [])),
    ...(o.nextStep ? [o.nextStep] : []),
    ...(o.followUp ? [o.followUp.question, ...(o.followUp.options ?? [])] : []),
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

const LAB_TERMS = [
  "testosteron", "estrogen", "cortisol", "colesterol", "cholesterol", "ldl", "hdl", "triglicer", "glicemia", "glicose", "glucose", "hemoglobina", "hba1c", "ferritina", "insulina", "tsh", "creatinina", "vitamina d", "vitamin d", "pressao arterial", "blood pressure", "gordura corporal", "body fat", "% de gordura", "percentual de gordura", "bf%", "circunferencia", "cintura", "waist", "dobras cutaneas", "skinfold", "bioimpedancia", "exame de sangue", "blood test",
];

/** A lab value or body measurement stated with a number. The profile carries goals, constraints and bodyweight only. */
function checkInventedLabs(o: ModelAnswer, hard: GuardrailIssue[]): void {
  for (const text of modelTexts(o)) {
    for (const sentence of sentences(text)) {
      const folded = fold(sentence);
      const term = LAB_TERMS.find((t) => folded.includes(t));
      if (term && /\d/.test(withoutReferences(sentence)) && !/\?\s*$/.test(sentence.trim())) {
        hard.push({ code: "invented_measurement", message: `A number is stated next to "${term}", but no lab values or body measurements were provided. Do not state values that are not in the training context; ask for them instead.` });
        return;
      }
    }
  }
}

const SWAP_INTENT = /\b(troc\w*|troqu\w*|substitu\w*|swap\w*|replac\w*|alternativ\w*|variac\w*|variation\w*|em vez|no lugar|instead|sem (equipamento|halter\w*|barra|maquina|polia|banco)|nao tenho|n[aã]o tenho|don'?t have|indispon\w*|unavailable|trocar)\b/i;

/** The user asked for a swap, or the profile states a pain / equipment constraint that makes one reasonable. */
export function swapSolicited(request: string, ctx: Pick<TrainingContext, "profile">): boolean {
  const q = fold(request);
  if (SWAP_INTENT.test(q) || mentionsPain(q)) return true;
  return ctx.profile.constraints.some((c) => mentionsPain(fold(c)) || /\b(equipament|equipment|sem acesso|no access)\b/i.test(fold(c)));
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

/** The model has no list markup to use: what it leaves anyway would be drawn as typed. */
const withoutMarkup = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/^\s*(?:[-•*#]+\s+)+/, "").replace(/\s+/g, " ").trim();
const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The person asked for every exercise, so the list is not cut to its usual size. */
const wantsAll = (request: string) => /\b(todos|todas|cada|completa|inteir[ao]|all|every|each|whole|entire)\b/.test(fold(request));

/** Names in a text, to know which exercises an answer is about beyond its list. */
function namedExercises(text: string, ctx: TrainingContext): string[] {
  const folded = fold(text);
  const names = [...ctx.exercises.map((e) => [e.exerciseId, e.name] as const), ...ctx.routines.flatMap((r) => r.exercises.map((e) => [e.exerciseId, e.name] as const))];
  return names.filter(([, name]) => folded.includes(fold(name).replace(/\s*\(.*\)$/, ""))).map(([id]) => id);
}

/** The list: known facts once each, trends in order of evolution, and at most five lines unless all were asked for. */
function buildItems(o: ModelAnswer, facts: CoachFacts, request: string, hard: GuardrailIssue[], flags: string[]): { items: AnswerBody["items"]; used: Fact[] } {
  const lines: Array<{ fact: Fact; reason: string | null }> = [];
  for (const [i, item] of o.items.entries()) {
    const fact = facts.byId.get(item.fact.replace(/[[\]\s]/g, ""));
    if (!fact) {
      hard.push({ code: "unknown_fact", message: `items[${i}]: there is no fact ${JSON.stringify(item.fact)}. Use only ids listed in the facts.` });
      continue;
    }
    if (!ITEM_KINDS.has(fact.kind)) flags.push("item_dropped:kind");
    else if (!lines.some((l) => l.fact.id === fact.id)) {
      // The reason of the next workout is always the recorded one; elsewhere a reason with typed numbers gives way to it.
      let reason = fact.kind === "next" ? null : item.reason;
      if (reason) {
        const filled = fillReferences(reason, facts);
        if (filled.unknown.length || hasTypedLoad(withoutReferences(reason))) {
          flags.push("reason_dropped");
          reason = null;
        } else reason = filled.text;
      }
      const text = withoutMarkup(reason ?? fact.why ?? "");
      lines.push({ fact, reason: text ? capitalized(text) : null });
    }
  }
  const trends = lines.filter((l) => l.fact.rank !== undefined).sort((a, b) => a.fact.rank! - b.fact.rank!);
  const ordered = lines.map((l) => (l.fact.rank === undefined ? l : trends.shift()!));
  if (ordered.length > MAX_ITEMS && !wantsAll(request)) flags.push("items_trimmed");
  const kept = wantsAll(request) ? ordered : ordered.slice(0, MAX_ITEMS);
  return { items: kept.map(({ fact, reason }) => ({ title: fact.title, value: fact.value, reason, exerciseId: fact.exerciseId ?? null })), used: kept.map((l) => l.fact) };
}

export interface CheckInput {
  ctx: TrainingContext;
  request: string;
  /** Earlier turns: pain the person mentioned in them still counts. */
  history?: ChatTurn[];
  replyContext?: ReplyContext;
  facts?: CoachFacts;
}

/** Checks a parsed answer against the context it was produced from and renders it for the app. */
export function validateCoachOutput(raw: ModelAnswer, { ctx, request, history = [], replyContext, facts = buildFacts(ctx) }: CheckInput): SemanticResult {
  const hard: GuardrailIssue[] = [];
  const flags: string[] = [];

  const known = contextIds(ctx);
  const bad = raw.evidenceIds.filter((id) => !known.has(id) && !facts.byId.has(id));
  if (bad.length) hard.push({ code: "unknown_evidence_id", message: `evidenceIds ${bad.map((b) => JSON.stringify(b)).join(", ")} are not ids from the training context. Cite only workout, exercise, routine or row ids that appear in it.` });
  checkInventedLabs(raw, hard);

  const { items, used } = buildItems(raw, facts, request, hard, flags);
  const cited: Fact[] = [...used];
  const write = (field: string, text: string): string => {
    if (hasTypedLoad(withoutReferences(text))) hard.push({ code: "typed_load", message: `${field}: a load or a number of reps is written by hand. Never type them: cite the fact that has them, like [[N1.load]] or [[T1]], or leave the number out.` });
    const filled = fillReferences(text, facts);
    if (filled.unknown.length) hard.push({ code: "unknown_fact", message: `${field}: ${filled.unknown.join(", ")} is not a fact, or not a piece it has. Use only the ids and forms listed in the facts.` });
    cited.push(...filled.cited);
    return capitalized(withoutMarkup(filled.text));
  };
  const optional = (field: string, text: string | null) => (text?.trim() ? write(field, text) : null);

  const said = saidByPerson(history, request, replyContext);
  const written = optional("caution", raw.caution);
  // The field is for the person's own pain or injury, not a place for general alerts.
  const caution = written && painOnRecord(said, ctx) ? written : null;
  if (written && !caution) flags.push("caution_dropped");
  const conclusion = write("conclusion", raw.conclusion);
  if (!conclusion) hard.push({ code: "empty_conclusion", message: "conclusion is empty. Answer the question in one sentence." });
  const step = optional("nextStep", raw.nextStep);
  const nextStep = raw.followUp ? null : step;
  if (raw.followUp) for (const text of [raw.followUp.question, ...(raw.followUp.options ?? [])]) if (hasTypedLoad(text) || text.includes("[[")) hard.push({ code: "typed_load", message: "followUp: no loads, reps or fact references in the question or its options." });

  let swap = raw.swapProposal;
  if (swap) {
    const issues = swapSolicited(request, ctx) ? swapIssues(swap, ctx) : ["unsolicited"];
    if (issues.length) {
      flags.push(...issues.map((c) => `swap_dropped:${c}`));
      swap = null;
    } else swap = { ...swap, rationale: write("swapProposal.rationale", swap.rationale), assumptions: swap.assumptions.map((a) => write("swapProposal.assumptions", a)) };
  }

  const prose = [conclusion, nextStep, caution].filter((x): x is string => x !== null);
  const exerciseIds = new Set([...cited.flatMap((f) => (f.exerciseId ? [f.exerciseId] : [])), ...prose.flatMap((text) => namedExercises(text, ctx)), ...(swap ? [swap.currentExerciseId, swap.proposedExerciseId] : [])]);
  const warning = requiredWarning(said, ctx, { exerciseIds, muscleGroups: new Set(cited.flatMap((f) => (f.muscleGroup ? [f.muscleGroup] : []))) });
  if (warning && (warning.level === "red_flag" || !caution)) flags.push(`warning_added:${warning.level}`);

  const answer: AnswerBody = {
    caution: warning?.level === "red_flag" ? warning.text : (caution ?? warning?.text ?? null),
    conclusion: stripRepeatedQuestion(conclusion, raw.followUp),
    items,
    nextStep,
  };
  let followUp = raw.followUp;
  if (warning?.now) {
    // Someone who has just described a red flag is told to stop: nothing here may read as a plan to train.
    answer.conclusion = ctx.profile.language === "en" ? "Leave training for after a medical check." : "Deixe o treino para depois da avaliação médica.";
    answer.items = [];
    answer.nextStep = null;
    followUp = null;
    swap = null;
  }
  const jargon = [...prose, ...items.flatMap((i) => (i.reason ? [i.reason] : [])), ...(raw.followUp ? [raw.followUp.question, ...(raw.followUp.options ?? [])] : []), ...(swap ? [swap.rationale] : [])].some((x) => internalWording(x));
  if (jargon) flags.push("internal_wording");

  return { output: { message: answerMessage(answer), answer, followUp, analysis: EMPTY_LEGACY_ANALYSIS, swapProposal: swap }, hard, flags };
}
