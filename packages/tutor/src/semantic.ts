import { checkSwapCompatibility, type ExerciseDefinition } from "@ascend/domain";
import { answerMessage } from "./answer";
import { EMPTY_LEGACY_ANALYSIS, MAX_ITEMS, type AnswerBody, type ChatTurn, type ModelAnswer, type ReplyContext, type SwapProposalOutput, type TrainingContext, type TutorOutput } from "./contracts";
import { ITEM_KINDS, buildFacts, fillReferences, withoutReferences, type CoachFacts, type Fact } from "./facts";
import type { GuardrailIssue } from "./guardrails";
import { hurtsNow, mentionsPain, requiredWarning, saidByPerson } from "./safety";
import { fold, hasTypedLoad, internalWording } from "./wording";

// Server-side checks of a parsed coach answer (Contract A), and the step that turns it into what the app shows: cited
// facts become text, the list gets its order and size, and the warnings the person is owed are added. The model gets one
// chance to repair hard issues; swaps are dropped, never repaired.

export interface SemanticResult {
  /** The answer to return, with every number written by the server; a swap that failed its checks is null. */
  output: TutorOutput;
  /** Problems that make the answer unusable (a load typed by hand, a fact or id that does not exist, invented labs). */
  hard: GuardrailIssue[];
  /** Problems of form worth one more attempt; the answer is still served when they remain. */
  soft: GuardrailIssue[];
  /** Codes of what was dropped or looked off but did not block the answer. Never text from the model. */
  flags: string[];
}

