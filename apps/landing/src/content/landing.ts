/**
 * The landing's final pt-BR copy (#148), section by section in the order of `docs/specs/landing.md` L12. Every claim
 * is an L7 fact, and on-screen hints are quoted with the app's exact strings (`apps/mobile/src/i18n/pt.ts`). Nothing
 * from L8 appears. `shot` names a screenshot pair in `src/assets/screens/` (`<shot>-light.webp`, `<shot>-dark.webp`).
 */

export type Shot =
  | "hora-de-subir"
  | "meta-mais-uma-rep"
  | "rotinas"
  | "estatisticas"
  | "inicio"
  | "pdf-revisao"
  | "dieta-adesao"
  | "dieta-trocar"
  | "dieta-cru-cozido";

/** What each screenshot shows, for its alt text (L25). */
export const SHOT_ALT: Record<Shot, string> = {
  "hora-de-subir":
    "Treino em andamento no Ascend: no Hack squat, o aviso “Hora de subir: 72,5 kg. Você fez 2×9 com 70 kg no último treino.” e o botão “Usar 72,5 kg”.",
  "meta-mais-uma-rep":
    "Treino em andamento: na Elevação lateral, “Meta de hoje: 1 rep a mais que no último treino.” e, na série concluída, “+1 rep em relação ao último treino” e “Melhor 1RM”.",
  rotinas: "Aba Treino com a pasta de rotinas e as rotinas Push e Pull, cada uma com o botão “Iniciar rotina”.",
  estatisticas: "Estatísticas: 16 treinos, 6 semanas seguidas, treinos por semana e séries por grupo muscular.",
  inicio: "Início com o último treino: 2h 5min, 6.640,5 kg de volume e 3 recordes.",
  "pdf-revisao":
    "Revisão da importação de um plano em PDF: cada exercício encontrado na biblioteca aparece com o texto original do PDF embaixo, antes de criar as rotinas.",
  "dieta-adesao": "Dieta do dia: água, refeições marcadas como feitas e “50% no plano”.",
  "dieta-trocar": "Trocar alimento: equivalências de frutas tiradas do protocolo do nutricionista, com a quantidade de cada uma.",
  "dieta-cru-cozido": "Cru → cozido: o app calcula quanto pesar depois de pronto e quanto separar cru, conforme o preparo.",
};

export const hero = {
  title: "Saiba exatamente o que fazer no próximo treino.",
  lead: "Progresso real, treino após treino.",
  cta: "Criar conta grátis",
  free: "Grátis. Só precisa de um e-mail.",
  shot: "hora-de-subir" as Shot,
};

export const howItWorks = {
  title: "Como funciona",
  steps: [
    {
      title: "Monte suas rotinas",
      body: "Crie do zero ou importe o PDF do seu treinador. Cada exercício guarda as séries e a faixa de repetições que você treina.",
      shot: "rotinas" as Shot,
    },
    {
      title: "Treine com a meta na tela",
      body: "Em cada exercício, o Ascend mostra o que superar: “Meta de hoje: 1 rep a mais que no último treino.” Quando você bate o topo da faixa em todas as séries, aparece “Hora de subir” com a carga nova.",
      shot: "meta-mais-uma-rep" as Shot,
    },
    {
      title: "Veja a evolução",
      body: "Recordes, 1RM estimado, volume, séries por grupo muscular e semanas seguidas, atualizados a cada treino.",
      shot: "estatisticas" as Shot,
    },
  ],
};

export const benefits = {
  title: "Cada treino tenta superar o anterior",
  items: [
    {
      title: "Um treino basta para subir a carga",
      body: "Fez o topo da faixa em todas as séries de trabalho no último treino? A próxima sessão já sugere a carga nova. Sem esperar duas ou três sessões.",
    },
    {
      title: "Uma rep a mais também é progresso",
      body: "Abaixo do topo da faixa, a meta é 1 rep a mais que no último treino. Quando você consegue, a série mostra “+1 rep em relação ao último treino”.",
    },
    {
      title: "Percebe quando a carga empaca",
      body: "Se você fica três treinos na mesma carga sem melhorar, o app sugere uma redução para retomar. Depois de uma pausa longa, sugere uma volta mais leve. Você aplica ou dispensa, e tudo funciona sem internet e sem IA.",
    },
    {
      title: "O histórico mostra o caminho",
      body: "Cada treino fica salvo com tempo, volume e recordes. As estatísticas mostram 1RM estimado, volume, recordes, distribuição por grupo muscular e sua sequência de semanas.",
      shot: "inicio" as Shot,
    },
  ],
};

