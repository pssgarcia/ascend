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
