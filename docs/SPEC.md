# Behavior specification (implementation spec)

Source of intent: the Hevy reverse-engineering notes at `C:\dev\docs\reverse-engineering\hevy\` (static, unvalidated) plus independent product decisions. Tags: **[E]** derived from evidence, **[R]** our own decision. Tests reference these IDs. Nothing here is copied code; behavior is re-specified.

## Catalog
- C1 [E] Exercise kinds: weight_reps, reps_only, bodyweight_reps, bodyweight_assisted_reps, duration, weight_duration, distance_duration, short_distance_weight, floors_duration, steps_duration.
- C2 [E] 20 muscle groups, 9 equipment categories; six simplified groups (core, shoulders, arms, legs, back, chest).
- C3 [R] Built-in library is authored here (generic exercise names only). Custom exercises: create/edit/archive; kind immutable after creation. [E inferred]
- C4 [E] Custom exercise requires name (max 100), equipment, primary muscle, kind.
- C5 [E] Search: lowercase, accent-stripped, basic plural trim; filters by muscle/equipment; ranking prefers prefix matches.

## Session (active workout)
- S1 [E] At most one active session; starting a second fails with `ActiveSessionExists` (UI offers resume / discard-and-start).
- S2 [E] Start from empty or from a routine; routine sets become uncompleted sets whose targets are placeholders.
- S3 [E] Adding an exercise: rest = last used rest for that exercise else profile default; if the exercise was done before, copy set structure (count + set types) with empty values; else one blank normal set [R: single blank set].
- S4 [E] Replace exercise keeps superset group, rest and set types, resets values. Remove exercise leaves its superset first. Reorder permutes exercises.
- S5 [E] Add set; remove set; change set type (normal, warmup, dropset, failure; plus backoff and cluster, D98).
- S6 [E] Numbering: warmup and dropset sets are not numbered; other sets numbered 1..n by position; failure keeps its label but still counts a position; back-off (B) and cluster (C) sets work the same way (D98).
- S7 [E] Editing a value clears the set's warning. **Partially implemented**: the set-limit typo alert (and un-completing a set when its alert fired) is not implemented yet.
- S8 [E] Completing a set: records completedAt; blank values are filled from placeholders (reps from first number of a range; duration 0 if no placeholder); starts rest timer unless exercise rest is 0 or the next set is a dropset; un-completing restores the "last completed" pointer and starts no timer.
- S9 [E] Superset: joining allocates group id = max+1 when neither has one; leaving dissolves the group if fewer than 3 members were in it.
- S10 [E] Placeholders/previous: derive from the most recent matching set in history (exercise, set type, set index within that type, exercise occurrence index); else from previous set in the same exercise; else 0. Routine target overrides placeholder when started from a routine. Never persisted.
- S11 [E] Finish: drop uncompleted sets; drop exercises left empty; fail with `EmptyWorkout` if nothing remains; warn if duration < 3 min or > 420 min, require confirmation above 5 h; saving is idempotent by id; the local write precedes any network.
- S12 [E] Discard clears the draft and any timers.
- S13 [E] Draft is serialized after every change (debounced in the app, immediate on background); a corrupt draft is discarded with a reported error instead of crashing.
- S14 [R] Time model: `startedAt` plus pause/resume events; active duration excludes paused time.
- S15 [E] Caps: max 50 exercises, max 150 sets, title max 100, exercise notes max 2000; excess input is rejected or truncated as specified per field.
- S16 [E] Editing a saved workout never starts timers, never shows live PR badges, preserves original completion times; routed through `reviseWorkout` (see H2).

## Rest timer
- T1 [E] Holds an absolute end time; remaining = max(0, end - now); +15 s / -15 s adjust the end time (not below now); skip cancels.

## History
- H1 [E] `CompletedWorkout` is a value snapshot (names, set values) with optional routine reference `{id, version, nameAtTime}`.
- H2 [R] Completed workouts are immutable in the domain API; the only change path is `reviseWorkout(actor = user)` which appends a `WorkoutRevision` (before/after). Actor `ai` is rejected.
- H3 [E] Saving the same workout id twice is a no-op.
- H4 [R] Deleting a workout is a user-only soft delete recorded as a revision.

## Analytics
- A1 [E] 1RM = weight / table[reps]; table 1:1.00, 2:0.97, 3:0.94, 4:0.92, 5:0.89, 6:0.86, 7:0.83, 8:0.81, 9:0.78, 10:0.75, 11:0.73, 12:0.71, 13:0.70, 14:0.68, 15:0.67, 16:0.65, 17:0.64, 18:0.63, 19:0.61, 20:0.60, 21:0.59, 22:0.58, 23:0.57, 24:0.56, 25:0.55, 26:0.54, 27:0.53, 28:0.52, 29:0.51, 30:0.50; reps above 30 use 0.50; reps 0 gives 0. Behind a `OneRepMaxEstimator` interface.
- A2 [E] Set volume = weight x reps; workout volume counts dropset and failure sets, warmups only if the profile flag is on; dumbbell volume doubling optional per exercise (weight_reps + dumbbell only). Bodyweight kinds add/subtract profile bodyweight when known. [partly R]
- A3 [E] PR types: best_weight, best_reps, best_volume (set), best_1rm, best_duration, best_distance, most_floors, most_steps, with an exercise-kind support matrix. Warmups excluded unless flag on. PRs are derived from history, never stored as truth.
- A4 [E] Live PR badge during a session: requires an existing stored best for that type (a first-ever lift is not a PR); the candidate must exceed it by more than 0.0075; no other completed set in the session may already exceed the stored best; only the first qualifying set is flagged; not in revision mode.
- A5 [E, Medium] Weekly streak: user-chosen week start; count of consecutive prior weeks with at least one workout, plus 1 if the current week has one.
- A6 [E, grouping of muscles into the six simplified groups is [R]] Muscle distribution: primary counts 1, each secondary 0.5; full_body primary gives 1/6 to each simplified group.
- A7 [E] Exercise progress series: one point per workout, metric chosen by kind (weight, 1RM, volume, reps, duration, distance).

## Routines and programs
- R1 [E] Routine = ordered exercises with prescribed sets (type, reps or rep range, weight, distance, duration, rpe) and per-exercise rest and notes. Editing saves a new `version`.
- R2 [E] Duplicate creates a new routine named "<name> (copy)".
- R3 [E] Folders: create/rename/delete (delete moves routines to root); reorder routines and folders.
- R4 [E] Starting a workout from a routine copies values; later routine edits never change existing workouts and vice versa.
- R5 [E, Medium] On finishing a routine-based workout, if the profile flag `autoUpdateRoutine` is on, routine target values refresh from the workout (structure unchanged) as a new routine version. Default on [E]; always a new version so it is reversible [R].
- R6 [R] Program = ordered slots pointing to routine ids; finishing a workout started from slot k advances `nextIndex` modulo slots.
- R7 [E] Caps: routine exercises max 50; no paywall limits [R].

## Tutor (Deliverable 2)
- AI1 [R] Tutor reads history through `HistoryReader` only; writes only `Recommendation` records.
- AI2 [R] Output is schema-validated; every claim cites resolvable evidence; changes target routines/programs only.
- AI3 [R] Applying a recommendation is a user action that creates a new routine version; rejecting stores feedback.
- AI4 [R] No code path (type or runtime) lets the tutor modify `CompletedWorkout`; tests enforce this.
