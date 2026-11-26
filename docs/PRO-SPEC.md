# Ascend Pro — Especificação de produto e billing

**Tipo:** spec viva. Descreve as regras **atuais** do Pro e do billing, não um plano. O PR que muda um comportamento
descrito aqui atualiza esta spec no mesmo PR.
**Decisões:** D105 em diante em `docs/DECISIONS.md` (o porquê de cada regra).
**Fora daqui:** plano de implementação no milestone "Ascend Pro: billing + novas features"; decisões pendentes na
issue #52; como está implementado em `docs/ARCHITECTURE.md`.
**Objetivo:** monetizar o Ascend PWA sem piorar o plano Free, sem acoplar as regras de negócio ao gateway e sem perder o
funcionamento offline durante o treino.

---

# 1. Produto

## 1.1 Planos

### Ascend Free
Tudo o que o app faz hoje, com uma restrição:
- Registro de treinos, cargas e repetições; histórico completo.
- Até **5 rotinas** (ver 2.2).
- Progressão determinística (dupla progressão, "+1 rep", "Hora de subir"), detecção de estagnação e deload pelo motor de
  regras (D13, D49, D50, D99–D102). Custam zero e continuam Free.
- Estatísticas atuais (tela Estatísticas: 1RM, volume, recordes, distribuição muscular, sequência).
- Dieta (adesão ao protocolo, D51).
- Backup e sync.
- **Resumo pós-treino básico** sem IA: recordes do dia e comparação com o último treino (ver 2.4).
- **Medidas corporais** (funcionalidade nova, pedida por usuário; spec própria, fora do billing — ver 1.5).

### Ascend Pro
Tudo do Free, mais:
1. **Coach de IA**: 10 perguntas por dia, no máximo 150 em 30 dias (2.1).
2. **Rotinas ilimitadas.**
3. **Resumo semanal inteligente.**
4. **Resumo pós-treino completo** (2.4).

O Free não tem cota de coach: a prova do coach é o período de teste (1.3). A v1 não ganha mais recursos Pro;
ferramentas novas de treino (calculadora de anilhas, gerador de aquecimento) entram no Free quando forem feitas, e a
importação de PDF com IA é decidida depois do lançamento, com dados de uso (D113).

## 1.2 Matriz de acesso

| Recurso | Free | Pro | Garantido no servidor |
|---|---:|---:|:---:|
| Registro de treino, histórico, estatísticas atuais | Sim | Sim | — |
| Motor de progressão e estagnação (regras) | Sim | Sim | — |
| Rotinas (arquivadas contam) | 5 | Ilimitadas | Sim |
| Coach de IA | Não | 10/dia, 150 em 30 dias (+ bônus do anual) | Sim |
| Resumo semanal | Não | 1 por semana (+1 nova tentativa se falhar) | Sim |
| Resumo pós-treino | Básico | Completo | Não (cálculo local, sem custo) |
| Dieta, backup, sync, medidas corporais | Sim | Sim | — |

Regras gerais:
- Todo recurso Pro é garantido no servidor. O app só mostra estados e convites; nenhum recurso Pro é liberado por
  configuração local, parâmetro enviado pelo app ou plano guardado no aparelho.
- Ninguém perde dados por causa do plano. Downgrade não apaga rotinas, conversas do coach nem resumos já gerados
  (continuam legíveis).
- As cotas do coach vêm do plano definido no servidor, nunca do app.
- Exceção consciente: o resumo pós-treino completo é cálculo local sem custo; o app mostra a versão Pro pelo último
  plano conhecido. Burlar isso não gera custo nem acessa dado de outra pessoa, então não há garantia no servidor (D113).

## 1.3 Período de teste (D111)

- 7 dias de Pro, **uma vez por conta** (também se a pessoa tocar várias vezes ao mesmo tempo), sem pedir cartão nem
  Pix, com a **cota cheia do Pro** (10/dia, D114).
- Começa quando a pessoa toca em "Testar o Pro por 7 dias" (num dos pontos de entrada de 1.6 ou na tela Plano), não no
  cadastro: quem já usa o app também ganha o teste, e ele começa quando a pessoa está interessada.
- Quem já tem Pro não inicia teste.
- O resumo semanal precisa aparecer no teste: como é sob demanda (2.3), quem treinou na semana anterior vê o resumo no
  primeiro dia; quem é novo pega pelo menos uma segunda-feira dentro dos 7 dias. A tela do resumo mostra a semana em
  andamento ("seu resumo fica pronto na segunda") para quem ainda não tem semana completa.
