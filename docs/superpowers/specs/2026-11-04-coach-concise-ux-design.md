# Coach concise output — design (Approach B)

Date: 2026-11-04 · Status: approved (Approach B: UI + prompt + schema) · Branch: `feat/coach-concise-ux`

## Problem

Coach answers are technically right but long and hard to consume. The user should get the conclusion and know what to do in 5–10 seconds. Principle: **deep reasoning, concise output**. Three brilliant sentences beat thirty mediocre ones — token reduction is NOT a win if recommendation quality drops.

Measured (DeepSeek, Contract A smoke): `message` 151–236 words with `**` headings (rendered literally by `<T>`); total visible reply ~383–740 words, median ~550. Nutrition/protein question produced 213 words of volume/frequency content nobody asked for. Target: 30–100 visible words.

## Root causes (three stacked layers)

1. **UI** — `apps/mobile/src/screens/Coach.tsx` + `screens/coach/Analysis.tsx` render everything expanded: message → follow-ups as bullet text → summary → up to 6 insights → up to 8 volume observations + 4 imbalances → up to 4 issues → up to 5 "ABOUT THE APP'S SUGGESTIONS" → ProposalCards. ~27 bullets possible, no collapse.
2. **Schema** — `packages/tutor/src/contracts.ts`: high array maxes, no string `.max()`. `summary` is described as "Two or three sentences on what the data shows" → a second summary of `message`.
3. **Prompt** — `packages/tutor/src/prompt.ts` asks for "two to five sentences", no conclusion-first, no word target, no "leave arrays empty when irrelevant", no Markdown ban.

## Visible hierarchy (collapsed state = default)

1. **Conclusão** — `message` (plain text, 30–100 words preferred, conclusion first, brief why).
2. **Recomendação** — at most ONE line: first `analysis.recommendations` item with `explainsEngineRecommendation: true`, else first item; omitted if empty.
3. **Atenção** — `potentialIssues` (≤2), always visible, warn color, no expand needed.
4. **ProposalCards** — concrete swap (via `recommendationIds`, unchanged path) stay OUTSIDE the collapse.
5. **Follow-ups** — ≤3 tappable chips; pressing sends the question (this is the "aprofundar sob demanda" path, no new endpoint).
6. **"Ver análise"** (collapsed, i18n key `"See analysis"` → pt `"Ver análise"`) — insights, volumeFrequency, remaining recommendations, evidence chips. Hidden entirely when nothing remains.

No card per bullet: sections are text lines inside one container. Legacy `summary` is not rendered (avoids message↔summary duplication).

## Prompt (`PROMPT_VERSION = "2026-11-04.concise"`)

Replace the `message:` rule with a communication block:
- Lead with the answer/conclusion in the first sentence. Then the main reason. Then what to do, if anything.
- Visible message: preferably 30–100 words, short natural sentences, at most 3 supporting reasons. No greeting ("Ótima pergunta!"), no closing offer of help, no restating the conclusion.
- Plain text only: no Markdown (`**`, `#`, bullet syntax) — the app renders it literally.
- Do not restate numbers the app already shows (the engine card, the routine) unless they are the answer.
- Arrays: fill only what the question needs. Empty arrays / null `volumeFrequency` are correct and expected; never invent observations to fill a field. Nutrition or general questions usually have `volumeFrequency: null`.
- Think through all relevant context before writing; communicate only what matters.
- Remove `summary` from the language field list.
Engine/swap/grounding/evidence/privacy/injection rules: **unchanged verbatim**.

## Schema delta (locked)

| Field | Before | After |
|---|---|---|
| `analysis.summary` | required string | **removed** from model-facing schema (`message` is the conclusion) |
| `message` | string | `.max(700)` |
| `followUpQuestions` | max 3 | max 3, each `.max(160)` |
| `EvidencedText.text` | string | `.max(240)` |
| `insights` | max 6 | **max 3** |
| `volumeFrequency.observations` | max 8 | **max 4** |
| `volumeFrequency.imbalances` | max 4, string | **max 3**, each `.max(160)` |
| `potentialIssues` | max 4 | **max 2** |
| `recommendations` | max 5 | **max 3**, `text.max(240)` |
| `swapProposal` | — | **unchanged** (incl. rationale, assumptions max 3) — swap contract semantics untouched |

Strict structured output: every key still present; nullable stays nullable; empty arrays valid. No load/sets/reps/rest fields anywhere (unchanged).

Must verify: `zodTextFormat` / JSON Schema conversion emits `maxLength`/`maxItems` and OpenRouter (DeepSeek V4.1 Flash, GLM 5.3 Flash) accepts it in strict mode. If a provider rejects `maxLength` in strict mode, keep the `.max()` in the server-side Zod parse and strip `maxLength` from the outgoing JSON schema only — document which.

### Validation failure (maxRetries: 0)
A reply over a string max fails Zod → existing `GatewayError` path → mobile shows the failed bubble + "Try again" (unchanged). No silent truncation of model output server-side. Maxes are sized ~2× the target so a correct concise answer never hits them; the bench must show schema-fail rate does not rise vs baseline.

## Compatibility / normalization

Consumers of `CoachAnalysis` / `TutorOutput`:
- `apps/mobile/src/core/coachChats.ts` — `ChatMessage.analysis?: CoachAnalysis`, loaded from local storage
- `apps/mobile/src/screens/Coach.tsx` — reply building + render
- `apps/mobile/src/screens/coach/Analysis.tsx` — `AnalysisView` (reads `summary`)
- `packages/tutor/src/semantic.ts` — reads `a.summary` (semantic checks) → must drop it
- `packages/tutor/src/ask.ts`, `coach.ts`, `server.ts` — `TutorOutputSchema`
- tests: `packages/tutor/test/{contractA,coach,gateway,guardrails,server}.test.ts`, `fixtures.ts`, gateway snapshot; `apps/mobile/test/coach.test.tsx`

Rules:
- Mobile stores `StoredCoachAnalysis` = new shape + optional legacy `summary?: string`. Type in mobile, not in the model schema.
- `normalizeAnalysis(raw)` (pure, `apps/mobile/src/core/coachAnalysis.ts`) runs at render time: tolerates missing arrays, ignores `summary`, caps arrays to new maxes **for display only**. Stored JSON is never rewritten or deleted; old chats still load.
- Display cap is not "silent truncation of critical content": `potentialIssues` beyond 2 in old messages go into "Ver análise" rather than being dropped.
- New server replies never contain `summary`; old ones keep it on disk, unused.

## Non-goals / do not change
Deterministic engine, progression/load rules, swap contract semantics, OpenRouter ZDR + `data_collection: deny`, `maxRetries: 0`, allowlist/access, `FEATURES.coach`, new endpoints, streaming, provider changes.

## Acceptance

- Collapsed visible text (message + 1 rec + alerts + chips) median ≤120 words on bench fixtures; `message` median 30–100 words; no `**` in message.
- Protein/nutrition fixture: `volumeFrequency` null or empty; visible ≤100 words (before: 213 words of volume alone).
- Engine numbers still exact (e.g. 102.5 kg, OHP hold explained); swap fixture still yields a valid swap ProposalCard outside the collapse.
- Schema pass rate on DeepSeek ≥ baseline (7/7); no progression operations generated.
- Old persisted chats (with `summary`, 6 insights, 8 observations) render without crash.
- Quality judged by reading before/after side by side, not by token count. Cost/latency reported, not optimized for.

## Success criterion
The user reads the first bubble and knows the conclusion and the next action in 5–10 seconds; depth is one tap away ("Ver análise" or a follow-up chip).
