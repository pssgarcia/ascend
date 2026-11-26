# Progress

Legend: [x] done and verified, [~] done, partly verified, [ ] todo, [!] blocked

## Reverse engineering (kept outside this repo: `C:\dev\docs\reverse-engineering\hevy`)
- [x] Environment, manifest, stack, Hermes decompile (hermes-decomp v0.2.4)
- [x] Static traces: workout lifecycle, exercises, routines, history/progression, persistence/sync (findings are static and unvalidated)
- [x] Evidence ledger and independent domain model
- [ ] On-device validation of selected behaviors with normal app use (needs the user's device and consent)

## Implementation

| Milestone | State | Verification |
|---|---|---|
| M1 domain core: catalog, session state machine, rest timer, finish | [x] | 91 domain tests |
| M2 routines (versioned), folders, programs, duplicate, write-back | [x] | domain + app tests |
| M3 analytics: 1RM table, volume, records, live PR badges, streaks, muscle split, progress series | [x] | domain tests |
| M4 storage: in-memory, IndexedDB, SQLite, JSON backup/restore | [x] | one contract suite x 3 adapters (43 tests); SQLite checked with node:sqlite |
| M5 application services + mobile app (Expo): Início feed, Treino, Coach, Perfil, exercícios, configurações | [~] | 18 service-flow tests, 19 UI/i18n tests, typecheck, Android Hermes bundle builds, web preview renders |
| M8 Portuguese (pt-BR) as primary language, light/dark theme, tab layout inspired by the original (Início/Treino/Coach/Perfil) | [~] | i18n coverage test (every t() literal has a pt entry), pt render test; layout refined on 2026-10-13 from the user screenshots of Home, Workout and Settings (notes in docs/UI-REFERENCE.md): tab bar with active pill, timeline-style feed, full-width routine cards with Start button, grouped-list Settings; Android bundle builds; **not yet reviewed on the phone** |
| M6 AI coach: context, rules, guardrails, prompt, gateway, server | [~] | 63 tutor tests; gateway request shape verified against a fake client; **no live API call yet** |
| M7 safety tests against simulated multi-week histories | [x] | history byte-identical after full coach sessions; history writes throw during coach flows |

## 2026-10-13 (later)
- Rest-timer wheel picker (D20), exercise thumbnails (D19), empty active-workout state, routine-editor version-history overflow fixed, `userInterfaceStyle` set to `automatic` so the "Automatic" theme can follow the system.
- Cloud sync implemented (D21): `packages/storage/src/sync.ts` + 4 tests, Supabase client/remote (`apps/mobile/src/core/cloud.ts`), `CloudProvider`, account section in Settings, SQL in `supabase/migrations/0001_documents.sql`, setup in `docs/CLOUD-SETUP.md`. Supabase project configured (apps/mobile/.env, git-ignored): table reachable, anonymous insert rejected by RLS (42501), email sign-in enabled; URL confirmed in the Android bundle after a cache-cleared build. **Sign-in and sync not yet exercised on a device.**
- Exercise photos: no public-domain source found (D22). Replaced by own animated illustrations for all 65 built-ins (D24); checked visually with rendered contact sheets (start/end poses and thumbnail size), not yet on the phone.
- Distribution plan (D23): APK for Android (D34, D37, D38); PWA for iPhone (D39) on Vercel project `ascend`: https://ascend-one-amber.vercel.app. Linked to the GitHub repo: every push to `main` builds it from the root `vercel.json` (`build:web` → `apps/mobile/dist`); `EXPO_PUBLIC_SUPABASE_URL`/`_ANON_KEY` must be set in the Vercel project. Manual deploy: `npm run deploy:web -w @ascend/mobile`.
- CI (D41): GitHub Actions runs tests + typecheck on every push/PR; a green push to `main` with JS-only app changes publishes an EAS Update to the `production` channel (needs the `EXPO_TOKEN` secret). New APKs are still built by hand.

- CSV import (D25): domain parser/planner + 8 tests, app service + 2 tests, Settings entry with a result sheet; dry run and end-to-end run on the user's real export (344 workouts / 8,433 sets, second import adds nothing). Not yet run on the phone.

- Routines from CSV (D28), undo history import (D29), bilingual custom names (D30), feed/sync performance (D31). Checked end to end on the user's real export: undo removes 344 workouts / 37 exercises (381 cloud keys); routines A, B, Upper, Lower created with 12 custom exercises; Upper matches the user's screenshot of the original routine. Not yet run on the phone.

## Code review (2026-10-13)
A fresh agent ran a high-effort review of the whole codebase. Fixed, each with tests and its own commit:
session draft edits serialized (lost values); routine write-back matched by planned set position (skipped
warm-up); backup import never rolls a routine back; completed-workout sync conflicts no longer ping-pong;
recorded workouts cannot be tombstoned (client guard + `0002_protect_history.sql` trigger, applied in
Supabase on 2026-10-13); a different account never syncs another account's data (device owner + Storage.wipe); undo
import only removes exercises it brought in; editable numbers keep their value with thousands; tutor
guardrails (projected set index, weight limits on add/create, stable suggestion identity); API rate limit
keyed on the proxy-set address with an instance ceiling and expiry; CSV imports convert lb/mi, cap sets per
workout and validate routines before writing; history cache cleared after sync and backup import.

Deferred (low impact, noted by the review, not yet verified): finish-duration thresholds duplicated in the UI;
a superset can be left with one member after regrouping; live PR checks scan history once per exercise;
evidence resolution reads history once per reference; live volume in the active workout ignores bodyweight
and dumbbell rules; weekly charts use their own week bucketing instead of the domain's.

## Training plan import from PDF (2026-10-13, D36)
- `packages/pdf` (new workspace, depends on fflate): `extractPdfPages(bytes)` returns reading-order lines per page; `PdfError` for not a PDF / encrypted / no text. Tests build small PDFs by hand (WinAnsi, Type0 + ToUnicode, Flate, form XObject, object stream, TJ gaps).
- Domain `planImport.ts`: `parseTrainingPlan`, `matchPlanExercise`, `autoMatch`, `inferPlanExercise`, `planRoutineInput`.
- `RoutineService.draftPlan(pages)` (nothing saved) and `importPlan({ routines, restSeconds, folderName, replace })` (validates all routines before writing; each new exercise created once; reuses a custom exercise with the same name).
- App: route `/import-plan` (Settings → "Importar plano de treino (PDF)", download icon on the Treino tab, button in the empty state). Review screen: rest (from the PDF, editable), folder (from the file name), each routine with name and include toggle, each exercise with the PDF text, sets × range, chosen exercise or "exercício novo"; tapping opens candidates / create new (editable name) / search the library.
- Checked on the user's real PDF (not committed: personal data): 9 pages read in ~80 ms, 5 routines, 36 exercises, 0 unread lines, rest 120 s; 19 exercises preselected from the built-in library, 17 proposed as new (e.g. machine press vs dumbbell press is never auto-matched). Android Hermes bundle exports. Not yet run on the phone.

## Workout fixes from device feedback (2026-10-13, D42)
- Set cells: a drag that starts on a weight/reps cell scrolls the list instead of scrolling the cell's text out of view (looked like the value was erased) on Android.
- Rest bar keeps its surface when the rest is over (the Skip/Dismiss button was blue on blue); "Dismiss" turns primary.
- Active workout: header (Finish) and live stats (duration) stay fixed; only the exercises scroll.
- Statistics: total time tile no longer wraps ("1mi / n"); hours above 60 min.
- "Workout in progress" bar also on stacked screens (routine page, history, settings...), not only on the tabs.
- PDF import: exercise notes start with the rep target and the effort guidance ("5-9 reps (primeiras séries: 1-2 RIR, última: até a falha) - notes"); notes that mention RIR show a "What is RIR?" link with an explanation. Applies to new imports only.

## Workout notification (2026-10-13, D43)
- Android: ongoing notification while a workout is in progress (exercise + "Set 2/3 - 3.75 kg x 15", or "Resting until 22:15 · next: ..."); tap opens the workout; removed on finish/discard.
- Rest-over alert scheduled for the end of the rest (exact alarm), so it arrives with the screen off or the app in the background. Closes the "background rest-timer notification" item.
- Weights show up to 2 decimals (3.75 kg was shown as 3.8 kg).
- Native module: app version 0.3.0 (versionCode 3); needs a new APK, EAS Updates for 0.2.0 stop here.
- Expo Go on Android throws when expo-notifications is imported: the module is loaded only outside Expo Go (no notifications there).
- Web dev server: expo-sqlite's localStorage shim moved to a .native file (the dev web bundle failed resolving its WASM). app.json: dropped newArchEnabled (not in the SDK 57 schema).

## Editable workout duration (2026-10-14, D44)
- Active workout: tap Duration to set hours/minutes (forgot to finish or to start); the clock goes on from the new value.
- Completed workout (edit mode): tap Time to change the duration; recorded as a user revision.
- Tapping a weight/reps cell no longer makes the list jump to the top (D46).
- The focused field scrolls to just above the keyboard instead of being covered by it; focused cells have a blue border (D47).
- Active workout duration opens a sheet (layout from the user's Hevy capture): Duration and Start time rows, each editable, and a pause/resume button (D45).

## Progression hint in the workout (2026-10-14, D48)
- Exercise card shows "Hora de subir: X kg" when the top of the rep range was hit in every set of the last workout (D49; first version needed two); one tap fills the pending sets, or dismiss. Offline, no AI. The Coach's rule uses the same one-workout criterion. Domain tests + UI test.

- Rep goals (D50): the reps placeholder is last time + 1 within the range (blue), a goal line on the card, and a green "+1 rep" / "+2,5 kg" under a completed set that beat last time. Domain tests + UI test.
- "O que é RIR?" can be hidden from its explanation ("Já sei, não mostrar mais"); device setting, back on in Configurações.

## 2026-10-14 (diet tab, new navigation)
- Diet tab (D51): domain rules + PDF reader (18 domain tests, one fixture in the real designed layout with invented values), `DietService` (4 tests), storage in the three adapters + backup + sync (contract test), screens `Diet` (week strip, adherence ring, targets, water, meals with option/choice sheet, free meal, supplements with per-kg dose, raw→cooked calculator, plan sheet with the macro/kcal flag) and `ImportDiet` (pick PDF, review and correct, save); 3 UI tests; pt-BR strings. The reader was run locally on the user's real protocol PDF: targets, water, phase, 4 meals (options, titled options, wrapped choice groups), 6 supplements, free-meal rule and cooking losses all read; equivalence tables not read (by design). Android Hermes bundle builds. **Not yet used on the phone.**
- Navigation (D52): coach as a floating button over the tabs (opens as a modal), profile behind the avatar in the top-right of the tab titles.
- Fixed: the routine card on the Workout tab rendered a `<button>` inside a `<button>` on the web (console error).

## Cloud schema: one table per entity (2026-10-14, D53)
- `supabase/migrations/0004_entity_tables.sql` replaces the single `documents` table (and the never-shipped `0004_diet_documents.sql`): 11 tables, generated columns for what is queried, RLS per table, history protection on `workouts`/`workout_revisions`, copy of the existing rows, and a trigger that forwards writes from old app versions still on `documents`.
- Client: `CLOUD_TABLES` / `docToRow` / `rowToDoc` in `packages/storage/src/cloudTables.ts` (5 tests); `apps/mobile/src/core/cloud.ts` pulls every table in parallel and upserts per table. The merge in `sync.ts` is unchanged.
- The SQL was run twice in a row on PGlite (Postgres in WASM) with a stand-in `auth` schema: copy, generated columns, RLS isolation, history protection, old-client forwarding and stale-write rejection all checked. **Not yet run on the real Supabase project.**
- Before shipping: run `0004_entity_tables.sql` in the Supabase SQL editor **before** pushing to main, or every sync from the new version fails (tables missing).
- Later: a migration that drops `documents` and its triggers once no installed app is older than this version.

## 2026-10-14 (diet equivalences, D54)
- Equivalence tables read by position (`extractPdfLayout` + `dietTables.ts`, 5 domain tests); swap calculator in the Diet tab (UI test); review screen lists the tables. On the user's real PDF: fruits (11), carbohydrates (10), proteins (5) and the egg chain (3) read. Free-meal card reduced to name + button; diet rename from the plan sheet. Diets imported before this need a re-import to get their tables.

## 2026-10-14 (delete a diet, D55)
- "Excluir dieta" in the plan sheet with confirmation; removes the protocol and its days on the device and in the cloud (tombstones), and on other devices at their next sync. Tests: storage contract (remove), service, two-device sync (deletion wins over a concurrent log; rows removed straight from the cloud are pushed back), UI.

## 2026-10-14 (diet by hand, D56)
- [x] Create a diet by hand: "Criar à mão" in the Diet tab's empty state opens the review screen empty (`/import-diet?mode=manual`). The review is now an editor (meals with time, options, choose-1 groups and fixed items; supplements incl. per-kg rule; free meal; equivalence tables; cooking losses), also when importing a PDF. Tests: `apps/mobile/test/diet-manual.test.tsx` (4: entry point, full manual diet saved as `manual`, option letters after removal, editing foods read from a PDF). Android bundle builds. **Not yet tried on the phone.**

## 2026-10-14 (edit a saved diet, D57)
- [x] Edit a saved diet: "Editar dieta" in the plan sheet opens the editor on the active protocol (`/import-diet?mode=edit`); "Salvar alterações" updates the same protocol (`DietService.revise` / domain `reviseDietProtocol`: same id and start day, meal and supplement ids kept, new ones get fresh ids); back with unsaved changes asks "Descartar alterações?". Old logs are read safely after an edit (`mealChoice` keeps option/choice indices in range; removed meals and supplements are ignored). Diet CRUD is complete. Tests: domain 3, service 1, UI `apps/mobile/test/diet-edit.test.tsx` (4: entry point; edit + save keeps ids and the logged day; a day logged on a removed option shows as done with option A; discard confirmation). No sync/schema change. Android bundle builds. **Not yet tried on the phone.**
## 2026-10-14 (routine editor replace, colours, rep-goal fix, D59)
- [x] Routine editor: "Substituir exercício" in the exercise menu; action sheet labels wrap (long names overflowed "Remover …").
- [x] Colours: "O que é RIR?" in the yellow info colour; rest timer line and rest countdown in teal (`colors.rest`).
- [x] Bug: typing fewer reps than the goal and tapping ✓ with the keyboard open recorded the goal and showed "+1 rep". The typed value is now sent first, without closing the keyboard. Test in `apps/mobile/test/workout.test.tsx` (fails without the fix). **Not yet tried on the phone.**

## 2026-10-17 (coach brain on the server, real auth, D61)
- [x] Prompt, model gateways and the ask/check/retry loop moved to `@ascend/tutor/server` (`prompt.ts`, `model.ts`, `ask.ts`); the app only sends `{ request, context }` (`RemoteCoach`) and re-checks returned proposals against local history before storing. Rule-based suggestions and the in-workout "Hora de subir" stay offline in the app.
- [x] Coach server requires a Supabase access token; `consume_coach_quota` (migration 0006) authenticates and counts in one call (daily limit, default 30; no service key on the server). `APP_TOKEN` / `EXPO_PUBLIC_TUTOR_TOKEN` removed; GET status says only `configured`.
- [x] Coach screen: signed-out users see "Entre na sua conta" with a button to the login modal.
- [x] Guards: tutor boundary test (the app entry never reaches prompt/model/loop/SDK) and `scripts/check-web-bundle.mjs` in `build:web` (Vercel build fails if the prompt is in the bundle). Web and Android exports checked clean.
- [x] Migration 0006 run on Supabase by the user; checked: anonymous calls get 401 "permission denied".
- [x] OpenAI provider (D62): `TUTOR_PROVIDER=openai`, `OpenAIGateway`, fake-client tests.
- [x] First live call (OpenAI `gpt-5.4-mini`) through the coach loop, then on the user's phone over the LAN: works.
- [x] Coach as a chat (D63): bubbles, inline proposal cards, composer, help/conversations/new buttons, multi-turn history, conversations saved on the phone. 7 UI tests. **Not yet reviewed on the phone.**
- [x] Fixes from the first chat on the phone: the coach catalog now always includes exercises the user already logs or has in a routine (custom/imported ones are often "other" and were filtered out by equipment, so the model used them and got rejected); the retry no longer mentions corrections to the user (prompt 2026-10-17.2); the dev server logs why proposals were sent back or discarded.
- [x] Proposal cards show a routine as rows (exercise, "3 × 8–12", load and rest underneath) and edits grouped by exercise (`proposalBlocks`, 2 tests); the prompt keeps the message to 2–4 sentences and leaves lists to the cards (prompt 2026-10-17.3).
- [x] Rotating suggested questions in the empty chat (three themes per new conversation).
- [x] Coach metrics (D64): token usage per call, `coach_calls` via `log_coach_call`, owner views for cost, guardrail issues and suggestion outcomes. 3 server tests; migration 0007 checked on PGlite. **Prices not filled.**
- [x] Code review fixes (D66): quota tickets with refunds of failed answers and `finish_coach_call` replacing `log_coach_call` (migration 0007 rewritten, checked on PGlite: 12 checks incl. double close, foreign ticket, refund cap, grants); record written after the response (`waitUntil`); retry keeps the better attempt; prompt 2026-10-17.5 (JSON turns, tags neutralized); chats cleared on sign-out; late replies stay in their conversation; failed training check leaves no orphan question; `nextOrder` with `folderId: null`. New tests: server (ticket, response before record), coach (retry), prompt (injection), domain (null folder), 2 UI. Migration 0007 run on Supabase by the user (2026-10-18).
- [x] `apps/api` published on the PWA's Vercel project (D93).

## 2026-10-18 (prompt caching, cache-write cost, D67)
- [x] Prices filled in `coach_model_prices` by the user (Anthropic and OpenAI, 2026-10-18).
- [x] Anthropic gateway caches the training context and the request (`cache_control`); the context block no longer carries a timestamp, so it stays identical within a day (prompt 2026-10-18.1). 2 gateway tests (block shape and retry reuse; same context block within a day).
- [x] Cache writes recorded per call (`cache_write_input_tokens`) and priced apart in `coach_daily_stats` (migration 0008, checked on PGlite: 8 checks). Migration 0008 and cache-write prices run on Supabase by the user (2026-10-18).
- [ ] Cache hit rate not yet measured with live calls.

## 2026-10-18 (anonymous usage and error reports, D68)
- [x] App sends a daily anonymous "in use" ping and uncaught errors (`src/core/telemetry.ts`, hooked into the crash handler, the root error boundary and `CloudProvider`); Settings → Privacy switch. 5 unit tests.
- [x] Migration 0009 (`app_pings`, `app_errors`, owner views), checked on PGlite: 21 checks. Run on Supabase and merged by the user (2026-10-18).
- [x] Vercel Web Analytics on the PWA (D69): route templates only, follows the privacy switch; `/_vercel/` excluded from the rewrite and the service worker. **Enable Web Analytics on the Vercel project.**
- [ ] Privacy policy text (mention anonymous usage and error reports).

## 2026-10-18 (feedback, reports always on, D70)
- [x] Feedback screen (Settings → Feedback, Profile): kind, message, optional reply e-mail without an account; errors keep the text. 2 UI tests.
- [x] Usage/error reports and Web Analytics always on (Privacy switch removed; Settings → Privacy only explains). Telemetry tests updated (old "off" ignored, feedback origin).
- [x] Migration 0010 (`app_feedback`, `app_submit_feedback`, owner e-mail trigger, `app_feedback_recent`), checked on PGlite. **Run it on Supabase before the push.**
- [ ] Privacy policy text must say reports cannot be turned off.

## 2026-10-21 (names, security review fixes, D71)
- [x] Display name: domain (`displayName`, `normalizeDisplayName`), sign-up field, one-time `your-name` prompt, edit in Settings → Account and Profile, avatar initial from the name, mirrored to auth metadata `full_name`.
- [x] Sign-up checks: stricter e-mail, typo suggestion, 8+ character passwords for new accounts; feedback reply e-mail validated.
- [x] Coach server: TrainingContext shape and size checks before the quota is counted (200k characters, list ceilings).
- [x] Migration 0011 (`profiles.display_name`, global ceilings on anonymous functions, quota clamp, sign-up e-mail cap, 256 KB documents), checked on a throwaway Postgres 16 with all migrations. **Run it on Supabase before the push.**
- [ ] Dashboard: custom SMTP sender, then Confirm email on; minimum password length 8; bot protection (CAPTCHA) on sign-up.

## 2026-10-25 (larger exercise library, D72)
- 90 new built-in exercises (155 in all) with Portuguese names, gym-slang aliases and pose figures; `face-pull` primary muscle → shoulders.
- Plan import: rope ("corda") is a variant word as well as cable equipment. Tests adjusted where the old examples ("Desenvolvimento máquina", "Squat (Smith Machine)") are now in the library.
- Figures checked on rendered contact sheets.

## 2026-10-25 (primary-muscle filters, mannequin figures, D73)
- Picker/Exercises: group chips filter by primary muscle (bench press no longer under Ombros); lower back under Costas; lists sorted by displayed name. Domain test added.
- Figures redrawn as a shaded mannequin on a dark backdrop with glowing primary (and softer secondary) muscles; detail view fills the width. Contact sheets of all 155 figures checked; **not yet seen on the phone**.

## 2026-10-25 (add to home screen tutorial, D74)
- `install-app` screen: steps for iPhone (Safari, or other iOS browsers), Android (Chrome, Samsung Internet) and computer, opening on the visitor's platform; "Install now" uses the browser prompt when Chrome/Edge offer it; warning for in-app browsers (Instagram, WhatsApp). Dismissible card on Home and a Settings → App row, web only, hidden once installed.
- Tests: user-agent detection and the screen (platform switch, prompt). Web bundle exports with the capture script. **Not yet seen in a real browser or on an iPhone.**

## 2026-10-26 (own visual identity, D75)
- Prototype of four visual directions (current, A subtle refinement, B own identity, C performance) plus the A+B middle ground the user chose, as a canvas artifact with Home, Workout, active workout and Diet in dark and light (outside the repo).
- Applied A+B: green-teal palette and Manrope (theme.ts, kit, root layout), feed cards, square thumbnails, neutral exercise names, tonal routine button, filled set cells, sets progress bar and rest progress line on the active workout; PWA theme colours.
- Tests and typecheck green; Android and web bundles export with the five Manrope files. **Not yet seen on the phone or in a browser** (no browser automation available in this session).

## 2026-10-26 (rest colour, text field focus, D76)
- Rest timer in sky blue instead of the brand green-teal; no browser focus rectangle on text fields (accent border on boxed fields, caret only inline); "+ Add notes" opens the workout notes already focused.

## Desktop web layout (2026-10-26, D77)
- [x] Side navigation and centred content column from 900 px on the web; sheets as centred dialogs; bottom tab bar and coach button hidden there
- [x] Computer browsers do not start workouts (Workout tab becomes "Routines", start buttons hidden, `useStartWorkout` refuses); routines, history, statistics, diet and settings stay usable
- [x] Tests (`test/desktop.test.tsx`), typecheck, web export
- [ ] Not yet seen in a desktop browser (the automation browser could not reach the local dev server)

## 2026-10-26 (brand mark and app icon, D78)
- Four symbol directions, then six variations of the chosen one, as a canvas artifact (outside the repo); the refined loaded-bar A won.
- New icon set for Expo/iOS, Android adaptive (foreground, background, monochrome), PWA (192, 512, maskable, apple-touch), favicon and splash; vector sources in `apps/mobile/assets/brand/`. `BrandMark`/`AppIcon` in login and the install tutorial (and the D77 side navigation); app.json colours aligned with D75.
- Tests and typecheck green. **Native icon needs a new APK**; not yet seen on the phone.

## 2026-10-26 (database security tests, D80)
- `supabase/checks/security.sql` (security check for the SQL editor) and `supabase/checks/usage.sql` (usage overview).
- New workspace `supabase/`: 76 tests of RLS and the migration rules on PGlite; the security check itself runs in them. Seven injected regressions all caught. Tests and typecheck green.
- Security check run by the owner on the live Supabase database: all ok. Usage overview run too (21 accounts, 60 installs in 30 days). Vercel Web Analytics is on (`WebAnalytics.web.tsx`), but its query API answers "not found" through the Vercel MCP, so page views are read in the dashboard.

## Legacy `documents` table dropped (2026-10-26, D81)
- Owner checked in the SQL editor: no write to `documents` since 2026-10-15 and every row present, equal or newer, in the per-entity tables. `0012_drop_documents.sql` drops the table, its forwarding trigger and functions; the security check now verifies it is gone; supabase tests green (76). Pending: run 0012 in the SQL editor.

## Smaller Android APK (2026-10-26, D82)
- `expo-build-properties`: arm64-v8a only, R8 minify and resource shrinking; versionCode 5. Checked that the resolved config writes `reactNativeArchitectures=arm64-v8a` and both release flags to gradle.properties. APK built on EAS (versionCode 5): 40.4 MB, down from 120.1 MB for versionCode 4 (-66%). Installed on the S23: App 192 MB to 58.78 MB (-69%), total 248 MB to 110 MB (Data 44.97 MB, Cache 5.76 MB). Pending: the full flow on the phone.

## Exercise library expansion (2026-10-26, D83)
- 445 built-in exercises (was 155): barbell 72, dumbbell 68, machine/cable 125, bodyweight 100, kettlebell 17, band 19, suspension 12, plate 13, other 19. Every one has a Portuguese name and a figure (own or borrowed via `looksLike.ts`).
- Plan import: user's exercise wins ties; bare names prefer the staple over equipment variants. Checked against 80 common Portuguese plan names: no staple lost its preselection; nine names that used to ask now preselect the usual variant (e.g. "Rosca direta" → barbell).
- Tests and typecheck green (domain 181, app 39, tutor 98, mobile 91). Not seen on the phone yet.

## Phone feedback fixes (2026-10-27, D84)
- Cable lifts step 1.25 kg; next load = lifted load + step (no grid snap). Dismissed progression hint persists per workout. One workout screen at most in the stack. Sheets rise above the Android keyboard.
- Tests and typecheck green (domain 183, tutor 98, mobile 91); Android bundle exports. Not seen on the phone yet (sheet keyboard fix needs the APK/Expo Go check).

## Import of other plan and diet styles (2026-10-27, D85)
- The user's generated plan (weekday headings, ReportLab bullets) now gives 5 routines and 37 exercises, each of the 29 distinct names preselects a library exercise; diet reader handles ordinal meals, numbered snacks, page numbers. Tests green (domain 186, pdf 6). Not run on the phone yet.

## PDF reader limits (2026-10-29, D86)
- Size limit, linear object scan, capped Flate, per-document budget and stream/font caches in `packages/pdf`; import screens read through `readPickedPdf` (size check, UI turns between pages) and show "too large" / "could not be read". 9 new tests in `packages/pdf` for hostile inputs and caching (pdf 15). Not measured on a phone (Hermes).

## Storage quota (2026-10-29, D88)
- [x] Per-account quota (20 000 documents, 50 MB) by trigger on every synced table, tighter size cap per table (`0013_storage_quota.sql`); PGlite tests: counting, both ceilings (single insert and upsert), another account unaffected, closed to the app, account deletion, re-run of the migration. **The migration must run in the SQL editor before the push to `main`.** Dashboard items left: Confirm email, bot protection, database size alert.

## Sync tolerates a malformed document (2026-10-29, D89)
- Schemas check documents on pull and push, refused documents are quarantined, `supabaseRemote` retries a refused chunk row by row; Settings → Account lists what was skipped. Tests in `packages/storage` (sync, `upsertWithFallback`) and `supabase/test/sync-fallback.test.ts`.

## Import readers keep what they read (2026-10-29, D90)
- Plan: an exercise at the edge of every page (warm-up, abs) is kept; lines left out inside workouts are listed in "not understood"; the review screen can add exercises from the library. Diet: foods on the meal-heading line become the meal's items; option labels and groups repeated on every page are no longer removed as a footer. New tests in `packages/domain` (diet 6, plan 4) and `apps/mobile` (add exercise); domain 198, mobile 94, typecheck green. Not run on the phone yet.

## Per-set progression hint (2026-10-29, D91)
- The load-up hint in the active workout compares each planned set with its own last-workout counterpart (per-set ranges, pyramids, extra back-off sets); accepting raises each pending planned set by its own step. Coach rule unchanged (ASC-14/15). Regression tests in `packages/domain/test/progression.test.ts`; domain, tutor, app and mobile suites and typecheck green.

## Device owner and sign-out (2026-10-29, D92)
- The owner account is stored with the data and set at sign-in before any sync; local data with no owner is not merged until the user agrees (`unclaimed`). Sign-out offers to remove this device's data and signs out this device only. Tests in `apps/mobile/test/account.test.tsx`.

## Publish the coach HTTP handler (2026-11-02, D93)
- [x] Root `api/tutor.ts` re-exports `GET` and `POST` from `apps/api/api/tutor.ts`. `vercel.json` sets `functions["api/tutor.ts"].maxDuration` to 60 and keeps `/api/` out of the SPA rewrite.
- [x] Web `defaultCoachUrl()` is same-origin `/api/tutor` when `EXPO_PUBLIC_TUTOR_URL` is unset (`resolveCoachUrl`). `eas.json` preview and production set `EXPO_PUBLIC_TUTOR_URL` to `https://ascend-one-amber.vercel.app/api/tutor`. `FEATURES.coach` stays `false`.
- [x] Jest `testTimeout` is 15000 in `apps/mobile`. The Settings hint no longer calls the model key the user's Anthropic key. `scripts/dev.mjs` no longer copies `APP_TOKEN` into `EXPO_PUBLIC_TUTOR_TOKEN`.
- [ ] Owner steps after merge, not this pull request: Vercel Production variables, Supabase password length 8 and Confirm email, re-check `coach_model_prices`, run `supabase/checks/security.sql`. A CAPTCHA that needs a client token stays off. Pedro merges; the author does not deploy by hand.
- [ ] Production acceptance after those variables, once each: `GET /api/tutor` → 200 `{"configured":true}`; `POST /api/tutor` with `{}` and no Authorization → 401 `{"error":"unauthorized","message":"Sign in to use the AI coach"}`.

## Coach Contract A (2026-11-03, D95)
- [x] Contract: coach output is analysis + explanation + optional `swapProposal`; no field can carry a load, set, rep or rest value. Legacy `proposals` are rejected by the schema (`contractA.test.ts`).
- [x] `deterministicProgression` (increase_load / hold / deload per row, from the same `analyzeRow` the stored rule recommendations use) is in the context and recomputed by the server.
- [x] Semantic validator, one repair, fail closed; unsolicited or incompatible swaps dropped (server) and re-checked against the phone's own data (`validateSwap`, `RecommendationService.apply`).
- [x] OpenRouter client: DeepSeek V4.1 Flash default, ZDR policy on every call, >= 8000 output tokens, no retries, no fallback, classified errors, structured log line. `TUTOR_*` env only.
- [x] Owner gate: server 401 / 403 before quota and provider; app `isCoachUnlocked`; `FEATURES.coach` still false.
- [x] Offline eval of the benchmark scenarios in CI (`packages/tutor/test/contractA.test.ts`).
- [ ] Before the owner uses it: set `TUTOR_*` on Vercel (Pedro), raise `vercel.json` `maxDuration` above 60 if the plan allows (model calls take 20-55 s; the timeout is 55 s), and re-run the live benchmark on the final prompt (docs/superpowers/review/2026-11-03-contract-a-benchmark-criteria.md).

## Coach concise output (2026-11-04, D96)
- [x] Schema: `summary` removed, tighter array and string maxima (Contract A tests, JSON schema carries `maxItems`/`maxLength`, strict, every key required); `semantic.ts` no longer reads `summary`.
- [x] Prompt `2026-11-04.concise` (conclusion first, plain text, empty arrays are fine); snapshot updated, engine/swap regression guards in `gateway.test.ts`.
- [x] Mobile: collapsed reply (message, one recommendation, alerts, swap cards, follow-up chips) with "Ver análise"; `normalizeAnalysis` keeps old chats readable.
- [ ] Live before/after bench (DeepSeek and GLM through OpenRouter) was not run: no `TUTOR_API_KEY` where this was built. Run it with the Contract A fixtures before enabling the coach, and check that `maxLength` is accepted in strict mode.

## Coach conversational UX (2026-11-08, D97)
- [x] One nullable `followUp` (open | closed) instead of three chips; strict plain provider shape plus runtime refinement; legacy `followUpQuestions` derived on the wire for installed clients.
- [x] Answers go as the user's own text with `replyContext` (and `replyTo` stored on the message); closed quick replies, Responder with a quote in the composer, retry keeps the association; reply is never swap consent.
- [x] Prompt `2026-11-08.conversational`; `normalizeAnalysis(raw, message)` removes exact repeats; arrival-only scrolling; 44 pt analysis toggle; `api/tutor.js` rebuilt.
- [x] Web screenshots before/after from a scripted fixture: `docs/superpowers/evidence/2026-11-08-coach-conversational-ux/`.
- [ ] TECH live multi-turn before/after bench (closed answer, open answer, facts already known -> null) before the coach is enabled.

## Coach progression consistency (2026-11-10, D99)
- [x] `analyzeProgress`: more total reps over the same sets at the same load is `progressing`, not `stalled` (ENG-1); thresholds, regression rule and deload unchanged.
- [x] Prompt `2026-11-10.conversational.3`: training premise restored, engine authoritative over stall and deload wording (ENG-5); `api/tutor.js` and `api/tutor-generations.js` rebuilt.
- [x] `packages/tutor/test/repProgression.test.ts`: the investigation's trajectories through the real services (progress, genuine plateau, thresholds, regression).
- [x] ENG-2 (D100): every routine exercise trained in the window is summarized, so every routine row has an engine decision; the 25 cap only limits exercises outside routines.
- [x] ENG-3 (D100): `deloadKg` takes about 10% off in whole steps of the equipment (60 kg barbell -> 55 kg); card texts print the exact load. `packages/tutor/test/engineCoverage.test.ts`.
- [x] ENG-4 (D101): `regressing` needs two sessions in a row more than 5% below the recent best; one weak session is set aside and the earlier sessions are judged.
- [x] D102: sessions compared only at comparable loads; fewer reps right after a load step is `progressing`; a stall is 3 sessions in a row at the same load without improvement (any experience). Prompt `2026-11-10.conversational.4`; `api/*.js` rebuilt. Tests in `repProgression.test.ts` ("fewer reps right after a load step is progress").
- [ ] Not built (no data recorded): effort (RPE), recovery (sleep, mood, soreness) and a cross-exercise fatigue signal for a general deload suggestion.
- [ ] Pedro: Android keyboard, safe area, long draft with a reply quote, final analysis toggle reachable (web screenshots do not prove native behaviour).
- [ ] Remove the `followUpQuestions` wire alias in a later change, when no supported installed client needs it.

## Back-off and cluster sets (2026-11-10, D98)
- [x] Domain: `backoff` / `cluster` set types, cluster blocks (`addClusterBlock`, `removeLastClusterBlock`, `clusterBlocksOf`), saved blocks, zod schema, records rule, plan import "Cluster" → cluster sets (`packages/domain/test/cluster-backoff.test.ts`).
- [x] App service `clusterBlock` / `removeClusterBlock`; routine write-back keeps working with both types (`packages/app/test/flows.test.ts`).
- [x] Mobile: six set types in the active workout and the routine editor, cluster block strip (add block starts the 20 s rest, undo), `B`/`C` labels, saved workout shows the blocks (`apps/mobile/test/cluster-backoff.test.tsx`).
- [x] `api/tutor.js` bundles rebuilt (domain inlined); no change to `packages/tutor/src`, `FEATURES`, Supabase.
- [ ] Pedro on a device: cluster strip with the keyboard open (Android), vibration/notification at the 20 s block rest.
- [ ] Coach context: skip cluster sets in `summarizeSession` `topSet`/`e1rmKg` (needs a tutor edit).
- [ ] Per-routine cluster rest / block targets; parse "descansando 20-30" and "4-6 blocos" from imported notes.

## Instant screens (2026-11-10, D103)
- [x] Exercise catalog kept in memory and sorted in `AppProvider` (`exercises` in the context): the Exercises screen, the picker and the routine editor render it at once and filter synchronously; the Exercises screen is a virtualized `FlatList`.
- [x] `searchExercises` indexes each definition once and sorts with a cached collator (~10x faster); `byDisplayName` uses one collator per language.
- [x] `useData(..., { cacheKey })`: stale-while-revalidate cache for Home, Workout tab, Diet, Profile, Statistics and the routine page; `prefetchData` from the tabs layout fills the Workout tab, today's diet, Profile and the picker's recent exercises.
- [x] `Spinner`: a large spinning circle, no text; only for a first load that was not prefetched. Tests in `test/exercises.test.tsx`.
- [ ] Not checked on the phone or the web (local `node_modules` is missing `expo-build-properties`, so Metro does not start here).

## Exercise picker speed (2026-11-10, D104)
- [x] Picker: fixed search and filters, one virtualized list (recent + all) that scrolls by itself (`Sheet scroll={false}`), memoized rows, a check circle in multi-select. Tests in `apps/mobile/test/picker.test.tsx`.
- [x] Coach: the AI notice ("The Coach is an AI and can make mistakes…") moved from under the composer to under the latest AI answer only (not under offline rule answers or failures); tests in `test/coach.test.tsx`.
- [ ] Not checked on the phone.

## Ascend Pro billing spec (2026-11-20, D105–D110)
- [x] `docs/PRO-SPEC.md` v2.0: Pro v1 = coach, unlimited routines, weekly summary; account required; routine limit
  by database trigger; weekly summary on demand; derived entitlements with manual grants; provider interface + mock.
- [x] Spec v2.1 (2026-11-26, D113–D118): coach quota 10/day + 150/30 days, price R$ 14,90/R$ 99,90, annual perks
  (founder price, badge, 100 bonus questions), pricing card, cancellation policy, post-workout summary Free/Pro, cost controls.
- [ ] Implementation (PR-02 onward). Blocked for the real gateway only: CNPJ and gateway choice. Pending product
  decisions listed in the spec, section 5.

## B2B2C shape (2026-11-26, D119)
- [x] Model agreed and recorded: Organization, Professional, Client, Link, Managed routines/diet, Sponsored Pro
  (`GLOSSARY.md`). Milestone "B2B2C: consultorias".
- [ ] Interviews with 3–5 consultancies; no B2B code before the Pro launch.

## Billing schema (2026-11-26, PR-02 #55)
- [x] `supabase/migrations/0015_billing.sql`: `plans` (Free/Pro limits and prices), `billing_customers`, `subscriptions`,
  `entitlement_grants` (one trial per account), `coach_bonus_credits`, `billing_events`; `effective_entitlement`
  (internal), `my_entitlement()`, `start_trial()`; owner grant seeded. `checks/security.sql` covers the new tables.
- [x] `supabase/test/billing.test.ts` (18 tests, PGlite); supabase suite 152 passing; typecheck.
- [x] 0015 run in the Supabase SQL editor (2026-11-26).

## Plan in the app (2026-11-26, PR-03 #56)
- [x] `src/core/entitlement.ts` (parse `my_entitlement()`, unknown reads as Free; per-account cache) and
  `EntitlementProvider` (read on sign-in, foreground and after each sync). Display only; the server checks every limit.
- [x] Plan screen (`/plan`, Settings → Plan): Free/Pro, renewal or end date, trial, grant, founding member, routines
  and coach usage (30-day cap shown only when 20 or fewer are left), last saved plan when offline. pt-BR texts.
- [x] `test/plan.test.tsx` (8 tests); full suite and typecheck green. Not yet seen on the phone.

## Free routine limit (2026-11-26, PR-04 #57)
- [x] `supabase/migrations/0016_routine_limit.sql`: trigger on `routines` refuses a new or restored routine past the
  plan's limit (23514 `routine limit exceeded`, per-user advisory lock, archived count, edits/archive/delete always pass);
  trigger on `routine_versions` refuses versions of a routine the server lacks. Only a person's own writes are checked.
- [x] Sync: routines pushed before their versions; refusals over the limit are offered again on every sync (not
  quarantined), so they go up after an upgrade or a deletion.
- [x] App: `useRoutineLimit` before New routine, Duplicate, Save as routine, PDF plan import and CSV import (explains the
  limit, "See plans" → `/plan`); refused routines marked "Not synced: Free plan limit" on the Workout tab.
- [x] Tests: `supabase/test/routine-limit.test.ts` (10), storage sync (+1), push order (+1), `test/routine-limit.test.tsx` (5).
- [x] `pro` flag (D120, `app_flags`): limit, trial and plan UI exist only for the owner until launch.
- [ ] Run 0016 in the Supabase SQL editor before merging to `main`.

## Not done / not verified
- [~] Runs on the user phone through Expo Go (Metro dev server + `adb reverse 8081 8787`); the user has not reviewed the new UI yet
- [~] Visual parity (D18): Home, Workout tab, Settings, in-progress bar, routine menu, routine page, active workout and Profile refined from screenshots (light and dark); routine editor and workout detail (with per-set record badges, `workoutSetRecords` in the domain) refined from a third batch; exercise detail and Coach still have the earlier layout; tab pill animated and softened after user feedback; not yet reviewed on the phone
- [ ] Live coach call through OpenRouter (needs `TUTOR_API_KEY` on `apps/api`; see Coach Contract A above)
- [ ] Set-limit typo alerts (SPEC S7 second half)
- [x] Coach server published on the PWA's Vercel project (D93). Auth and quota were already done (D61). Production variables and the live GET/POST checks stay outside this pull request.
- [ ] Training plan PDF: AI fallback on the coach server for other layouts; OCR for scanned PDFs; run on the phone
- [ ] Diet: equivalence tables in layouts other than columns/grid (editing a saved diet: done, D57)
- [ ] Reordering exercises by drag; plate calculator; warm-up generator; exercise media

## Blockers
- None blocking.