- Fim do teste = downgrade normal: nada é apagado; rotinas criadas no teste continuam, mas não dá para criar novas acima
  de 5. Aviso no app 2 dias antes e no último dia (notificação quando existir; ver milestone Notifications).
- Assinar durante o teste encerra o teste (a assinatura passa a valer).
- No último dia e ao terminar, o app abre o card de preços (3.9) com o anual selecionado e mostra o que a pessoa usou
  no teste (perguntas ao coach, resumos gerados) (D117).

## 1.4 Conta obrigatória (D106)

Ao lançar o billing, o app passa a exigir conta. O modo "usar sem conta" (dados só no aparelho) é removido.

- O app **continua local-first**: com a conta logada, o treino funciona sem sinal na academia e sincroniza depois. "Sem
  offline" aqui significa sem uso anônimo, não sem funcionamento offline.
- Quem já usa sem conta: no primeiro login, os dados locais sobem pelo sync existente (D21). Nada é apagado. As rotinas
  acima do limite Free sobem também (ver 2.2, "contas antigas").
- Consequência: todo limite passa pelo servidor, porque todo dado passa pelo sync.

## 1.5 Fora da v1

- Dashboard avançado, volume muscular avançado, comparação entre períodos: as análises já existem e rodam no aparelho;
  tirar do Free contraria a regra de não piorar o Free. Revisitar com dados de uso.
- Análise nutricional avançada: o módulo de dieta registra **adesão**, não calorias consumidas; macros existentes são
  metas. Não há dado real para "média de calorias consumidas".
- Comentário do coach no resumo pós-treino (2.4).
- Medidas corporais: funcionalidade Free nova, com spec própria (backlog "Bodyweight + trend").
- Compras na App Store / Play Store (fase das lojas; ver 3.7).
- B2B2C para consultorias (D119): vem depois do lançamento do Pro. O billing só precisa não fechar a porta: o Pro
  patrocinado é mais uma origem de acesso (3.2), e a consultoria é mais um pagador. Termos em `GLOSSARY.md`.

## 1.6 Pontos de entrada do Pro

Onde o Pro aparece para a pessoa. **Tudo isto só aparece enquanto o Pro estiver disponível para ela** (liberação
gradual controlada no servidor, D120); enquanto não estiver, o app não mostra plano, limite, teste nem convite.

Contextuais (aparecem quando a pessoa encontra um limite ou um recurso Pro):
- Ao tentar criar a 6ª rotina.
- Ao tocar no Coach sendo Free: apresentação do Coach e "Testar o Pro por 7 dias".
- No resumo pós-treino: a parte Pro aparece bloqueada, com convite para o teste (2.4).
- No resumo semanal: prévia bloqueada para quem é Free.
- No último dia do teste e quando ele termina: card de preços (1.3, 3.9).

Fixos e discretos:
- Um card no topo do Perfil: para quem é Free, convite com o teste; para quem é Pro, "Seu plano: Pro".
- Um botão "Pro" na aba Treino. O comportamento para quem já é Pro ou está no teste ainda será proposto antes do
  trabalho de checkout, seguindo a regra abaixo.

Regras:
- Quem já paga nunca vê convite para pagar.
- Sem botão "Upgrade" no cabeçalho de cada aba e sem banners fixos.

---

# 2. Funcionalidades Pro

## 2.1 Coach de IA

Regras que já valem:
- A cota diária é contada por pessoa e renova à meia-noite de São Paulo. Cada pergunta é contada uma vez; quando a
  resposta falha (provedor fora, recusa, resposta cortada ou ilegível), a pergunta é devolvida.
- Contrato A (D95): o motor determinístico decide carga, séries e repetições; a IA analisa, explica e pode propor uma
  troca de exercício que a pessoa confirma.
- A chave do modelo fica só no servidor.

Regras do Pro:
- **Acesso:** só quem tem Pro (assinatura, teste ou acesso concedido) usa o coach; para quem é Free o servidor recusa
  antes de qualquer chamada ao modelo e o app mostra o convite (1.6).
- **Limites (D114):** 10 perguntas por dia e no máximo 150 em 30 dias corridos. O teto de 30 dias só aparece no app
  quando faltam cerca de 20. A cota vem do plano; o app não a define.
- **Bônus do anual (D116):** 100 perguntas por período anual, usadas só quando a cota do dia ou dos 30 dias acaba.
  Concedidas na compra e em cada renovação do anual; o saldo vence no fim do período, sem acumular; reembolso dentro
  dos 7 dias remove o bônus. Exclusivo do anual. Uma resposta que falha devolve a pergunta ao bônus quando foi dele. O
  app mostra o saldo na tela Plano e quando a cota acaba.
