# Implementation plan (DRAFT, not started) — Coach Contract A
No code until Pedro approves after benchmark. Each task: TDD, small PR.

1. **Schema cut** — `packages/tutor` TutorOutputSchema → Contract A (spec §2). Delete `RoutineChangeSchema` load ops / `TargetPatch` from coach contract; keep types the engine needs. Tests: parse fixtures, reject legacy `proposals`.
2. **Context inject** — `buildContext` adds `deterministicProgression` from `ruleBasedRecommendations` (toKg). Tests: bench double-progression → 102.5 present; hold rows present.
3. **Prompt rewrite** — boundary text (engine = truth, explain toKg, swap only if asked/constraint, evidenceIds must be context ids, no invented labs). Remove "≤5%" bump rule. Snapshot test.
4. **Semantic validator** — evidenceIds ⊂ context; conflicting load vs engine toKg = hard fail; unsolicited swap dropped (or flagged) server-side; one-shot repair optional, never relaxes privacy.
5. **Swap-only apply path** — endpoint: confirm token + owner check + catalog/kind/muscle/equipment validation → routine version bump. Remove other apply ops from UI/API. Tests incl. reject cross-muscle swap (e.g. fly→lateral).
6. **OpenRouter client** — DeepSeek V4.1 Flash primary, `max_output_tokens` 8000, provider policy constant, no retries, error classification, cost/latency logging. GLM fallback disabled (did not pass).
7. **Owner gate** — UUID `d41da888-43c0-481c-ad30-9eacd9388724` only.
8. **Eval in CI (offline fixtures)** + manual re-bench before enabling.
