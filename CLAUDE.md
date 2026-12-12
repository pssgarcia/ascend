# CLAUDE.md — Ascend (Hevy-inspired tracker + AI Fitness Tutor)

Contexto completo para continuar o projeto sem a conversa original. Idioma de trabalho com o usuário: **português (pt-BR)**. Código, nomes, commits, PRs e docs do repo (specs, `ARCHITECTURE.md`, `DECISIONS.md`, `GLOSSARY.md`) em inglês; a conversa comigo segue em pt-BR.

## 1. O que é e por quê

Duas entregas, uma sobre a outra:
- **A. Rastreador de treino** funcional, inspirado no comportamento do app Hevy (Android), implementado de forma independente.
- **B. AI Fitness Tutor** em cima do rastreador: lê o histórico real e **propõe** mudanças em rotinas; o usuário aceita/recusa.

Regras inegociáveis do projeto:
1. **Clean-room**: nenhum código, dado, imagem, fonte, nome ou marca do Hevy. Biblioteca de exercícios escrita do zero. Só estrutura/comportamento inspirados (abas, claro/escuro); a identidade visual é própria (D75).
2. **O tutor nunca altera treinos concluídos.** Histórico é imutável; só o usuário revisa (`reviseWorkout(actor='user')` → `WorkoutRevision`, trilha auditável). O tutor só recebe leitura (`HistoryReader`) e só propõe `Recommendation` com mudanças tipadas em **rotinas**; `applyRecommendation` é apenas do usuário e cria nova versão da rotina.
3. Evidência separada de decisão de projeto (docs/DECISIONS.md é append-only).
4. Chave do provedor de modelo (`TUTOR_API_KEY`: OpenRouter por padrão, ou Anthropic) **nunca** vai no app; só em `apps/api`.
5. **Premissa de treino: progressão a cada treino.** O usuário sempre tenta superar o treino anterior. Dupla progressão = bateu o topo da faixa de repetições em todas as séries de trabalho **no último treino** → sobe uma carga (D49). Nunca exigir duas ou mais sessões. **Uma rep a mais também é progressão** (D50): abaixo do topo da faixa, a meta de cada série é 1 rep a mais que no último treino com a mesma carga; ao chegar no topo, sugere subir a carga; com carga nova, a meta volta ao mínimo da faixa. Regras, dicas no treino e o coach de IA partem dessa premissa.
6. Não capturar a tela inteira do celular do usuário (já houve um deslize de privacidade: screenshot via adb capturou a tela toda; foi apagada sem ser vista).

## 2. Layout do monorepo (npm workspaces, TypeScript)

