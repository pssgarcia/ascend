# Ascend Pro — Product & Engineering Specification

**Versão:** 2.1 (2026-11-26)
**Status:** Escopo da v1 aprovado; implementação pendente
**Decisões:** D105–D120 em `docs/DECISIONS.md`
**Objetivo:** monetizar o Ascend PWA sem piorar o plano Free, sem acoplar as regras de negócio ao gateway e sem perder o
funcionamento offline durante o treino.

O que mudou desde a v1.0: escopo reduzido a três recursos Pro; limite de rotinas aplicado no banco (trigger), não só
no app; resumo semanal gerado sob demanda, sem cron; entitlements derivados em vez de gravados em duas tabelas;
conta obrigatória ao lançar o billing; análises avançadas e nutrição avançada saíram da v1 (ficam no backlog).

O que mudou na v2.1: cota do coach, preço, benefícios do anual (preço de fundador, selo, bônus de perguntas), card de
preços, política de cancelamento, resumo pós-treino dividido entre Free e Pro, controles de custo (cache e margem).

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
- **Resumo pós-treino básico** sem IA: recordes do dia e comparação com o último treino (funcionalidade nova; ver 2.4).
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

| Recurso | Free | Pro | Onde é garantido |
|---|---:|---:|---|
| Registro de treino, histórico, estatísticas atuais | Sim | Sim | — |
| Motor de progressão e estagnação (regras) | Sim | Sim | — |
| Rotinas (arquivadas contam) | 5 | Ilimitadas | Trigger no Supabase |
| Coach de IA | Não | 10/dia, 150 em 30 dias (+ bônus do anual) | apps/api + função SQL |
| Resumo semanal | Não | 1 por semana (+1 nova tentativa se falhar) | apps/api + função SQL |
| Resumo pós-treino | Básico | Completo | App (cálculo local, sem custo) |
| Dieta, backup, sync, medidas corporais | Sim | Sim | — |

Regras gerais:
- Todo recurso Pro é garantido no servidor (banco ou apps/api). O app só mostra estados e paywall; nenhum recurso Pro é
  liberado por flag local, parâmetro do cliente ou cache do app.
- Ninguém perde dados por causa do plano. Downgrade não apaga rotinas, conversas do coach nem resumos já gerados
  (continuam legíveis).
- As cotas do coach vêm do plano no banco (`plans.limits`), não de variável de ambiente nem do chamador.
- Exceção consciente: o resumo pós-treino completo é cálculo local sem custo; o app mostra a versão Pro pelo plano em
  cache. Burlar isso não gera custo nem acessa dado de outra pessoa, então não há garantia no servidor (D113).

## 1.3 Período de teste (D111)

- 7 dias de Pro, **uma vez por conta**, sem pedir cartão nem Pix, com a **cota cheia do Pro** (10/dia, D114).
- Começa quando a pessoa toca em "Testar o Pro por 7 dias" (paywall ou tela Plano), não no cadastro: quem já usa o app
  também ganha o teste, e ele começa quando a pessoa está interessada.
- Implementação: grant em `entitlement_grants` com `reason = 'trial'` e `expires_at = now() + 7 dias`, criado pela RPC
  `start_trial()` (security definer). Índice único parcial garante um trial por usuário, inclusive em chamadas
  simultâneas.
- O resumo semanal precisa aparecer no teste: como é sob demanda (2.3), quem treinou na semana anterior vê o resumo no
  primeiro dia; quem é novo pega pelo menos uma segunda-feira dentro dos 7 dias. A tela do resumo mostra a semana em
  andamento ("seu resumo fica pronto na segunda") para quem ainda não tem semana completa.
- Fim do teste = downgrade normal: nada é apagado; rotinas criadas no teste continuam, mas não dá para criar novas acima
  de 5. Aviso no app 2 dias antes e no último dia (notificação quando existir; ver milestone Notifications).
- Assinar durante o teste encerra o grant de trial (a assinatura passa a valer).
- No último dia e ao terminar, o app abre o card de preços (3.9) com o anual selecionado e mostra o que a pessoa usou
  no teste (perguntas ao coach, resumos gerados) (D117).

## 1.4 Conta obrigatória (D106)

