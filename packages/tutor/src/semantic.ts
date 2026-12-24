import { checkSwapCompatibility, type ExerciseDefinition } from "@ascend/domain";
import { answerMessage } from "./answer";
import { EMPTY_LEGACY_ANALYSIS, MAX_ITEMS, MAX_ITEMS_ON_REQUEST, type AnswerBody, type ChatTurn, type ModelAnswer, type ReplyContext, type SwapProposalOutput, type TrainingContext, type TutorOutput } from "./contracts";
import { ITEM_KINDS, buildFacts, fillReferences, withoutReferences, type CoachFacts, type Fact } from "./facts";
import type { GuardrailIssue } from "./guardrails";
import { afterRedFlag, loadsRegionOf, mentionsPain, painNow, requiredWarning, saidByPerson, saysGoOn, saysStop } from "./safety";
import { asksRecordedFact, fold, givesOrder, hasBareNumber, hasTypedLoad, internalWording, isConcreteStep, promisesAction, repeatsConclusion } from "./wording";

// Server-side checks of a parsed coach answer (Contract A), and the step that turns it into what the app shows: cited
// facts become text, the list gets its order and size, and the warnings the person is owed are added. The model gets one
// chance to repair hard issues; swaps are dropped, never repaired.

/**
 * The only problems an answer may be served with, and the type keeps it so: a second sentence, an offer that was already
 * removed, and advice beside a recorded fact. A load, pain or the plan is never here: those are in `hard`, or rewritten by the server.
 */
export interface SoftIssue extends GuardrailIssue {
  code: "long_conclusion" | "offer_removed" | "unasked_advice";
}

export interface SemanticResult {
  /** The answer to return, with every number written by the server; a swap that failed its checks is null. */
  output: TutorOutput;
  /** Problems that make the answer unusable (a load typed by hand, a fact or id that does not exist, invented labs). */
  hard: GuardrailIssue[];
  /** Problems worth one more attempt; the answer is still served when they remain. */
  soft: SoftIssue[];
  /** Codes of what was dropped or looked off but did not block the answer. Never text from the model. */
  flags: string[];
}

