# CLAUDE.md — Ascend (Hevy-inspired tracker + AI Fitness Tutor)

Contexto completo para continuar o projeto sem a conversa original. Idioma de trabalho com o usuário: **português (pt-BR)**. Código, nomes e commits em inglês.

## 1. O que é e por quê

Duas entregas, uma sobre a outra:
- **A. Rastreador de treino** funcional, inspirado no comportamento do app Hevy (Android), implementado de forma independente.
- **B. AI Fitness Tutor** em cima do rastreador: lê o histórico real e **propõe** mudanças em rotinas; o usuário aceita/recusa.

Origem: engenharia reversa **estática** do APK do Hevy (REA + JADX + decompilador Hermes). Os achados são **hipóteses estáticas, não validadas em runtime**. Notas e evidências ficam **fora** deste repo: `C:\dev\docs\reverse-engineering\hevy\` (README, architecture, workout-lifecycle, exercise-library, routines-and-programs, history-and-progression, persistence-and-sync, evidence-ledger, independent-domain-model, `artifacts/`).

Regras inegociáveis do projeto:
1. **Clean-room**: nenhum código, dado, imagem, fonte, nome ou marca do Hevy. Biblioteca de exercícios escrita do zero. Só estrutura/comportamento inspirados (abas, claro/escuro); a identidade visual é própria (D75).
2. **O tutor nunca altera treinos concluídos.** Histórico é imutável; só o usuário revisa (`reviseWorkout(actor='user')` → `WorkoutRevision`, trilha auditável). O tutor só recebe leitura (`HistoryReader`) e só propõe `Recommendation` com mudanças tipadas em **rotinas**; `applyRecommendation` é apenas do usuário e cria nova versão da rotina.
3. Evidência separada de decisão de projeto (docs/DECISIONS.md é append-only).
4. Chave da Anthropic **nunca** vai no app; só em `apps/api`.
5. **Premissa de treino: progressão a cada treino.** O usuário sempre tenta superar o treino anterior. Dupla progressão = bateu o topo da faixa de repetições em todas as séries de trabalho **no último treino** → sobe uma carga (D49). Nunca exigir duas ou mais sessões. **Uma rep a mais também é progressão** (D50): abaixo do topo da faixa, a meta de cada série é 1 rep a mais que no último treino com a mesma carga; ao chegar no topo, sugere subir a carga; com carga nova, a meta volta ao mínimo da faixa. Regras, dicas no treino e o coach de IA partem dessa premissa.
6. Não copiar/rebuildar/executar o APK. Não capturar a tela inteira do celular do usuário (já houve um deslize de privacidade: screenshot via adb capturou a tela toda; foi apagada sem ser vista).

## 2. Layout do monorepo (`C:\dev\ai-fitness-tutor`, npm workspaces, TypeScript)

| Caminho | Papel |
|---|---|
| `packages/domain` | Regras puras (sem I/O): catálogo (445 exercícios em `library.ts`, `namePt`, apelidos de academia; D83), sessão (máquina de estados, rascunho, supersets), timer de descanso, finish, histórico imutável, planejamento (rotinas versionadas, pastas, programas), analytics (1RM, volume, recordes, `detectLivePRs`, `workoutRecordCounts`, sequência, distribuição muscular), modelo de coaching, importação de plano de treino (`planImport.ts`: seções "TREINO A", "3X 6-10", casamento com a biblioteca; D36). |
| `packages/domain` (dieta) | `diet.ts` (protocolo, dia, adesão, refeição livre, dose por kg, cru↔cozido) e `dietImport.ts` (leitor do PDF do nutricionista). A dieta **acompanha** o protocolo, nunca prescreve (D51). |
| `packages/pdf` | Leitor de PDF em TypeScript puro (fflate para Flate): `extractPdfPages(bytes)` → linhas por página em ordem de leitura; `PdfError` (not_pdf/encrypted/no_text). Sem módulo nativo; roda no celular, web e testes (D36). |
| `packages/storage` | Adaptadores dos ports: memory, IndexedDB (web), SQLite (`SqlDriver`), backup JSON, **sync** (merge em três vias com um remoto; D21). Uma suíte de contrato roda em todos. |
| `packages/app` | Serviços (inclui `history.importCsv`, D25): Session (rascunho persistido, finish idempotente, write-back na rotina), History, Routine, Exercise, Profile, Recommendation. |
| `packages/tutor` | Contexto, regras (dupla progressão, platô/deload, nota após pausa ≥28 dias), guardrails (evidência resolve, limites, catálogo/equipamento), prompt (`response_language`), gateways (`AnthropicGateway`, `RemoteGateway`, `ScriptedGateway`), `CoachService`. `@ascend/tutor/server` é o único lugar com o SDK Anthropic. Mensagens pt/en em `messages.ts`. |
| `apps/api` | Servidor que guarda a chave: `POST /api/tutor` (Vercel `api/tutor.js`, bundle esbuild de `src/vercel-tutor.ts` via `npm run bundle:vercel-tutor` e commitado, D94; ou `src/dev-server.ts`). Só usuário logado: token do Supabase validado via `consume_coach_quota` (cota diária, migration 0006, D61) + rate limit por IP. |
| `apps/mobile` | App Expo SDK 57 / RN 0.86 / React 19.2.3 / expo-router. |
| `supabase/` | `migrations/` (rodar no SQL Editor antes do push), `checks/security.sql` e `checks/usage.sql` (consultas só de leitura para o dono), `test/` (RLS e regras das migrations em PGlite, D80). |
| `docs/` | `DECISIONS.md` (D1 em diante, append-only), `PRO-SPEC.md` (spec viva do Pro e do billing, em pt-BR), `SPEC.md` (spec de comportamento do rastreador), `ARCHITECTURE.md`, `CLOUD-SETUP.md` (setup do Supabase), `BACKLOG.md` (ideias ainda sem agenda), `UI-REFERENCE.md` (observações de layout das capturas do usuário). `GLOSSARY.md` fica na raiz. `docs/superpowers/` é rascunho local, fora do git (ver Documentação). |

Coach (Contrato A, D95): o **motor determinístico** (`rules.ts`, domain `progression.ts`) é o único dono de carga, progressão, séries, repetições e deload. O coach de IA só analisa (volume, frequência, desequilíbrios, tendências), **explica** as recomendações do motor (`deterministicProgression` no contexto, recalculado no servidor) e pode propor **uma** troca de exercício (`swapProposal`) que o usuário confirma; o app revalida a troca (`validateSwap`: mesma rotina/linha, mesmo tipo, mesmo músculo principal, equipamento disponível) e `apply` recusa qualquer mudança que não seja troca vinda do coach. Provedor: `TUTOR_PROVIDER` (padrão `openrouter`), `TUTOR_API_KEY`, `TUTOR_BASE_URL`, `TUTOR_MODEL` (padrão `deepseek/deepseek-v4.1-flash-1017`, versão fixada); toda chamada OpenRouter manda `provider { zdr: true, data_collection: "deny", require_parameters: true }`, `max_output_tokens` 16000 por padrão no OpenRouter (mínimo 8000), sem retries e sem modelo de fallback. O coach é do Ascend Pro (D123, migration 0017): só usa quem tem a flag `pro` ligada **e** um plano com `features.coach`; senão o servidor responde 403 `plan_required` antes de contar a pergunta ou chamar o modelo. Os limites vêm de `plans.limits` (10/dia, 150 em 30 dias; `COACH_DAILY_LIMIT` só reduz) e o bônus do anual é usado depois deles, tudo em `coach_reserve` (mesmo caminho para `/api/tutor` e a caixa de correio). Respostas 200/429 trazem `left`, `left_30d`, `bonus_left` e `renews_at`. O app mostra o Coach quando `useEntitlement()` diz `proAvailable` e `features.coach`. Saída estruturada com zod; sem `tool_choice` forçado, sem `temperature`/`thinking` manual.

### Documentação (onde cada coisa vive)
- **Specs e planos de feature vivem em issues e PRs do GitHub**, não no repo. O repo guarda só: decisões (`docs/DECISIONS.md`), glossário (`GLOSSARY.md`), specs vivas (`docs/PRO-SPEC.md`) e testes.
- Spec viva descreve as regras **atuais**: o PR que muda um comportamento atualiza a spec viva no mesmo PR.
- `docs/superpowers/` (specs, planos e revisões gerados pelos skills superpowers) é área de rascunho local: está no `.gitignore` e não é commitada. O que valer guardar vira decisão em `docs/DECISIONS.md` ou texto da issue/PR.
- Não há arquivo de progresso: o estado atual fica na seção 6 deste arquivo (curta, reescrita a cada vez, nunca acumulada); o histórico fica no git e nas issues/PRs.

## 3. App mobile (`apps/mobile`)

- **Rotas** (`app/`): `(tabs)/` = `index` (Início, feed de treinos), `train` (Treino), `diet` (Dieta, D51); empilhadas: `coach` (modal, aberto pelo botão flutuante do canto inferior direito, D52), `profile` (Perfil, aberto pelo avatar no canto superior direito dos títulos das abas, D52), `import-diet` (importar o PDF da dieta com revisão), `workout` (treino ativo, modal), `login` (modal), `routine/[id]` (editor), `routine-detail/[id]` (página da rotina), `statistics`, `history/[id]`, `exercise/[id]`, `exercises`, `settings`, `import-plan` (importar plano de treino em PDF com tela de revisão), `feedback` (sugestões/problemas/críticas → `app_feedback`, D70), `your-name` (nome da pessoa; pergunta única para contas sem nome, D71), `install-app` (tutorial "Adicionar à tela de início", só no web, D74). Os arquivos em `app/` só reexportam telas de `src/screens/`. (A raiz do router é `app/`; código compartilhado fica em `src/core`, nunca em `src/app`.)
- **Abas** são headless (`expo-router/ui`) em `app/(tabs)/_layout.tsx`, com barra "treino em andamento" acima da tab bar e o `CoachFab` sobre o canto inferior direito. Títulos das abas usam `TabTitle` (`src/ui/TopBar.tsx`) com o avatar do perfil.
- Nuvem (D21): `src/core/cloud.ts` (cliente Supabase via `EXPO_PUBLIC_SUPABASE_URL`/`_ANON_KEY` em `apps/mobile/.env`), `CloudProvider` (sessão + sync em segundo plano), seção Conta em Configurações. Setup em `docs/CLOUD-SETUP.md`; SQL em `supabase/migrations/`. Schema (D53): **uma tabela por entidade** (`workouts`, `routines`, `diet_days`…), agregado inteiro em `data` jsonb + colunas geradas para consulta; mapeamento tipo → tabela em `packages/storage/src/cloudTables.ts` (`CLOUD_TABLES`). Tipo novo de documento = tabela nova numa migration + entrada em `CLOUD_TABLES` (o TypeScript obriga). Toda migration precisa rodar no Supabase **antes** do push na `main`.
- `src/core`: `AppProvider` (runtime, perfil, tema, toast; recebe `runtimeFactory` para testes; remonta a árvore ao mudar idioma/tema), `SessionProvider`, `PickerProvider` (seletor/criador de exercício), `runtime.ts`, `clientSettings`, `sqliteDriver.native.ts` vs `.ts` (WASM do expo-sqlite não é usado na web).
- `src/illustrations`: `figures.ts` (figura 2D por ângulos de articulação, poses-chave + aparelhos por exercício; puro, sem React) e `ExerciseFigure.tsx` (SVG animado). `ExerciseThumb` usa quadro parado; detalhe do exercício anima. Para conferir visualmente, renderizar folhas de contato no Node (esbuild + @resvg/resvg-js no scratchpad).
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
npm test                 # todos os workspaces (domain 179, pdf 5, storage 66, app 39, tutor 98, mobile 84, supabase 83)
npm run typecheck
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

### Checklist pré-PR (deslop)

Antes de abrir um PR, revisar `git diff main...HEAD` e remover AI slop **sem mudar comportamento** (atalho: `/deslop [arquivo|pasta]`):
- Remover comentários que só narram o que o código faz.
- Remover `try/catch`, fallbacks e checks defensivos desnecessários em caminhos internos confiáveis (validação em fronteiras — rede, storage, entrada do usuário, modelo — fica).
- Remover `as any` evitáveis, código de compatibilidade morto e edições fora do escopo do PR.
- Comentários só ficam para: licença, docstrings de API pública, links de issue/spec (ou `Dnn`) que o código não expressa, comportamento não óbvio imposto por biblioteca/plataforma externa e diretivas de ferramenta (`eslint-disable`, `@ts-expect-error`, `prettier-ignore`).
- Depois: `npm run typecheck` e os testes dos workspaces afetados verdes.

## 5. Armadilhas já encontradas

- React duplicado quebra o renderer: versão única via `overrides` na raiz (D14); após mudar, reinstalar tudo.
- Vitest não carrega `node:sqlite` → `process.getBuiltinModule`. `IDBKeyRange` não é global nos testes → filtrar no cliente.
- Bash (Git Bash) estraga barras invertidas e aspas em `node -e`/heredocs com regex: para scripts de edição, escreva o arquivo com a ferramenta Write e rode com `node`.
- `expo-notifications` lança erro só de ser importado no Expo Go (Android, SDK 53+): `WorkoutNotification.native.tsx` só carrega o módulo fora do Expo Go. Notificações só funcionam no APK/development build (D43). Código só-nativo que puxa módulos web pesados (ex.: `expo-sqlite/localStorage`) vai em arquivo `.native.ts`, não atrás de `Platform.OS` (o Metro dev web empacota assim mesmo).
- Regra de prioridade do motor: "pronto para progredir" vence "estagnado" (D13).
- Timer de descanso 1:31 (clamp) e deadlocks de `press` assíncrono no RNTL já tratados; ver testes.
- Jest em worktree dentro de pasta oculta (`.claude/worktrees/...`): o glob do `testMatch` usa `dot: false` e já houve caso de "No tests found" por causa do `.claude` no caminho (em 2026-11-26, com o `testMatch` atual `<rootDir>/test/**`, os 44 testes foram encontrados). Se acontecer, rodar o mobile com uma config equivalente que troque `testMatch` por `testRegex` (as duas opções não podem coexistir, nem pela linha de comando). Com muitos workers em paralelo, as suítes de UI podem estourar o tempo: rodar com `-w 3` ou isolar a suíte antes de concluir que quebrou.

## 6. Estado atual (reescrito a cada vez, nunca acumulado; 2026-11-26)

- Em produção: rastreador completo (treino, rotinas, histórico, estatísticas, dieta, importação PDF/CSV, backup e sync no Supabase); PWA na Vercel e APK Android via EAS Update (publicação = push na `main`).
- Coach de IA: Contrato A, liberado por plano (PR-05, 0017, D123; hoje só o dono, que tem a flag `pro` e o grant `owner`). Endpoint síncrono `/api/tutor` e caixa de correio em segundo plano (0014, D121; ligada por `COACH_GENERATIONS=1`; gates de rollout na issue #101, estado em produção não verificado).
- Ascend Pro (milestone "Ascend Pro: billing + novas features"): feitos PR-02 (schema, 0015), PR-03 (tela Plano), PR-04 (#100: limite de 5 rotinas no banco, 0016, e flag `pro`, D120: o Pro, o limite e o teste só existem para quem está na flag; a migration a cria ligada só para o dono) e PR-05 (#58: coach por plano, cota do plano e bônus do anual, 0017; a 0017 precisa rodar no Supabase antes do merge).
- Próximos: PR-17 cache de prompt (#84), PR-06 conta obrigatória (#59), depois checkout (PR-07 a PR-11) e resumos (#70, PR-12/13).
- Gates de lançamento abertos: benchmark ao vivo do coach (#54), requisitos legais/CNPJ (#53), decisões pendentes (#52).
- Não verificado: revisão da UI pelo usuário no aparelho; paridade visual com o Hevy; teclado/safe area do coach no Android.

## 7. Como continuar

1. Rodar `npm test && npm run typecheck`; subir Metro e conferir no celular.
2. Refinar a UI quando houver capturas de referência do usuário.
3. Validar o coach ao vivo com uma chave (e manter os testes de guardrail verdes).
4. Registrar toda decisão nova em `docs/DECISIONS.md` (próximo número livre; conferir PRs abertos que também acrescentam decisões) e atualizar a spec viva no mesmo PR que muda o comportamento.
