# Cluster sets and back-off sets — plan

Spec: `docs/superpowers/specs/2026-11-10-cluster-backoff-sets-design.md`. Order is test-first for domain/session/rest, then service, then UI. One commit per step group; author is Pedro only (no co-author or tool trailers).

## Tasks

- [ ] **T0 Baseline.** `npm install` in the worktree; `npm test` and `npm run typecheck` on `e1bf929` to know what was green before.
- [ ] **T1 Domain tests (red)** — `packages/domain/test/cluster-backoff.test.ts`:
  labels/numbering; `addSet`/`setSetType` with the new types; `addClusterBlock` (sum, 20 s rest, no timer when rest off, rejects non-cluster / completed / 0 / 1.5 / NaN / >30 blocks, no mutation); `removeLastClusterBlock`; reps typed by hand and type change clear blocks; `setCompleted` on cluster/back-off (normal rest, drop-set rule untouched); `finishSession` carries `blocks` only for clusters; placeholder/previous/rep goal/`setProgressFor` by type; progression neutrality (`progressionSample`, `perSetProgressionSteps`, `sessionProgressionHint` with a planned and an added back-off); records (`best_1rm`/`best_volume`/`best_reps` skipped for cluster, `best_weight` kept; back-off normal; `detectLivePRs`); volume/set counts; `clusterBlocksOf` guard; zod accept/reject; plan import "1X CLUSTER" → cluster (extend `plan-import.test.ts`).
- [ ] **T2 Domain implementation (green)**: `types.ts` (`SET_TYPES`), new `cluster.ts` (`CLUSTER_REST_SECONDS`, `MAX_CLUSTER_BLOCKS`, `clusterBlocksOf`), `session.ts` (`blocks`, `addClusterBlock`, `removeLastClusterBlock`, `setLabels`, clears in `updateSetValues`/`setSetType`), `history.ts` (`CompletedSet.blocks`), `finish.ts`, `schemas.ts`, `analytics/records.ts` (`recordValue`), `planImport.ts` (`planSets`), `index.ts` exports. Run domain tests + typecheck.
- [ ] **T3 App service tests then code**: `packages/app/test/flows.test.ts` — `session.clusterBlock` / `removeClusterBlock` persist to the draft and return the rest seconds; finish stores blocks; routine write-back with a back-off/cluster set keeps working. `sessionService.ts` methods mirror `complete` (serial, saved).
- [ ] **T4 Generated bundle**: `npm run bundle:vercel-tutor`; check the diff is domain-derived only; run `packages/tutor` tests (bundle freshness). Separate commit.
- [ ] **T5 Mobile tests (red)** (`apps/mobile/test`, harness): set-type sheet offers six types and switches to Cluster; cluster strip adds blocks, shows the sum, undo, starts the rest timer; back-off labeled `B`; routine editor offers six types; saved workout detail shows the blocks text; `i18n.test.ts` stays green.
- [ ] **T6 Mobile implementation (green)**: `labels.ts` (en + pt), `pt.ts`, `kit.tsx` `setTypeColor`, `ActiveWorkout.tsx` (type list from `SET_TYPES`, `ClusterBlocks` strip), `SessionProvider.tsx` (`clusterBlock` starts the rest timer like `complete`), `RoutineEditor.tsx`, `ExerciseDetail.tsx`, `WorkoutDetail.tsx`, `describe.ts` if a switch needs the types.
- [ ] **T7 Docs**: `docs/DECISIONS.md` D98, `docs/PROGRESS.md` entry (checked items + what is not verified), mention in `docs/SPEC.md` set types if it lists them.
- [ ] **T8 Verification** (below), then final commit(s), push the branch, open a **draft** PR (no merge, no deploy).

## Verification

1. `npm test` (all workspaces) and `npm run typecheck` green; report counts and anything skipped.
2. `git diff origin/main --stat` shows **no** changes under `packages/tutor/src`, `apps/api`, `apps/mobile/src/core/features.ts`, `supabase/`; `api/tutor*.js` differ only by regenerated domain code.
3. `cd apps/mobile && npx expo export --platform android --output-dir <tmp>` bundles (the Metro cache warning is benign).
4. Web smoke through Metro (`npm run dev` is not needed; `npm start` web on :8081 with the in-memory/IndexedDB runtime): create a workout, add a cluster set, add three blocks, see the 20 s timer, complete, finish, open the workout — and a back-off set with the progression hint still showing for the normal sets. If the browser tool is unavailable, say it was not run.
5. Not verifiable here, listed in the PR: Android feel of the cluster strip (keyboard, safe area), vibration/notification at the 20 s block rest on a device.

## Follow-ups (not in this change)

- Coach context `summarizeSession` should skip cluster sets for `topSet`/`e1rmKg` (needs a tutor edit, Pedro's call).
- Per-routine cluster block rest and block count targets; parse "descansando 20-30" / "4-6 blocos" from imported notes.
