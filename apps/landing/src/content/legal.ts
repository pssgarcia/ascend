import { CONTACT_EMAIL, deleteAccountHref, PAGES } from "../lib/links";

/**
 * Privacy, terms and support copy (docs/specs/landing.md L14, L15). Drafts until the legal review (#53). Every
 * statement describes what the app does today: a PR that changes what is collected, sent or kept updates this file.
 */

export type Block = string | { list: string[] } | { link: string; href: string };
export interface LegalSection {
  id: string;
  title: string;
  blocks: Block[];
}
export interface LegalPage {
  title: string;
  description: string;
  lead: string;
  /** Shown as the date of the current text; change it with the text. */
  updated?: string;
  sections: LegalSection[];
}

const email: Block = { link: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}` };
const deletion: Block = { link: "Abrir a página de exclusão de conta", href: deleteAccountHref() };

export const privacy: LegalPage = {
  title: "Política de privacidade",
  description: "Quais dados o Ascend guarda, para que servem, com quem são compartilhados e como apagar tudo.",
  lead: "O Ascend guarda o que você registra para mostrar o seu progresso. Não vendemos os seus dados e não usamos anúncios.",
  updated: "23 de dezembro de 2026",
  sections: [
    {
      id: "dados",
      title: "O que guardamos",
      blocks: [
        {
          list: [
            "Conta: e-mail, nome, se você informar, idioma e, se você se cadastrou a partir deste site, essa origem. A senha fica guardada só de forma cifrada. Se você entra com o Google, recebemos dele o seu nome, o seu e-mail e os dados básicos do perfil.",
            "Treino: rotinas, treinos concluídos com cargas, repetições e anotações, exercícios que você criou e recordes.",
            "Perfil de treino: objetivos, experiência, equipamentos e, se você preencher, peso corporal, lesões, limitações e observações.",
            "Dieta: o protocolo que você importou ou digitou e o que marcou em cada dia.",
            "Mensagens: o que você envia pelo feedback do app, com o seu e-mail e a versão do app, ou pelo nosso e-mail.",
          ],
        },
        "Os PDFs de treino e de dieta são lidos no seu aparelho. O arquivo não é enviado; só o plano que você salva entra na sua conta.",
      ],
    },
    {
      id: "saude",
      title: "Treino e dieta são dados de saúde",
      blocks: [
        "Cargas, peso corporal, lesões e dieta dizem algo sobre a sua saúde, e a lei brasileira (LGPD) dá proteção especial a esse tipo de dado. Usamos essas informações só para o app funcionar para você: mostrar o histórico, calcular a próxima meta e acompanhar a dieta. Peso, lesões e observações são opcionais.",
      ],
    },
    {
      id: "nuvem",
      title: "O que fica no aparelho e o que vai para a nuvem",
      blocks: [
        "O app grava tudo primeiro no seu aparelho. Uma cópia do perfil, das rotinas, dos treinos concluídos e da dieta vai para a sua conta na nuvem, para você não perder nada ao trocar de celular.",
        "O treino em andamento e as configurações do aparelho, como o tema, não são enviados.",
        "Na nuvem, cada conta só acessa os próprios dados. Quem mantém o Ascend pode acessar o banco de dados para manter o serviço e resolver problemas.",
      ],
    },
    {
      id: "coach",
      title: "Coach de IA (em breve)",
      blocks: [
        "O Coach ainda não foi lançado para todos. Para quem tem acesso, cada pergunta envia a um provedor de IA a própria pergunta, as últimas mensagens da conversa e um resumo do treino: rotinas, treinos recentes, recordes e o perfil de treino, incluindo peso, lesões e observações, se você os preencheu. O resumo não leva o seu nome, o seu e-mail nem a sua dieta, mas o que você escreve na pergunta vai junto.",
        "O texto do resumo da semana também é escrito por IA, quando alguém com acesso abre o resumo. Para isso, enviamos os números da semana calculados pelo app: dias treinados, séries, volume, recordes e como está cada exercício. Vão sem o seu nome, o seu e-mail nem a sua dieta.",
        "Só usamos provedores que não guardam esses dados nem treinam modelos com eles. Se nenhum estiver disponível, a pergunta falha em vez de ir para outro.",
        "As conversas ficam no seu aparelho. Uma resposta pode esperar no nosso servidor até o app recebê-la. Também guardamos, ligados à sua conta, números de uso, como a quantidade de perguntas e o tempo de resposta, sem o texto da conversa.",
      ],
    },
    {
      id: "uso",
      title: "Relatórios de uso e de erros",
      blocks: [
        "Uma vez por dia de uso, o app informa que foi aberto, em qual plataforma e versão, e se havia uma conta conectada. Quando acontece um erro, envia a mensagem técnica e a tela em que ocorreu. Esses relatórios usam um código aleatório do aparelho, sem nome, e-mail, treinos ou dieta. Se você enviar um feedback, ele leva o mesmo código, para ligarmos o problema que você contou aos erros daquele aparelho.",
        "No navegador, o app e este site usam o Vercel Web Analytics, que conta as páginas visitadas, o país, o tipo de aparelho e a página de origem, sem cookies de publicidade.",
        "Esses relatórios e essa contagem fazem parte do serviço e hoje não podem ser desligados.",
      ],
    },
    {
      id: "fornecedores",
      title: "Quem processa os dados com a gente",
      blocks: [
        {
          list: [
            "Supabase: contas e banco de dados.",
            "Vercel: hospedagem e contagem de visitas do app e deste site.",
            "Resend: envio de e-mails, como os avisos de conta nova e de feedback que chegam à nossa equipe.",
            "Google: só se você escolher “Continuar com Google”, e o Gmail, que recebe as mensagens enviadas ao nosso contato.",
            "Expo: entrega das atualizações na versão instalada do app.",
            "OpenRouter e os provedores de IA que ele aciona: só para as perguntas ao Coach e o texto do resumo da semana.",
          ],
        },
        "O banco de dados fica nos Estados Unidos, e outros fornecedores também podem processar dados fora do Brasil. Fora desses serviços, só entregamos dados se a lei obrigar.",
        "Quando você compartilha um treino pelo app, ele cria uma página com um link. Quem tiver o link vê o seu primeiro nome, a data, os exercícios, as séries e as cargas daquele treino, sem precisar de conta. A página não mostra anotações, outros treinos nem o seu e-mail, e sai do ar quando você exclui o treino ou a conta.",
        "A imagem que você escolheu ao compartilhar vai junto com o link, para aparecer na conversa. Se você usou uma foto sua como fundo, ela faz parte dessa imagem e fica guardada nos nossos servidores. Guardamos as 50 mais recentes e deixamos de mostrar a imagem quando você exclui o treino ou a conta; a conversa que já a mostrou pode manter uma cópia.",
      ],
    },
    {
      id: "prazo",
      title: "Por quanto tempo",
      blocks: [
        "Os dados da conta ficam guardados enquanto ela existir. Ao excluir a conta, apagamos do banco de dados do app o cadastro, os treinos, a dieta e as mensagens de feedback enviadas por ela.",
        "Os relatórios de uso e de erros não estão ligados à conta, por isso continuam depois da exclusão. Hoje não há um prazo fixo para apagá-los. E-mails que você nos mandou ficam na caixa de entrada até você pedir para apagar.",
      ],
    },
    {
      id: "direitos",
      title: "Os seus direitos",
      blocks: [
        "Você pode ver e corrigir os seus dados no próprio app e levar uma cópia em Configurações → Exportar backup. A LGPD também garante o direito de perguntar como usamos os seus dados, pedir acesso ou correção, se opor a um uso, retirar o consentimento e pedir a exclusão. Para isso, escreva para a gente:",
        email,
        "Se a resposta não resolver, você pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).",
      ],
    },
    {
      id: "excluir",
      title: "Como excluir a conta",
      blocks: [
        "No app, vá em Configurações → Conta → Excluir conta. Se já desinstalou o app, use a página de exclusão. A exclusão é imediata e não pode ser desfeita. Em outros aparelhos onde você entrou, a cópia local fica até você sair da conta neles.",
        deletion,
      ],
    },
    {
      id: "mudancas",
      title: "Mudanças nesta política",
      blocks: ["Quando esta política mudar, atualizamos o texto e a data no topo desta página."],
    },
  ],
};

export const terms: LegalPage = {
  title: "Termos de uso",
  description: "As regras para usar o Ascend: o que o app faz, o que ele não faz e o que esperamos de quem usa.",
  lead: "Ao criar uma conta no Ascend, você concorda com estas regras.",
  updated: "19 de dezembro de 2026",
  sections: [
    {
      id: "servico",
      title: "O que é o Ascend",
      blocks: [
        "O Ascend é um rastreador de treino: registra o que você faz, mostra a evolução e sugere a próxima meta a partir do seu histórico. Também acompanha a dieta que o seu nutricionista passou.",
        "O rastreador é gratuito: treinos, rotinas, estatísticas, importação de PDF e dieta.",
      ],
    },
    {
      id: "saude",
      title: "Não é serviço médico nem de nutrição",
      blocks: [
        "O Ascend não faz diagnóstico, não prescreve treino nem dieta e não substitui médico, nutricionista ou profissional de educação física. As metas e as cargas são sugestões calculadas a partir do que você registrou. A decisão de seguir é sua.",
        "Antes de começar a treinar ou mudar a dieta, procure um profissional, principalmente se você tem uma lesão, uma doença ou está grávida. Se sentir dor, tontura ou falta de ar fora do normal, pare e procure atendimento.",
      ],
    },
    {
      id: "conta",
      title: "A sua conta",
      blocks: [
        {
          list: [
            "Use um e-mail seu e mantenha a senha em segredo.",
            "Se você tem menos de 18 anos, use o Ascend só com a autorização dos seus pais ou responsáveis.",
            "Você pode excluir a conta quando quiser, em Configurações → Conta → Excluir conta.",
          ],
        },
      ],
    },
    {
      id: "uso",
      title: "O que não pode",
      blocks: [
        {
          list: [
            "Acessar ou tentar acessar dados de outra pessoa.",
            "Atacar, sobrecarregar ou burlar os limites e a segurança do serviço.",
            "Usar robôs para criar contas ou extrair conteúdo do app.",
            "Copiar ou revender o Ascend, a marca ou as imagens do app.",
            "Usar o app para algo ilegal ou enviar conteúdo que você não tem direito de usar.",
          ],
        },
        "Podemos suspender uma conta que descumpra estas regras.",
      ],
    },
    {
      id: "conteudo",
      title: "O que você registra é seu",
      blocks: [
        "Os seus treinos, rotinas e dieta continuam sendo seus. Você nos autoriza a guardar e processar esse conteúdo só para o app funcionar, como explica a política de privacidade.",
        { link: "Ler a política de privacidade", href: PAGES.privacy },
      ],
    },
    {
      id: "disponibilidade",
      title: "Disponibilidade",
      blocks: [
        "Trabalhamos para manter o app no ar e os seus dados seguros, mas o serviço pode falhar, mudar ou ficar fora do ar. Se quiser uma cópia sob o seu controle, exporte um backup em Configurações.",
        "Nada nestes termos tira os direitos que o Código de Defesa do Consumidor garante a você.",
      ],
    },
    {
      id: "mudancas",
      title: "Mudanças e lei aplicável",
      blocks: [
        "Quando estes termos mudarem, atualizamos o texto e a data no topo desta página. Se não concordar com a mudança, você pode excluir a conta. Estes termos seguem a lei brasileira.",
        "Dúvidas? Escreva para a gente:",
        email,
      ],
    },
  ],
};

export const support: LegalPage = {
  title: "Suporte",
  description: "Como falar com o Ascend, enviar um problema ou uma sugestão, recuperar a senha e excluir a conta.",
  lead: "Conte o que aconteceu ou o que falta no app. Toda mensagem é lida.",
  sections: [
    {
      id: "contato",
      title: "Escreva para a gente",
      blocks: ["Se for um problema, diga qual celular ou navegador você usa e o que estava fazendo na hora.", email],
    },
    {
      id: "feedback",
      title: "Envie pelo app",
      blocks: ["Em Configurações → Enviar feedback, você manda sugestões, problemas e críticas. A mensagem já leva a versão do app, o que ajuda a achar o erro."],
    },
    {
      id: "senha",
      title: "Esqueceu a senha?",
      blocks: ["Na tela de entrar, toque em “Esqueceu a senha?” e informe o seu e-mail. Você recebe um link para escolher uma senha nova."],
    },
    {
      id: "excluir",
      title: "Excluir a conta",
      blocks: ["No app, em Configurações → Conta → Excluir conta, ou pela página de exclusão, mesmo sem o app instalado. A exclusão é imediata e não pode ser desfeita.", deletion],
    },
  ],
};
