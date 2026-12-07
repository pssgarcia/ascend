# Imports and backup: behavior rules

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md` (D25, D28, D29, D32, D36, D42, D51, D54, D85–D87, D90).

## Reading PDFs

- I1 PDFs are read on the device: no server, no AI and no OCR. A scanned PDF (no text), an encrypted one or a file
  over 15 MB is refused with a message; so is a document too large or too complex to read within fixed limits. Reading
  never freezes the screen.

## Training plan from a PDF

- I2 The plan a personal trainer sends becomes routines. Workout headings ("TREINO A", weekday headings) start a
  routine; schemes like "3X 6-10" become sets with a rep range; text in brackets and qualifiers become notes, with the
  rep target first; a "cluster" technique becomes cluster sets; rest is the middle of the plan's stated range. Lines
  repeated at the edge of most pages (headers, footers) are left out, except when they are an exercise inside a
  workout; lines left out inside a workout are dropped without a notice in the review.
- I3 Each exercise is matched to the library (Portuguese names, nicknames, equipment families, the exercises the
  person already logged first). A match is preselected only when it clearly wins and its equipment does not conflict;
  otherwise a new custom exercise is proposed. The person reviews and can change every match, add exercises and pick a
  folder before saving.

## Routines from a CSV workout log

- I4 A CSV workout log exported from another app (one row per set) is used to create routines, not history: the app
  lists the workout titles (recent ones preselected) and creates one routine per chosen title from its latest
  workout: exercises, order, sets, set types, weights, reps and notes; rest is the profile default. Only the custom
  exercises those routines use are created. The interface names no other app.
- I5 History imported from a CSV log by earlier versions can be deleted in Settings. This is the one hard removal of
  workouts (`tracker.md` H4): they are removed on this device and in the account.

## Existing routine names

- I6 Importing never changes an existing routine silently. When a chosen routine name already exists, the app asks
  whether to replace it with the file's version (a new routine version, so the old one stays in the history) or keep
  the existing one.
- I7 Importing routines respects the plan's routine limit (`pro.md` 2.2).

## Diet from a PDF

- I8 A nutritionist's PDF becomes a diet protocol (`diet.md`): numbered or named meals (a heading may carry its first
  items), options, "choose one" groups, supplements with dose and timing, cooking losses, the free-meal rule and
  equivalence tables read by position (columns or grids of cards, and chains written with "="). Repeated page footers
  are dropped, but never option labels, "choose one" groups or bare meal headings. The person reviews and edits
  everything before saving.

## Backup

- I9 Export writes every document of the device to one JSON file. Import checks every item: invalid items are skipped
  and counted, the rest is shown before anything is written. Importing never overwrites a recorded workout, importing
  twice adds nothing, and a routine is never rolled back to an older version. The profile in a backup changes only the
  fields the person confirms. Older backup formats still import.
