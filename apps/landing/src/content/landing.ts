/**
 * The landing's final pt-BR copy (#148), section by section in the order of `docs/specs/landing.md` L12. Every claim
 * is an L7 fact, and on-screen hints are quoted with the app's exact strings (`apps/mobile/src/i18n/pt.ts`). Nothing
 * from L8 appears. `shot` names a screenshot pair in `src/assets/screens/` (`<shot>-light.webp`, `<shot>-dark.webp`).
 */

import { MAKER } from "../lib/links";

export type Shot =
  | "hora-de-subir"
  | "subir-carga"
  | "dieta-importar"
  | "meta-mais-uma-rep"
  | "rotinas"
  | "exercicio"
  | "pdf-revisao"
  | "dieta-adesao"
  | "dieta-opcoes"
  | "dieta-trocar"
  | "dieta-cru-cozido"
  | "coach-evolucao"
  | "coach-estagnou"
  | "coach-troca"
  | "coach-inicio";

/** What each screenshot shows, for its alt text (L25). */
export const SHOT_ALT: Record<Shot, string> = {
  "hora-de-subir":
    "Treino em andamento no Ascend: no Hack squat, o aviso “Hora de subir: 72,5 kg. Você fez 2×9 com 70 kg no último treino.” e o botão “Usar 72,5 kg”.",
  "meta-mais-uma-rep":
    "Treino em andamento: na Elevação lateral, “Meta de hoje: 1 rep a mais que no último treino.” e, na série concluída, “+1 rep em relação ao último treino”.",
  "subir-carga":
    "Treino em andamento: na Elevação pélvica, “Hora de subir: 202,5 kg. Você fez 1×9 com 200 kg no último treino.” e o botão “Usar 202,5 kg”.",
  "dieta-importar":
    "Tela inteira da revisão de uma dieta importada em PDF: nome, fase, metas diárias, as quatro refeições, os seis suplementos, a refeição livre, as tabelas de equivalência e o peso perdido no preparo, antes de salvar.",
  rotinas: "Aba Treino com a pasta de rotinas Push, Pull, Lower 1 e Upper, cada uma com o botão “Iniciar rotina”.",
  exercicio: "Página de um exercício: gráfico do 1RM estimado, recordes pessoais (maior carga, maior volume da série, melhor 1RM) e o histórico de cada treino.",
  "pdf-revisao":
    "Tela inteira da revisão de um plano de treino importado em PDF: os treinos A a E, cada exercício encontrado na biblioteca com séries, repetições e o texto original do PDF embaixo, e o botão “Criar 5 rotinas”.",
  "dieta-adesao": "Dieta do dia: metas do plano, água e refeições marcadas como feitas, com “50% no plano”.",
  "dieta-opcoes":
    "Refeição 3 com as opções do protocolo (A · Tigela, B · Bolinho de Microondas, C · Lanche Rapido), cada uma com seus alimentos, e os botões “Marcar como feita”, “Não comi” e “Fugi do plano”.",
  "dieta-trocar": "Trocar alimento: equivalências de frutas tiradas do protocolo do nutricionista, com a quantidade de cada uma.",
  "coach-evolucao":
    "Conversa com o Coach: à pergunta “Quais exercícios evoluíram mais nas últimas semanas?”, ele responde que as pernas evoluíram mais, com destaque para o leg press e a cadeira flexora, e lista cada exercício com carga e repetições antes e depois, o motivo e as datas.",
  "coach-estagnou":
    "Conversa com o Coach: à pergunta “Algum exercício meu estagnou?”, ele responde que sim e lista tríceps na polia, remada curvada, cadeira adutora e panturrilha, cada um com a última carga, a carga do próximo treino e o motivo, como “Foram 3 treinos seguidos com a mesma carga, sem evoluir”.",
  "coach-troca":
    "Conversa com o Coach: à pergunta “O crucifixo máquina está ocupado. Pelo que eu troco?”, ele sugere o crucifixo reto com halteres e mostra um cartão com os botões “Trocar só neste treino”, “Trocar na rotina” e “Dispensar”.",
  "coach-inicio":
    "Tela inicial do Coach, antes da primeira pergunta: “Como posso ajudar no seu treino?”, três perguntas sugeridas sobre os treinos da pessoa e o campo “Mensagem para o coach”.",
  "dieta-cru-cozido": "Cru → cozido: o app calcula quanto pesar depois de pronto e quanto separar cru, conforme o preparo.",
};

/** What search results show (landing.md L24). */
export const search = {
  title: "Ascend: app de treino grátis com progressão de carga",
  description:
    "Feito por um atleta, para quem treina em busca de alta performance: app de musculação com a meta de cada série e a hora de subir a carga. Grátis.",
};