Ao lançar o billing, o app passa a exigir conta. O modo "usar sem conta" (dados só no aparelho) é removido.

- O app **continua local-first**: com a conta logada, o treino funciona sem sinal na academia e sincroniza depois. "Sem
  offline" aqui significa sem uso anônimo, não sem funcionamento offline.
- Quem já usa sem conta: no primeiro login, os dados locais sobem pelo sync existente (merge em três vias, D21). Nada é
  apagado. As rotinas acima do limite Free sobem também (ver 2.2, "contas antigas").
- Consequência: todo limite passa pelo servidor, porque todo dado passa pelo sync.

## 1.5 Fora da v1

- Dashboard avançado, volume muscular avançado, comparação entre períodos: as análises já existem no domínio
  (`packages/domain/analytics`) e rodam no aparelho; tirar do Free contraria a regra de não piorar o Free. Revisitar
  com dados de uso.
- Análise nutricional avançada: o módulo de dieta registra **adesão**, não calorias consumidas; macros existentes são
  metas. Não há dado real para "média de calorias consumidas".
- Comentário do coach no resumo pós-treino (2.4).
- Medidas corporais: funcionalidade Free nova, com spec própria (BACKLOG "Bodyweight + trend").
- Compras na App Store / Play Store (fase das lojas; ver 3.7).
- B2B2C para consultorias (D119): vem depois do lançamento do Pro. O billing só precisa não fechar a porta: o Pro
  patrocinado é um grant `org`, e a consultoria é mais um pagador. Termos em `GLOSSARY.md`.

---

# 2. Funcionalidades Pro

## 2.1 Coach de IA

O que já existe (não reimplementar):
- `consume_coach_quota` (0006/0007/0011): consumo atômico por usuário e dia no fuso `America/Sao_Paulo`, via
  **ticket**; `finish_coach_call` fecha o ticket e **devolve a cota** quando a resposta falha (0007). O servidor usa o
  token do próprio usuário (sem service key).
- Contrato A (D95): motor determinístico decide carga/séries/reps; a IA analisa, explica e pode propor uma troca.

O que muda:
- **Acesso:** `consume_coach_quota` passa a verificar o plano efetivo (`effective_entitlement`, 3.2) e lê o limite do
  plano no banco. Usuário Free recebe erro `plan_required` (HTTP 403 no apps/api, com indicação de upgrade).
- **Limites (D114):** 10 perguntas por dia (renova à meia-noite de São Paulo) e no máximo 150 em 30 dias corridos
  (soma das linhas de `coach_usage` dos últimos 30 dias). Valores em `plans.limits` (`daily_coach`, `rolling_30d_coach`).
  O teto de 30 dias só aparece no app quando faltam cerca de 20. O parâmetro `p_limit` e a variável
  `COACH_DAILY_LIMIT` deixam de definir a cota (no máximo servem como teto de emergência menor que o do plano).
- **Bônus do anual (D116):** 100 perguntas por período anual, usadas só quando a cota do dia ou dos 30 dias acaba.
  Concedidas na compra e em cada renovação do anual; o saldo vence no fim do período, sem acumular; reembolso dentro
  dos 7 dias remove o bônus. Exclusivo do anual. Tabela `coach_bonus_credits` (usuário, assinatura, período,
  concedido, usado, vence em), consumida por `consume_coach_quota` depois dos limites normais, no mesmo ticket (a
  devolução por falha devolve ao bônus quando foi dele). O app mostra o saldo na tela Plano e quando a cota acaba.
- **Dono e testadores:** `COACH_OWNER_IDS` vira um grant manual (3.2). `FEATURES.coach` sai; o acesso depende só do
  plano.
- **Resposta:** o apps/api devolve `left`, `left_30d`, `bonus_left` e o horário de renovação (meia-noite de São
  Paulo) em todo 200 e no 429.

Critérios de aceite:
- Free → 403 `plan_required`, antes de qualquer chamada ao modelo.
- Pro dentro da cota → resposta normal com `left`.
- Pro sem cota do dia ou dos 30 dias e sem bônus → 429 com horário de renovação.
- Pro anual sem cota e com bônus → resposta normal, consumindo o bônus.
- N chamadas simultâneas com cota k < N → exatamente k passam.
- Falha do provedor → cota devolvida (teste existente continua verde).
- Chave do modelo só no servidor.

