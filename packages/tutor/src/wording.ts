// What a coach answer may not say, whatever it is about: a load or a rep count the model typed itself (coach.md AI6), and
// words about how the app works inside (AI19).

export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const NUMBER = String.raw`\d+(?:[.,]\d+)*`;
const UNIT = String.raw`(?:kgs?|quilos?|kilos?|kilograms?|lbs?|libras?|pounds?|reps?|repeticao|repeticoes|repetitions?)\b`;
const WORD_NUMBER = String.raw`(?:dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|quinze|vinte|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)`;
const TYPED_LOADS = [
  new RegExp(String.raw`${NUMBER}\s*(?:ou mais\s+|or more\s+)?${UNIT}`),
  new RegExp(String.raw`\b${WORD_NUMBER}\s+(?:(?:e|and)\s+[a-z]+\s+){0,2}${UNIT}`),
  /\b(?:cargas?|load|weight)\b[^.;!?]*\d\s*%|\d\s*%[^.;!?]*\b(?:cargas?|load)\b/,
  /\d\s*[x×]\s*\d/,
  /\d+\s*,\s+\d+\s*(?:,|e|and)\s*\d+|\b\d+,\d+,\d+/,
  // "9,9 e 8" is a list of reps; "1,6 e 2,2 g" is a range of decimals.
  /\b\d+,\d+\s+(?:e|and)\s+\d+\b(?![.,]\d|\s*g\b)/,
  new RegExp(String.raw`\b(?:carga|load)\s+(?:de|para|em|to|at|of)\s+${NUMBER}`),
  new RegExp(String.raw`\b(?:suba|subir|aumente|aumentar|mantenha|manter|baixe|baixar|reduza|reduzir|volte|raise|increase|keep|lower|drop)\b[^.;!?]*\b(?:para|em|to|at)\s+${NUMBER}(?!\s*(?:x\b|vezes|dias?|treinos?|series|sessoes|semanas?|minutos?|min\b|horas?|times|days?|workouts?|sets?|sessions?|weeks?|minutes?|hours?|%|g\b))`),
];

/** A load, a rep count or a sets-by-reps scheme written by hand. Give it the text without its fact references. */
export const hasTypedLoad = (text: string): boolean => {
  const folded = fold(text);
  return TYPED_LOADS.some((p) => p.test(folded));
};

const COUNTED = String.raw`(?:g|gramas?|grams?|kcal|calorias?|calories|ml|l|litros?|liters?|vezes|times|x (?:por|na|a|per) (?:semana|week)|dias?|days?|treinos?|workouts?|sessoes|sessao|sessions?|semanas?|weeks?|mes|meses|months?|anos?|years?|min|minutos?|minutes?|h|horas?|hours?|segundos?|seconds?|refeicoes|refeicao|meals?|exercicios?|exercises?|series?|sets?|grupos?|groups?)\b`;
const TYPED_NUMBER = /(?<![\w.,/])\d+(?:[.,]\d+)*(?![\d/ªº])/g;
const COUNT = new RegExp(String.raw`^\s*(?:(?:a|e|ou|to|and|or|-|–)\s*${NUMBER}\s*)?(?:${COUNTED}|%)`);

/** A number typed in a text that does not say what it counts ("mantenha os 80"): it could be a load, so it is not allowed. */
export const hasBareNumber = (text: string): boolean => {
  const folded = fold(text);
  return [...folded.matchAll(TYPED_NUMBER)].some((m) => !COUNT.test(folded.slice(m.index + m[0].length)) && !new RegExp(String.raw`${NUMBER}\s*(?:a|e|ou|to|and|or|-|–)\s*$`).test(folded.slice(0, m.index)));
};

const ACT = String.raw`(?:ajust|inclu|adicion|acrescent|mont|cri[eoa]|mud|coloc|coloq|refa|reorganiz|acompanh|lembr|avis|salv|registr|atualiz|passo|passe|passar|add|adjust|build|creat|chang|includ|remind|updat|track)[a-z]*`;
const PROMISES = [
  new RegExp(String.raw`\b(?:quer(?:ia)?|gostaria|deseja|prefere|do you want|would you like|want)\b[^.;!?]{0,40}?\b${ACT}`),
  new RegExp(String.raw`\b(?:eu|vou|posso|consigo|podemos|vamos|i'?ll|i can|i will|let me)\s+(?:te |ja |tambem |then )?${ACT}`),
];
const SWAP_ON_SCREEN = /\b(?:confirm\w*|proponho|proposta de)\b[^.;!?]*\b(?:troc\w*|swap)\b|\bi (?:propose|suggest) (?:the |a )?swap/;