/** What a shared link shows (landing.md L24). */
export const share = {
  title: "Ascend: saiba o que fazer no próximo treino",
  description:
    "Feito por um atleta, para quem treina em busca de alta performance: a meta de cada série para superar o último treino. Grátis e funciona sem sinal.",
};

export const hero = {
  title: "Saiba exatamente o que fazer no próximo treino.",
  lead: "Caderno, planilha ou app que só registra não dizem o que fazer no próximo treino. O Ascend é um app de musculação que diz, em cada série, a meta para superar o último.",
  cta: "Criar conta grátis",
  /** The hero's staircase: each step is a rule the app applies, in its own words (L7). */
  steps: [
    { label: "Repetição", value: "+1 rep", body: "Meta de hoje: 1 rep a mais que no último treino." },
    { label: "Carga", value: "72,5 kg", body: "Bateu o topo da faixa em todas as séries? Aparece “Hora de subir” com a carga nova." },
    // 93 kg = the app's estimateOneRepMax(72.5, 9) (92,9), the same set as the 72,5 kg step.
    { label: "Força", value: "93 kg", body: "1RM estimado com 72,5 kg × 9, no gráfico de cada exercício." },
  ],
};

export const howItWorks = {
  title: "Estagnar deixa de ser uma opção",
  steps: [
    {
      title: "Monte suas rotinas",
      body: "Crie a sua ficha de treino do zero, importe o PDF do seu treinador ou o CSV de treinos de outro app. Cada exercício guarda as séries e a faixa de repetições que você treina.",
      shots: ["rotinas"] as Shot[],
    },
    {
      title: "Treine com a meta na tela",
      body: "Em cada exercício, o Ascend mostra o que superar: “Meta de hoje: 1 rep a mais que no último treino.” Quando você bate o topo da faixa em todas as séries, aparece “Hora de subir” com a carga nova.",
      shots: ["meta-mais-uma-rep", "hora-de-subir"] as Shot[],
    },
    {
      title: "Veja a evolução",
      body: "Cada exercício guarda seus recordes, o 1RM estimado (a carga máxima para uma repetição), o volume e o histórico, atualizados a cada treino.",
      shots: ["exercicio"] as Shot[],
    },
  ],
};

export const benefits = {
  title: "Progressão de carga: cada treino tenta superar o anterior",
  items: [
    {
      value: "1 treino",
      title: "Um treino basta para subir a carga",
      body: "Bateu o topo da faixa em todas as séries no último treino? O próximo já sugere a carga nova, sem esperar duas ou três sessões.",
    },
    {
      value: "+1 rep",
      title: "Uma rep a mais também é progresso",
      body: "Abaixo do topo, a meta é 1 rep a mais, e a série que conseguiu mostra “+1 rep em relação ao último treino”.",
    },
    {
      value: "3 treinos",
      title: "Percebe quando a carga empaca",
      body: "Três treinos parados na mesma carga? O app sugere uma redução para retomar, e uma volta mais leve depois de uma pausa longa. Você aplica ou dispensa, sem internet e sem IA.",
    },
    {
      value: "Histórico",
      title: "O histórico mostra o caminho",
      body: "Cada treino fica salvo com tempo, volume e recordes, e a tela inicial mostra os últimos em ordem. No computador, o histórico abre no navegador.",
    },
  ],
  shot: "subir-carga" as Shot,
};

/** L10: only what Contract A gives (coach.md AI1–AI16); never available today, never deciding a load. */
export const coach = {
  badge: "Em breve",
  title: "Coach de IA",
  lead: "Um chat comum não conhece o seu histórico, a não ser que você conte. O Coach responde a partir dos treinos que você registrou e explica o método do Ascend; não inventa carga.",
  /** One screenshot per item: the empty screen first, then a question a person would ask and the real answer. */
  items: [
    {
      title: "Comece por uma pergunta",
      body: "Escreva a sua ou toque em uma das sugestões.",
      shot: "coach-inicio" as Shot,
    },
    {
      title: "Lê o seu histórico de verdade",
      body: "O que evoluiu, com as cargas, as repetições e as datas dos seus treinos.",
      shot: "coach-evolucao" as Shot,
    },
    {
      title: "Aponta o que estagnou",
      body: "Quais exercícios pararam de evoluir, por quê, e a carga que o método indica para o próximo treino.",
      shot: "coach-estagnou" as Shot,
    },
    {
      title: "Sugere uma troca quando você precisa",
      body: "Mesmo músculo, com o seu equipamento. Você confirma e escolhe: só no treino de hoje ou na rotina.",
      shot: "coach-troca" as Shot,
    },
  ],
  privacy: "Ele nunca muda um treino concluído. O provedor de IA não guarda os seus dados nem treina com eles, e as conversas ficam no seu celular.",
  rule: "Quem decide a carga é o método, não a IA.",
  /** L10: the only way to wait for the Coach is an e-mail to the public contact, no form and no account needed. */
  notify: {
    label: "Me avise quando o Coach chegar",
    subject: "Me avise quando o Coach chegar",
    body: "Quero ser avisado quando o Coach de IA do Ascend chegar.",
  },
};