- **Dono e testadores:** têm Pro por acesso concedido (3.2), não por exceção no código.
- **O que o app mostra:** a cada resposta e quando a cota acaba, o que resta no dia, nos 30 dias e no bônus, e quando a
  cota renova.

Critérios de aceite:
- Free: recusado antes de qualquer chamada ao modelo.
- Pro dentro da cota: resposta normal, com o que resta.
- Pro sem cota do dia ou dos 30 dias e sem bônus: recusado, com o horário de renovação.
- Pro anual sem cota e com bônus: resposta normal, consumindo o bônus.
- N perguntas simultâneas com cota k < N: exatamente k passam.
- Falha do provedor: a pergunta é devolvida.

**Pré-requisitos de lançamento:**
- Benchmark ao vivo do coach com o prompt final (D95). O coach é o principal motivo de pagar; não vender antes de
  validar a qualidade.
- Cache de prompt (D118): medir a taxa de cache e reorganizar o prompt com a parte fixa primeiro e sempre igual. O
  input é ~69% do custo de uma chamada típica e uma chamada com cache sai por ~1/6. Sem roteamento para fugir do horário
  de pico.

**Custo medido (D114):** modelo atual do coach, tarifa oficial de 26/11/2026 (US$ 0,15/1M input, US$ 0,60/1M output,
US$ 0,003/1M cache read; dobra em horário de pico). Chamada típica de produção (~24,4 mil de input, ~2,7 mil de output,
sem cache): ~US$ 0,0053 (R$ 0,030); pesada: ~R$ 0,046. Pior caso com o teto de 150 em 30 dias: R$ 4,58/mês, coberto
pelo anual (R$ 8,33/mês). Uso realista (3 a 6 perguntas por semana): R$ 0,40–0,80/mês.

## 2.2 Rotinas ilimitadas (D108)

**Free:** até 5 rotinas. Contam todas as rotinas não excluídas, arquivadas inclusive. Excluir libera espaço; arquivar
não. Conta-se **rotinas**, nunca versões de uma rotina.

Garantia no servidor:
- O limite vale quando uma rotina passa a existir: criar uma nova ou restaurar uma excluída.
- Editar, arquivar ou excluir uma rotina existente sempre passa.
- Duas criações ao mesmo tempo não furam o limite.
- Uma rotina recusada não deixa versões soltas no servidor.

No app:
- O app mostra o convite (1.6) ao tentar criar a 6ª rotina. Isso é só experiência; a garantia é do servidor.
- Se o sync recusar uma rotina pelo limite (plano desatualizado no aparelho ou criação offline), a rotina fica no
  aparelho marcada "não sincronizada — limite do plano Free", continua utilizável ali, e o app oferece upgrade ou
  excluir outra rotina. Essa recusa é distinta de "armazenamento cheio".

Contas antigas: quem já tem mais de 5 rotinas no servidor mantém todas; só não cria novas até ficar abaixo de 5 ou
assinar. Dados locais de quem nunca teve conta: no primeiro login, as 5 primeiras rotinas (por data de criação) sobem;
as demais ficam locais e marcadas, como acima.

Downgrade: nenhuma rotina é removida.

Critérios de aceite:
- Free com 5 rotinas: a 6ª é recusada, inclusive por escrita direta no servidor, sem passar pelo app.
- Free com 5, uma arquivada: a 6ª é recusada. Excluir uma: a 6ª passa.
- Restaurar uma excluída com 5 ativas: recusado.
- Pro: 6+ passam.
- Duas criações concorrentes com 4 rotinas: uma passa, a outra é recusada.
- Quem já tinha 7 rotinas: edita e exclui normalmente; não cria.

## 2.3 Resumo semanal inteligente (D109)

**Gerado sob demanda**, não por agendamento.

Fluxo:
1. A pessoa com Pro abre o resumo. A semana coberta é a última semana completa, segunda a domingo, no horário de São
   Paulo.
2. O app sincroniza antes de pedir (o resumo usa só dados que estão na nuvem).
3. O servidor confere o plano e reserva a geração daquela semana para a pessoa, uma vez só.
4. Os indicadores são calculados de forma determinística, a partir dos treinos da semana e das 4 anteriores: treinos,
   consistência, séries, volume, recordes, sinais do motor.
5. A IA interpreta os indicadores (pontos fortes, atenção, foco da próxima semana), com as mesmas regras do Contrato A:
   não decide carga nem séries.
6. O resultado é validado e guardado. Aberturas seguintes mostram o que foi guardado.