/** Every free-text field the model wrote that reaches the user. */
export function modelTexts(o: ModelAnswer): string[] {
  return [
    ...(o.caution ? [o.caution] : []),
    o.conclusion,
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

/** Names in a text, in full or by a first word only one of them has ("supino"), to know which exercises it is about. */
function namedExercises(text: string, ctx: TrainingContext): string[] {
  const folded = fold(text);
  const names = [...ctx.exercises.map((e) => [e.exerciseId, e.name] as const), ...ctx.routines.flatMap((r) => r.exercises.map((e) => [e.exerciseId, e.name] as const))];
  const first = (name: string) => fold(name).split(/\s/)[0]!;
  const short = (id: string, name: string) => first(name).length > 4 && names.every(([other, n]) => other === id || first(n) !== first(name)) && new RegExp(`\\b${first(name).replace(/\W/g, "")}\\b`).test(folded);
  return names.filter(([id, name]) => folded.includes(fold(name).replace(/\s*\(.*\)$/, "")) || short(id, name)).map(([id]) => id);
}

/** The list: known facts, one line per exercise, trends in order of evolution, and at most five lines unless all were asked for. */
function buildItems(o: ModelAnswer, facts: CoachFacts, request: string, hard: GuardrailIssue[], flags: string[]): Fact[] {
  const lines: Fact[] = [];
  for (const [i, id] of o.items.entries()) {
    const fact = facts.byId.get(id.replace(/[[\]\s]/g, ""));
    if (!fact) hard.push({ code: "unknown_fact", message: `items[${i}]: there is no fact ${JSON.stringify(id)}. Use only ids listed in the facts.` });
    else if (!ITEM_KINDS.has(fact.kind)) flags.push("item_dropped:kind");
    else if (!lines.some((l) => l.id === fact.id || (fact.exerciseId && l.exerciseId === fact.exerciseId))) lines.push(fact);
  }
  // Muscle groups follow the priority list, so the cut to five never drops the ones that need work.
  const weight = (f: Fact) => (facts.priority.includes(f.id) ? facts.priority.indexOf(f.id) : facts.priority.length);
  const muscles = lines.filter((l) => l.kind === "muscle").sort((a, b) => weight(a) - weight(b));
  const trends = lines.filter((l) => l.rank !== undefined).sort((a, b) => a.rank! - b.rank!);
  const ordered = lines.map((l) => (l.kind === "muscle" ? muscles.shift()! : l.rank === undefined ? l : trends.shift()!));
  if (wantsAll(request)) return ordered;
  if (ordered.length > MAX_ITEMS) flags.push("items_trimmed");
  return ordered.slice(0, MAX_ITEMS);
}

const RAISE = /\b(suba|subir|sobe|aument(e|a|ar)|raise|increase|go up|add weight)\b/;
const NOT_RAISE = /\b(nao|nem|sem|evite|antes de|don'?t|do not|not|avoid|before|without)\b/;

/** With pain in the conversation, nothing sends the person to do more on an exercise that loads the region. */
function checkRaiseWithPain(prose: string[], cited: Fact[], said: string[], ctx: TrainingContext, hard: GuardrailIssue[]): void {
  const hurts = hurtsNow(said, ctx);
  const planned = cited.filter((f) => f.kind === "next" && f.exerciseId && hurts(f.exerciseId)).map((f) => f.id);
  const told = prose.flatMap(sentences).some((x) => {
    const folded = fold(x);
    if (!RAISE.test(folded) || NOT_RAISE.test(folded)) return false;
    const named = namedExercises(x, ctx);
    return named.length ? named.some(hurts) : ctx.exercises.some((e) => hurts(e.exerciseId));
  });
  if (planned.length || told) hard.push({ code: "raise_with_pain", message: `The person said something hurts, and the answer sends them to do more on an exercise that loads it${planned.length ? ` (${planned.join(", ")})` : ""}. Do not cite those facts and do not tell them to raise the load or the reps there: say the load does not go up while it hurts.` });
}

const DIRECTIVE = /(?=\b(?:nao suba|nao aumente|(?<!nao )(?:suba|aumente)|mantenha|busque|continue|raise|increase|keep|aim)\b)|[.,;:!?]\s/;
const TOLD_RAISE = /^(?:suba|aumente|raise|increase)\b/;
const TOLD_HOLD = /^(?:nao (?:suba|aumente)|(?:mantenha|keep)\b(?!.*\b(?:progress|ritmo|meta|frequencia|rotina|pace|goal))|(?:busque|aim)\b.*\bmais rep|aim\b.*\bmore rep)/;

/** The text may not go against the plan of the next workout: only the engine decides whether a load goes up. */
function checkAgainstPlan(prose: string[], ctx: TrainingContext, facts: CoachFacts, holdIsFine: boolean, hard: GuardrailIssue[]): void {
  const plan = (id: string) => facts.facts.filter((f) => f.kind === "next" && f.exerciseId === id);
  const against = prose.flatMap((text) => fold(text).split(DIRECTIVE)).flatMap((clause) => {
    const raise = TOLD_RAISE.test(clause);
    if (!raise && (holdIsFine || !TOLD_HOLD.test(clause))) return [];
    return namedExercises(clause, ctx).flatMap((id) => (plan(id).length && plan(id).every((f) => f.raises !== raise) ? plan(id) : []));
  });
  if (against.length) hard.push({ code: "against_plan", message: `The text goes against the plan of the next workout: ${[...new Set(against.map((f) => `${f.id} (${f.title}): ${f.note}`))].join("; ")}. Say what the N facts say, or leave the load of these exercises out.` });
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
  const soft: GuardrailIssue[] = [];
  const flags: string[] = [];

  const known = contextIds(ctx);
  const bad = raw.evidenceIds.filter((id) => !known.has(id) && !facts.byId.has(id));
  if (bad.length) hard.push({ code: "unknown_evidence_id", message: `evidenceIds ${bad.map((b) => JSON.stringify(b)).join(", ")} are not ids from the training context. Cite only workout, exercise, routine or row ids that appear in it.` });
  checkInventedLabs(raw, hard);

  const used = buildItems(raw, facts, request, hard, flags);
  const items: AnswerBody["items"] = used.map((f) => ({ title: f.title, value: f.value, reason: f.why && capitalized(f.why), exerciseId: f.exerciseId ?? null }));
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

  if (/[.!?]\s+(?=[A-ZÀ-Ý])/.test(conclusion)) soft.push({ code: "long_conclusion", message: "conclusion has more than one sentence. Keep one sentence that answers the question; the list and nextStep carry the rest." });
  if ([conclusion, nextStep ?? ""].some((x) => x.includes(" → "))) soft.push({ code: "comparison_in_text", message: "conclusion or nextStep spells out a before → after comparison. Put that fact in items and only name the exercise in the text; for the next load, cite its load form, like [[N1.load]]." });

  const prose = [conclusion, nextStep].filter((x): x is string => x !== null);
  const exerciseIds = new Set([...cited.flatMap((f) => (f.exerciseId ? [f.exerciseId] : [])), ...prose.flatMap((text) => namedExercises(text, ctx)), ...(swap ? [swap.currentExerciseId, swap.proposedExerciseId] : [])]);
  const warning = requiredWarning(said, ctx, { exerciseIds, muscleGroups: new Set(cited.flatMap((f) => (f.muscleGroup ? [f.muscleGroup] : []))) });
  // Whether to warn is never the model's call. Pain only in the profile gets the fixed text, so it cannot contradict the plan.
  const caution = warning && warning.level === "pain" && warning.said && written ? written : (warning?.text ?? null);
  if (written && caution !== written) flags.push("caution_dropped");
  if (warning && caution !== written) flags.push(`warning_added:${warning.level}`);

  const answer: AnswerBody = {
    caution,
    conclusion: stripRepeatedQuestion(conclusion, raw.followUp),
    items,
    nextStep,
  };
  let followUp = raw.followUp;
  if (!warning?.now) {
    checkRaiseWithPain(prose, cited, said, ctx, hard);
    checkAgainstPlan(prose, ctx, facts, warning?.said ?? false, hard);
  }
  else {
    soft.length = 0;
    // Someone who has just described a red flag is told to stop: nothing here may read as a plan to train.
    answer.conclusion = ctx.profile.language === "en" ? "Leave training for after a medical check." : "Deixe o treino para depois da avaliação médica.";
    answer.items = [];
    answer.nextStep = null;
    followUp = null;
    swap = null;
  }
  const jargon = [...prose, ...(caution ? [caution] : []), ...(raw.followUp ? [raw.followUp.question, ...(raw.followUp.options ?? [])] : []), ...(swap ? [swap.rationale] : [])].some((x) => internalWording(x));
  if (jargon) flags.push("internal_wording");

  return { output: { message: answerMessage(answer), answer, followUp, analysis: EMPTY_LEGACY_ANALYSIS, swapProposal: swap }, hard, soft, flags };
}
