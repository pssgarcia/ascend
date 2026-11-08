# Coach concise output — implementation plan

> For Claude Code: execute task by task (TDD). Spec: `docs/superpowers/specs/2026-11-04-coach-concise-ux-design.md`.

**Goal:** Coach replies readable in 5–10 s: conclusion-first `message`, one recommendation, visible alerts, swap cards, ≤3 follow-up chips, everything else behind "Ver análise". Quality must not drop.

**Architecture:** Three layers — tighter Contract A Zod schema (drop `summary`, lower maxes, string maxes), concise-communication prompt (`2026-11-04.concise`), mobile render hierarchy with a pure `normalizeAnalysis` for old persisted chats.

**Tech Stack:** TypeScript, Zod, OpenRouter structured outputs (`zodTextFormat`), Vitest (`packages/tutor`), Jest + RN Testing Library (`apps/mobile`), npm workspaces.

**Global Constraints:** Do NOT touch the deterministic engine (`rules.ts`, domain progression), swap contract semantics (`SwapProposalSchema`), OpenRouter ZDR + `data_collection: deny`, `maxRetries: 0`, allowlist/access, `FEATURES.coach`. No new endpoints. Commits without Co-Authored-By or agent trailers. Never rewrite stored chats.

Test commands:
- tutor: `npm test -w @ascend/tutor` (single file: `npx vitest run test/contractA.test.ts` in `packages/tutor`)
- mobile: `npm test -w @ascend/mobile -- coach` 
- typecheck: `npx tsc -p packages/tutor --noEmit` and `npx tsc -p apps/mobile --noEmit`

---

## Task 0 — Baseline capture
1. Run the existing Contract A smoke (`/workspace/ascend-docs/review/smoke/contract-a-bench.mjs` patterns, DeepSeek + GLM, same fixtures incl. nutrition/protein) against current main; save to `review/smoke/results-contract-a-concise-before.json` (do not overwrite `results-contract-a.json`).
2. Record per fixture: message words, collapsed-visible words (computed with the new hierarchy rules), expanded words, output/reasoning tokens, cost, schema pass.

## Task 1 — Schema (failing tests first)
Files: `packages/tutor/test/contractA.test.ts`, `packages/tutor/src/contracts.ts`

Tests to add:
```ts
it("accepts analysis without summary", () => {
  expect(TutorOutputSchema.safeParse(coachOutput({ analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] } })).success).toBe(true);
});
it("caps arrays", () => {
  const ev = { text: "x", evidenceIds: [BENCH] };
  expect(CoachAnalysisSchema.safeParse({ insights: Array(4).fill(ev), volumeFrequency: null, potentialIssues: [], recommendations: [] }).success).toBe(false);
  expect(CoachAnalysisSchema.safeParse({ insights: [], volumeFrequency: null, potentialIssues: Array(3).fill(ev), recommendations: [] }).success).toBe(false);
});
it("caps message length", () => {
  expect(TutorOutputSchema.safeParse(coachOutput({ message: "a".repeat(701) })).success).toBe(false);
});
it("JSON schema carries maxItems/maxLength and no summary", () => {
  const js = JSON.stringify(zodToJsonSchema(TutorOutputSchema)); // or whatever ask.ts uses to build the format
  expect(js).not.toContain('"summary"'); expect(js).toContain('"maxLength":700');
});
```
Run → FAIL. Implement:
```ts
export const EvidencedTextSchema = z.object({ text: z.string().max(240), evidenceIds: z.array(z.string()).describe(/* unchanged */) });
export const CoachAnalysisSchema = z.object({
  insights: z.array(EvidencedTextSchema).max(3).describe("Only what this question needs; [] is fine"),
  volumeFrequency: z.object({
    observations: z.array(EvidencedTextSchema).max(4),
    imbalances: z.array(z.string().max(160)).max(3),
  }).nullable().describe("Null unless the question concerns volume, frequency or balance"),
  potentialIssues: z.array(EvidencedTextSchema).max(2),
  recommendations: z.array(z.object({ text: z.string().max(240), explainsEngineRecommendation: z.boolean(), evidenceIds: z.array(z.string()) })).max(3),
});
// TutorOutputSchema: message: z.string().max(700).describe("Plain text, conclusion first, ideally 30–100 words"), followUpQuestions: z.array(z.string().max(160)).max(3)
// SwapProposalSchema: UNCHANGED.
```
Remove `summary` from every fixture/test (`fixtures.ts`, coach/guardrails/server/contractA tests) and from `src/semantic.ts` (`a.summary` line). `coach.test.ts:86` assertion on summary → delete. Run tutor tests → PASS. Commit: `coach: tighten Contract A analysis schema, drop summary`.

## Task 2 — Structured-output compatibility
1. Check how `ask.ts` builds the response format (`zodTextFormat`). Add test asserting the produced schema has `maxLength`/`maxItems`, `strict: true`, all keys required.
2. Live check (one call each, DeepSeek V4.1 Flash, GLM 5.3 Flash via OpenRouter, ZDR+deny as today): request accepted, no 400 on `maxLength`. If a provider rejects it: strip `maxLength` from the outgoing schema only (keep Zod parse); document in spec. Commit if code changed.

