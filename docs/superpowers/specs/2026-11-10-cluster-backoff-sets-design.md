# Cluster sets and back-off sets — design

Date: 2026-11-10 (America/Sao_Paulo) | Status: Pedro-requested (implement) | Branch: `feat/cluster-backoff-sets` (off `main` `e1bf929`)

## Goal and scope

Let the lifter log two techniques that the set model could not express until now, with the smallest change to the existing set-type / session-state architecture:

- **Back-off set** — a lighter work set done after the heavy set(s) of an exercise (top set 100 × 5, then back-off 85 × 8).
- **Cluster set** — one set performed in short blocks of reps with a short rest between blocks (Pedro's own plan: "1X CLUSTER — carga 6-8, blocos de 2-3 rep, descansando 20-30", até falha, 4-6 blocos). Logged as **one set**: one load, total reps, plus the reps of each block.

Out of scope (deliberately): Coach / `packages/tutor` source, `FEATURES.coach`, any prompt or owner allow-list; a "% of top set" or any other new load rule for back-off; per-routine cluster rest configuration; RPE per block; CSV export; Supabase migrations (none needed); deploy, merge, production data.

## Audited baseline

- `SET_TYPES = ["normal","warmup","dropset","failure"]` (`packages/domain/src/types.ts`). `SessionSet.type` and `CompletedSet.type` carry it; `PrescribedSet.type` (routines) and the zod `setType` enum (`schemas.ts`) derive from it. No database constraint mentions set types (checked `supabase/`).
- **Progression is already type-aware and ignores anything that is not `normal`/`failure`**: `progressionSample` keeps `normal|failure`; `sessionProgressionHint` and `setPendingWeight(s)` read only `type === "normal"`; the engine's `analyzeRow` uses `normalSetIndexes(row)` (D49, D91: "sets added on the day are ignored, so a light back-off set does not hide the progress of the planned ones"). New types that are neither stay **outside** double progression with no code change. The engine keeps owning load; nothing here computes a load.
- Comparison with last time is by `(exercise occurrence, set type, index within type)` (`historyIndex.previousSet`, `placeholderFor`, `previousSetFor`, `setProgressFor`): a back-off compares with the last back-off, a cluster with the last cluster. The D50 rep goal and the "+N reps vs last time" badge already apply to every non-warm-up type.
- Rest: `setCompleted` returns `startRestTimerSeconds = exercise.restSeconds` (unless the next set is a drop set); `SessionProvider` starts the absolute-time `RestTimer`, vibration/beep/Android notification already hang off it.
- Volume, set counts and stats count every non-warm-up set. Records (`recordValue`) accept every non-warm-up set.
- Routine finish write-back (`refreshRoutineFromWorkout`) copies weight (and reps when not a range) by `plannedIndex`/position for any set type.
- `api/tutor.js` and `api/tutor/[...path].js` are esbuild bundles that **inline `@ascend/domain`**; `packages/tutor/test/vercelEntry.test.ts` fails when they differ from a fresh bundle. Changing `SET_TYPES` therefore requires regenerating them (see "Generated artifact").

## Decisions

1. **Two new set types**: `SET_TYPES = [..., "backoff", "cluster"]` (appended; existing order and stored data unchanged).
2. **Labels and numbering**: `B` and `C`, shown in the set column like `F`. They **count** in the running number (like `failure`, unlike warm-up/drop set): both are real working sets and they are counted by volume/stats. Colors only from existing theme tokens.
3. **Back-off = type only.** No new fields. Normal rest after it. Excluded from double progression (already true). Compared with the last back-off; D50 goal applies when its routine row has a rep range.
4. **Cluster = type + optional blocks.**
   - `SessionSet.blocks?: number[]` and `CompletedSet.blocks?: number[]`: reps of each block, in order. `values.reps` is always the **sum** of the blocks while any exist; load is one value for the whole set.
   - `addClusterBlock(session, i, j, reps)` appends a block (integer 1–999, at most `MAX_CLUSTER_BLOCKS = 30`; cluster type, not completed), sets `values.reps` to the sum, clears the set warning and returns `startRestTimerSeconds = CLUSTER_REST_SECONDS` (**20 s**; the existing ±15 s timer buttons adjust it) — or no timer when the exercise's rest is off (`restSeconds === 0`), like `setCompleted`.
   - `removeLastClusterBlock(session, i, j)` undoes the last block (reps = new sum; no blocks left → reps cleared).
   - Typing reps by hand on a cluster set drops its blocks (the typed total wins); changing a set's type away from cluster drops them. `setCompleted` is unchanged: completing a cluster set starts the **exercise's normal rest**. A cluster set may also be logged without blocks (a plain total).
   - `finishSession` copies `blocks` into `CompletedSet` only when the set is a cluster with blocks. Display guard `clusterBlocksOf(set)` returns the blocks only when they sum to `reps`, so a later user edit of reps in a saved workout cannot show a stale breakdown (no change to the revision/edit code).
5. **Records**: a cluster set's reps include intra-set rest, so it must not produce rep-derived records. `recordValue` returns `undefined` for `best_1rm`, `best_volume` and `best_reps` when `set.type === "cluster"`; `best_weight` (and duration/distance kinds) still count. Back-off sets count normally. Volume and set counts include both types (they are real work).
6. **Plan import**: an imported exercise whose technique is `Cluster` ("1X CLUSTER") gets its sets typed `cluster` instead of `normal` (notes unchanged). Nothing else in the importer changes.
7. **No change to `packages/tutor`.** The engine already reads only normal sets for load decisions. Known, accepted gap: the Coach *context* (`summarizeSession`, AI-only input) takes `topSet`/`e1rmKg` over all non-warm-up sets, so a cluster set can inflate those two display numbers for the owner-only Coach; fixing it needs a tutor edit, listed under Follow-ups.

## UI (after the domain is green)

- Active workout: the set-type sheet and the routine editor offer all six types from the domain `SET_TYPES` (no hard-coded lists). Labels pt: "Série back-off", "Série cluster".
- Cluster set row: a compact strip under the set — blocks so far ("5 + 3 + 3 = 11"), a reps field (placeholder: previous block, else the last cluster's first block, else 3), **Add block** (starts the 20 s rest timer through `SessionProvider`), **Undo**. Hidden controls after the set is completed (blocks shown as text). Saved workout detail and exercise history show `B`/`C` and the blocks text when `clusterBlocksOf` returns one.
- Every new `t()` string has a `pt.ts` entry (`test/i18n.test.ts`).

## Rollout / compatibility

- Single push to `main` ships web and EAS Update together (CLAUDE.md §4); no native change, no migration.
- A client that has not updated yet validates cloud documents with the old enum: per D89 it **skips** a workout that fails its schema instead of failing the sync, so such a workout appears only after that client updates. Draft sessions (`parseSession`) only check `type` is a string.
- Backups made after this change containing `backoff`/`cluster` fail `sanitizeBackup` on an old build (item dropped, reported) — same mechanism.

## Generated artifact

`npm run bundle:vercel-tutor` regenerates `api/tutor.js` and `api/tutor/[...path].js` because they inline the domain. Committed **separately** (`chore: rebuild tutor bundle after cluster/back-off set types`), diff limited to the inlined domain (set-type enum, completed-set schema, `session`/records code paths); Coach behavior, prompt, owner gate and `FEATURES.coach` are untouched. The PR description calls this out.

## Acceptance criteria

1. A set can be added or switched to Back-off or Cluster in an active workout and in a routine; stored routines and history with the old four types behave exactly as before.
2. Labels are `B`/`C`, counted in the running number; warm-up/drop-set numbering unchanged.
3. Adding a back-off set (planned or on the day) never prevents, changes or delays the double-progression hint, the per-set steps or the engine's recommendation for the normal sets; no code path computes a load for either new type.
4. Cluster: blocks accumulate into `values.reps`; each block starts a 20 s rest timer (none if the exercise rest is off); undo works; typing reps clears blocks; completing starts the exercise's normal rest; finishing saves `blocks`; saved workout shows "5 + 3 + 3".
5. Cluster sets produce no 1RM / best-volume / best-reps record and no live PR badge for those types; they can still produce a heaviest-weight record. Back-off sets behave like normal sets for records and volume.
6. "Previous" column, placeholders, rep goal and "+N reps vs last time" compare back-off with back-off and cluster with cluster.
7. Importing a plan with "1X CLUSTER" yields a cluster set; other imports unchanged.
8. Old data round-trips through zod; new data validates (types, `blocks`); unknown types and malformed `blocks` are rejected.
9. `npm test` and `npm run typecheck` green in every workspace (including `vercelEntry` bundle freshness); Android export bundles; no diff in `packages/tutor/src`, `apps/api/src`, `FEATURES`, `supabase/`.
10. Pre-existing UI tests untouched in behavior; new tests cover the above (see the plan).

## Stop conditions

Stop and report if: a change would need `packages/tutor/src`, `features.ts` or a Supabase migration; the bundle rebuild shows a diff outside the domain-derived code; the double-progression behavior for existing data would change; or the 20 s default turns out to need per-routine configuration to be usable (then ask Pedro).

## Open defaults (locked unless Pedro overrides)

| Topic | Default |
|---|---|
| Cluster block rest | 20 s, adjustable with the timer's ±15 s |
| Cluster/back-off in the running number | counted (like failure) |
| Cluster records | weight only |
| Block limit | 30 per set |
