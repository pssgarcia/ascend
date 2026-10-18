# Architecture

```
apps/mobile (Expo)        screens, navigation, providers; talks only to @ascend/app and @ascend/tutor
   |
packages/app              use cases (SessionService, HistoryService, RoutineService, RecommendationService ...)
   |        \
packages/domain  <-  packages/storage     domain defines ports; storage implements them
   ^
packages/tutor            reads history through HistoryReader only; saves Recommendation records
   |
apps/api                  holds the API key; HTTP shell around @ascend/tutor/server
```

Dependency rules (enforced by tests where possible):

1. `domain` imports nothing from the other packages and has no I/O.
2. `tutor` depends only on `domain`, the Anthropic SDK (server entry only) and zod. A test scans its source for any history/routine write capability and fails the build if one appears.
3. The browser/app bundle never imports `@ascend/tutor/server`, so the SDK and API key stay server-side.

## Data model (see docs/SPEC.md)

- `ExerciseDefinition`: built-in library (authored for this project) + custom exercises.
- `Routine`: versioned plan. Every save is a new version; all versions are kept. `RoutineExercise` / `PrescribedSet` hold targets (reps or range, weight, time, distance).
- `Program`: ordered slots pointing to routines, with a next-slot pointer.
- `ActiveSession`: the single in-progress workout, serialized after every command.
- `CompletedWorkout`: immutable snapshot of what was done (values and exercise names copied), with an optional reference `{routineId, version, nameAtTime}`. The only way to change one is `reviseWorkout(actor = "user")`, which writes an auditable `WorkoutRevision` (before and after). Other actors are rejected, and stores re-check this.
- Records, volume, streaks, charts: **derived** from history on demand, never stored as truth.
- `Recommendation`: a proposal with rationale, assumptions, evidence references and typed changes against routines. Statuses: proposed, applied, rejected, superseded. Applying is a user action that checks the routine has not changed since, then creates new routine versions.

## AI coach flow

1. `CoachService.buildContext()` builds a bounded JSON snapshot (profile, routines with row ids, per-exercise recent sessions and records, adherence, valid exercise catalog filtered by the user's equipment).
2. Rules (`ruleBasedRecommendations`) produce deterministic suggestions with no model.
3. For questions, `RemoteGateway` posts the context to `apps/api`, which calls Claude with structured outputs and returns JSON. The response is re-validated with zod on the device.
4. Every proposal passes guardrails: evidence must resolve to recorded workouts, referenced routines/rows/exercises must exist, numeric bounds (weight step, reps, rest, sets), equipment availability. One retry with the problems listed; anything still invalid is discarded and never shown as actionable.
5. Valid proposals are stored as `proposed`. The user reviews the plain-language diff and reasoning, then applies or dismisses.

## Safety properties and where they are tested

| Property | Test |
|---|---|
| The tutor never writes history | `packages/tutor/test/coach.test.ts` (history writes throw during a full coach session), `boundary.test.ts` |
| History changes only through user revisions, with an audit trail | `packages/domain/test/finish-history.test.ts`, storage contract suite |
| AI output cannot express edits to workouts | `guardrails.test.ts` (schema rejects unknown operations) |
| Stale or foreign proposals cannot be applied | `coaching.test.ts`, `coach.test.ts` |
| Imports cannot overwrite existing workouts | `packages/storage/test/adapters.test.ts` |
| Prompt injection in user text is data only | `coach.test.ts` |

## Known limits

- No accounts or sync. Data is per device; use Settings > Export backup to move it.
- The coach server accepts signed-in users only (Supabase access token) with a per-user daily quota (D61); the per-IP limiter is per instance.
- Rest-timer alerts are in-app only (no background notification yet).
- Set-limit typo alerts from the original spec (S7) are not implemented.