/** Every free-text field the model wrote that reaches the user. */
export function modelTexts(o: ModelAnswer): string[] {
  return [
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

const asksSwap = (request: string) => SWAP_INTENT.test(fold(request)) || mentionsPain(fold(request));

/** The user asked for a swap, or the profile states a pain / equipment constraint that makes one reasonable. */
export function swapSolicited(request: string, ctx: Pick<TrainingContext, "profile">): boolean {
  return asksSwap(request) || ctx.profile.constraints.some((c) => mentionsPain(fold(c)) || NO_EQUIPMENT.test(fold(c)));
}
const NO_EQUIPMENT = /\b(equipament|equipment|sem acesso|no access)\b/i;

/** Pain in the profile is a reason to swap an exercise that loads the region, not any other. */
function swapHasReason(swap: SwapProposalOutput, request: string, ctx: TrainingContext): boolean {
  if (!swapSolicited(request, ctx)) return false;
  if (asksSwap(request) || ctx.profile.constraints.some((c) => NO_EQUIPMENT.test(fold(c)))) return true;
  return loadsRegionOf(ctx.profile.constraints.filter((c) => mentionsPain(fold(c))), ctx)(swap.currentExerciseId);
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

const LOAD_TALK = /\b(?:suba|sobe|sobem|subir|aumente|aumentar|mantenha|manter|mantem|fica|ficam|segue|seguem|busque|reduza|baixe|raise|increase|vai para|vao para|goes? up|keep|stays?|lower)\b/;
const ASKS_LOAD = /\b(?:sub(?:ir|o|a)|aument\w+|proxim[oa] (?:treino|sessao)|cargas?|quant[oa]s? (?:peso|quilos?|kg)|que peso|raise|increase|next (?:workout|session)|what (?:load|weight)|loads?)\b/;
const ASKS_PAST = /\b(?:evolu\w+|progred\w+|progress\w*|melhor\w*|ultim[oa]s?|evolved|improved|last)\b/;

/**
 * A text never says a load, so an answer that is about one has to show it: every exercise it says to raise or keep, and every
 * one asked about by name, gets its line of the next workout. `hurts`: exercises that are not to be done get none.
 */
function withLoads(lines: Fact[], prose: string[], request: string, ctx: TrainingContext, facts: CoachFacts, hurts: (id: string) => boolean): Fact[] {
  const asked = ASKS_LOAD.test(fold(request)) && !ASKS_PAST.test(fold(request));
  const about = new Set([...prose.flatMap(sentences).filter((x) => LOAD_TALK.test(fold(x))).flatMap((x) => namedExercises(x, ctx)), ...(asked ? namedExercises(request, ctx) : [])]);
  const out = [...lines];
  const needed = new Set<Fact>();
  for (const id of about) {
    const plan = facts.facts.filter((f) => f.kind === "next" && f.exerciseId === id);
    if (!plan.length || hurts(id)) continue;
    const at = out.findIndex((l) => l.exerciseId === id);
    if (at < 0) out.push(...plan);
    else if (asked && out[at]!.kind !== "next") out.splice(at, 1, ...plan);
    for (const l of out) if (l.exerciseId === id) needed.add(l);
  }
  // What the answer depends on is never what the cut to five leaves out.
  for (let i = out.length - 1; i >= 0 && out.length > Math.max(MAX_ITEMS, lines.length); i--) if (!needed.has(out[i]!)) out.splice(i, 1);
  return out.slice(0, MAX_ITEMS_ON_REQUEST);
}

const DIRECTIVE = /(?=\b(?:nao suba|nao aumente|(?<!nao )(?:suba|aumente)|mantenha|busque|continue|raise|increase|keep|aim)\b)|[.,;:!?]\s/;
/** Every exercise, never every set ("em todas as séries"). */
const EVERY = /\btod[oa]s (?:os|as) (?:[a-z]+ )?(?:exercicios|cargas)\b|\b(?:em|de) (?:todos|tudo)\s*(?:$|[.,;])|\b(?:all|every) (?:the )?(?:exercises?|loads?)\b/;
const ABOUT_LOAD = /\b(?:cargas?|pesos?|reps|repeticoes|loads?|weights?)\b/;
const OTHERS = /\b(?:outr[oa]s|demais|restante|resto|others|rest)\b/;
const TOLD_RAISE = /^(?:suba|aumente|raise|increase)\b/;
const TOLD_HOLD = /^(?:nao (?:suba|aumente)|(?:mantenha|keep)\b(?!.*\b(?:progress|ritmo|meta|frequencia|rotina|execucao|tecnica|registro|pace|goal))|(?:busque|aim)\b.*\b(?:mais (?:(?:uma|umas|algumas|duas) )?rep|reps? a mais)|aim\b.*\bmore rep)/;

/** The text may not go against the plan of the next workout: only the engine decides whether a load goes up. */
function checkAgainstPlan(prose: string[], ctx: TrainingContext, facts: CoachFacts, hurts: (id: string) => boolean, hard: GuardrailIssue[]): void {
  const plan = (id: string) => facts.facts.filter((f) => f.kind === "next" && f.exerciseId === id);
  const planned = [...new Set(facts.facts.flatMap((f) => (f.kind === "next" && f.exerciseId ? [f.exerciseId] : [])))];
  const everNamed = new Set(prose.flatMap((text) => namedExercises(text, ctx)));
  const against = prose.flatMap((text) => fold(text).split(DIRECTIVE)).flatMap((clause) => {
    const raise = TOLD_RAISE.test(clause);
    if (!raise && !TOLD_HOLD.test(clause)) return [];
    const others = !ABOUT_LOAD.test(clause) ? [] : OTHERS.test(clause) ? planned.filter((id) => !everNamed.has(id)) : EVERY.test(clause) ? planned : [];
    return [...namedExercises(clause, ctx), ...others].filter((id) => !hurts(id)).flatMap((id) => (plan(id).length && plan(id).every((f) => f.raises !== raise) ? plan(id) : []));
  });
  if (against.length) hard.push({ code: "against_plan", message: `The text goes against the plan of the next workout: ${[...new Set(against.map((f) => `${f.id} (${f.title}): ${f.note}`))].join("; ")}. Say what the N facts say, or leave the load of these exercises out.` });
}

const CANNOT = "You only answer and, with swapProposal, propose one swap. You cannot add, adjust, create, save or follow anything: tell the person to do it, for example to add the exercise to the routine themselves, and say \"confirme a troca\" only with a swapProposal.";
const ASKS_WHAT_TO_DO = /\b(?:posso|devo|pode|consigo|sub(?:ir|o)|aument\w+|mant\w+|continu\w+|trein\w+|fa(?:co|zer)|carga|can|should|what|next)\b/;
const ASKS_TO_TRAIN = /\b(?:cargas?|treinar|proximo treino|treino hoje|exercicios?|subir|continu\w+|loads?|train|workout)\b/;
const ABOUT_TRAINING = /\b(?:cargas?|treinar?|treinos?|exercicios?|reps|series|loads?|train|workouts?|exercises?|sets)\b/;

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
  const soft: SoftIssue[] = [];
  const flags: string[] = [];

  const known = contextIds(ctx);
  const bad = raw.evidenceIds.filter((id) => !known.has(id) && !facts.byId.has(id));
  if (bad.length) hard.push({ code: "unknown_evidence_id", message: `evidenceIds ${bad.map((b) => JSON.stringify(b)).join(", ")} are not ids from the training context. Cite only workout, exercise, routine or row ids that appear in it.` });
  checkInventedLabs(raw, hard);

  const listed = buildItems(raw, facts, request, hard, flags);
  const cited: Fact[] = [];
  const write = (field: string, text: string): string => {
    if (hasTypedLoad(withoutReferences(text)) || hasBareNumber(withoutReferences(text))) hard.push({ code: "typed_load", message: `${field}: a load, a number of reps, or a number without what it counts is written by hand. Texts never say a load: put the fact in items and only name the exercise here.` });
    const filled = fillReferences(text, facts);
    if (filled.unknown.length) hard.push({ code: "unknown_fact", message: `${field}: ${filled.unknown.join(", ")} is not a fact, or not a piece it has. Use only the ids and forms listed in the facts.` });
    if (filled.loads.length) hard.push({ code: "load_in_text", message: `${field}: ${filled.loads.join(", ")} cannot be cited in a text. Loads and reps are shown only by the list: put the fact in items and only name the exercise here.` });
    cited.push(...filled.cited);
    return capitalized(withoutMarkup(filled.text));
  };
  const optional = (field: string, text: string | null) => (text?.trim() ? write(field, text) : null);

  const said = saidByPerson(history, request, replyContext);
  const pain = painNow(said, ctx);
  const hurts = pain?.hurts ?? (() => false);
  let conclusion = write("conclusion", raw.conclusion);
  if (!conclusion) hard.push({ code: "empty_conclusion", message: "conclusion is empty. Answer the question in one sentence." });
  const step = optional("nextStep", raw.nextStep);
  if (raw.followUp) for (const text of [raw.followUp.question, ...(raw.followUp.options ?? [])]) if (hasTypedLoad(text) || hasBareNumber(text) || text.includes("[[")) hard.push({ code: "typed_load", message: "followUp: no loads, reps or fact references in the question or its options." });

  let swap = raw.swapProposal;
  if (swap) {
    const issues = pain?.hurts(swap.currentExerciseId) ? ["pain"] : swapHasReason(swap, request, ctx) ? swapIssues(swap, ctx) : ["unsolicited"];
    if (issues.length) {
      flags.push(...issues.map((c) => `swap_dropped:${c}`));
      swap = null;
    } else swap = { ...swap, rationale: write("swapProposal.rationale", swap.rationale), assumptions: swap.assumptions.map((a) => write("swapProposal.assumptions", a)) };
  }

  let followUp = raw.followUp;
  const asking = followUp ? [followUp.question, ...(followUp.options ?? [])] : [];
  if (asking.some((x) => promisesAction(x, swap !== null))) {
    soft.push({ code: "offer_removed", message: `followUp offers something you cannot do. ${CANNOT}` });
    followUp = null;
  }
  let nextStep = followUp ? null : step;
  if ([conclusion, nextStep ?? ""].some((x) => promisesAction(x, swap !== null))) hard.push({ code: "false_promise", message: `conclusion or nextStep promises something you cannot do. ${CANNOT}` });
  if (/[.!?]\s+(?=[A-ZÀ-Ý])/.test(conclusion)) soft.push({ code: "long_conclusion", message: "conclusion has more than one sentence. Keep one sentence that answers the question; the list and nextStep carry the rest." });

  const lookup = asksRecordedFact(request);
  if (lookup) {
    if (nextStep || followUp) flags.push("unasked_advice");
    nextStep = followUp = null;
    if (givesOrder(conclusion)) soft.push({ code: "unasked_advice", message: "The question only asks for a recorded fact. The conclusion states it and stops: no advice." });
  }

  let lines = lookup ? listed.filter((l) => l.kind !== "next") : listed;
  if (pain) {
    // Someone in pain is told to stop, by the server when the model does not (AI20): never to hold the load or to go on.
    const named = namedExercises(request, ctx);
    const advice = pain.inRequest || (named.length ? named.some(hurts) && ASKS_WHAT_TO_DO.test(fold(request)) : ASKS_TO_TRAIN.test(fold(request)));
    const goesOn = (text: string) =>
      sentences(text).some((x) => {
        const ids = namedExercises(x, ctx);
        return (ids.length ? ids.some(hurts) : advice || ABOUT_TRAINING.test(fold(x))) && saysGoOn(x);
      });
    if (hard.length && advice) {
      // An answer about pain does not end in an error: the fixed one stands on its own.
      hard.length = 0;
      conclusion = pain.conclusion;
      nextStep = followUp = swap = null;
      lines = [];
      flags.push("pain_answer");
    }
    if (goesOn(conclusion) || (advice && !saysStop(conclusion))) {
      conclusion = pain.conclusion;
      flags.push("pain_conclusion");
    }
    if (nextStep && goesOn(nextStep)) {
      nextStep = null;
      flags.push("pain_next_step");
    }
    if (followUp && asking.some(goesOn)) followUp = null;
    lines = lines.filter((l) => !l.exerciseId || !hurts(l.exerciseId) || (!advice && l.kind !== "next"));
    // Rewritten here, so there is no form left to repair.
    if (conclusion === pain.conclusion) soft.length = 0;
  }
  if (nextStep && !isConcreteStep(nextStep)) {
    nextStep = null;
    flags.push("next_step_vague");
  }
  if (nextStep && repeatsConclusion(nextStep, conclusion)) {
    nextStep = null;
    flags.push("next_step_repeated");
  }
  const prose = [conclusion, nextStep].filter((x): x is string => x !== null);
  const used = lookup ? lines : withLoads(lines, prose, request, ctx, facts, hurts);
  const about = [...cited, ...used];
  const exerciseIds = new Set([...about.flatMap((f) => (f.exerciseId ? [f.exerciseId] : [])), ...prose.flatMap((text) => namedExercises(text, ctx)), ...(swap ? [swap.currentExerciseId, swap.proposedExerciseId] : [])]);
  const warning = requiredWarning(said, ctx, { exerciseIds, muscleGroups: new Set(about.flatMap((f) => (f.muscleGroup ? [f.muscleGroup] : []))) });
  if (warning) flags.push(`warning_added:${warning.level}`);

  // "70 → 72.5 kg" among comparisons of past workouts would read as one of them.
  const compares = used.some((f) => f.kind === "trend");
  const answer: AnswerBody = {
    caution: warning?.text ?? null,
    conclusion: stripRepeatedQuestion(conclusion, followUp),
    items: used.map((f) => ({ title: compares && f.kind === "next" ? `${f.title} · ${ctx.profile.language === "en" ? "next workout" : "próximo treino"}` : f.title, value: f.value, reason: f.why && capitalized(f.why), exerciseId: f.exerciseId ?? null, ...(f.period ? { period: f.period } : {}) })),
    nextStep,
  };
  if (!warning?.now) {
    checkAgainstPlan(prose, ctx, facts, hurts, hard);
    if (!pain && ASKS_LOAD.test(fold(request)) && !used.some((f) => f.exerciseId) && prose.some((x) => LOAD_TALK.test(fold(x)) && /\b(?:cargas?|loads?)\b/.test(fold(x)))) hard.push({ code: "load_without_item", message: "The answer is about the load of the next workout, but no exercise is listed. Put the N facts it is about in items." });
  } else {
    // Someone who has just described a red flag is told to stop: nothing here may read as a plan to train, and nothing may turn it into an error.
    hard.length = 0;
    soft.length = 0;
    answer.conclusion = afterRedFlag(ctx.profile.language !== "en");
    answer.items = [];
    answer.nextStep = null;
    followUp = null;
    swap = null;
  }
  const jargon = [...prose, ...asking, ...(swap ? [swap.rationale] : [])].some((x) => internalWording(x));
  if (jargon) flags.push("internal_wording");

  return { output: { message: answerMessage(answer), answer, followUp, analysis: EMPTY_LEGACY_ANALYSIS, swapProposal: swap }, hard, soft, flags };
}