**Pré-requisitos de lançamento:**
- Benchmark ao vivo do coach com o prompt final (D95, pendente). O coach é o principal motivo de pagar; não vender
  antes de validar a qualidade.
- Cache de prompt (D118): medir a taxa de cache em `coach_calls` e reorganizar o prompt com a parte fixa primeiro e
  sempre igual. O input é ~69% do custo de uma chamada típica e uma chamada com cache sai por ~1/6. Sem roteamento
  para fugir do horário de pico.

**Custo medido (D114):** modelo `deepseek/deepseek-v4.1-flash-1017` via OpenRouter, tarifa oficial de 26/11/2026
(US$ 0,15/1M input, US$ 0,60/1M output, US$ 0,003/1M cache read; dobra em horário de pico). Chamada típica de produção
(~24,4 mil de input, ~2,7 mil de output, sem cache): ~US$ 0,0053 (R$ 0,030); pesada: ~R$ 0,046. Pior caso com o teto
de 150 em 30 dias: R$ 4,58/mês, coberto pelo anual (R$ 8,33/mês). Uso realista (3 a 6 perguntas por semana):
R$ 0,40–0,80/mês.

## 2.2 Rotinas ilimitadas (D108)

**Free:** até 5 rotinas. Contam todas as rotinas não excluídas, arquivadas inclusive. Excluir libera espaço; arquivar
não. Conta-se **rotinas** (`routines`), nunca versões (`routine_versions`).

Garantia no servidor — trigger `before insert or update` em `public.routines`:
- Dispara quando a linha passa a existir como rotina ativa: `insert` com `deleted = false`, ou `update` de
  `deleted = true` para `false` (restaurar uma excluída).
- Pega `pg_advisory_xact_lock` por usuário, conta as rotinas não excluídas do usuário e, se o plano efetivo tiver
  limite e a contagem já estiver no limite, recusa com SQLSTATE `23514` e mensagem `routine limit exceeded`.
- Atualizar ou excluir uma rotina existente sempre passa.

Trigger em `public.routine_versions`: recusa versão cuja rotina não existe no servidor para o mesmo usuário (assim, uma
rotina recusada não deixa versões soltas). O sync precisa enviar `routine` antes de `routine_version` (verificar a
ordem em `supabaseRemote.push`).

No app:
- O app lê o plano (cache local do `my_entitlement`, 3.3) e mostra o paywall ao tentar criar a 6ª rotina. Isso é só
  experiência; a garantia é o trigger.
- Se o sync recusar uma rotina (`routine limit exceeded`, cache desatualizado ou criação offline), a rotina fica no
  aparelho marcada "não sincronizada — limite do plano Free", continua utilizável ali, e o app oferece upgrade ou
  excluir outra rotina. `upsertWithFallback` já trata `23514` linha a linha; é preciso distinguir esta mensagem da cota
  de armazenamento (`isQuotaFailure`).

Contas antigas: quem já tem mais de 5 rotinas no servidor mantém todas; só não cria novas até ficar abaixo de 5 ou
assinar. Dados locais de quem nunca teve conta: no primeiro login, as 5 primeiras rotinas (por data de criação) sobem;
as demais ficam locais e marcadas, como acima. (Alternativa a decidir na implementação do PR-04: grant de transição
para usuários existentes. Não inventar sem aprovação.)

Downgrade: nenhuma rotina é removida.

Critérios de aceite (testes em PGlite, `supabase/test/`):
- Free com 5 rotinas: a 6ª é recusada, inclusive por upsert direto na API REST.
- Free com 5, uma arquivada: a 6ª é recusada. Excluir uma: a 6ª passa.
- Restaurar uma excluída com 5 ativas: recusado.
- Pro: 6+ passam.
- Duas inserções concorrentes com 4 rotinas: uma passa, a outra é recusada.
- Usuário com 7 rotinas antes da migration: edita e exclui normalmente; não cria.

## 2.3 Resumo semanal inteligente (D109)

**Gerado sob demanda**, não por cron.

