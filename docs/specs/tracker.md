# Tracker: behavior rules

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md`; how it is built lives in `docs/ARCHITECTURE.md`.

The IDs (C1, S8, A4…) are cited by tests and code comments: keep them, and add new rules under new IDs. Much of this
behavior was first inferred from a static reading of another app and then re-specified independently (D7); nothing
here is copied.

Related specs: progression targets and hints in `progression.md`, diet in `diet.md`, imports and backup in
`imports.md`, cloud sync in `sync.md`, the AI coach in `coach.md`, plans and limits in `pro.md`.

## Navigation

- N1 Back, and saving a screen that closes itself, always leave the screen. When there is no screen behind it (page
  reloaded or address opened directly in the browser), the tab it belongs to opens: Workout for routines and the plan
  import, Diet for the diet import, Home for the others.

## Catalog

- C1 Exercise kinds: weight_reps, reps_only, bodyweight_reps, bodyweight_assisted_reps, duration, weight_duration,
  distance_duration, short_distance_weight, floors_duration, steps_duration.
- C2 20 muscle groups and 9 equipment categories; for charts, muscles fold into six simplified groups (core,
  shoulders, arms, legs, back, chest).
- C3 The built-in library is authored for this project, with generic exercise names in English and Portuguese and
  common gym nicknames. Custom exercises can be created, edited and archived; their kind cannot change after creation.
- C4 A custom exercise needs a name (at most 100 characters), equipment, a primary muscle and a kind. The floors and
  steps kinds are not available for custom exercises. It may carry a Portuguese name as well; the app shows the name
  that matches the UI language.
- C5 Search ignores case and accents and trims basic plurals. It matches the name in either language and the
  nicknames; exact word matches rank first, then prefix matches, then nickname matches, then partial matches. Filters:
  muscle (primary muscle only) and equipment.
- C6 Exercise pictures (D24, D128). A built-in exercise mapped to a RepDB image shows its start pose in list
  thumbnails and, on the exercise page, its start and peak poses crossfading in a loop with a short hold at each end.
  Every other built-in shows a drawn figure of its own movement and equipment, never another exercise's (a still
  frame in thumbnails, animated on the exercise page). A mapped exercise whose image is not on the device yet while
  offline, or fails to load, also shows a drawn figure, which may be that of a close relative.
- C7 Exercise images are downloaded on first view and kept on the device (phone: until the app is uninstalled or its
  data cleared; web: in the browser's offline cache). Once the routines are loaded, both poses of every exercise in
  the user's active routines are downloaded in the background, so a workout shows them offline.
- C8 Settings has a Credits screen with the link "Exercise data by RepDB (repdb.co)", which the image licence
  requires. The credit appears nowhere else.

## First workout

- F1 While an account has no workout and no routine, Home asks how to start: a starter plan, the PDF import, building
  a routine, or training now without one (not offered on a computer, D77). While the first sync of a device is still
  running, Home waits for it, so someone who already trains is not treated as new.
- F2 With a routine and no workout yet, Home shows the first routine that has exercises, ready to start. On a computer
  it points to the phone instead. While the first workout is in progress, Home offers to resume it. From the first
  finished workout on, Home is the feed.
- F3 Starter plans exist for 2, 3 and 4 days a week, for a gym with common machines and dumbbells. They use only
  built-in exercises, with sets, rep ranges and rest, and never a load. Choosing one creates one normal, editable
  routine per day, within the plan's routine limit (`pro.md` 2.2). The Workout tab offers them while it has no routine.
- F4 These screens show movements with the exercise's picture, crossfading between its two poses (C6). Every exercise
  of the starter plans has one. Home illustrates a routine with its first exercise that has a picture, else with the
  drawn figure of its first exercise.

## Session (active workout)

- S1 At most one active workout. Starting a second one is refused; the app offers to resume or to discard and start.
- S2 A workout starts empty or from a routine. A routine's sets become uncompleted sets whose targets are shown as
  placeholders.
- S3 Adding an exercise: rest is the rest last used for that exercise, else the profile default. If the exercise was
  done before, its set structure (count and set types) is copied with empty values; otherwise one blank normal set.
- S4 Replacing an exercise keeps its superset group, rest and set types and clears the values. Removing an exercise
  takes it out of its superset first. Exercises can be reordered.
- S5 Sets can be added and removed, and their type changed: normal, warm-up, drop set, failure, back-off, cluster.
- S6 Numbering: warm-up and drop sets are not numbered; every other set is numbered 1..n by position. Failure (F),
  back-off (B) and cluster (C) show their letter but still take a position.
- S7 Editing a value clears the set's warning.
- S8 Completing a set records the time and fills every required field left blank from its placeholder (S10; with a
  rep range that is the rep goal of `progression.md` P2), or 0 when there is no placeholder. It starts the rest timer
  unless the exercise rest is off or the next set is a drop set. Un-completing restores the "last completed" pointer
  and starts no timer.
- S9 Supersets: joining two exercises that have no group creates a new group; leaving a group of fewer than 3 members
  dissolves it.
- S10 Placeholders: the routine target first; else the most recent matching set in history (same exercise, set type,
  position within that type and exercise occurrence); else the previous set of the same exercise; else empty. For a set
  planned with a rep range, the reps placeholder is the rep goal (`progression.md` P2). Placeholders are never stored.
- S11 Finishing drops uncompleted sets and the exercises left empty, and fails with `EmptyWorkout` when nothing is
  left; a superset left with one member is dissolved. Before saving, the app asks for confirmation when sets are still
  uncompleted and when the workout is shorter than 3 minutes. Above 5 hours it asks once (#109), showing the
  duration: "Save as is" or "Adjust duration", which opens the duration and start time ("Edit and finish", S18). A
  duration the person has just set is not questioned again. A workout shorter than 3 minutes is flagged as very short
  in the summary. Saving is idempotent by id, and the local write comes before any network call.
- S12 Discarding clears the draft and any timers.
- S13 The draft is saved after every change (debounced, and at once when the app goes to the background). A corrupt
  draft is discarded with a reported error instead of crashing.
- S14 Time: a workout has a start and pause/resume events; the active duration excludes paused time. The user can
  correct the duration (stored as an offset, so the real start and pauses stay intact) and move the start, never more
  than 24 hours back; a corrected duration also moves the end time of the saved workout.
- S15 Caps: at most 50 exercises and 150 sets per workout, title up to 100 characters, exercise notes up to 2000.
  Excess input is refused or truncated per field.
- S16 Editing a saved workout never starts timers, never shows live record badges and keeps the original completion
  times. It goes through a user revision (H2).
- S17 Cluster set: one set, one load and the total reps, optionally logged as blocks. Adding a block adds its reps to
  the total and starts a 20-second rest (none when the exercise rest is off); the last block can be removed. Typing the
  reps by hand, or changing the set type, drops the blocks. Completing a cluster set starts the exercise's normal rest.
- S18 Forgotten workout: after 3 hours of active time without finishing, the app asks whether the workout was
  forgotten. "Keep going" asks once more one hour later, then never again. "It was over" sets the duration to the time
  of the last completed set plus two minutes. "Edit and finish" opens the duration and start time; after the person
  sets them, "Finish workout" saves without the long-workout question (#109). Closing it without finishing brings the
  alert back. A paused workout does not advance toward the alert. On the installed Android app the alert also comes as
  a notification; push notifications on other platforms will carry it later.

## Rest timer

- T1 The timer holds an absolute end time; remaining = max(0, end − now). +15 s and −15 s move the end (never before
  now); skip cancels it. The rest length is chosen from Off and 5-second steps up to 5 minutes.
- T2 On the installed Android app, a workout notification shows the workout's state and a rest-over alert fires at
  the end of the rest, also with the app in the background.
- T3 A running rest survives leaving the app: it is kept on the device with the workout it belongs to, so it is still
  counting when the app comes back, even after the system reloaded it (iOS home-screen app, Android restart).

## History

- H1 A completed workout is a value snapshot (exercise names and set values copied) with an optional reference to the
  routine it came from: id, version and name at that time.
- H2 Completed workouts are immutable through the domain API. The only way to change one is a user revision
  (`reviseWorkout(actor = user)`), which keeps the before and after. Any other actor, the AI included, is refused.
- H3 Saving the same workout id twice is a no-op.
- H4 Deleting a workout is a user-only soft delete recorded as a revision. The one exception is undoing a CSV history
  import (`imports.md` I5): the imported workouts are removed for good.
- H5 Any completed workout can be shared as an image, from the share button in its header or from its menu (`pro.md` 2.5), with a link that opens it (2.6). Sharing changes nothing in it.

## Analytics

- A1 Estimated 1RM = weight / percentage of 1RM for the reps done, from a fixed table (1 rep = 100%, 10 reps = 75%,
  30 reps or more = 50%; reps 0 gives 0). The table is in `packages/domain/src/analytics/oneRepMax.ts`; the estimator
  can be swapped.
- A2 Set volume = load × reps. Workout volume counts drop, failure, back-off and cluster sets, and warm-ups only when
  the profile says so. Dumbbell volume can be doubled per profile (weight_reps with dumbbells only). Bodyweight kinds
  add the profile bodyweight when known; assisted kinds subtract the assistance from it.
- A3 Record types: heaviest weight, best reps, best set volume, best estimated 1RM, longest duration, longest distance,
  most floors, most steps, each available only for the exercise kinds it fits. Warm-ups are excluded unless the profile
  counts them. A bodyweight exercise holds best reps with its sets without added weight. A cluster set never sets a 1RM, best-volume or best-reps record (its reps include rests) but can hold the
  heaviest weight. Records are derived from history, never stored as truth. Estimated 1RM and best set volume are
  calculated, not something the person did, and rise with almost every extra rep: they feed the exercise chart, the
  statistics and the growth of a routine, and are never shown or counted as a record (badge during the workout, saved
  workout, record counts, the exercise's records, end-of-workout summary).
- A4 Live record badge during a workout: there must already be a stored best of that type (a first-ever lift is not a
  record); the set must beat it by more than 0.0075; no other completed set of the workout may already beat it; only
  the first qualifying set is flagged; never while editing a saved workout.
- A5 Weekly streak: with a user-chosen first day of the week, the number of consecutive previous weeks with at least
  one workout, plus 1 if the current week has one.
- A6 Muscle distribution: the primary muscle counts 1 and each secondary 0.5; a full-body primary gives 1/6 to each
  simplified group.
- A7 Exercise progress chart: one point per workout, with the metric chosen by kind (weight, 1RM, volume, reps,
  duration, distance).

## Routines and programs

- R1 A routine is an ordered list of exercises with prescribed sets (type; a rep range, R9; weight, distance,
  duration, RPE) and per-exercise rest and notes. Every save is a new version; all versions are kept.
- R2 Duplicating creates a new routine named "<name> (copy)".
- R3 Folders can be created, renamed and deleted (deleting moves its routines to the root). Routines and folders can
  be reordered.
- R4 Starting a workout copies the routine's values. Later routine edits never change existing workouts, and the other
  way round.
- R5 When a workout started from a routine is finished and the profile's auto-update is on (default), the routine's
  targets are refreshed from the workout as a new version, without changing its structure: weights, durations and
  distances follow what was done; rep ranges are kept, and a set left without reps gets its range from the reps done (R9). Nothing
  happens if the routine was archived or edited since the workout started, or if nothing changed.
- R6 A program is an ordered list of slots pointing to routines. Finishing a workout started from slot k advances the
  program to the next slot (wrapping around). Deleting a routine removes its slots from every program; the program
  keeps pointing at the same next slot (or the one after, if the next one was removed), and a program left with no
  slots is deleted.
- R7 A routine has at most 50 exercises. How many routines a person may keep depends on the plan (`pro.md` 2.2).
- R9 Working sets are planned only with a rep range, never a single number, so there is always a goal and a top to reach
  (`progression.md` P1, P2; D143). A single number, wherever it comes from (typed in the editor, a PDF, a CSV log, a
  workout saved or shared as a routine), becomes the range around it, one fifth to each side and at least one rep: 5 is
  4-6, 8 is 6-10, 10 is 8-12, 15 is 12-18. Such sets at the same load share the range of the best one, stretched down to the lowest. A routine
  stored earlier with single numbers is read the same way and saved so with its next version. A new exercise in the
  editor starts at 8-12. Warm-up sets keep a single number.
- R8 A routine can be archived or deleted; both keep its past workouts intact (each workout holds its own copy).
  Archiving hides it from the list (archived routines are listed, collapsed, at the end of the Workout tab); deleting
  removes the routine and its versions on every device, after a confirmation. Deleting frees a slot of the plan's
  limit and archiving does not (`pro.md` 2.2). A routine cannot be deleted while a workout started from it, or from a
  program that uses it, is in progress. Deleted routines cannot be restored.
- R9 An exercise in a routine can be replaced in the routine editor: sets and set types stay; targets stay only when
  the new exercise is measured the same way (same kind), otherwise they are cleared.
