# UI reference (layout observations)

Source: three screenshots of the original app supplied by the user on 2026-10-13 (Home, Workout, Settings; dark theme, Android).
The screenshots are **not** stored in this repo (they contain personal photos). Only layout observations are recorded here;
no images, icons, logos, fonts or text assets are copied.

## Global
- Pure black page background; content surfaces are dark grey (~#1C1C1E); 16 px side gutter.
- Large bold screen title at top-left (~32 px); action icons top-right.
- Bottom tab bar on a dark grey surface; the active tab shows its icon inside a soft blue pill, with a blue label; inactive labels are white.
- Primary blue for main buttons and the active tab.

## Home (feed)
- Each finished workout is a "post" directly on the black background (no card): avatar + name + relative date ("2 days ago") + privacy note + overflow menu.
- Workout title in bold, then a stats row: Time / Volume / Records (label small grey above, value large white; records with a medal icon).
- Hairline divider, then up to 3 exercise rows: round thumbnail (initials when no image) + "N sets Exercise name"; "See N more exercises" centered in grey.
- Posts are separated by a thick grey band.

## Workout tab
- Full-width dark surface button "+ Start Empty Workout" (left-aligned icon and text).
- "Routines" heading with a new-folder icon on the right; two half-width dark buttons below (new routine, explore).
- Collapsible "▼ My Routines (n)" header.
- One full-width card per routine: bold name, exercise names in grey (max 2 lines, ellipsis), overflow "…" top-right, full-width blue "Start Routine" button.

## Settings
- Back arrow left, centered title.
- Grouped list: section header (grey text on black band), rows on dark surface with left icon, label, right chevron, hairline separators.

## Second batch (2026-10-13, light theme)
Source: seven more screenshots from the user (Workout tab with a workout in progress, routine overflow menu, routine page, active workout, Profile). Not stored in the repo.

- **Light theme**: white page; controls (Start Empty Workout, New Routine, Add Set, dashboard tiles, chips) are light grey; routine cards are white with a hairline border; header bars are white with a hairline/shadow below.
- **In-progress bar**: a floating rounded card above the tab bar: round "expand" button left, green dot + "Workout" + elapsed time, current exercise name below, round red trash button right.
- **Routine overflow menu**: bottom sheet with a grab handle, centered routine name, then one rounded block of rows (icon + label): share, duplicate, edit, delete (delete in red).
- **Routine page**: back arrow + centered "Routine", share/overflow right; routine name large, author line; full-width blue Start button; progress headline (value + date in blue) with a range selector on the right; line chart; metric chips (Volume / Reps / Duration, selected one solid blue); "Exercises" header with "Edit Routine" link in blue; per exercise: round thumbnail, name in blue, notes, blue rest-timer row with a stopwatch icon, then a SET / KG / REPS table (warm-up label "W" in yellow).
- **Active workout ("Log Workout")**: header with a down chevron + title left, stopwatch icon and blue Finish button right; stats strip Duration (blue) / Volume / Sets (+ body diagram, not reproduced); per exercise: round thumbnail, blue name, vertical overflow; inline notes placeholder; blue rest-timer row; table SET / PREVIOUS / KG / REPS / check; set label in a grey rounded square (W yellow, F red); bordered input boxes; grey check square; full-width grey "+ Add Set".
- **Profile**: username as the large title with edit/share/settings icons; avatar + name + counters; "N hours this week" with range selector; weekly bar chart (all bars blue) with Duration / Volume / Reps chips; "Dashboard" with 2×2 grey tiles (Statistics, Exercises, Measures, Calendar); "Workouts" feed using the same post layout as Home.

## Third batch (2026-10-13, light theme)
Source: screenshots of Edit Routine and Workout Detail. Not stored in the repo.

- **Edit Routine**: header with "Cancel" (blue text) left, centered title, blue "Update" button right; routine name large with a round clear button and a hairline below; exercises as in the active workout (round thumbnail, blue name, vertical overflow, notes, blue rest-timer row); table SET / KG / REPS with the set label in a grey rounded square and wide bordered input boxes; full-width grey "+ Add Set".
- **Workout Detail**: back arrow + centered "Workout Detail" + overflow; author/date line with time; title; stats Time / Volume / Sets / Records (medal); "Muscle Split": group name, thick blue bar and percentage per group; "Workout" header with "Edit Workout" link; per exercise: thumbnail + blue name, SET / WEIGHT & REPS header, rows with alternating full-width grey bands, record badge (medal + type) under the set that set it.

## Our differences (intentional)
- A fourth tab, **Coach**, for the AI tutor.
- No social features (likes, comments, suggested athletes, followers, sharing), no subscription/paywall, no avatar or username (the profile has none).
- No body diagram, Measures or Calendar yet; Profile dashboard has Statistics and Exercises only. "Delete routine" is "Archive routine" (routines are versioned, never hard-deleted).
- Own icons (simple SVG strokes), system font, own copy in Portuguese.