Fluxo:
1. O usuário Pro abre o resumo. A semana coberta é a última semana completa, segunda a domingo, no fuso
   `America/Sao_Paulo`.
2. O app sincroniza antes de pedir (o resumo usa só dados na nuvem).
3. `POST /api/summary` no apps/api, com o token do usuário. O servidor verifica o plano e reserva a geração da semana
   (`weekly_summaries`, chave única `(user_id, week_start)`; reserva atômica, como o ticket do coach).
4. O servidor lê os treinos da semana e das 4 anteriores **com o token do usuário** (RLS) e calcula os indicadores com
   as funções do `packages/domain` (determinísticas): treinos, consistência, séries, volume, recordes, sinais do motor.
5. Os indicadores vão ao modelo para interpretação (pontos fortes, atenção, foco da próxima semana), com saída
   estruturada (zod) e as mesmas regras do Contrato A: a IA não decide carga nem séries.
6. O resultado é validado e gravado. Aberturas seguintes leem do banco.

Regras:
- Uma geração por usuário por semana e no máximo uma nova tentativa, só se a primeira falhou (D114). Custo na ordem de
  US$ 0,02/mês por usuário; o limite é contra abuso, não por custo.
- Orçamento próprio: não consome a cota diária do coach.
- Se a IA falhar, os indicadores numéricos são gravados e exibidos mesmo assim, com aviso; a interpretação pode ser
  tentada de novo depois.
- Semanas sem treino: resumo só com indicadores, sem chamada ao modelo.
- Resumos de semanas passadas continuam legíveis após downgrade.

Por que sob demanda: não exige service key (o servidor só lê com o token do usuário); usa dados completos (quem treinou
offline já sincronizou ao abrir); só gasta com quem abre; sem job, fila ou recuperação de execuções perdidas. Custo: a
primeira abertura da semana espera alguns segundos e não há notificação "seu resumo chegou". Um cron pode ser somado
depois, quando houver push nativo, sem mudar o modelo.

Critérios de aceite:
- Free → 403 `plan_required`.
- Duas aberturas simultâneas → uma geração.
- Falha do modelo → indicadores disponíveis; nova tentativa possível.
- Indicadores batem com os treinos registrados (testes no domínio).

## 2.4 Resumo pós-treino (D112, dividido em D113)

Hoje a tela de fim de treino só confirma o salvamento, a atualização da rotina e avisos (`ActiveWorkout.tsx`,
`Summary`). Passa a mostrar, **sem IA**:

**Free (básico):**
- Duração, séries concluídas e volume.
- Recordes batidos no treino (`workoutRecordCounts`, `detectLivePRs`).
- Por exercício, comparação com o último treino da mesma rotina: +carga, +reps, igual ou abaixo (mesma regra do motor:
  uma rep a mais com a mesma carga é progressão, D50).

**Pro (completo), além do básico:**
- Tendência de cada exercício nas últimas sessões (sobe, estável, cai), com os sinais do motor (D99–D102).
- Volume por grupo muscular do treino.
- Quanto o treino contribuiu para a semana (séries e volume da semana até aqui), ligando ao resumo semanal.
- Depois da v1: comentário do coach sobre o treino, sob demanda (botão), consumindo a cota; nunca automático.

A meta da próxima sessão ("+1 rep" / "Hora de subir", D49/D50) já aparece durante o treino no Free e continua lá.

Regras: calculado no aparelho com as funções do `packages/domain`, funciona offline, custo zero. Treino sem treino
anterior comparável mostra só os números do dia. Para quem é Free, a parte Pro aparece como prévia bloqueada com
convite para o teste. Vira a base do "compartilhar treino como imagem" (milestone Social).

---

# 3. Billing

## 3.1 Princípio

O app conhece só o **plano efetivo**. Gateway processa pagamentos; apps/api orquestra checkout e webhooks; Supabase
guarda o estado e aplica os limites; o PWA apresenta.

```
PWA ──checkout──► apps/api ──► Gateway
                                  │ webhook
                                  ▼
                   apps/api (verifica e busca o estado atual no gateway)
                                  │ apply_billing_event()
                                  ▼
          Supabase: subscriptions + entitlement_grants ──► effective_entitlement(uid)
                                  ▲
       triggers de rotinas, consume_coach_quota, /api/summary, my_entitlement()
```

