# Implementation plan — Coach Contract A
Status: implemented on `feat/coach-contract-a` (one PR, tasks 1-8). Pedro approved after the benchmark. Not deployed; `FEATURES.coach` stays false.

1. **Schema cut** — `packages/tutor` TutorOutputSchema → Contract A (spec §2). Delete `RoutineChangeSchema` load ops / `TargetPatch` from coach contract; keep types the engine needs. Tests: parse fixtures, reject legacy `proposals`.
2. **Context inject** — `buildContext` adds `deterministicProgression` from `ruleBasedRecommendations` (toKg). Tests: bench double-progression → 102.5 present; hold rows present.
3. **Prompt rewrite** — boundary text (engine = truth, explain toKg, swap only if asked/constraint, evidenceIds must be context ids, no invented labs). Remove "≤5%" bump rule. Snapshot test.
4. **Semantic validator** — evidenceIds ⊂ context; conflicting load vs engine toKg = hard fail; unsolicited swap dropped (or flagged) server-side; one-shot repair optional, never relaxes privacy.
5. **Swap-only apply path** — endpoint: confirm token + owner check + catalog/kind/muscle/equipment validation → routine version bump. Remove other apply ops from UI/API. Tests incl. reject cross-muscle swap (e.g. fly→lateral).
6. **OpenRouter client** — DeepSeek V4.1 Flash primary, `max_output_tokens` 8000, provider policy constant, no retries, error classification, cost/latency logging. GLM fallback disabled (did not pass).
7. **Owner gate** — UUID `d41da888-43c0-481c-ad30-9eacd9388724` only.
8. **Eval in CI (offline fixtures)** + manual re-bench before enabling.

## Implementation notes (what the PR does, and where it differs from the draft above)
1. Schema cut: `packages/tutor/src/contracts.ts`. `RoutineChangeSchema` and `TargetPatch` are gone from the coach contract; the domain `RoutineChange` type remains for the engine.
2. Context inject: `deterministicProgression()` in `rules.ts` shares `analyzeRow` with `ruleBasedRecommendations`; the server recomputes it, ignoring any value sent by the app.
3. Prompt: `prompt.ts` (version `2026-11-03.contract-a`), snapshot test in `gateway.test.ts`. The "5% bump" rule is removed. The context sent to the provider drops `programs`, the exact timestamp and long notes.
4. Validator: `semantic.ts`. One repair attempt (only when the first call left time: `REPAIR_MAX_ELAPSED_MS`), then fail closed.
5. Swap apply path: there is no new HTTP endpoint. Routines live on the phone (local-first, synced with RLS), so the confirm-and-apply step is the app's `RecommendationService.apply`, which re-validates with the user's own data (`validateSwap`, `assertCoachRecommendationApplicable`) and refuses every non-swap change from a non-rules recommendation. The server also validates from the context before returning a swap.
6. OpenRouter client: `OpenAIGateway` with `provider: "openrouter"` (no new gateway class). Default model id `deepseek/deepseek-v4.1-flash` (the id whose endpoints include Sail Research, the provider used in the benchmark).
7. Owner gate: `owner.ts`, `supabaseUser()` + order in `handleTutorRequest`; app side `isCoachUnlocked`.
8. Eval: `packages/tutor/test/contractA.test.ts` ("offline eval of the benchmark scenarios"). Manual re-bench before enabling: run the live harness on the final prompt with the same criteria as `review/2026-11-03-contract-a-benchmark-criteria.md`.

Known limits: the load-conflict check is a heuristic (a competing number within 25% of the engine's, in a sentence naming the exercise); `vercel.json` `maxDuration` is still 60 s while model calls take 20-55 s.