| Caminho | Papel |
|---|---|
| `packages/domain` | Regras puras (sem I/O): catálogo (445 exercícios em `library.ts`, `namePt`, apelidos de academia; D83), sessão (máquina de estados, rascunho, supersets), timer de descanso, finish, histórico imutável, planejamento (rotinas versionadas, pastas, programas), analytics (1RM, volume, recordes, `detectLivePRs`, `workoutRecordCounts`, sequência, distribuição muscular), modelo de coaching, importação de plano de treino (`planImport.ts`: seções "TREINO A", "3X 6-10", casamento com a biblioteca; D36). |
| `packages/domain` (dieta) | `diet.ts` (protocolo, dia, adesão, refeição livre, dose por kg, cru↔cozido) e `dietImport.ts` (leitor do PDF do nutricionista). A dieta **acompanha** o protocolo, nunca prescreve (D51). |
| `packages/pdf` | Leitor de PDF em TypeScript puro (fflate para Flate): `extractPdfPages(bytes)` → linhas por página em ordem de leitura; `PdfError` (not_pdf/encrypted/no_text). Sem módulo nativo; roda no celular, web e testes (D36). |
| `packages/storage` | Adaptadores dos ports: memory, IndexedDB (web), SQLite (`SqlDriver`), backup JSON, **sync** (merge em três vias com um remoto; D21). Uma suíte de contrato roda em todos. |
| `packages/app` | Serviços (inclui `history.importCsv`, D25): Session (rascunho persistido, finish idempotente, write-back na rotina), History, Routine, Exercise, Profile, Recommendation. |
| `packages/tutor` | Contexto, regras (dupla progressão, platô/deload, nota após pausa ≥28 dias), guardrails (evidência resolve, limites, catálogo/equipamento), prompt (`response_language`), gateways (`AnthropicGateway`, OpenRouter/OpenAI via SDK `openai`, `RemoteCoach` no app, `ScriptedGateway` nos testes), `CoachService`. `@ascend/tutor/server` é o único lugar com SDKs de modelo. Mensagens pt/en em `messages.ts`. |
| `packages/brand` | Tokens de cor e espaçamento (D75) e a marca `mark.svg` (D78), só dados, compartilhados pelo app e pela landing. |
| `apps/api` | Servidor que guarda a chave: `POST /api/tutor` (Vercel `api/tutor.js`, bundle esbuild de `src/vercel-tutor.ts` via `npm run bundle:vercel-tutor` e commitado, D94; ou `src/dev-server.ts`). Só usuário logado: token do Supabase validado via `consume_coach_quota` (cota diária, migration 0006, D61) + rate limit por IP. |
| `apps/mobile` | App Expo SDK 57 / RN 0.86 / React 19.2.3 / expo-router. |
| `apps/landing` | Landing em Astro (estático, sem JS no cliente; D131, `docs/specs/landing.md`): segundo projeto da Vercel `ascend-landing` (root `apps/landing`), só preview e `noindex` até o domínio. Cores, espaçamentos e a marca vêm de `packages/brand` (`@ascend/brand`), o mesmo pacote que o `theme.ts` do app reexporta; o site nunca importa de `apps/mobile` (a Vercel instala só as dependências da landing, sem Expo). `npm run dev --workspace apps/landing`. |
| `supabase/` | `migrations/` (aplicadas em produção pelo CI no push na `main`, `migrate/`; D126), `checks/security.sql` e `checks/usage.sql` (consultas só de leitura para o dono), `auth-emails/` (modelos dos e-mails de autenticação em pt/en, enviados ao projeto por `cli.ts` via Management API; #135), `test/` (RLS e regras das migrations em PGlite, D80). |
| `docs/` | `specs/` (specs vivas, uma por área: `tracker.md`, `progression.md`, `coach.md`, `diet.md`, `imports.md`, `sync.md`, `pro.md` e `landing.md`), `ARCHITECTURE.md` (como o sistema é construído), `DECISIONS.md` (D1 em diante, append-only), `CLOUD-SETUP.md` (runbook do Supabase), `BACKLOG.md` (ideias ainda sem agenda), `UI-REFERENCE.md` (observações de layout das capturas do usuário, evidência histórica). `GLOSSARY.md` fica na raiz. `docs/superpowers/` é rascunho local, fora do git (ver Documentação). |

Coach (Contrato A, D95, D123): o motor determinístico decide carga, séries, repetições e deload; a IA só analisa, explica o motor e pode propor **uma** troca de exercício que o usuário confirma. É do Ascend Pro (flag `pro` + plano com `features.coach`, cota do plano). Regras em `docs/specs/coach.md` e `docs/specs/pro.md` 2.1; servidor, provedor e erros em `docs/ARCHITECTURE.md` ("Coach server").

### Documentação (onde cada coisa vive)
- **Specs vivas** ficam em `docs/specs/`, um arquivo por área (`tracker.md`, `progression.md`, `coach.md`, `diet.md`, `imports.md`, `sync.md`, `pro.md` e `landing.md`). Descrevem as regras **atuais** (o `pro.md` marca cada regra como "in effect" ou "launch target"; o `landing.md` descreve o site ainda não construído como meta da primeira versão), sem implementação. O PR que muda um comportamento atualiza a spec da área no mesmo PR.
- **`docs/ARCHITECTURE.md`** é a doc viva de construção (pacotes, modelo de dados, sync, schema, servidor do coach, billing, app, entrega, propriedades de segurança). O PR que muda a estrutura a atualiza no mesmo PR.
- **`docs/DECISIONS.md`**: o porquê, append-only. **`GLOSSARY.md`**: termos do domínio.
- **`docs/CLOUD-SETUP.md`**: runbook do Supabase (migrations, painel, variáveis). **`docs/UI-REFERENCE.md`**: evidência histórica, não é atualizada.
- Planos e desenhos de feature vivem em issues e PRs do GitHub, não no repo. `docs/superpowers/` (specs, planos e revisões gerados pelos skills superpowers) é rascunho local: está no `.gitignore` e não é commitada. O que valer guardar vira texto da issue/PR, decisão ou spec viva.
- Não há arquivo de progresso: o estado atual fica na seção 6 deste arquivo (curta, reescrita a cada vez, nunca acumulada); o histórico fica no git e nas issues/PRs.

### Fluxo de trabalho
1. Tudo começa numa issue dentro de um milestone. O desenho é discutido na conversa e as conclusões vão para o texto da issue; rascunhos do superpowers ficam só locais.
2. Uma branch e um PR por issue. Branch sempre no padrão `<tipo>/<assunto-curto>` em inglês (`feat/landing-mid-ctas`, `fix/import-plan-unread-card`); nunca nomes gerados como `claude/<palavras-aleatórias>`, nem quando a sessão sugerir um. Testes primeiro. Trabalho grande vai para sub-agente em worktree.
3. O mesmo PR atualiza a doc viva que mudou: a spec da área em `docs/specs/`, `docs/ARCHITECTURE.md` se a estrutura mudou, `docs/DECISIONS.md` só para decisões difíceis de reverter, surpreendentes e com trade-off real, `GLOSSARY.md` se surgir termo novo, e a seção 6 deste arquivo reescrita.
4. Banco: migration nova (próximo número), nunca editar uma que já está na `main` (o CI barra). O push na `main` aplica em produção antes do EAS Update (D126); a migration precisa ser compatível com o código que ainda está no ar, porque a Vercel publica ao mesmo tempo.
5. Guardas do PR (`.github/scripts/pr-guards.mjs`): mudou código de comportamento (`src/` dos pacotes e apps, migrations) sem tocar em `docs/specs/` → o CI falha, a menos que um commit traga o trailer `Spec-Change: none (<motivo>)`.
6. Antes do PR: checklist de deslop, `npm run lint`, `npm run typecheck` e testes.
7. O PR fecha a issue. CI + preview da Vercel; o usuário revisa e faz o merge, que publica. A `main` só aceita commit com o check `test` verde e em dia com ela (ruleset, #110): nada de push direto.
8. Funcionalidades do Pro ficam atrás da flag `pro` até o lançamento.

## 3. App mobile (`apps/mobile`)

- **Rotas** (`app/`): `(tabs)/` = `index` (Início, feed de treinos), `train` (Treino), `diet` (Dieta, D51); empilhadas: `coach` (modal, aberto pelo botão flutuante do canto inferior direito, D52), `profile` (Perfil, aberto pelo avatar no canto superior direito dos títulos das abas, D52), `import-diet` (importar o PDF da dieta com revisão), `workout` (treino ativo, modal), `login` (modal; signed out, `/login` é a tela de bloqueio no modo entrar, #145), `signup` (endereço do "Criar conta" da landing; a tela de bloqueio no modo cadastro, `?from=landing` grava `signup_source`, #145), `routine/[id]` (editor), `routine-detail/[id]` (página da rotina), `statistics`, `history/[id]`, `exercise/[id]`, `exercises`, `settings`, `import-plan` (importar plano de treino em PDF com tela de revisão), `feedback` (sugestões/problemas/críticas → `app_feedback`, D70), `your-name` (nome da pessoa; pergunta única para contas sem nome, D71), `install-app` (tutorial "Adicionar à tela de início", só no web, D74), `credits` (Créditos, com o link obrigatório do RepDB, D128), `reset-password` (destino do link "Esqueci minha senha"; a tela de bloqueio nunca a cobre, #126), `delete-account` (excluir conta; também o link da web da Play Store, fora da tela de bloqueio, #127), `auth-callback` (volta do "Continuar com Google", fora da tela de bloqueio, #128). Os arquivos em `app/` só reexportam telas de `src/screens/`. (A raiz do router é `app/`; código compartilhado fica em `src/core`, nunca em `src/app`.)
- **Abas** são headless (`expo-router/ui`) em `app/(tabs)/_layout.tsx`, com barra "treino em andamento" acima da tab bar e o `CoachFab` sobre o canto inferior direito. Títulos das abas usam `TabTitle` (`src/ui/TopBar.tsx`) com o avatar do perfil.
- Nuvem (D21): `src/core/cloud.ts` (cliente Supabase via `EXPO_PUBLIC_SUPABASE_URL`/`_ANON_KEY` em `apps/mobile/.env`), `CloudProvider` (sessão + sync em segundo plano), seção Conta em Configurações. Setup em `docs/CLOUD-SETUP.md`; SQL em `supabase/migrations/`. Schema (D53): **uma tabela por entidade** (`workouts`, `routines`, `diet_days`…), agregado inteiro em `data` jsonb + colunas geradas para consulta; mapeamento tipo → tabela em `packages/storage/src/cloudTables.ts` (`CLOUD_TABLES`). Tipo novo de documento = tabela nova numa migration + entrada em `CLOUD_TABLES` (o TypeScript obriga). O CI aplica as migrations novas no push na `main` (D126).
- `src/core`: `AppProvider` (runtime, perfil, tema, toast; recebe `runtimeFactory` para testes; remonta a árvore ao mudar idioma/tema), `SessionProvider`, `PickerProvider` (seletor/criador de exercício), `runtime.ts`, `clientSettings`, `sqliteDriver.native.ts` vs `.ts` (WASM do expo-sqlite não é usado na web).
- `src/illustrations`: `figures.ts` (figura 2D por ângulos de articulação, poses-chave + aparelhos por exercício; puro, sem React) e `ExerciseFigure.tsx` (SVG animado), usados quando não há imagem do RepDB. `repdbIds.ts` (mapa revisado à mão, D128), `exerciseMedia.ts` + `exerciseMediaStore(.native).ts` (download e cache permanente) e `ExercisePhoto.tsx` (miniatura parada e crossfade). `ExerciseThumb` usa a pose inicial ou o quadro parado da figura; o detalhe do exercício faz o crossfade ou anima a figura. Para conferir visualmente, renderizar folhas de contato no Node (esbuild + @resvg/resvg-js no scratchpad).
- `src/ui`: `theme.ts` (paletas claro/escuro vivas via `applyScheme`; identidade própria D75: verde-água `#2ED3B3`/`#0A7D6B` para marca, ações e progresso, âmbar nos recordes, fundos tinta; fonte Manrope com `typeface(peso)`, nunca `fontWeight` solto num TextInput), `kit.tsx`, `graphics.tsx` (ícones SVG, LineChart, BarChart).
- `src/i18n`: `index.ts` (`t`, `tn`, `fmtNum`, `fmtDate`, `setLang`), `pt.ts` (dicionário), `labels.ts` (músculos/equipamentos/tipos/PRs), `errors.ts` (erros do domínio → pt).

### i18n (pt-BR é o idioma principal)
- Chave = texto em inglês: `t("Start empty workout")`; placeholders `{nome}`; plural `tn(n, "{n} set", "{n} sets")`.
- **Todo literal novo em `t()` precisa de entrada em `src/i18n/pt.ts`** — `test/i18n.test.ts` falha se faltar (e checa placeholders iguais).
- Nomes de exercícios: `exerciseName(id, fallback)` / `defName(def)` (`src/lib/names.ts`). Números: `fmtNum` (vírgula decimal em pt).
- `profile.language` (`pt` padrão | `en`) controla UI **e** idioma do coach. Dados guardados (objetivos, experiência, motivos de auditoria) ficam em inglês; só a exibição é traduzida (D17).

## 4. Rodar, testar, verificar

```bash
npm install
npm test                 # todos os workspaces
npm run typecheck
npm run smoke:api        # carrega os bundles commitados api/*.js em Node puro (CI, #112)
npm run eval:live --workspace packages/tutor -- --runs 2   # benchmark ao vivo do coach (#54); gasta crédito do OpenRouter, fora do npm test
npm run lint             # ESLint no monorepo (eslint.config.js); CI falha com qualquer aviso
npm run dev              # Metro limpo (Expo Go + web em http://localhost:8081) + coach; derruba servidores Expo antigos do projeto (D79)
npm start                # Metro de apps/mobile (npm run start:clear = com -c, obrigatório após mudar .env)
# nunca rode "npx expo start" na raiz: o Expo cai em expo/AppEntry e falha com "Unable to resolve ../../App"
cd apps/api && cp .env.example .env.local   # TUTOR_API_KEY, TUTOR_PROVIDER, TUTOR_BASE_URL, TUTOR_MODEL, SUPABASE_URL, SUPABASE_ANON_KEY, PORT=8787
npm run dev                                 # servidor do coach
```
- Celular Android via adb: `adb reverse tcp:8081 tcp:8081` (Metro) e `adb reverse tcp:8787 tcp:8787` (coach). Este PC não tem Android SDK (nem `adb`): `npm run android` falha; use `npm start` + Expo Go na mesma Wi-Fi (ou `--tunnel`). Para USB/emulador, instalar Platform-Tools e definir `ANDROID_HOME` (passos no README).
- Verificação do bundle: `npx expo export --platform android --output-dir <tmp>` (o aviso "Unable to deserialize cache" do Metro é benigno).
- **Publicação = push na `main`**, tudo junto: a Vercel (integração Git) publica o PWA em produção sozinha, e o CI (D41) publica o EAS Update que o APK instalado baixa. Mudança nativa exige APK novo (o CI avisa). Não existe passo manual de deploy web.
- Testes de UI (jest-expo + @testing-library/react-native v14): `test/harness.tsx` → `renderScreen(ui, { seed, language })` usa `runtimeFactory`, renderiza em **inglês** por padrão. Rode com `--forceExit`.
- **Conferir na tela com Playwright (regra):** toda mudança que aparece na tela (rotas, telas, layout, navegação) é conferida pelo Claude num navegador de verdade com Playwright (build web local ou preview da Vercel) antes de dizer que está pronta ou pedir merge; os testes do Jest simulam o router e não bastam (o PR #155 passou no Jest e o usuário achou problema em produção). Contexto limpo (deslogado) e, quando fizer sentido, logado e largura de computador; olhar as capturas; dizer no PR o que foi conferido. Playwright fica fora do repo (scratchpad: `npm i playwright` + `npx playwright install chromium`).

### Checklist pré-PR (deslop)

Antes de abrir um PR, revisar `git diff main...HEAD` e remover AI slop **sem mudar comportamento** (atalho: `/deslop [arquivo|pasta]`):
- Remover comentários que só narram o que o código faz.
- Remover `try/catch`, fallbacks e checks defensivos desnecessários em caminhos internos confiáveis (validação em fronteiras — rede, storage, entrada do usuário, modelo — fica).
- Remover `as any` evitáveis, código de compatibilidade morto e edições fora do escopo do PR.
- Comentários só ficam para: licença, docstrings de API pública, links de issue/spec (ou `Dnn`) que o código não expressa, comportamento não óbvio imposto por biblioteca/plataforma externa e diretivas de ferramenta (`eslint-disable`, `@ts-expect-error`, `prettier-ignore`).
- Limpeza gradual de comentários antigos (não há varredura geral; o PR #105 fez só a passada conservadora): nos arquivos que o PR já altera, aplicar a regra acima também aos comentários existentes, não só às linhas novas. Isso vale como parte do escopo, mas num commit separado (`chore: remove redundant comments in <arquivo>`), só de comentários, para o diff funcional continuar legível. Docstring em símbolo não exportado é julgada como comentário comum. Não abrir arquivo só para limpar comentário.
- Comentário que afirma regra de negócio ou ordem obrigatória ("nunca…", "só o dono…", "persistir antes de…") não é apagado na limpeza: se o PR já cobre a regra com teste ou tipo, o comentário pode sair; se não cobre, fica.
- Depois: `npm run lint`, `npm run typecheck` e os testes dos workspaces afetados verdes.

## 5. Armadilhas já encontradas

- React duplicado quebra o renderer: versão única via `overrides` na raiz (D14); após mudar, reinstalar tudo.
- Vitest não carrega `node:sqlite` → `process.getBuiltinModule`. `IDBKeyRange` não é global nos testes → filtrar no cliente.
- Bash (Git Bash) estraga barras invertidas e aspas em `node -e`/heredocs com regex: para scripts de edição, escreva o arquivo com a ferramenta Write e rode com `node`.
- `expo-notifications` lança erro só de ser importado no Expo Go (Android, SDK 53+): `WorkoutNotification.native.tsx` só carrega o módulo fora do Expo Go. Notificações só funcionam no APK/development build (D43). Código só-nativo que puxa módulos web pesados (ex.: `expo-sqlite/localStorage`) vai em arquivo `.native.ts`, não atrás de `Platform.OS` (o Metro dev web empacota assim mesmo).
- Regra de prioridade do motor: "pronto para progredir" vence "estagnado" (D13).
- Timer de descanso 1:31 (clamp) e deadlocks de `press` assíncrono no RNTL já tratados; ver testes.
- Jest em worktree dentro de pasta oculta (`.claude/worktrees/...`): o glob do `testMatch` usa `dot: false` e já houve caso de "No tests found" por causa do `.claude` no caminho (em 2026-11-26, com o `testMatch` atual `<rootDir>/test/**`, os 44 testes foram encontrados). Se acontecer, rodar o mobile com uma config equivalente que troque `testMatch` por `testRegex` (as duas opções não podem coexistir, nem pela linha de comando). Com muitos workers em paralelo, as suítes de UI podem estourar o tempo: rodar com `-w 3` ou isolar a suíte antes de concluir que quebrou.

## 6. Estado atual (reescrito a cada vez, nunca acumulado; 2026-12-12)

- Em produção: rastreador completo (treino, rotinas, histórico, estatísticas, dieta, importação PDF/CSV, backup e sync no Supabase); PWA na Vercel e APK Android via EAS Update (publicação = push na `main`).
- Coach de IA: Contrato A, liberado por plano (PR #104 mergeado: 0017, D123; hoje só o dono, que tem a flag `pro` e o grant `owner`). Endpoint síncrono `/api/tutor` e caixa de correio em segundo plano (0014, D121; ligada por `COACH_GENERATIONS=1`; gates de rollout na issue #101, estado em produção não verificado).
- Ascend Pro (milestone "Ascend Pro: billing + novas features"): feitos o schema (0015), a tela Plano, o limite de 5 rotinas no banco com a flag `pro` (0016, D120), o coach por plano (0017) e "Excluir rotina" (#106, libera a vaga). Tudo só existe para quem está na flag (hoje, o dono).
- Docs reorganizadas: specs vivas em `docs/specs/` (uma por área, inclusive `landing.md`), `docs/ARCHITECTURE.md` reescrito.
- Landing (milestone "Landing page", #143; spec `docs/specs/landing.md`, D130, D131): esqueleto em `apps/landing` (#149: Astro, seções vazias na ordem da L12, botões da L16/L17, tokens do app, preview `noindex` no projeto `ascend-landing` da Vercel). Objetivo: trazer gente para o rastreador grátis; sem Pro, preço, waitlist nem APK na página; Coach numa seção "Em breve". Site estático `apps/landing` (Astro) num segundo projeto da Vercel no domínio raiz, app em `app.<domínio>` (domínio ainda não comprado), `.vercel.app` mantido sem redirecionar. Lojas viraram meta futura (D130). Contato público: `ascend.the.app@gmail.com`. Feito: #145 (PRs #155, #157 e #158): `/login` e `/signup` abrem a tela de bloqueio no modo certo, a URL acompanha o formulário (padrão `/signup`), `?from=landing` grava `signup_source` (contagem em `supabase/checks/usage.sql`) e só existe um formulário na página; conferido com Playwright. Feitos também: #146 (tela "Em breve" do Coach no Contrato A) e #147 (links de termos e privacidade, escondidos até a constante `LEGAL_PAGES` ser preenchida na #154). #148: texto final em `apps/landing/src/content/landing.ts`, 9 pares de capturas claro/escuro em `src/assets/screens/` (ilustrações do RepDB permitidas nas capturas, sem crédito no site, D132) e `public/og.png`. #150 (PR #165, mergeado): seções montadas em `src/pages/index.astro` (capturas seguem o tema do sistema, `Screenshot.astro`); preview em `ascend-treino.vercel.app`. PR #170 (rodadas de crítica de design): toda captura fica dentro de um celular desenhado em CSS (`Phone.astro`; cores da barra de status lidas da captura no build com `sharp`; rola por dentro só com mouse a partir de 900px, no toque mostra o topo com degradê); topo em escada sem colisão em telas baixas; seção "Estagnar deixa de ser uma opção" em degraus; importação de CSV de outro app (vira rotinas, sem histórico, imports I4) e aviso de PDF escaneado; Coach com 3 itens e o aviso de que não é grátis logo no início; rodapé com a marca e "© ano Ascend. Todos os direitos reservados." (excluir conta só nas perguntas frequentes, L11). Guia visual em `apps/landing/DESIGN.md` e `PRODUCT.md` (comandos `/impeccable`); críticas salvas em `apps/landing/.impeccable/critique/` (fora do git). Pendente: captura nova de `pdf-revisao` a 1080px e uma prova de evolução melhor no passo 3 (o dono preferiu manter). #171 (PR #172): botões "Criar conta grátis" também no fim de "Como funciona" e da importação de PDF, e a consulta "Activation funnel" em `supabase/checks/usage.sql` (onde as contas param antes de virar usuário regular). No mesmo PR: frase de apoio do hero com a dor (caderno, planilha ou app que só registra), seção "Feito por quem treina com ele" (L26, foto do dono pendente) e "Me avise quando o Coach chegar" como link de e-mail (L10). Funil em 2026-12-08: 28 das 40 contas nunca registraram um treino (18 sem rotina); quem registra o primeiro quase sempre fica. Próximas: #151–#154.
- CI aplica migrations (#122, D126): o push na `main` roda as migrations pendentes (histórico em `private.schema_migrations`, com checksum) antes do EAS Update; o PR barra migration editada e mudança de comportamento sem spec. Depende de rodar a 0018 à mão uma última vez e do segredo `SUPABASE_DB_URL` no environment `production`.
- Milestone "CI: gate de verificação": o CI roda lint (#111), testes, typecheck e o smoke dos bundles da API (#112) em todo PR; o push na `main` não testa de novo, só publica o EAS Update. A `main` está protegida (#110): o check `test` do CI precisa passar, com a branch em dia com a `main`, antes de qualquer merge; push direto é barrado, inclusive para o admin.
- Cache de prompt do coach (#84, D125): em produção só 0,5% do input vinha do cache no prompt `.4` (o OpenRouter espalhava as perguntas entre ~55 provedores). O gateway agora manda `session_id` = hash do contexto; teste ao vivo: seguimento com 98% em cache. Falta medir em produção após o merge (consulta "Coach prompt cache" em `supabase/checks/usage.sql`).
- Conta obrigatória (#59, D127, mergeado): sem modo anônimo; tela de bloqueio ao abrir (nunca no meio do treino), primeiro login sobe os dados do aparelho sozinho, sair sempre apaga os dados locais.
- Imagens de exercício do RepDB (#132, D128, mergeado): 278 dos 445 exercícios mostram as ilustrações do RepDB grátis (pose inicial na miniatura, crossfade início↔pico na página do exercício); o resto mantém a figura desenhada. Imagens em `apps/mobile/public/exercise-media/`, servidas pela Vercel; no celular baixam no primeiro uso para `Paths.document` e as das rotinas são pré-baixadas. Crédito obrigatório só na tela Créditos (Configurações). Não verificado no APK (download nativo).
- Recuperar senha (#126, mergeado): "Esqueceu a senha?" no login manda o link; `/reset-password` abre a sessão, recarrega sem o token na URL e pede a senha nova. Conferido em produção pelo usuário.
- E-mails de autenticação no idioma da pessoa (#135, mergeado): o app grava `user_metadata.language` (cadastro e mudanças do perfil); os seis modelos pt/en ficam em `supabase/auth-emails/` e só valem depois de rodar o `cli.ts` com um token pessoal do Supabase (passo 4a do `docs/CLOUD-SETUP.md`). Contas sem idioma gravado recebem pt-BR até abrirem o app atualizado.
- Excluir conta (#127, D129, mergeado e testado pelo usuário em produção): Configurações → Conta → "Excluir conta" e a página `/delete-account` (link da web para a Play Store) chamam `delete_my_account()` (0019), que apaga a pessoa de `auth.users` (cascata em todas as tabelas; feedback e flags limpos antes), e depois o aparelho sai como num "Sair" sem a última sincronização.
- Lema na tela de login: "Progresso real, treino após treino." (#138, mergeado).
- Continuar com Google (#128, mergeado; passo 4e do `docs/CLOUD-SETUP.md` feito pelo dono e funcionando): web volta em `/auth-callback`, app pelo navegador do sistema + deep link (`ascend://auth-callback`), sem módulo nativo novo. Não verificado: o retorno por deep link no APK e no Expo Go. A tela do Google mostra o domínio do Supabase; nome e logo do Ascend ficam para o lançamento (#141, domínio próprio). Entrar com Apple ficou na #139.
- Treino longo (#109, PR #142 mergeado): uma única pergunta acima de 5 h ("Salvar assim" / "Ajustar duração"), sem a de 7 h; o alerta de 3 h ganhou "Editar e finalizar" (ajusta duração/início e finaliza sem a pergunta de treino longo). O aviso `too_long` saiu do domínio.
- iPhone (tela de início): faixa vazia sob a tab bar (bug do iOS 26: viewport menor que a tela) corrigida no `public/index.html` dimensionando a página pela tela quando `navigator.standalone`; o descanso em andamento agora fica guardado no aparelho por treino (tracker T3) e volta ao reabrir o app. Conferido só em simulação no Playwright; falta conferir no iPhone.
- Próximos: checkout (PR-07 a PR-11) e resumos (#70, PR-12/13).
- Gates de lançamento abertos: requisitos legais/CNPJ (#53), decisões pendentes (#52). O benchmark ao vivo do coach (#54) passou em 2026-11-27 (resultado na issue); refazer com o agente `coach-eval-runner` ao mudar modelo ou prompt.
- Não verificado: revisão da UI pelo usuário no aparelho; paridade visual com o Hevy; teclado/safe area do coach no Android; imagens de exercício no APK (só o web foi conferido).

## 7. Como continuar

1. Rodar `npm test && npm run typecheck`; subir Metro e conferir no celular.
2. Refinar a UI quando houver capturas de referência do usuário.
3. Validar o coach ao vivo com uma chave (e manter os testes de guardrail verdes).
4. Registrar toda decisão nova em `docs/DECISIONS.md` (próximo número livre; conferir PRs abertos que também acrescentam decisões) e atualizar a spec viva no mesmo PR que muda o comportamento.