## 3.2 Modelo de dados (D107)

| Tabela | Papel |
|---|---|
| `plans` | Catálogo: `code` (`free`, `pro`), `name`, `active`, `limits` jsonb (`routines`: 5 ou null; `daily_coach`: 10; `rolling_30d_coach`: 150; `weekly_summary_retries`: 1), `features` jsonb. Preços e intervalos (mensal, anual) por plano. |
| `billing_customers` | `user_id` ↔ `provider` + `provider_customer_id` (único por provider). |
| `subscriptions` | `id`, `user_id`, `provider` (`web_<gateway>`, futuramente `app_store`, `play_store`), `provider_subscription_id` (único por provider), `plan_code`, `status` (normalizado, 3.4), `current_period_start`, `current_period_end`, `cancel_at_period_end`, `created_at`, `updated_at`. |
| `entitlement_grants` | Acessos manuais: `user_id`, `plan_code`, `reason` (`owner`, `tester`, `comp`, `support`, `trial`; futuramente `org` para o Pro patrocinado por uma consultoria, D119), `expires_at` (nulo = sem prazo), `created_by`, `created_at`. Substitui `COACH_OWNER_IDS`. |
| `coach_bonus_credits` | Bônus do anual (D116): `user_id`, `subscription_id`, `period_start`, `granted`, `used`, `expires_at`. Único em `(subscription_id, period_start)`. |
| `billing_events` | `id`, `provider`, `provider_event_id`, `event_type`, `payload` jsonb, `received_at`, `processed_at`, `processing_status`, `error`. Único em `(provider, provider_event_id)`. |
| `weekly_summaries` | `user_id`, `week_start`, `status`, `indicators` jsonb, `interpretation` jsonb, `prompt_version`, `created_at`. Único em `(user_id, week_start)`. |

**Entitlement não é tabela gravada.** É a função `effective_entitlement(uid)` (security definer): o maior plano entre
assinaturas que dão acesso agora (3.4) e grants válidos; sem nenhum, `free`. Uma fonte de verdade, sem divergência.

`subscriptions` também guarda `interval` (`month`, `year`), `price_cents` cobrado e `founder` (boolean, D115).

Essas tabelas **não** entram no `CLOUD_TABLES` (não são documentos sincronizados).

## 3.3 Leitura pelo app

`my_entitlement()` (RPC no Supabase, com o token do usuário) devolve:

```json
{
  "plan": "pro",
  "status": "active",
  "source": "web_gateway",
  "current_period_end": "2026-12-20T03:00:00Z",
  "cancel_at_period_end": false,
  "features": { "coach": true, "unlimited_routines": true, "weekly_summary": true },
  "interval": "year",
  "founder": true,
  "limits": { "daily_coach": 10, "rolling_30d_coach": 150, "routines": null },
  "usage": { "coach_left_today": 7, "coach_left_30d": 121, "coach_bonus_left": 100, "routines": 8 }
}
```

O app guarda a última resposta para exibir offline; ela nunca libera nada no servidor.

## 3.4 Ciclo de vida

Estados normalizados: `pending`, `trialing`, `active`, `past_due`, `canceled`, `expired`, `refunded`. O adapter do
gateway mapeia os estados dele.

Dá acesso Pro:
- `trialing` e `active`.
- `canceled` com `cancel_at_period_end` e `current_period_end` no futuro (cancelou, mas o período pago continua).
- `past_due` dentro da tolerância configurada (decisão pendente; padrão sem tolerância até ser decidido).

Não dá acesso: `pending`, `expired`, `refunded`, `canceled` após o fim do período.

Reembolso por direito de arrependimento (CDC, 7 dias): reembolso total, `refunded` encerra o acesso na hora e remove o
bônus do anual. Depois dos 7 dias (D117), cancelar desliga a renovação; o acesso continua até o fim do período pago,
sem reembolso proporcional (vale para mensal e anual). Os termos de uso precisam dizer isso claramente (3.8).

## 3.5 Webhooks e consistência