Regras:
- Uma geração por pessoa por semana e no máximo uma nova tentativa, só se a primeira falhou (D114). Custo na ordem de
  US$ 0,02/mês por usuário; o limite é contra abuso, não por custo.
- Orçamento próprio: não consome a cota diária do coach.
- Se a IA falhar, os indicadores numéricos são guardados e exibidos mesmo assim, com aviso; a interpretação pode ser
  tentada de novo depois.
- Semanas sem treino: resumo só com indicadores, sem chamada ao modelo.
- Resumos de semanas passadas continuam legíveis após downgrade.
- Para quem é Free: prévia bloqueada (1.6).

O que a pessoa sente por ser sob demanda: a primeira abertura da semana espera alguns segundos e não há notificação
"seu resumo chegou". Um envio agendado pode ser somado depois, quando houver push nativo, sem mudar estas regras.

Critérios de aceite:
- Free: recusado.
- Duas aberturas simultâneas: uma geração.
- Falha do modelo: indicadores disponíveis; nova tentativa possível.
- Indicadores batem com os treinos registrados.

## 2.4 Resumo pós-treino (D112, dividido em D113)

A tela de fim de treino passa a mostrar, **sem IA**:

**Free (básico):**
- Duração, séries concluídas e volume.
- Recordes batidos no treino.
- Por exercício, comparação com o último treino da mesma rotina: +carga, +reps, igual ou abaixo (mesma regra do motor:
  uma rep a mais com a mesma carga é progressão, D50).

**Pro (completo), além do básico:**
- Tendência de cada exercício nas últimas sessões (sobe, estável, cai), com os sinais do motor (D99–D102).
- Volume por grupo muscular do treino.
- Quanto o treino contribuiu para a semana (séries e volume da semana até aqui), ligando ao resumo semanal.
- Depois da v1: comentário do coach sobre o treino, sob demanda (botão), consumindo a cota; nunca automático.

A meta da próxima sessão ("+1 rep" / "Hora de subir", D49/D50) já aparece durante o treino no Free e continua lá.

Regras: calculado no aparelho, funciona offline, custo zero. Treino sem treino anterior comparável mostra só os números
do dia. Para quem é Free, a parte Pro aparece como prévia bloqueada com convite para o teste (1.6). Vira a base do
"compartilhar treino como imagem" (milestone Social).

---

# 3. Billing

## 3.1 Princípio

O app conhece só o **plano efetivo** da pessoa. O gateway processa pagamentos; o servidor confirma o estado de cada
assinatura com o gateway, guarda esse estado e aplica os limites; o app apresenta. As regras de negócio não dependem de
qual gateway é usado.

## 3.2 Origem do acesso (D107)

- O plano de uma pessoa nunca é gravado à parte: é sempre **derivado** de duas origens, e vale o melhor plano entre
  elas. Sem nenhuma, a pessoa é Free. Uma fonte de verdade, sem divergência.
  - **Assinaturas** que dão acesso agora (3.4).
  - **Acessos concedidos** sem assinatura, válidos e não revogados: dono, testador, cortesia, suporte, período de teste
    (1.3) e, depois, Pro patrocinado por uma consultoria (D119). Podem ter prazo ou não.
- Os limites e recursos de cada plano (rotinas, cotas do coach, novas tentativas do resumo, bônus do anual) são
  definidos no servidor, por plano.
- Cada assinatura registra o intervalo (mensal ou anual), o preço cobrado e se é de fundador (D115).
- Dados de cobrança não são documentos do sync: não vão para o aparelho como treino ou rotina.

## 3.3 O que o app mostra

O app pede ao servidor o plano da pessoa: plano, situação, origem, fim do período ou do teste, se a renovação foi
cancelada, intervalo, se é fundador, se o teste já foi usado, recursos, limites e uso (perguntas restantes no dia, nos
30 dias e no bônus; rotinas em uso).

O app guarda a última resposta para exibir offline; ela nunca libera nada no servidor. Qualquer resposta inesperada é
lida como Free, nunca como mais acesso.

## 3.4 Ciclo de vida

Estados: pendente, em teste, ativa, pagamento atrasado, cancelada, expirada, reembolsada.

Dá acesso Pro:
- Em teste e ativa.
- Cancelada enquanto o período pago continua (cancelou, mas já pagou até a data).
- Pagamento atrasado dentro da tolerância configurada (decisão pendente; até ser decidida, sem tolerância).

Não dá acesso: pendente, expirada, reembolsada, cancelada após o fim do período.

Reembolso por direito de arrependimento (CDC, 7 dias): reembolso total, o acesso acaba na hora e o bônus do anual é
removido. Depois dos 7 dias (D117), cancelar desliga a renovação; o acesso continua até o fim do período pago, sem
reembolso proporcional (vale para mensal e anual). Os termos de uso precisam dizer isso claramente (3.8).