## Task 3 — Prompt
Files: `packages/tutor/src/prompt.ts`, `packages/tutor/test/gateway.test.ts` (+ snapshot)
Tests first: `PROMPT_VERSION === "2026-11-04.concise"`; SYSTEM_PROMPT contains "conclusion first", "30–100 words", "no Markdown", "empty"; does NOT contain "two to five sentences" or "summary,"; still contains the engine sentence "never recompute or override the engine" and swap rule (regression guard).
Implement: replace the `- message:` line with:
```
How to write (deep reasoning, concise output)
- Think through all the relevant context first; then write only what matters for this question.
- message is the answer the user reads first. First sentence: the conclusion or direct answer. Then the main reason, then what to do, if anything. Preferably 30–100 words, short natural sentences, at most 3 supporting reasons.
- Plain text only. No Markdown (no **, #, or list markers): the app shows it literally.
- No greeting, no "great question", no closing summary or offer of help, no repeating the conclusion.
- Do not restate numbers the app already shows unless they are the answer. Do not list every metric you looked at.
- analysis holds supporting detail for an optional "see analysis" view. Fill only what the question needs: empty arrays and volumeFrequency null are correct. Never invent observations or recommendations to fill a field. A nutrition or general question usually needs no volume data.
- followUpQuestions: at most 3, short, only if they genuinely help (missing data or a natural next step).
```
Drop `summary` from the language field list. Update snapshot (`npx vitest run -u test/gateway.test.ts`) and review the diff = only these lines. Commit: `coach: conclusion-first concise prompt (2026-11-04.concise)`.

## Task 4 — Mobile normalization
Files: new `apps/mobile/src/core/coachAnalysis.ts`, test `apps/mobile/test/coach-analysis.test.ts`, `apps/mobile/src/core/coachChats.ts`
Tests first:
- legacy payload `{ summary: "…", insights: 6×, volumeFrequency: { observations: 8×, imbalances: 4× }, potentialIssues: 4×, recommendations: 5× }` → normalizes without throw; `primaryRecommendation` = first with `explainsEngineRecommendation`; alerts = first 2 issues; extra issues/recs land in `details` (not dropped).
- missing arrays / undefined → empty, no throw.
- `summary` never appears in output.
```ts
export type StoredCoachAnalysis = CoachAnalysis & { summary?: string };
export interface CoachView { primary: Rec | null; alerts: Evidenced[]; details: { insights: Evidenced[]; volume: CoachAnalysis["volumeFrequency"]; extraIssues: Evidenced[]; otherRecs: Rec[] }; hasDetails: boolean }
export function normalizeAnalysis(raw: unknown): CoachView { /* defensive reads, no mutation */ }
```
`ChatMessage.analysis?: StoredCoachAnalysis`. Do not change load/save. Commit: `coach: normalize stored analysis for the concise view`.

## Task 5 — Mobile UI
Files: `apps/mobile/src/screens/coach/Analysis.tsx`, `apps/mobile/src/screens/Coach.tsx`, `apps/mobile/src/i18n/pt.ts` (+ en source strings), `apps/mobile/test/coach.test.tsx`
Tests first (coach.test.tsx):
- reply renders message; summary text from a legacy message NOT rendered.
- one recommendation line visible; second recommendation not visible until "Ver análise"/"See analysis" pressed.
- potentialIssues visible without expand.
- insights / volume hidden until expand (`testID="coach-analysis-toggle"`).
- follow-ups render as ≤3 chips; pressing one sends it as a new question (mock ask called with that text).
- ProposalCard rendered while analysis collapsed.
- message failure → failed bubble + "Try again" (unchanged).
Implement: `AnalysisView` → `CoachReplyDetails` using `normalizeAnalysis`: primary rec line, alerts (warn color), toggle `t("See analysis")`/`t("Hide analysis")` with local `useState(false)`; inside: insights, volume, extra issues, other recs, evidence chips (existing `Line`). Coach.tsx order: message → primary rec → alerts → ProposalCards → follow-up `Chip`s (`onPress={() => send(q)}`, reuse the existing send function) → collapsed details. Follow-ups still go into the history text for the model (line 64, unchanged). Add pt strings: "Ver análise", "Ocultar análise". Remove now-unused i18n keys only if the i18n test requires. Commit: `coach: concise reply layout with collapsible analysis`.

## Task 6 — Full verification
`npm test -w @ascend/tutor`, `npm test -w @ascend/mobile`, both typechecks. Grep: `git diff main -- packages/tutor/src/rules.ts packages/domain` empty; `maxRetries: 0`, ZDR/`data_collection` lines unchanged; `FEATURES.coach` unchanged.

## Task 7 — After benchmark
Same fixtures/models/settings as Task 0 → `review/smoke/results-contract-a-concise-after.json`. Report table before/after per model: schema pass, quality (engine numbers exact, swap valid, no progression ops, no unrequested swap), message words, collapsed-visible words, expanded words, output + reasoning tokens, cost/call, p50/p95 latency, `**` count. Include verbatim before/after for the protein/nutrition fixture and one engine-explanation fixture. Render one legacy chat in the jest harness to prove compat. If quality drops on any fixture, stop and report — do not ship on token savings. Commit bench artifacts: `coach: concise-output before/after bench`.

## Done when
Acceptance list in the spec holds, all tests green, PR opened only after Pedro reviews.