- Endpoint em apps/api por provider: `POST /api/billing/webhook/<provider>`.
- Verifica a autenticidade (assinatura ou token do gateway) antes de qualquer coisa; inválido → 401 e nada gravado.
- Registra o evento em `billing_events` (duplicado → 200 sem reprocessar).
- **Não confia na ordem dos eventos:** a cada evento, busca o estado atual da assinatura na API do gateway e grava esse
  estado. Eventos repetidos ou fora de ordem convergem para o mesmo resultado.
- Escrita por uma única função SQL `apply_billing_event(...)`, idempotente.
- Credencial: o webhook não tem token de usuário, então o apps/api precisa de uma credencial de servidor só para o
  módulo de billing (service key do Supabase restrita a esse módulo, ou um papel Postgres dedicado que só executa
  `apply_billing_event`; preferir o papel dedicado). Nenhuma outra rota usa essa credencial.
- Reconciliação: rota protegida que relê do gateway as assinaturas alteradas nas últimas N horas, para cobrir
  webhooks perdidos. Pode ser chamada por cron da Vercel uma vez ao dia (este é o único cron do billing).

## 3.6 Segurança

- Só o servidor grava `subscriptions`, `billing_customers`, `billing_events`, `entitlement_grants`, `weekly_summaries`.
  RLS: usuário lê só as próprias linhas; nenhuma policy de escrita para `authenticated`.
- O cliente nunca define o próprio plano nem o próprio limite.
- Credenciais do gateway só no apps/api.
- Trilha de auditoria: `billing_events` + `created_by` nos grants.
- Testes de RLS e de manipulação de plano em `supabase/test/` (PGlite, D80).

## 3.7 Gateway e lojas (D110)

- Contrato `PaymentProvider` em apps/api: `ensureCustomer`, `createCheckout`, `cancelAtPeriodEnd`, `getSubscription`,
  `verifyWebhook`, `normalizeEvent`. Implementação `mock` para testes e desenvolvimento.
- Gateway real: brasileiro, com **cartão recorrente e Pix Automático** (mensal) e, no anual, **Pix à vista ou cartão
  em até 12x sem juros** (D115; cai para 6x se a taxa de parcelamento do gateway for alta; a taxa entra no critério
  de escolha). Candidatos: AbacatePay, Asaas, Pagar.me,
  Mercado Pago. Escolha depende do CNPJ (pendente); só o PR do gateway real espera essa escolha.
- Lojas: o modelo aceita `app_store` e `play_store` como providers, mas não há validação de compras nesta fase. Antes
  de publicar nas lojas, conferir as regras vigentes (Apple 3.1.3(b), decisões do CADE, Play Billing).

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
definido no rollout e precisa ser real (data publicada).

Card de preços:
- Anual **já selecionado**, etiqueta "Melhor custo-benefício", preço como "R$ 8,33/mês" com "R$ 99,90 por ano"
  embaixo, "Economize 44%" e os benefícios (fundador, selo, +100 perguntas de presente).
- Mensal ao lado, sem destaque.
- Sem contagem regressiva nem urgência falsa.

Controle de margem (D118): consulta em `supabase/checks/usage.sql` com o custo de IA por usuário Pro no mês e no
total (a partir de `coach_calls` e `coach_model_prices`), comparado à receita líquida. Meta: custo de IA abaixo de 25%
da receita líquida; acima disso, revisar as cotas em `plans.limits`.

---

# 4. Plano de implementação — PRs

Cada PR: escopo pequeno, testes da mudança, migration rodada no Supabase antes do push na `main`.

## Fase 0 — Decisões
- **PR-01: Spec e decisões** (este documento, D105–D118).

## Fase 1 — Fundação (sem gateway)
- **PR-02: Schema de billing.** `plans`, `billing_customers`, `subscriptions`, `entitlement_grants`, `billing_events`,
  `coach_bonus_credits`, `effective_entitlement`, `my_entitlement`, `start_trial`, RLS, testes PGlite. Seed: planos `free` e `pro`; grant
  `owner` para o dono.
