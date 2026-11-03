# Ascend Coach — Contract A design (analysis + optional swap)

Status: approved direction by Pedro (2026-11-03). Docs only, no code. Supersedes the load-proposing coach in `2026-11-03-openrouter-owner-coach-design.md`.
Owner (single-user gate, docs only): `d41da888-43c0-481c-ad30-9eacd9388724`.

## 1. Boundary
| Owner | Responsibilities |
|---|---|
| **Deterministic engine** (`packages/domain/src/progression.ts`, `packages/tutor/src/rules.ts` `ruleBasedRecommendations`) | Progressive overload, load increase / hold / deload, set-rep rules, persistence, rule execution. **Single source of truth.** |
| **AI Coach** | Interpret history; weekly volume & muscle frequency; imbalances; trends; Q&A; workout + nutrition insights; **explain** engine recommendations. |

The Coach consumes engine output as context. It never recomputes or overrides a load.

## 2. Proposed TutorOutputSchema (Contract A)
```ts
CoachOutput = {
  message: string,                       // natural PT/EN conversation
  followUpQuestions: string[≤3],
  analysis: {
    summary: string,
    insights: { text, evidenceIds: string[] }[≤6],
    volumeFrequency: { observations: {text, evidenceIds}[≤8], imbalances: string[≤4] } | null,
    potentialIssues: { text, evidenceIds }[≤4],
    recommendations: { text, explainsEngineRecommendation: boolean, evidenceIds }[≤5],
  },
  swapProposal: null | { routineId, rowId, currentExerciseId, proposedExerciseId, rationale, assumptions: string[≤3] },
}
```
(Optional fields are `nullable` because OpenAI/OpenRouter strict structured output requires every key.)

**Removed:** `proposals[]`, `RoutineChangeSchema` ops `set_set_target`, `add_set`, `remove_set`, `add_exercise`, `remove_exercise`, `set_rest`, `create_routine`, progression/deload kinds, `TargetPatch`.

## 3. swapProposal rules
- Proposal only; never auto-applied. UI shows confirm card; user must accept.
- Backend validates on apply: routine/row belong to owner, `currentExerciseId` matches row, `proposedExerciseId` in catalog, same `kind` (weight_reps etc.), compatible primary muscle / movement pattern, equipment available. Reject otherwise (no repair by model).
- Applying a swap does not set loads; engine computes targets for the new exercise from its own history.
- Prompt: emit only when user asks for a swap or there is a clear constraint (pain/equipment). Server may drop unsolicited swaps (see benchmark finding).

## 4. Context changes
`buildContext` must add `deterministicProgression.recommendations[]` = engine output per row: `{routineId,rowId,exerciseId,rule,kind: increase_load|hold|deload, fromKg,toKg,reason}`. Prompt: "explain these; same toKg; never propose other loads". Remove the old "≤5% bump" instruction.

## 5. Semantic validation (server, post-parse) — only Contract A relevant
- Zod schema strict parse.
- `evidenceIds` ⊂ ids in context (workout/exercise/routine/row). Non-id strings (e.g. `training_context`) = fail.
- kg numbers mentioned must exist in context or engine output (soft flag → log; hard if conflicts with engine `toKg` for the same exercise).
- Dates/trends only from supplied records; no labs/measurements absent from profile.
- No data mutation path except confirmed swap.
No action-execution framework; no message↔ops consistency gate.

## 6. Privacy
Every inference: `provider: { zdr: true, data_collection: "deny", require_parameters: true }`. Fail closed if no eligible endpoint; never relax. No auto-retry. Classify 429/5xx/timeout/ZDR-reject separately from quality.

## 7. Out of scope
Load/set/rep/deload/volume mutations, routine creation, multi-user, deploy, env changes, GPT-5 nano / Haiku.