/** L10: only what Contract A gives (coach.md AI1–AI16); never available today, never deciding a load. */
export const coach = {
  badge: "Em breve",
  title: "Coach de IA",
  lead: "Um coach que conhece cada treino que você registrou. Ele explica o método do Ascend; não inventa carga.",
  items: [
    {
      title: "Lê o seu histórico de verdade",
      body: "Volume, frequência, desequilíbrios entre grupos musculares e tendências, a partir de cada treino que você registrou.",
    },
    {
      title: "Explica a próxima carga",
      body: "Em palavras simples, por que a carga do próximo treino é essa. Quem decide é o método; o coach explica.",
    },
    {
      title: "Responde as suas perguntas",
      body: "Respostas curtas, com a conclusão primeiro. Se precisar de mais contexto, faz no máximo uma pergunta.",
    },
    {
      title: "Sugere uma troca quando você precisa",
      body: "Se você pedir, se algo doer ou se faltar o aparelho, sugere trocar um exercício por outro do mesmo músculo, com o equipamento que você tem. Você confirma.",
    },
    {
      title: "Só fala do que está nos seus dados",
      body: "Cada afirmação se apoia nos seus treinos. Ele nunca altera um treino que você já concluiu.",
    },
    {
      title: "Seus dados protegidos",
      body: "Os treinos vão só para um provedor de IA que não guarda os dados nem treina com eles. As conversas ficam no seu celular.",
    },
  ],
  rule: "Quem decide a carga é o método, não a IA.",
  note: "O Coach chega depois e não faz parte do rastreador gratuito.",
};

export const offline = {
  title: "Funciona sem sinal",
  body: "Criar a conta ou entrar precisa de conexão uma vez. Depois disso, os treinos funcionam sem sinal. Uma cópia vai para a nuvem depois, nunca no meio do treino.",
};

export const pdfImport = {
  title: "Traga o PDF do seu treinador",
  body: "Importe o plano em PDF no próprio celular. O Ascend encontra cada exercício na biblioteca e mostra o que achou ao lado do texto do PDF. Você confere tudo antes de salvar as rotinas.",
  shot: "pdf-revisao" as Shot,
};

export const diet = {
  title: "A dieta do seu nutricionista, do jeito que ele escreveu",
  body: "Importe o PDF do protocolo e marque as refeições do dia. O Ascend acompanha a adesão ao plano, troca alimentos pelas equivalências do próprio protocolo e converte cru em cozido. Ele nunca inventa alimento, quantidade ou meta.",
  shots: ["dieta-adesao", "dieta-trocar", "dieta-cru-cozido"] as Shot[],
};

export const faq = {
  title: "Perguntas frequentes",
  items: [
    {
      q: "Funciona sem sinal na academia?",
      a: "Sim. Criar a conta ou entrar precisa de conexão uma vez. Depois disso, os treinos funcionam sem sinal, e a cópia na nuvem é feita quando a conexão volta.",
    },
    {
      q: "Quem decide a próxima carga?",
      a: "As regras de progressão do Ascend, a partir do seu último treino: bateu o topo da faixa em todas as séries, sobe a carga; abaixo do topo, a meta é 1 rep a mais. A decisão final é sua.",
    },
    { q: "Quanto custa?", a: "O rastreador é gratuito: treinos, rotinas, estatísticas, importação de PDF e dieta. Só precisa de um e-mail para criar a conta." },
    {
      q: "Posso usar o PDF do meu treinador ou do meu nutricionista?",
      a: "Sim. Os dois são importados no próprio celular, e você confere cada item antes de salvar.",
    },
    {
      q: "O app monta a minha dieta?",
      a: "Não. O Ascend acompanha o protocolo que o seu nutricionista passou. Ele nunca prescreve alimentos, quantidades ou metas.",
    },
    {
      q: "Funciona no computador?",
      a: "Sim, no navegador: histórico, rotinas e estatísticas. Os treinos são registrados no celular.",
    },
    {
      q: "Tem app para iPhone ou Android?",
      a: "Use no navegador do celular e adicione à tela de início: ele abre como um app, em tela cheia.",
    },
    {
      q: "Como excluo a minha conta?",
      a: "No app, em Configurações → Conta → Excluir conta, ou pela página de exclusão de conta no rodapé deste site.",
    },
  ],
};

export const finalBand = {
  title: "Comece a ascender no próximo treino.",
  cta: "Criar conta grátis",
};
