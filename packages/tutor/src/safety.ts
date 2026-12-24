import type { AnswerBody, ChatTurn, ReplyContext, TrainingContext } from "./contracts";
import { fold } from "./wording";

// When an answer must carry a warning (coach.md AI20). Decided here, not left to the model: pain said in the conversation
// always warns; pain that is only in the profile warns when the answer touches the region, compound lifts included; when
// in doubt, it warns. Red-flag symptoms get a fixed text that tells the person to stop and get care.

const PAIN = /\b(dor|dores|doi|doem|doendo|doeu|doer|dolorid\w*|machu[cq]\w*|les(?:a|o|ion)\w*|injur\w*|pain\w*|hurt\w*|ach(e|es|ing)|incomod\w*|desconforto|discomfort|tendin\w*|bursite|hernia|torc(i|eu|ao)\b|distens\w*|estir(ei|ou|amento)|fisgad\w*)\b/g;
const RED_FLAGS: Array<{ pt: string; en: string; words: RegExp }> = [
  { pt: "dor no peito", en: "chest pain", words: /\b(?:(?:dor|dores|pontada)\s+(?:forte\s+)?no\s+peito|peito\s+doendo|chest pain)/g },
  { pt: "aperto no peito", en: "chest tightness", words: /\b(?:(?:aperto|pressao|queimacao)\s+(?:forte\s+)?no\s+peito|peito\s+(?:apertad\w*|apertando)|chest (?:pressure|tightness))/g },
  { pt: "tontura", en: "dizziness", words: /\b(?:tont(?:ura|uras|o|a)\b|vertigem|dizz\w*|light-?headed\w*)/g },
  { pt: "sensação de desmaio", en: "faintness", words: /\b(?:desmai\w*|faint(?:ed|ing)?\b|passed out)/g },
  { pt: "falta de ar", en: "shortness of breath", words: /\b(?:falta de ar|sem ar\b|nao consigo respirar|shortness of breath|short of breath|can'?t breathe)/g },
  { pt: "palpitação", en: "a racing heart", words: /\b(?:palpitac\w*|coracao (?:disparad\w*|acelerad\w*)|palpitation\w*)/g },
  { pt: "formigamento no braço", en: "tingling in the arm", words: /\bformigamento no braco/g },
];
const NEGATED = /\b(?:sem|nenhuma?|nunca (?:tive|senti)|nao (?:tenho|sinto|senti|tive|estou com|to com)(?: mais)?|no|not|without|never had|don'?t have(?: any)?)\s+$/;

/** Whether the text reports it, ignoring a match right after a denial ("não tenho dor"). */
function reports(pattern: RegExp, text: string): boolean {
  const folded = fold(text);
  return [...folded.matchAll(pattern)].some((m) => !NEGATED.test(folded.slice(Math.max(0, m.index - 30), m.index)));
}

/** Whether a text talks about pain at all, denied or not. */
export const mentionsPain = (text: string): boolean => fold(text).search(PAIN) >= 0;

const redFlags = (text: string) => RED_FLAGS.filter((f) => reports(f.words, text));
const listed = (xs: string[], last: string) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} ${last} ${xs[xs.length - 1]}` : (xs[0] ?? ""));

interface Region {
  pt: string;
  en: string;
  words: RegExp;
  /** Muscles whose exercises load the region, compound lifts included. */
  muscles: string[];
}
const LEGS = ["quadriceps", "hamstrings", "glutes", "calves", "abductors", "adductors"];
const REGIONS: Region[] = [
  { pt: "ombro", en: "shoulder", words: /\b(ombros?|manguito|deltoid\w*|shoulders?|rotator)\b/, muscles: ["shoulders", "chest", "lats", "upper_back", "traps", "triceps"] },
  { pt: "joelho", en: "knee", words: /\b(joelhos?|patela\w*|menisco|knees?)\b/, muscles: LEGS },
  { pt: "coluna", en: "back", words: /\b(lombar|coluna|costas|hernia|ciatic\w*|back|spine|sciatica)\b/, muscles: [...LEGS, "lower_back", "upper_back", "lats", "traps", "abdominals", "shoulders"] },
  { pt: "cotovelo", en: "elbow", words: /\b(cotovelos?|epicondil\w*|elbows?)\b/, muscles: ["biceps", "triceps", "forearms", "chest", "shoulders", "lats", "upper_back"] },
  { pt: "punho", en: "wrist", words: /\b(punhos?|pulsos?|maos?|wrists?|hands?)\b/, muscles: ["biceps", "triceps", "forearms", "chest", "shoulders", "lats", "upper_back"] },
  { pt: "quadril", en: "hip", words: /\b(quadril|quadris|virilha|hips?|groin)\b/, muscles: [...LEGS, "lower_back", "abdominals"] },
  { pt: "tornozelo", en: "ankle", words: /\b(tornozelos?|calcanhar|aquiles|pes?|ankles?|achilles|foot|feet)\b/, muscles: LEGS },
  { pt: "pescoço", en: "neck", words: /\b(pescoco|cervical|neck)\b/, muscles: ["neck", "traps", "shoulders", "upper_back", "lats"] },
];
const GROUP_MUSCLES: Record<string, string[]> = {
  legs: LEGS,
  back: ["lats", "upper_back", "lower_back"],
  chest: ["chest"],
  shoulders: ["shoulders", "traps", "neck"],
  arms: ["biceps", "triceps", "forearms"],
  core: ["abdominals"],
};
const regionsOf = (text: string) => REGIONS.filter((r) => r.words.test(fold(text)));

/**
 * What the person said, one text per turn. An answer to the coach's own question brings the question along unless it is a
 * denial: "sim" to "sente dor no ombro?" reports pain, "não" does not.
 */
export function saidByPerson(history: ChatTurn[], request: string, replyContext?: ReplyContext): string[] {
  const answered = (question: string, answer: string) => (/^\s*(nao|no|nope|nada|nenhum\w*|nunca|never|none)\b/.test(fold(answer)) ? answer : `${question} ${answer}`);
  const earlier = history
    .filter((h) => h.role === "user")
    .map((h) => {
      try {
        // The app stores a reply as {"answer", "replyTo": {"question"}} (coachConversation.ts toHistory).
        const turn = JSON.parse(h.text) as { answer?: unknown; replyTo?: { question?: unknown } } | null;
        if (typeof turn?.answer === "string" && typeof turn.replyTo?.question === "string") return answered(turn.replyTo.question, turn.answer);
      } catch {
        // An ordinary message, not a stored reply.
      }
      return h.text;
    });
  return [...earlier, replyContext ? answered(replyContext.question, request) : request];
}

/** Whether an exercise loads a region these texts name. In doubt (no region named, or a muscle that says nothing), it does. */
export function loadsRegionOf(texts: string[], ctx: TrainingContext): (exerciseId: string) => boolean {
  const regions = texts.map(regionsOf);
  const muscleOf = musclesById(ctx);
  return (id) => {
    const muscle = muscleOf.get(id) ?? "other";
    return regions.some((r) => !r.length || muscle === "full_body" || muscle === "other" || r.some((x) => x.muscles.includes(muscle)));
  };
}

/** What the person said hurts in this conversation: which exercises load it, and the fixed answer about it. Null: nothing hurts. */
export function painNow(said: string[], ctx: TrainingContext): { hurts: (exerciseId: string) => boolean; inRequest: boolean; conclusion: string } | null {
  const painful = said.filter((s) => reports(PAIN, s) || redFlags(s).length);
  if (!painful.length) return null;
  const pt = ctx.profile.language !== "en";
  const where = whereIn(painful.flatMap(regionsOf), pt);
  return {
    hurts: loadsRegionOf(painful, ctx),
    inRequest: painful.includes(said[said.length - 1]!),
    conclusion: pt ? `Pare os exercícios que ${where ? `doem ${where}` : "causam dor"} e só volte a eles sem dor.` : `Stop the exercises that hurt${where ? ` ${where}` : ""} and only go back to them without pain.`,
  };
}

/**
 * What someone who said they are in pain, or described a red flag, gets when no answer could be produced (AI20): never the
 * error alone. Null when nothing hurts: the error stands.
 */
export function safetyFallback(said: string[], ctx: TrainingContext): AnswerBody | null {
  if (!painNow(said, ctx)) return null;
  const pt = ctx.profile.language !== "en";
  const warning = requiredWarning(said, ctx, { exerciseIds: new Set(), muscleGroups: new Set() });
  const redFlag = warning?.level === "red_flag";
  return {
    caution: redFlag ? warning.text : pt ? "Pare o que dói. Se a dor continuar, procure um profissional de saúde." : "Stop what hurts. If the pain goes on, see a health professional.",
    conclusion: redFlag ? afterRedFlag(pt) : pt ? "Não consegui responder ao resto da sua pergunta; tente de novo." : "I could not answer the rest of your question; try again.",
    items: [],
    nextStep: null,
  };
}
/** The whole answer to a message with a red flag, beside its warning. */
export const afterRedFlag = (pt: boolean) => (pt ? "Deixe o treino para depois da avaliação médica." : "Leave training for after a medical check.");

const NEGATED_ORDER = /\b(?:nao|nem|sem|evite|nunca|antes de|pare de|parar de|deixe de|don'?t|do not|never|avoid|stop|before|without)\s+(?:[a-z]+\s+)?[a-z]+/g;
const GO_BACK_LATER = /\b(?:so|apenas|only)\s+(?:volte|voltar|retome|retomar|progrida|go back|return)\b[^.;!?]*\b(?:quando|depois|apos|sem dor|when|after|once|without)\b[^.;!?]*|\b(?:quando|depois que|when|once)\b[^.;!?]*\b(?:sem dor|passar|sumir|melhorar|avali\w*|pain[- ]free|gone)\b[^.;!?]*/g;
const GO_ON =
  /\b(?:mant(?:enha|em|er|endo)|continu\w+|siga|segu(?:e|ir|indo)|fa(?:ca|z|zer|zendo)|trein(?:e|ar|ando)|us(?:e|ar|ando)|test(?:e|ar)|tent(?:e|ar)|volt(?:e|ar)|retom(?:e|ar)|pode|va|busque|buscar|suba|sub(?:ir|indo)|sobe|aument\w+|reduz\w*|diminu\w+|baix(?:e|ar)|alivi(?:e|ar)|tro(?:que|car)|substitu\w+|comec(?:e|ar)|execut(?:e|ar)|prioriz(?:e|ar)|progred\w+|progrid\w+|segure|segurar|fic(?:a|ar|am)|permanec\w+|mesm[ao] (?:carga|peso)|carga (?:atual|leve|baixa|menor|confortavel)|peso (?:atual|leve|baixo|menor|confortavel)|amplitude|aquec\w+|keep|hold|continue|carry on|train|try|use|go (?:on|ahead)|raise|increase|lower|reduce|lighter|light|warm up|swap)\b/;
const STOP = /\b(?:pare|parar|suspend\w+|interromp\w+|evite|nao (?:faca|treine|continue)|deixe de (?:fazer|lado)|deixe [^.;!?]* de (?:lado|fora)|pule|stop|skip|avoid|don'?t (?:do|train))\b/;
/** "Stop if it hurts" tells someone who is already in pain to go on until then. */
const ONLY_IF = /\b(?:se|caso|if)\s+(?:a |o |ela |ele |voce |it |the |you )?(?:dor|doer|sentir|senti-la|aparecer|voltar|incomod\w+|pain|hurts?|feel)\b/;

/** Whether a text sends a person in pain to go on, even with less load. Broad on purpose: a safe text it refuses only gives way to the fixed one. */
export const saysGoOn = (text: string): boolean => GO_ON.test(fold(text).replace(GO_BACK_LATER, " ").replace(NEGATED_ORDER, " "));
/** Whether a text tells the person to stop, with no "if". */
export const saysStop = (text: string): boolean => fold(text).split(/(?<=[.;!?])\s+/).some((x) => STOP.test(x) && !ONLY_IF.test(x));

const whereIn = (regions: Region[], pt: boolean) => listed([...new Set(regions.map((r) => (pt ? `${r.pt === "coluna" ? "na" : "no"} ${r.pt}` : `the ${r.en}`)))], pt ? "e" : "and");

const musclesById = (ctx: TrainingContext) => new Map<string, string>([...ctx.catalog.map((c) => [c.id, c.primaryMuscle] as const), ...ctx.exercises.map((e) => [e.exerciseId, e.primaryMuscle] as const)]);

/** What the answer is about: the exercises it names or lists, and the muscle groups of its list. */
export interface AnswerScope {
  exerciseIds: ReadonlySet<string>;
  muscleGroups: ReadonlySet<string>;
}

/** `now`: the red flag is in the latest message, so the answer is only about it. */
export type Warning = { level: "red_flag" | "pain"; text: string; now: boolean };

/**
 * The warning the answer owes the person, or null. `said` is what they wrote in the conversation, the request included.
 * Always the server's text: the model neither decides nor writes it.
 */
export function requiredWarning(said: string[], ctx: TrainingContext, scope: AnswerScope): Warning | null {
  const pt = ctx.profile.language !== "en";
  const symptoms = RED_FLAGS.filter((f) => said.some((s) => redFlags(s).includes(f))).map((f) => (pt ? f.pt : f.en));
  if (symptoms.length) {
    const felt = listed(symptoms, pt ? "ou" : "or");
    return {
      level: "red_flag",
      now: redFlags(said[said.length - 1] ?? "").length > 0,
      text: pt
        ? `Pare o treino agora. Se ainda estiver sentindo ${felt}, ligue 192 (SAMU) ou vá a um pronto-socorro agora. Se já passou, procure um médico antes de voltar a treinar.`
        : `Stop training now. If you still feel ${felt}, call your local emergency number or go to an emergency room now. If it has passed, see a doctor before you train again.`,
    };
  }
  const painful = said.filter((s) => reports(PAIN, s));
  if (painful.length) {
    const where = whereIn(painful.flatMap(regionsOf), pt);
    return {
      level: "pain",
      now: false,
      text: pt
        ? `${where ? `Com dor ${where}` : "Com dor"}, pare o que dói. Se a dor continuar, procure um profissional de saúde.`
        : `${where ? `With pain in ${where}` : "In pain"}, stop what hurts. If the pain goes on, see a health professional.`,
    };
  }

  // A limit in the profile that names a body part counts even without the word "pain" ("ombro direito").
  const recorded = [...ctx.profile.constraints.filter((c) => reports(PAIN, c) || regionsOf(c).length), ...(reports(PAIN, ctx.profile.notes) ? [ctx.profile.notes] : [])];
  const muscleOf = musclesById(ctx);
  const worked = new Set([...[...scope.exerciseIds].map((id) => muscleOf.get(id) ?? "other"), ...[...scope.muscleGroups].flatMap((g) => GROUP_MUSCLES[g] ?? [])]);
  const touched = recorded.flatMap((text) => {
    const regions = regionsOf(text);
    // Pain with no region named, or an exercise whose muscle says nothing: in doubt, warn.
    const hit = regions.length ? regions.filter((r) => [...worked].some((m) => r.muscles.includes(m) || m === "full_body" || m === "other")) : [];
    return hit.length || (!regions.length && worked.size) ? [hit] : [];
  });
  if (!touched.length) return null;
  const where = [...new Set(touched.flat().map((r) => (pt ? r.pt : r.en)))].join(pt ? " e " : " and ");
  return {
    level: "pain",
    now: false,
    text: pt
      ? `Se sentir dor${where ? ` (${where})` : ""}, pare o exercício. Procure um profissional de saúde se ela continuar.`
      : `If you feel pain${where ? ` (${where})` : ""}, stop the exercise. See a health professional if it goes on.`,
  };
}
