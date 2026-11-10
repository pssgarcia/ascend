import type { ProgressSignal } from "./contracts";

export type Lang = "pt" | "en";

const r1 = (n: number) => Math.round(n * 10) / 10;
const num = (n: number, lang: Lang) => (lang === "pt" ? String(r1(n)).replace(".", ",") : String(r1(n)));

/** Localized text for rule-based recommendations. Portuguese (Brazil) is the primary language. */
export function messages(lang: Lang) {
  const pt = lang === "pt";
  const n = (v: number) => num(v, lang);
  /** A load, exactly as the change applies it (61.25 kg is not shown as 61.3). */
  const kg = (v: number) => { const x = String(Math.round(v * 100) / 100); return pt ? x.replace(".", ",") : x; };
  return {
    swap: {
      title: (from: string, to: string) => (pt ? `Trocar ${from} por ${to}` : `Swap ${from} for ${to}`),
      summary: (routine: string) =>
        pt
          ? `Troca o exercício na rotina ${routine}. As cargas não mudam por aqui: o mecanismo de progressão define a carga do novo exercício a partir do histórico dele.`
          : `Swaps the exercise in ${routine}. Loads are not set here: the progression engine sets the new exercise's load from its own history.`,
    },
    easeBack: {
      title: pt ? "Volte com calma depois da pausa" : "Ease back in after your break",
      summary: (days: number) => (pt ? `Faz ${days} dias desde o seu último treino registrado.` : `It has been ${days} days since your last logged workout.`),
      rationale: (days: number) =>
        pt
          ? `Seu último treino registrado foi há ${days} dias. Depois de uma pausa desse tamanho, é sensato começar com cerca de 80-90% das cargas anteriores na primeira semana e reconstruir, em vez de retomar de onde parou.`
          : `Your last recorded workout was ${days} days ago. After a break of this length it is sensible to start around 80-90% of your previous working weights for the first week and rebuild, rather than resuming where you stopped.`,
      assumption: pt ? "A pausa não foi por lesão; avise o coach se foi." : "The break was not due to injury; tell the tutor if it was.",
    },
    progression: {
      title: (routine: string) => (pt ? `Evoluir: ${routine}` : `Progress ${routine}`),
      summary: (count: number) => (pt ? `${count} exercício(s) estão prontos para um pequeno aumento de carga.` : `${count} exercise(s) are ready for a small load increase.`),
      note: (name: string, sets: number, reps: number, from: number, to: number) =>
        pt
          ? `${name}: as ${sets} séries de trabalho chegaram a ${reps} repetições com ${kg(from)} kg na última sessão, então vá para ${kg(to)} kg.`
          : `${name}: all ${sets} working sets reached ${reps} reps at ${kg(from)} kg in the last session, so go to ${kg(to)} kg.`,
      tail: pt
        ? "É a dupla progressão: só aumente a carga depois de bater o topo da faixa de repetições em todas as séries de trabalho na última sessão. A cada treino, a meta é superar o anterior."
        : "This is double progression: add load only after hitting the top of the rep range on every working set in the last session. Every workout aims to beat the previous one.",
      assumption: pt
        ? "As séries registradas como normais refletem esforço de trabalho; registrar o RPE deixaria isso mais preciso."
        : "Sets logged as normal sets reflect working effort; set RPE logging would make this more precise.",
    },
    deload: {
      title: (routine: string) => (pt ? `Reiniciar exercícios estagnados em ${routine}` : `Reset stalled lifts in ${routine}`),
      summary: (count: number) => (pt ? `${count} exercício(s) estagnaram ou pioraram.` : `${count} exercise(s) have stalled or slipped.`),
      note: (name: string, signal: ProgressSignal, to: number) => {
        const d = signal.detail ?? {};
        const why = !pt
          ? signal.reason
          : signal.kind === "regressing"
            ? `As duas últimas sessões (${n(d.previous ?? 0)} e ${n(d.newest ?? 0)}) ficaram mais de 5% abaixo do melhor recente (${n(d.best ?? 0)}) com esta carga ou mais.`
            : `Nas últimas ${d.n ?? 3} sessões com a mesma carga a pontuação foi de ${n(d.oldest ?? 0)} para ${n(d.newest ?? 0)} (sem aumento).`;
        return pt ? `${name}: ${why} Sugestão: ${kg(to)} kg (cerca de 10% mais leve) para reconstruir.` : `${name}: ${why} Suggested ${kg(to)} kg (about 10% lighter) to rebuild.`;
      },
      tail: pt
        ? "Uma redução curta de carga seguida de reconstrução costuma destravar o progresso; confira também sono, alimentação e volume total."
        : "A short reduction in load followed by rebuilding usually restarts progress; check sleep, nutrition and total volume as well.",
      assumption: pt
        ? "Um platô desse tamanho não vem de uma rotina perdida ou alterada; avise o coach se vier."
        : "A plateau of this length is not caused by a missed or changed routine; tell the tutor if it was.",
    },
  };
}