/** L26: who Ascend is for and who makes it: facts about the maker, not a testimonial (L8). */
export const athletes = {
  title: "Para quem treina em busca de alta performance",
  items: [
    {
      title: "Feito por um atleta, para atletas",
      body: "O Ascend é feito por um atleta de fisiculturismo natural que registra cada treino nele. As capturas desta página vêm desses treinos.",
      instagram: MAKER,
    },
    {
      title: "Você não precisa competir para treinar assim",
      body: "Atleta ou não, o método é o mesmo: superar o último treino. A meta sai das suas próprias cargas, seja o seu primeiro mês de academia ou a preparação para um campeonato.",
    },
  ],
};

export const pdfImport = {
  title: "Traga o PDF do treinador e do nutricionista",
  body: "Sem digitar o plano: o plano de treino vira rotinas e a dieta vira o seu plano do dia, no próprio celular.",
  steps: [
    { title: "Importe o PDF", body: "Escolha o arquivo que o treinador ou o nutricionista mandou, um PDF com texto selecionável." },
    { title: "O Ascend lê o plano", body: "Encontra cada exercício na biblioteca e separa refeições, metas e suplementos da dieta." },
    { title: "Você confere e salva", body: "Nada vira rotina ou dieta antes de você revisar." },
  ],
  shots: [
    { label: "Plano de treino", shot: "pdf-revisao" as Shot },
    { label: "Dieta", shot: "dieta-importar" as Shot },
  ],
  /** imports.md I4: a CSV log becomes routines from each workout's latest session, never history; no app is named. */
  csv: {
    title: "Vem de outro app de treino?",
    body: "Exporte os seus treinos em CSV e importe o arquivo no Ascend. Cada treino que você escolher vira uma rotina, com os exercícios, as séries, as cargas e as repetições da última vez que você o fez. O histórico antigo não é importado.",
  },
};

export const diet = {
  title: "A dieta do seu nutricionista, do jeito que foi escrita",
  body: "Importe o PDF do protocolo ou, se preferir, monte a dieta à mão no app. Depois é só marcar as refeições do dia, escolhendo entre as opções que o nutricionista deu para cada uma. O Ascend acompanha a adesão ao plano, troca alimentos pelas equivalências do próprio protocolo e converte cru em cozido. Ele nunca inventa alimento, quantidade ou meta.",
  shots: ["dieta-adesao", "dieta-opcoes", "dieta-trocar", "dieta-cru-cozido"] as Shot[],
};

export const faq: { title: string; items: { q: string; a: string; link?: string }[] } = {
  title: "Perguntas frequentes",
  items: [
    {
      q: "Funciona sem sinal na academia?",
      a: "Sim. Criar a conta ou entrar precisa de conexão uma vez. Depois disso, os treinos funcionam sem sinal. Uma cópia vai para a nuvem depois, nunca no meio do treino.",
    },
    {
      q: "Como funciona a progressão de carga no Ascend?",
      a: "Cada exercício tem uma faixa de repetições, como 8 a 12. Enquanto você está abaixo do topo, a meta é fazer 1 rep a mais com a mesma carga. Quando bate o topo em todas as séries, o app sugere subir a carga, e a meta volta ao mínimo da faixa.",
    },
    {
      q: "Quem decide a próxima carga?",
      a: "As regras de progressão do Ascend, a partir do seu último treino, e não uma IA. A decisão final é sua.",
    },
    { q: "Quanto custa?", a: "O rastreador é gratuito: treinos, rotinas, estatísticas, importação de PDF e dieta. Só precisa de um e-mail para criar a conta." },
    {
      q: "Posso usar o PDF do meu treinador ou do meu nutricionista?",
      a: "Sim. Os dois são importados no próprio celular, e você confere cada item antes de salvar. O PDF precisa ter texto selecionável: foto ou documento escaneado não é lido. Nesse caso, dá para montar a rotina ou a dieta à mão.",
    },
    {
      q: "Dá para trazer os treinos de outro app?",
      a: "Sim, pelo arquivo CSV de treinos que o outro app exporta, com uma linha por série. O Ascend cria uma rotina para cada treino que você escolher, a partir da última vez que você o fez. O histórico antigo não vem junto.",
    },
    {
      q: "O app monta a minha dieta?",
      a: "Não. Ele acompanha o protocolo que o seu nutricionista passou, importado do PDF ou digitado por você.",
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
      a: "No app, em Configurações → Conta → Excluir conta, ou na página de exclusão de conta.",
      link: "página de exclusão de conta",
    },
  ],
};

export const finalBand = {
  title: "Progresso real, treino após treino.",
  cta: "Criar conta grátis",
};