## 3.5 Notificações de pagamento e consistência

- Toda notificação do gateway tem a autenticidade verificada antes de qualquer coisa; se for inválida, nada é gravado.
- Cada notificação é registrada uma vez; uma repetida não é processada de novo.
- **A ordem das notificações não é confiável:** a cada notificação, o servidor busca o estado atual da assinatura no
  gateway e grava esse estado. Notificações repetidas ou fora de ordem convergem para o mesmo resultado.
- Uma reconciliação diária relê do gateway as assinaturas alteradas recentemente, para cobrir notificações perdidas.
- As notificações não vêm com o login de ninguém; a credencial de servidor que o billing usa para gravar não serve para
  nenhuma outra parte do app.

## 3.6 Segurança

- Só o servidor grava assinaturas, clientes do gateway, notificações de pagamento, acessos concedidos e resumos
  semanais. Cada pessoa lê só os próprios dados de cobrança e não escreve em nenhum deles.
- O app nunca define o próprio plano nem o próprio limite.
- Credenciais do gateway só no servidor.
- Trilha de auditoria: toda notificação de pagamento fica registrada e todo acesso concedido diz quem o concedeu.
- Isolamento entre pessoas e tentativas de manipular o plano pelo app são testados.

## 3.7 Gateway e lojas (D110)

- O billing fala com o gateway por uma interface própria; trocar de gateway ou somar uma loja não muda estas regras.
  Desenvolvimento e testes usam um gateway simulado.
- Gateway real: brasileiro, com **cartão recorrente e Pix Automático** (mensal) e, no anual, **Pix à vista ou cartão
  em até 12x sem juros** (D115; cai para 6x se a taxa de parcelamento do gateway for alta; a taxa entra no critério
  de escolha). Candidatos: AbacatePay, Asaas, Pagar.me, Mercado Pago. A escolha depende do CNPJ.
- Lojas: o modelo aceita App Store e Play Store como origens de assinatura, mas não há validação de compras nesta fase.
  Antes de publicar nas lojas, conferir as regras vigentes (Apple 3.1.3(b), decisões do CADE, Play Billing).

## 3.8 Requisitos legais (antes da cobrança real)

- CNPJ e emissão de NFS-e.
- Termos de uso e política de privacidade (LGPD: dados de saúde são sensíveis).
- Direito de arrependimento de 7 dias (CDC) e cancelamento tão simples quanto assinar.
- Exclusão de conta disponível no app.
- Política de cancelamento e reembolso (3.4) e regras do preço de fundador e do bônus nos termos.

## 3.9 Preço, anual e card de preços (D115–D117)

| | Mensal | Anual |
|---|---|---|
| Preço | R$ 14,90/mês | R$ 99,90/ano (R$ 8,33/mês, ~44% de desconto) |
| Pagamento | Cartão recorrente ou Pix Automático | Pix à vista ou cartão em até 12x sem juros |
| Preço de fundador | — | Assinou no período de lançamento: renova a R$ 99,90 enquanto não cancelar |
| Selo "Membro fundador" | — | Sim (mesma regra do preço de fundador) |
| Bônus de perguntas | — | 100 por ano (2.1) |

Preço é ponto de partida, revisto depois de medir o custo real por usuário Pro. O fim do período de fundador é
definido no lançamento e precisa ser real (data publicada).

Card de preços:
- Anual **já selecionado**, etiqueta "Melhor custo-benefício", preço como "R$ 8,33/mês" com "R$ 99,90 por ano"
  embaixo, "Economize 44%" e os benefícios (fundador, selo, +100 perguntas de presente).
- Mensal ao lado, sem destaque.
- Sem contagem regressiva nem urgência falsa.

Controle de margem (D118): acompanhar o custo de IA por usuário Pro no mês e no total, comparado à receita líquida.
Meta: custo de IA abaixo de 25% da receita líquida; acima disso, revisar as cotas dos planos.

---

# 4. Definição de pronto

- A pessoa assina pelo PWA (cartão e Pix) e o plano muda quando o gateway confirma o pagamento.
- Coach, resumo e limite de rotinas são garantidos no servidor; o app não consegue burlar.
- O Free continua funcional, inclusive offline com conta logada.
- Cancelamento, expiração e reembolso funcionam e ninguém perde dados.
- Testes de segurança e do fluxo financeiro aprovados em sandbox.
- Adicionar App Store e Play Store não muda as regras de acesso, só soma uma origem de assinatura.
