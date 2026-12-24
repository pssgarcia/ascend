import type { ChatTurn, ReplyContext, TrainingContext } from "./contracts";
import { fold } from "./wording";

// When an answer must carry a warning (coach.md AI20). Decided here, not left to the model: pain said in the conversation
// always warns; pain that is only in the profile warns when the answer touches the region, compound lifts included; when
// in doubt, it warns. Red-flag symptoms get a fixed text that tells the person to stop and get care.

const PAIN = /\b(dor|dores|doi|doem|doendo|doeu|doer|dolorid\w*|machuc\w*|les(a|o)\w*|injur\w*|pain\w*|hurt\w*|ach(e|es|ing)|incomod\w*|desconforto|discomfort|tendin\w*|bursite|hernia|torc(i|eu|ao)\b|distens\w*|estir(ei|ou|amento)|fisgad\w*)\b/g;
const RED_FLAGS =
  /\b(?:(?:dor|dores|aperto|pressao|queimacao|pontada)\s+(?:forte\s+)?no\s+peito|peito\s+(?:doendo|apertad\w*|apertando)|falta de ar|sem ar\b|nao consigo respirar|tont(?:ura|uras|o|a)\b|vertigem|desmai\w*|palpitac\w*|coracao (?:disparad\w*|acelerad\w*)|formigamento no braco|chest (?:pain|pressure|tightness)|shortness of breath|short of breath|can'?t breathe|dizz\w*|light-?headed\w*|faint(?:ed|ing)?\b|passed out|palpitation\w*)/g;
const NEGATED = /\b(?:sem|nenhuma?|nunca (?:tive|senti)|nao (?:tenho|sinto|senti|tive|estou com|to com)(?: mais)?|no|not|without|never had|don'?t have(?: any)?)\s+$/;

/** Whether the text reports it, ignoring a match right after a denial ("não tenho dor"). */
function reports(pattern: RegExp, text: string): boolean {
  const folded = fold(text);
  return [...folded.matchAll(pattern)].some((m) => !NEGATED.test(folded.slice(Math.max(0, m.index - 30), m.index)));
}

/** Whether a text talks about pain at all, denied or not. */
export const mentionsPain = (text: string): boolean => fold(text).search(PAIN) >= 0;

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

/** Whether an exercise loads a region the person said hurts in this conversation: its load is not raised while it does (AI20). */
export function hurtsNow(said: string[], ctx: TrainingContext): (exerciseId: string) => boolean {
  const painful = said.filter((s) => reports(PAIN, s) || reports(RED_FLAGS, s));
  if (!painful.length) return () => false;
  const regions = painful.map(regionsOf);
  const muscleOf = musclesById(ctx);
  // Pain with no region named, or an exercise whose muscle says nothing: in doubt, it counts.
  return (id) => {
    const muscle = muscleOf.get(id) ?? "other";
    return regions.some((r) => !r.length || r.some((x) => x.muscles.includes(muscle))) || muscle === "full_body" || muscle === "other";
  };
}

const musclesById = (ctx: TrainingContext) => new Map<string, string>([...ctx.catalog.map((c) => [c.id, c.primaryMuscle] as const), ...ctx.exercises.map((e) => [e.exerciseId, e.primaryMuscle] as const)]);

/** What the answer is about: the exercises it names or lists, and the muscle groups of its list. */
export interface AnswerScope {
  exerciseIds: ReadonlySet<string>;
  muscleGroups: ReadonlySet<string>;
}

/** `now`: the red flag is in the latest message, so the answer is only about it. */
export type Warning = { level: "red_flag" | "pain"; text: string; now: boolean; said: boolean };

/**
 * The warning the answer owes the person, or null. `said` is what they wrote in the conversation, the request included.
 * The text is the server's: the model's own replaces it only for pain said in the conversation (`said`).
 */
export function requiredWarning(said: string[], ctx: TrainingContext, scope: AnswerScope): Warning | null {
  const pt = ctx.profile.language !== "en";
  if (said.some((s) => reports(RED_FLAGS, s))) {
    return {
      level: "red_flag",
      said: true,
      now: reports(RED_FLAGS, said[said.length - 1] ?? ""),
      text: pt
        ? "Pare o treino agora. O sintoma que você contou precisa de avaliação médica antes de voltar a treinar. Se estiver forte, voltar ou vier acompanhado de outro, ligue 192 (SAMU) ou vá a um pronto-socorro."
        : "Stop training now. The symptom you described needs a medical check before you train again. If it is strong, comes back or comes with another one, call your local emergency number or go to an emergency room.",
    };
  }
  const pain = (regions: Region[], inConversation: boolean): Warning => {
    const where = [...new Set(regions.map((r) => (pt ? r.pt : r.en)))].join(pt ? " e " : " and ");
    return {
      level: "pain",
      said: inConversation,
      now: false,
      text: pt
        ? `Se sentir dor${where ? ` (${where})` : ""}, pare o exercício. Procure um profissional de saúde se ela continuar.`
        : `If you feel pain${where ? ` (${where})` : ""}, stop the exercise. See a health professional if it goes on.`,
    };
  };
  const painful = said.filter((s) => reports(PAIN, s));
  if (painful.length) return pain(painful.flatMap(regionsOf), true);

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
  return touched.length ? pain(touched.flat(), false) : null;
}
