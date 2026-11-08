// Deterministic, synthetic data for the Coach visual evidence (before/after screenshots). No account data, no keys.
// It is plain data: a temporary local browser harness feeds it to the real Coach screen through a scripted fetch.
// Replies carry BOTH the canonical `followUp` and the legacy `followUpQuestions` alias (what the server sends), so the
// same fixture drives the baseline build (which reads the alias) and the build under review (which reads `followUp`).

export const visualFollowUps = {
  closed: { question: "Qual e seu objetivo atual?", kind: "closed" as const, options: ["Ganhar massa", "Manter peso", "Perder gordura"] },
  open: { question: "Como seu peso mudou nas ultimas semanas?", kind: "open" as const, options: null },
};

export const visualLegacyQuestion = ["Qual e seu objetivo atual?", "Quantos dias voce treina?", "Que equipamento tem?"];

/** The requests the scripted coach server recognizes, in the order a scene types them. */
export const VISUAL_REQUESTS = {
  normal: "Quanta proteina devo comer por dia?",
  closed: "Quero orientacao para o meu treino",
  open: "Meu progresso esta lento",
  analysis: "Como esta meu volume semanal?",
} as const;

const emptyAnalysis = { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] };

const PROTEIN_MESSAGE = "Mire em 1,6 a 2,2 g de proteina por kg de peso corporal por dia, ou 128 a 176 g com 80 kg. Distribua em 3 a 5 refeicoes.";

/** What the scripted coach answers to a request (undefined: an unscripted request). */
export function visualReply(request: string): Record<string, unknown> | undefined {
  switch (request) {
    case VISUAL_REQUESTS.normal:
      return {
        message: PROTEIN_MESSAGE,
        followUp: null,
        followUpQuestions: [],
        // The first recommendation repeats a sentence of the message on purpose; the second is new.
        analysis: {
          ...emptyAnalysis,
          recommendations: [
            { text: "Mire em 1,6 a 2,2 g de proteina por kg de peso corporal por dia, ou 128 a 176 g com 80 kg.", explainsEngineRecommendation: false, evidenceIds: [] },
            { text: "Prefira fontes magras e inclua uma porcao apos o treino.", explainsEngineRecommendation: false, evidenceIds: [] },
          ],
        },
        swapProposal: null,
      };
    case VISUAL_REQUESTS.closed:
      return {
        message: "Posso ajustar a orientacao ao seu momento atual.",
        followUp: visualFollowUps.closed,
        followUpQuestions: [visualFollowUps.closed.question],
        analysis: emptyAnalysis,
        swapProposal: null,
      };
    case VISUAL_REQUESTS.open:
      return {
        message: "Antes de mudar qualquer coisa, preciso entender melhor a tendencia.",
        followUp: visualFollowUps.open,
        followUpQuestions: [visualFollowUps.open.question],
        analysis: emptyAnalysis,
        swapProposal: null,
      };
    case VISUAL_REQUESTS.analysis:
      return {
        message: "Seu volume esta concentrado em peito e costas; pernas ficaram abaixo do resto.",
        followUp: null,
        followUpQuestions: [],
        analysis: {
          insights: [{ text: "Peito recebeu 12 series nas ultimas 4 semanas.", evidenceIds: [] }],
          volumeFrequency: {
            observations: [
              { text: "Costas: 10 series em 4 semanas.", evidenceIds: [] },
              { text: "Pernas: 4 series em 4 semanas.", evidenceIds: [] },
            ],
            imbalances: ["Empurrar supera puxar em duas series por semana."],
          },
          potentialIssues: [{ text: "Pernas tiveram poucas series nas ultimas semanas.", evidenceIds: [] }],
          recommendations: [{ text: "O app sugere manter o supino em 60 kg por ora.", explainsEngineRecommendation: true, evidenceIds: [] }],
        },
        swapProposal: null,
      };
    default:
      return undefined;
  }
}

/** A conversation as an older build stored it: a `summary` that is never drawn and `followUps` (three questions). */
export const visualLegacyChat = {
  id: "visual-legacy-chat",
  title: "Preciso de ajuda com o treino",
  createdAt: 1_762_560_000_000,
  updatedAt: 1_762_560_060_000,
  messages: [
    { id: "visual-legacy-u1", role: "user" as const, text: "Preciso de ajuda com o treino", at: 1_762_560_000_000 },
    {
      id: "visual-legacy-c1",
      role: "coach" as const,
      text: "Posso ajudar, mas faltam algumas informacoes sobre voce.",
      at: 1_762_560_060_000,
      followUps: visualLegacyQuestion,
      analysis: { summary: "Resumo antigo que nunca aparece.", insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] },
    },
  ],
};