/** An offer the coach cannot keep: it answers and proposes one swap; the person edits the routine. `swap`: a proposal is shown. */
export function promisesAction(text: string, swap: boolean): boolean {
  const folded = fold(text);
  return PROMISES.some((p) => p.test(folded)) || (!swap && SWAP_ON_SCREEN.test(folded));
}

const RECORD_LOOKUP =
  /\bquant[oa]s (?:treinos?|vezes|dias|semanas|series|exercicios)\b[^?]*\b(?:fiz|treinei|fui|completei|registrei|tive|foram)\b|\bquando (?:foi|treinei|fiz)\b|\bqual (?:e |foi )?(?:o )?(?:meu|minha) (?:recorde|melhor (?:marca|serie|carga)|maior (?:carga|peso))\b|\bhow many (?:workouts?|times|days|weeks|sets|exercises)\b[^?]*\b(?:did|have)\b|\bwhen (?:did|was)\b|\bwhat(?:'s| is| was) my (?:record|best|heaviest)\b/;
const WANTS_MORE = /\b(?:devo|deveria|posso|preciso|consigo|como|por ?que|melhorar|analis\w+|equilibrad\w+|suficiente|bom|boa|pouco|muito|ideal|proxim[oa]|agora|o que|should|can|how do|why|enough|good|next|improve)\b/;

/** A question answered by one recorded fact ("quantos treinos eu fiz?"), with nothing that asks for advice or a judgement. */
export const asksRecordedFact = (request: string): boolean => RECORD_LOOKUP.test(fold(request)) && !WANTS_MORE.test(fold(request));

const ORDERS: RegExp[] = [
  /\b(?:suba|aumente|raise|increase)\b/,
  /\b(?:mantenha|keep)\b/,
  /\b(?:busque|aim)\b/,
  /\b(?:inclu(?:a|ir)|adicion(?:e|ar)|acrescent(?:e|ar)|coloque|add)\b/,
  /\b(?:pare|evite|suspenda|stop|avoid)\b/,
  /\b(?:troque|substitua|swap|replace)\b/,
  /\bconfirm(?:e|ar)?\b/,
  /\b(?:volte|voltar|retome|return|go back)\b/,
];
const COMMON = new Set(["carga", "cargas", "treino", "treinos", "exerci", "series", "serie", "reps", "proxim", "semana", "todas", "todos", "mais", "para", "como", "quando", "antes", "esse", "esses", "essa", "essas", "cada", "maquin", "barra", "halter", "load", "with", "next", "workou", "until"]);
const contentWords = (text: string) => new Set((fold(text).match(/[a-z]{4,}/g) ?? []).map((w) => w.slice(0, 6)).filter((w) => !COMMON.has(w)));

/** What a text tells the person to do: each kind of order, with the words up to the next one. */
function ordersIn(text: string): Array<{ kind: number; words: Set<string> }> {
  const folded = fold(text);
  const found = ORDERS.flatMap((p, kind) => [...folded.matchAll(new RegExp(p, "g"))].map((m) => ({ kind, at: m.index, end: m.index + m[0].length }))).sort((a, b) => a.at - b.at);
  return found.map((o, i) => ({ kind: o.kind, words: contentWords(folded.slice(o.end, found[i + 1]?.at)) }));
}

/** The next step gives an order of the conclusion again, or is mostly made of its words. */
export function repeatsConclusion(nextStep: string, conclusion: string): boolean {
  const said = ordersIn(conclusion);
  if (ordersIn(nextStep).some((o) => said.some((s) => s.kind === o.kind && [...o.words].some((w) => s.words.has(w))))) return true;
  const words = [...contentWords(nextStep)];
  const before = contentWords(conclusion);
  return words.length > 0 && words.filter((w) => before.has(w)).length / words.length >= 0.7;
}
/** Health advice is never judged vague. */
const HEALTH = /\b(?:medic\w*|fisio\w*|ortoped\w*|profission\w+|saude|consulta\w*|avaliac\w+|dor|dores|doe\w*|doendo|lesao|doctors?|physio\w*|professionals?|health|pain|hurts?|injur\w+)\b/;
const RECORDING = String.raw`(?:registr|anot|compar|acompanh|monitor|observ|evolu|progred)\w*`;
const STEADINESS = "(?:ritmo|constancia|consistencia|regularidade|disciplina|evolucao|progresso|progressao)";
/** Whole clauses that only say to go on as before or to watch what happens. What a pattern does not cover is advice. */
const CARRY_ON = [
  new RegExp(String.raw`^(?:siga|continue|prossiga) (?:assim|firme|treinando|(?:n?esse|nest[ea]|no mesmo|com o mesmo) (?:ritmo|caminho)|${RECORDING}(?: .*)?)$`),
  new RegExp(`^mantenha (?:[oa]|ess[ea]|est[ea]|seu|sua)(?: mesm[oa])? ${STEADINESS}(?: (?:d[eo]s? treinos?|nos treinos|atual|assim))?$`),
  /^(?:compare|acompanhe|observe|monitore|confira) (?:.* )?(?:evolucao|progresso|avanco|resultados|cada treino|cada exercicio|treino anterior|ultimo treino)(?: .*)?$/,
  new RegExp(`^(?:volte a treinar|retome os treinos|treine|siga treinando|continue treinando) com (?:mais )?${STEADINESS}$`),
  /^keep (?:going|it up|(?:logging|tracking|recording|comparing|watching)(?: .*)?|(?:the|this|your) (?:pace|consistency|progress))$/,
];
/** "O ganho maior veio nas pernas", "uma rep a mais já é progresso": says what is or was, asks for nothing. */
const STATEMENT = /^[^,]*\bja e (?:progresso|evolucao)$|^(?:[oa]s?|seus?|suas?|the|your) .*\b(?:veio|vieram|foi|foram|ficou|ficaram|subiu|subiram|evoluiu|evoluiram|melhorou|cresceu|came|was|were|went|grew|improved)\b/;
/** The rest of a list the clause before it began: "anotando carga | e reps de cada série". */
const OBJECT = /^(?:[oa]s? )?(?:cargas?|reps|repeticoes|series|pesos?|descansos?|loads?|weights?|sets)\b/;

/**
 * Whether a next step asks for nothing the person can go and do. It is only so when every clause is recognized as empty and
 * one of them says to carry on: advice this does not know stays, because dropping good advice costs more than showing a vague one.
 */
export function isVagueStep(text: string): boolean {
  if (HEALTH.test(fold(text))) return false;
  // Split before the accents go: without them "é" is the "e" that joins two clauses.
  const clauses = text
    .toLowerCase()
    // What comes after "é isso que", "para" or "porque" is the reason, not something else to do.
    .replace(/[:;,]\s*é isso que [^.;:!?]*/g, "")
    .split(/[.;:!?]/)
    .flatMap((x) => x.replace(/,?\s+(?:para|porque|pois|so that|because)\s.*$/, "").split(/,\s*|\s+(?:e|and)\s+/))
    .map((x) => fold(x).trim())
    .filter(Boolean);
  const empty = (x: string) => CARRY_ON.some((p) => p.test(x));
  return clauses.some(empty) && clauses.every((x) => empty(x) || STATEMENT.test(x) || OBJECT.test(x));
}

/** Tells the person to do something. */
export const givesOrder = (text: string): boolean => ordersIn(text).length > 0;

// By context, never the bare word: "sistema nervoso", "controle motor" and "regra dos terços" are ordinary usage.
const INTERNAL = [
  /\b(?:o|do|no|pelo|ao|seu|nosso) motor\b(?! d[eoa]\b)/,
  /\bmotor (?:de progressao|do app|do ascend|liber|mant|decid|recomend|suger|calcul|sob|sub|aument|ja\b)/,
  /\bengines?\b/,
  /\b(?:o|do|no|pelo|nosso) sistema\b(?! (?:nervos|cardio|muscul|imun|endocrin|hormon|respirat|digest|locomotor|circulat|esquelet|energet|aerob|anaerob|vestibular|linfat))/,
  /\bthe system\b/,
  /\balgorit/,
  /\bliber(?:ou|ado|ada|a|ar)\b[^.;!?]{0,30}\b(?:carga|aumento|subida|progress\w*|subir|aumentar)\b/,
  /\b(?:carga|aumento|subida|progress\w*)\b[^.;!?]{0,20}\bliberad[oa]s?\b/,
  /\bschemas?\b/,
  /\bvalidac(?:ao|oes)\b/,
  /\b(?:criterio|regra|mecanismo)s? (?:de|da) (?:progressao|carga)\b/,
  /\bdupla progressao\b|\bdouble progression\b/,
  /\b(?:regras?|dados|contexto) (?:internas?|do app|de treinamento)\b/,
  /\bem hold\b|\bincrease_load\b|\bplateau_deload\b|\bease_back\b/,
  /\b(?:fato|fact) [a-z]\d+\b/,
  /\[\[|\]\]/,
];
const IDENTIFIER = /\b[a-z]+(?:_[a-z]+)+\b|\b[a-z]{2,}[A-Z][A-Za-z]+\b/;

/** The first passage that talks about the app from the inside, or null. */
export function internalWording(text: string): string | null {
  const folded = fold(text);
  for (const p of INTERNAL) {
    const m = folded.match(p);
    if (m) return m[0];
  }
  return text.match(IDENTIFIER)?.[0] ?? null;
}