- **PR-03: Entitlements no app.** Hook que lê e guarda `my_entitlement`; tela "Plano" em Configurações (só leitura).
- **PR-04: Limite de rotinas.** Triggers em `routines` e `routine_versions`; tratamento de `routine limit exceeded`
  no sync; marca "não sincronizada"; paywall provisório. Testes de concorrência e contas antigas.
- **PR-05: Coach por plano.** `consume_coach_quota` lê plano e limites do banco (10/dia, 150 em 30 dias, bônus do
  anual); fim de `COACH_OWNER_IDS` e `FEATURES.coach`; respostas 403 `plan_required` e 429 com renovação.
- **PR-17: Cache de prompt do coach** (pré-requisito de lançamento, D118): taxa de cache em `coach_calls`, parte fixa
  do prompt primeiro.
- **PR-06: Conta obrigatória.** Remove o modo sem conta; fluxo de primeiro login que sobe os dados locais; textos em
  `pt.ts`.

## Fase 2 — Assinatura
- **PR-07: `PaymentProvider` + mock.** Contrato, mock, `POST /api/billing/checkout`, `apply_billing_event`.
- **PR-08: Webhooks.** Verificação, idempotência, busca do estado atual, reconciliação diária.
- **PR-09: Ciclo de vida.** Cancelamento no fim do período, `past_due`, expiração, reembolso.
- **PR-10: Paywall e checkout.** Card de preços (3.9), CTA, teste de 7 dias, estados pendente/aprovado (Pix leva
  tempo), retorno ao app, gerenciar assinatura, saldo do bônus, selo de fundador, card ao fim do teste.
- **PR-11: Gateway real em sandbox** (depois da escolha do gateway e do CNPJ).

## Fase 3 — Resumos
- **PR-16: Resumo pós-treino (básico Free, completo Pro, sem IA)** — 2.4. A parte básica independe do billing; a
  completa usa o plano em cache (PR-03).
- **PR-12: Indicadores semanais no domínio** (puros, testados).
- **PR-13: `/api/summary` + `weekly_summaries` + tela.**

## Fase 4 — Lançamento
- **PR-14: E2E e segurança em sandbox:** checkout, renovação, cancelamento, inadimplência, webhook duplicado,
  inválido e fora de ordem, manipulação de plano pelo cliente, isolamento entre usuários, expiração.
- **PR-15: Rollout:** ligar a flag `pro` para todos (D120: até lá o Pro, o limite de rotinas e o teste só existem para
  quem está em `app_flags.user_ids`), secrets e webhooks de produção, plano Pro ativo, monitoramento (conversões, falhas de pagamento,
  custo do coach em `coach_calls`), procedimento de rollback (desligar checkout sem tirar acesso de quem pagou).
- **PR-18: Consulta de margem** em `supabase/checks/usage.sql` (D118), preenchendo `coach_model_prices`.

Gates de lançamento: benchmark ao vivo do coach (D95); cache de prompt (PR-17); CNPJ e gateway; requisitos legais (3.8).

---

# 5. Decisões pendentes (não inventar na implementação)

1. Gateway e CNPJ (inclui a taxa do parcelamento em 12x).
2. Tolerância para pagamento atrasado (`past_due`).
3. Data de fim do período de fundador.
4. Usuários existentes acima de 5 rotinas: em 26/11/2026, 11 contas com exatamente 5 e 5 com mais de 5 (até 60), de 22
   com rotinas. Só as 5 primeiras sobem (quem não tem conta), ou grant de transição no lançamento?

Resolvidas nesta versão: fuso e renovação da cota (meia-noite de `America/Sao_Paulo`, já em produção); horário do
resumo (sob demanda, semana segunda–domingo); período de teste (7 dias, D111); escopo nutricional e muscular (fora da v1); cota do coach (D114); preço, anual e
benefícios (D115, D116); card e cancelamento (D117).

# 6. Definição de pronto

- O usuário assina pelo PWA (cartão e Pix) e o plano muda pelo webhook.
- Coach, resumo e limite de rotinas são garantidos no servidor; o cliente não consegue burlar.
- O Free continua funcional, inclusive offline com conta logada.
- Cancelamento, expiração e reembolso funcionam e ninguém perde dados.
- Testes de segurança e do fluxo financeiro aprovados em sandbox.
- Adicionar App Store e Play Store é só um provider novo.
