# Architecture

**Living construction doc.** It describes how Ascend is built **today**. A PR that changes the structure (a package,
a dependency rule, the data model, the sync, the cloud schema, the coach server, billing, the app's structure or the
delivery) updates this file in the same PR. Behavior rules live in `docs/specs/`; the reasons in `docs/DECISIONS.md`;
setting up Supabase in `docs/CLOUD-SETUP.md`.

## Packages and dependency rules

```
apps/mobile (Expo, iOS/Android/PWA)   screens, navigation, providers
   |   uses @ascend/app, domain, storage, pdf and the app entry of @ascend/tutor
   |
packages/app        use cases: Session, History, Routine, Exercise, Profile, Recommendation, Diet services
packages/storage    adapters for the domain's ports (memory, IndexedDB, SQLite), backup, cloud sync
packages/pdf        pure-TypeScript PDF text and layout reader (fflate for Flate), no native module
packages/domain     pure rules and types (including the readers of plan and diet PDFs, which work on positioned text), ports (repositories, clock, ids), zod schemas of stored documents
packages/tutor      coach: context, engine rules, guardrails, client (app entry) and server (`@ascend/tutor/server`)
   |
apps/api            HTTP shells around @ascend/tutor/server: Vercel handlers and a local dev server
api/*.js            committed esbuild bundles of the Vercel handlers (the ones Vercel deploys, D94)
supabase/           migrations (schema, RLS, triggers, RPCs), read-only checks, PGlite tests
```

Rules (enforced by tests where possible):

1. `domain` imports nothing from the other packages and has no I/O; its only dependency is zod.
2. `app` and `storage` depend only on `domain`. `pdf` depends on nothing of ours.
3. `tutor` depends only on `domain`, zod and the model SDKs (Anthropic, OpenAI; the latter also talks to
   OpenRouter); the SDKs are used only by `@ascend/tutor/server`. `packages/tutor/test/boundary.test.ts` fails if
   the package gains a history or routine write capability, or if the app entry (`src/index.ts`) reaches the prompt,
   the model gateways, the coach loop or an SDK.
4. The app and the web bundle never import `@ascend/tutor/server`: `scripts/check-web-bundle.mjs` (run by
   `build:web`) fails the Vercel build if prompt text reaches the bundle. Model keys and the Supabase service key live
   only in the server's environment.
5. `api/*.js` inline `@ascend/*`; after changing the tutor or the domain, rebuild them with
   `npm run bundle:vercel-tutor` (`packages/tutor/test/vercelEntry.test.ts` checks they are current).

## Data model

Domain types live in `packages/domain/src` (rules in `docs/specs/tracker.md` and the other specs).

- `ExerciseDefinition`: the built-in library (`library.ts`, authored for this project, English and Portuguese names
  and nicknames) plus custom exercises.
- `Routine`: a versioned plan; every save is a new version and all versions are kept. `RoutineExercise` /
  `PrescribedSet` hold targets (reps or a range, weight, time, distance). `RoutineFolder` groups routines.
- `Program`: ordered slots pointing to routines, with a next-slot pointer.
- `ActiveSession`: the single workout in progress, serialized after every command. Sets carry `plannedIndex` (which
  routine set they came from) so write-back and progression match sets by plan, not position.
- `CompletedWorkout`: immutable snapshot (values and exercise names copied) with an optional
  `{routineId, version, nameAtTime}`. The only way to change one is `reviseWorkout(actor = "user")`, which writes an
  auditable `WorkoutRevision`; other actors are refused, and the stores check it again. Cluster sets keep their
  `blocks`.
- Records, volume, streaks and charts are **derived** from history on demand, never stored as truth.
- `Recommendation`: a suggestion with rationale, evidence and typed changes against routines, from the rule engine
  (progression, deload, note) or from the coach (a single `swap_exercise`). Statuses: proposed, accepted, applied,
  rejected, superseded. Applying is a user action that checks the routine did not change since, then saves new routine
  versions.
- `UserProfile`: preferences, bodyweight, equipment, goals, language (stored data stays in English, D17).
- `DietProtocol` / `DietDay`: the nutritionist's plan and the per-day adherence log.
- Zod schemas for every stored document (`schemas.ts`) guard backup import and sync (D87, D89).

**Local only** (never synced): the workout draft; device settings (`clientSettings`: theme, coach URL, hidden tips);
coach conversations (`coachChats.ts`, kv store, 30 chats × 200 messages); the pending coach sends of the mailbox
coordinator; the cached plan (`entitlement:<userId>`); telemetry install id; dismissed hints.

## Storage and sync

- **Ports and adapters.** The domain defines repository ports (`repositories.ts`); `packages/storage` implements
  them in memory (tests), IndexedDB (web) and SQLite through a small `SqlDriver` (`expo-sqlite` on the phone,
  `node:sqlite` in tests). One contract suite (`packages/storage/test/contract.ts`) runs against every adapter.
  `Storage.owner` records which account the device's data belongs to (D92). A device nobody owns is bound to the
  account that signs in, data included (D127); sign-out wipes the storage (owner included) after a last sync.
- **Backup.** `exportBackup` / `importBackup` (`backup.ts`): one JSON file, every item validated, workouts never
  overwritten, routines never rolled back (D87).
- **Sync** (`packages/storage/src/sync.ts`, `syncStorage`; D21, D29, D89):
  - Every document is one row keyed `kind:id`. Each device remembers the hash of every document at its last sync
    (`SyncState.base`, per account). A sync pulls everything, applies remote changes the device did not also make,
    then pushes what differs; when both sides changed a document, this device wins.
  - Completed workouts are append-only: edits travel as revisions and are replayed only if they start from the local
    copy. A workout edited on two devices is counted (`historyConflicts`) and its local hash kept in `held`, so it is
    not pushed back and forth.
  - Deletions are pushed only from an explicit per-device queue (`queueCloudDeletions`): a document merely missing
    locally is restored, never deleted remotely. Locally deletable kinds: folders and programs; diet and imported
    history go through the queue.
  - A document that fails its schema is skipped in either direction. A document the database refuses because of its
    content is retried row by row (`upsertWithFallback`, `cloudTables.ts`) and put in `quarantined` by hash until it
    changes. The account quota (`storage quota exceeded`, 23514) fails the whole sync with a readable message. A plan
    refusal (`routine limit exceeded` / `routine missing for version`, `isPlanLimitMessage`) is reported but not
    quarantined, so it is offered again on every sync. Routines are pushed before their versions.
- **When** (`apps/mobile/src/core/CloudProvider.tsx`): at sign-in and app start, on return to the foreground, 15 s
  after the last local change (`DEBOUNCE_MS`) and on demand; never while a workout is in progress.
- **Account gate** (D127): `useAccountGate` (`src/core/accountGate.ts`) decides from the session, the workout in
  progress, `hasLocalData` (any stored document or a filled-in profile) and `cloudReachable` (`cloud.ts`, any HTTP
  answer from the project's `/auth/v1/health`); `src/screens/AccountGate.tsx` draws it over the whole app from the
  root layout: the login form (`LoginForm`) in create-account mode, or the "connect" message offline. It never covers
  `/reset-password`, `/delete-account` or `/auth-callback`.
- **Password recovery** (#126): `ForgotPasswordForm` (`src/screens/Login.tsx`) calls `resetPasswordForEmail` with
  `redirectTo` = `<open PWA origin>/reset-password` (the phone app uses `ASCEND_PUBLIC_BASE_URL`). The client keeps the
  default implicit flow with `detectSessionInUrl: false`, so `src/screens/ResetPassword.tsx` reads the link itself
  (`readRecoveryLink`, `src/lib/recoveryLink.ts`: tokens from the `#…&type=recovery` fragment, or `error_code`) and
  opens the session with `setSession`, which stores it. Then `reloadWithoutRecoveryLink` reloads the page with
  `location.replace` (to `/reset-password`, or `?expired=1` for a bad link), so the token leaves the address bar and
  the history entry: expo-router keeps the URL a screen was opened with on its route (`route.path`) and writes it back
  on every navigation, so `history.replaceState` and `setParams` do not stick. The reloaded page is signed in and
  saves the password with `updateUser`.
- **Google sign-in** (#128): `CloudProvider.signInWithGoogle` calls `signInWithOAuth({ provider: "google" })` with
  `redirectTo` = `<origin>/auth-callback` on the web (supabase-js navigates there) or `Linking.createURL("auth-callback")`
  in the app (`ascend://…`, `exp://…/--/…` in Expo Go) with `skipBrowserRedirect`, then `Linking.openURL`: the system
  browser, no new native module, so it ships by EAS Update. The client keeps the implicit flow, so
  `src/screens/AuthCallback.tsx` reads the tokens from the fragment of `Linking.useLinkingURL()`
  (`parseOAuthReturn`, `src/lib/oauthLink.ts`), calls `openSession` (`setSession`, shared with the password reset)
  and leaves with `location.replace("/")` on the web so the token leaves the URL. Provider and allowed redirect URLs:
  `docs/CLOUD-SETUP.md` step 4e. Google's screen names the domain it goes back to, so the web app at its production
  address goes to Google itself (`googleSignInUrl`, #141): Google answers with an ID token at
  `ascendlift.app/auth-callback`, which the landing's `vercel.json` redirects to the app's callback (the browser keeps
  the fragment), and `openGoogleSession` trades it with `signInWithIdToken`. The raw nonce stays in the browser and only
  its hash goes to Google, so a token from another browser is refused. Previews, localhost and the installed app keep
  the way through Supabase.
- **Account deletion** (#127, D129): `src/screens/DeleteAccount.tsx` (route `/delete-account`, also the Play Store's
  web link) calls `CloudProvider.deleteAccount`: `rpc("delete_my_account")` (0019), then the same local leave as a
  sign-out (`leave`: local `signOut`, chats cleared, storage wiped when the device is the account's), with no last
  sync. The function is `security definer`, deletes `auth.uid()` from `auth.users` and relies on the
  `on delete cascade` of every account-keyed table; `app_feedback` (`set null`, keeps the e-mail in `contact`) and
  `app_flags.user_ids` are cleared first in the same transaction. A new table keyed by the account needs
  `on delete cascade` (or a line in that function): `supabase/test/delete-account.test.ts` scans every public table
  for the deleted id.
- **Auth e-mails** (#135): Supabase renders them as Go templates with `.Data` = the account's `user_metadata`.
  `CloudProvider` sends `language` with `signUp` and keeps it equal to `profile.language` afterwards (after this
  account's sync, like the name). `supabase/auth-emails/templates.ts` builds each body and subject as
  `{{ if and .Data.language (eq .Data.language "en") }}English{{ else }}Portuguese{{ end }}` (`and` stops before `eq`
  when an older account has no language); `supabase/auth-emails/cli.ts` pushes them through the Management API
  (`PATCH /v1/projects/{ref}/config/auth`, `mailer_subjects_*` / `mailer_templates_*_content`).

## Cloud schema (Supabase)

- **One table per entity** (D53, `0004_entity_tables.sql`): `profiles`, `custom_exercises`, `routine_folders`,
  `routines`, `routine_versions`, `programs`, `workouts`, `workout_revisions`, `recommendations`, `diet_protocols`,
  `diet_days`. Each row keeps the whole aggregate in `data` jsonb plus `deleted`, `updated_at`, `schema_version`;
  what is filtered or sorted on is a **generated** column, so the client sends only the document. No foreign keys
  between synced tables. The client maps kind → table in `packages/storage/src/cloudTables.ts` (`CLOUD_TABLES`); a new
  document kind needs a migration with its table and an entry there (TypeScript requires it).
- **RLS on every table**: each user reads and writes only their own rows. Workouts and revisions cannot be deleted or
  tombstoned by clients except CSV-imported ones (0002). Per-document size caps and a per-account quota of 20 000
  documents / 50 MB (`user_storage`, 0013).
- **Other tables:** coach quota, tickets and call metrics (0006–0008), anonymous usage and error reports (0009),
  in-app feedback (0010), new-account e-mail (0003), coach mailbox (0014), billing (0015–0017, 0020–0023), account deletion
  (`delete_my_account`, 0019), weekly summaries (0024).
- Migrations are applied by CI on the push to `main` (`supabase/migrate`, D126): every file not recorded in
  `private.schema_migrations` runs in order, one transaction each, with its SHA-256 recorded; a recorded checksum that
  no longer matches its file stops the deploy, and `.github/scripts/pr-guards.mjs` rejects a PR that edits, deletes or
  renames a migration already on `main` or leaves a gap in the numbering. Vercel deploys the same push in parallel, so a
  migration must work with the code still live (add first, remove later). `supabase/test/` applies every migration
  to PGlite and tests RLS and the rules in SQL (D80); `supabase/checks/` holds read-only queries for the owner.

## Coach server

The app never calls a model. It builds a bounded training context (`CoachService.buildContext`, `context.ts`) and
sends it, with the question and the last turns, to the coach server. Behavior rules: `docs/specs/coach.md`.

- **Endpoints** (Vercel functions, 60 s, `vercel.json`):
  - `POST /api/tutor` (`api/tutor.js` ← `apps/api/src/vercel-tutor.ts`): synchronous; the answer is the response.
    `GET /api/tutor` reports `configured` and `generations`.
  - `/api/tutor/generations` (`api/tutor-generations.js` ← `vercel-tutor-generations.ts`, reached through a
    `vercel.json` rewrite): the background **mailbox** (D121, 0014). `POST` accepts a send and answers 202; `GET /:id`
    polls; `POST /:id/ack` clears a delivered answer; `POST /:id/retry` is the explicit manual retry. Only the
    invocation that accepted a send runs the model, through a promise registered with `waitUntil` before the 202 and
    never tied to the client's connection. Switched on per deployment by `COACH_GENERATIONS=1`.
  - `apps/api/src/dev-server.ts`: the same handler for local runs (port 8787).
- **Auth and quota.** The synchronous path calls `consume_coach_quota` with the user's own token: the RPC
  authenticates the user and reserves the question in one call (no service key). The mailbox verifies the token with
  Supabase Auth and then acts through service-role `coach_gen_*` functions that take the verified user id; the service
  key is read only by the mailbox handler. Both paths reserve through `coach_reserve` (0017, D123; see Billing) and
  close the ticket through `coach_gen_close_ticket`, which gives a failed question back. A per-IP rate limiter sits in
  front (per instance).
- **Model call** (`packages/tutor/src/server.ts`): `TUTOR_PROVIDER` (default `openrouter`; also `anthropic`,
  `openai`), `TUTOR_API_KEY`, `TUTOR_BASE_URL`, `TUTOR_MODEL` (OpenRouter default `deepseek/deepseek-v4.1-flash-1017`,
  the benchmarked version), `TUTOR_MAX_OUTPUT_TOKENS` (OpenRouter default 16 000, never below 8 000). Every
  OpenRouter call sends `provider { zdr: true, data_collection: "deny", require_parameters: true }` and a
  `session_id` (`prompt_cache_key` on plain OpenAI) that is a digest of the prompt version and the training context
  (`cacheSessionKey`, D125): questions about the same data stay on the upstream provider that already caches that
  prefix. It names no account. Structured output
  with zod; SDK retries 0; no fallback model; no forced `tool_choice`, `temperature` or `thinking`.
- **Facts and checks** (`facts.ts`, `ask.ts`, `semantic.ts`, D141): the server recomputes the engine's
  `deterministicProgression` from the context and builds the facts, each with an id, a title and a value in the person's
  language. The model answers in `TutorAnswerSchema` (conclusion, items, nextStep, followUp, swapProposal,
  evidenceIds), citing facts (`[[F1]]` in the text, ids in `items`; loads only in `items`). `validateCoachOutput` refuses loads in the text
  (`wording.ts`), promises, words against the plan, unknown facts or ids and lab numbers: one repair attempt, then fail closed (`invalid_output`). Then it
  writes the numbers, adds the lines the answer owes, orders and trims the list, rewrites what pain rules out and writes the warnings (`safety.ts`). A swap is dropped
  unless it is asked for and compatible; the app checks it again before storing it.
- **Wire shape** (`TutorOutputSchema`): `answer` is what current apps draw. `message` holds the same answer as text, up
  to 700 characters (`answer.ts`), and `analysis` is always empty: both exist for installed apps from before `answer`
  (D97).
- **Deadlines** (D122): one deadline per invocation, start + 60 s (or the platform's earlier one) − 3 s; each model
  attempt gets min(55 s, what is left), the repair only what remains. A mailbox send past its lease
  (`deadline_at`, start + 65 s) reads as `failed(generation_expired)`; late writes are fenced by `claim_token`.
- **Error taxonomy** (D122, `classifyProviderError`): the upstream status is read before a fixed public text
  replaces it. OpenRouter 402 → 503 `provider_billing`; 400 → 502 `provider_bad_request`; upstream 401/403 → 502
  `provider_auth`; 429 → 429 `provider_rate_limited`; 5xx/408/404 → 502 `provider_unavailable`; ZDR/policy → 503
  `provider_policy`; timeout → 504; malformed JSON → 502 `unparseable`; schema, bound or guardrail failure → 422
  `invalid_output`; bug → 500 `internal`. The app's own 401/403 mean sign in / `plan_required`. The app maps the
  codes it knows (`SERVER_ERRORS`, `gateway.ts`); unknown ones read as `api`.
- **Responses and logs.** Every response carries `x-ascend-request-id` and `Cache-Control: no-store`; 200/202/403/429
  carry `left`, `left_30d`, `bonus_left`, `renews_at`. Logs are one line per stage (`coach_stage`) and one
  `coach_request_end`, through an allowlist serializer (`observability.ts`): never upstream text or personal data.
  Each call is recorded in `coach_calls` (tokens, cost, guardrail codes; D64).
- **Live eval** (`packages/tutor/eval/`, issue #54, AI17): `npm run eval:live --workspace packages/tutor -- [--model
  id]... [--effort level]... [--runs 2] [--out dir] [--env-file path]` asks the benchmark scenarios (`eval/checks.ts` `SCENARIOS`) of the
  synthetic people in `test/fixtures.ts` (`benchmarkContexts`, shared with the offline eval) through the real
  `OpenAIGateway` and `runCoach`, repair included. A wrapper around the SDK's fetch records each request's
  `provider` policy and each response's provider, tokens and cost; the checks of every criterion but 4 are pure
  functions tested offline (`test/liveEval.test.ts`). It writes `report.json` and `report.md` (every answer's text,
  for criterion 4) and exits non-zero on a failed or inconclusive criterion. It spends OpenRouter credit, so it is
  never part of `npm test`; the `coach-eval-runner` agent (`.claude/agents/`) runs it and drafts the #54 comment.
- **App side** (`apps/mobile/src/core`): `RemoteCoach` (synchronous transport); `coachGenerationClient` and
  `coachGenerationCoordinator` (mailbox transport). The coordinator starts with the runtime, not with the Coach
  screen: it persists a send before submitting it, replays the same send until the server answers, polls every
  2 s for a minute and then less often, writes the answer into its chat and only then acknowledges it. The transport is chosen from
  `GET /api/tutor` before the first request.

## Weekly summary

Rules: `docs/specs/pro.md` 2.3. The facts come from one function, `weeklyFacts` (`packages/tutor/src/weekly.ts`), run on
the device for the slides and on the server for the model.

- **Database** (0024): `weekly_summaries` (one row per person and week: status generating | ready | failed | empty,
  attempts, `facts`, `reading`, `call` with model, tokens and cost). `claim_weekly_summary(retry)` picks the week, checks
  the flag and the plan, counts the try before the model runs and returns a claim; `finish_weekly_summary(claim, summary)`
  closes it once. `empty` gives the try back. A claim older than 90 s reads as a failed try. The claim column is not readable by
  the person, who otherwise could give back a try the server is spending.
- **Server**: `POST /api/summary` (`api/summary.js` ← `apps/api/src/vercel-summary.ts`, 60 s; also in `dev-server.ts`)
  → `handleSummaryRequest` (`weeklySummary.ts`). Everything runs with the person's token: no service key. Body
  `{ retry, workouts }`, where `workouts` is how many the device has in the week; fewer in the cloud answers 409 and gives
  the try back. 200 with `status` ready | failed | empty, 202 generating, 401, 403 `plan_required`, 429, 502, 503.
- **Model** (`weeklyReading.ts`): its own prompt (`WEEKLY_PROMPT_VERSION`) and schema (`{ focus, text }`) through the same
  gateways, privacy policy and error taxonomy as the coach (`WeeklyGateway`). `weekReadingIssues` refuses digits,
  prescriptions, Markdown and a third sentence; one repair, then `invalid_output`.
- **App**: `src/core/weeklySummary.ts` (`useWeek`: facts, sync, request, polling every 3 s while another opening writes;
  `useNewWeek`: the Home card), `src/screens/WeeklySummary.tsx` (route `/week`), `src/ui/stories.tsx` (the slides).
- Tests: `supabase/test/weekly-summary.test.ts`, `packages/tutor/test/weeklySummary.test.ts`,
  `apps/mobile/test/weekly-summary.test.tsx`.

## Billing (Ascend Pro)

Rules live in `docs/specs/pro.md`; decisions D105–D123. Nothing about billing is a sync document: these tables are
not in `CLOUD_TABLES` and reach the device only through `my_entitlement()`.

**Database** (`0015_billing.sql`, `0016_routine_limit.sql`, `0017_coach_by_plan.sql`,
`0020_billing_checkout.sql`, `0021_billing_reconcile.sql`,
`0022_billing_lifecycle.sql`, `0023_billing_app.sql`; `my_entitlement()` was last redefined in 0024):
- `plans` (code, limits jsonb, features jsonb, prices jsonb; no policies). `free`: routines 5, no coach. `pro`:
  routines unlimited (null), `daily_coach` 10, `rolling_30d_coach` 150, `weekly_summary_retries` 1,
  `annual_bonus_coach` 100; prices 1990 / 13990 cents (0025).
- `billing_customers`, `billing_events` (unique provider + event id): server only, no policies.
- `subscriptions` (status pending | trialing | active | past_due | canceled | expired | refunded; interval; founder;
  period end; cancel at period end): each person may read their own rows; no client writes.
  `kind` is `recurring` (monthly) or `one_time` (annual, D134); access that does not renew ends at `current_period_end`
  whatever the status says. `synced_at` is when the state was read from the gateway.
- `entitlement_grants` (reason owner | tester | comp | support | trial | org; expiry; revocation; one `trial` per
  person by a partial unique index): read own rows only. The owner's grant is seeded by 0015.
- `coach_bonus_credits` (granted, used, expiry): read own rows only.
- `effective_entitlement(uid)` (internal): the best access-giving subscription (trialing, active, canceled until the
  period ends, past_due for `plans.past_due_days` after `past_due_since`), else a valid grant, else Free. The plan is derived, never stored (D107).
- `my_entitlement()` (signed in): plan, status, source, period end, interval, founder, `trial_used`, features,
  limits, usage (coach left today / in 30 days / bonus, routines kept), `pro_available`, `trial` (end, questions asked, summaries written) and
  `billing` (0023: `offers` in cents per interval, `founder_until`, `refundable_until`, `renews`, `overdue`, `pending`).
- `start_trial()` (signed in): a 7-day `trial` grant, once per account; refuses `already_pro`, `trial_used` and
  `pro_unavailable`.
- `begin_checkout(interval)` (signed in): whether the person may buy, and the price from `plans.prices`; refuses
  `pro_unavailable`, `already_subscribed`, `invalid_interval`. The rule is the internal `billing_offer(user, interval)`
  (0023), which `my_entitlement()` also uses.
- `billing_customer`, `billing_link_customer`, `apply_billing_event`: executable only by the role `billing_server`,
  which has no table privileges. `apply_billing_event` records the event once, locks per person, ignores a state read
  before the stored one and decides the period of a one-time purchase. `billing_events.payload` keeps the normalized
  state without the customer id, never the gateway's payload: it outlives a deleted account.
- `billing_due`, `reconcile_subscription` (0021, `billing_server` only): the daily job's work list and its write. Both
  writers go through the internal `billing_store_state`.
- `begin_cancel(refund)` (signed in): the subscription the person may cancel or have refunded (`paid_at` in the last 7
  days); refuses `nothing_to_cancel`, `not_refundable`. `billing_store_state` (0022) also sets `paid_at`, `founder`
  (from `plans.founder_until`, or a founder year still running) and `past_due_since`, and grants or removes the annual
  bonus.
- `app_flags` + internal `flag_on(key, user)` (0016, D120): the `pro` flag. Off for everyone but the seeded owner
  until launch: `update public.app_flags set enabled = true where key = 'pro'` turns it on without a deploy. While it
  is off for a person there is no routine limit, no trial, no coach, and `pro_available` is false.
- **Routine limit** (D108): a `before insert or update` trigger on `routines`, only when a row becomes active (insert
  or restore), only for the caller's own rows, only with `pro` on: per-user advisory lock, count of non-deleted
  routines (archived ones count), refusal with SQLSTATE 23514 `routine limit exceeded (n of m)`. Edits, archiving and
  deleting always pass. A trigger on `routine_versions` refuses a version whose routine is not on the server.
- **Coach by plan** (0017, D123): `coach_reserve(user, p_limit)` (service role only) is the single decision point for
  a question, called by `consume_coach_quota` (synchronous path) and `coach_gen_accept` / `coach_gen_retry` (mailbox):
  `flag_on('pro')` and `features.coach`, else `plan_required` before anything is counted; `daily_coach` (Sao Paulo
  day) and `rolling_30d_coach` from `plans.limits` under a per-user lock; then one unit of the soonest-expiring bonus
  credit (`coach_tickets.bonus_credit_id`, no foreign key). A bonus question is not added to `coach_usage`.
  `p_limit` / `COACH_DAILY_LIMIT` can only lower the daily limit. Failures are refunded to the bonus or to the day.
  The mailbox tables' SELECT policies are `user_id = auth.uid()`.
- Tests: `supabase/test/billing.test.ts`, `billing-checkout.test.ts`, `billing-lifecycle.test.ts`, `billing-app.test.ts`, `routine-limit.test.ts`, `coach-plan.test.ts` (PGlite).

**Server** (`apps/api/src/billing`):
- `provider.ts`: `PaymentProvider` (D110), the only thing that knows a gateway: `ensureCustomer`, `createCheckout`,
  `cancelAtPeriodEnd`, `refund`, `getSubscription`, `changedSince`, `verifyWebhook`, `normalizeEvent`. A purchase is `recurring` or `one_time`.
- `mockProvider.ts`: in-memory gateway. `config.ts` refuses it whenever `VERCEL_ENV` is set, previews included, because
  previews use the production database. There is no real gateway yet, so deployed servers answer 503 `not_configured`.
- `store.ts`: the functions above over PostgREST; `begin_checkout` runs with the person's token, the others with
  `BILLING_DB_TOKEN` (a JWT with role `billing_server`), never with the service-role key.
- `POST /api/billing/checkout` (`api/billing/checkout.js` ← `vercel-billing-checkout.ts`): `{ interval }` → `{ url }`.
  401 `unauthorized`, 403 `pro_unavailable`, 409 `already_subscribed`, 429, 502 `checkout_failed`. Return addresses come
  from `APP_URL`, never from the request.
- `POST /api/billing/cancel` (`api/billing/cancel.js`): `{ refund }`. Acts at the gateway, then stores the state read
  back; if only the storing fails it still answers 200, and the webhook or the daily job finishes it. 409
  `nothing_to_cancel` / `not_refundable`, 502 `cancel_failed`.
- `POST /api/billing/webhook/<provider>` (`api/billing/webhook.js`, reached through a `vercel.json` rewrite): verifies
  the raw request (401, nothing written), then stores the state read from the gateway, not the notification's. 500 asks
  the gateway to retry; an event recorded as `failed` answers 200 and is left to the daily job.
- `GET /api/billing/reconcile` (`api/billing/reconcile.js`): Vercel Cron, daily at 08:00 UTC, bearer `CRON_SECRET`. Stops
  after 45 s; the longest unread come first the next day.
- Tests: `apps/api/test/billing-checkout.test.ts`, `billing-webhook.test.ts`, `billing-cancel.test.ts`.

**App** (`apps/mobile/src/core`, `src/screens`):
- `entitlement.ts`: `parseEntitlement` reads `my_entitlement()` defensively (anything unexpected reads as Free);
  per-account cache in the cloud kv store, parsed again on load.
- `EntitlementProvider` (inside `CloudProvider`): reads on sign-in, on return to the foreground and after each sync;
  `useEntitlement()`. Display only: it never unlocks anything.
- `useRoutineLimit().ensureRoom(n)`: the UX check before creating, duplicating or importing routines (Train,
  RoutineDetail, WorkoutDetail, ImportPlan, Settings CSV import); a no-op while `pro_available` is false or the plan
  has no limit; offers the Pro page.
- Train marks routines the last sync refused for the plan limit ("Not synced: Free plan limit").
- `billing.ts` (HTTP client, error texts, the checkout this device opened, kept in the key-value store for a day) and
  `useBilling.ts` (trial, checkout, cancel). On the web the gateway's page replaces the app (`location.assign`, with no
  navigation before it: an async history change would undo it); on the phone it opens in the browser.
- `/plan` (`Plan.tsx`): plan, status, usage, cancel and refund; while a payment is open it rereads the plan every 5 s for
  5 min. Reached from Settings and Profile only when `pro_available`.
- `/pro` (`Pro.tsx`): trial, pricing card, Free × Pro; goes to Home while Pro does not exist for the person.
- `WorkoutSummary.tsx` (end of a workout, `pro.md` 2.4): `compareWithPrevious` (`packages/domain`) for everyone; with
  `features.fullPostWorkoutSummary` in the cached plan, also `routineEvolution` (`packages/domain`) and `nextWorkout`
  (`src/lib`: `session.preview` for the targets, the engine rows of `buildTrainingContext` for the load changes).
  The praise is `src/lib/praise.ts` (pure) and the movement `src/ui/celebrate.tsx` (React Native `Animated`, no native
  module, off with reduced motion); `useReveal`/`Reveal` there bring the blocks in on scroll.
- Plate pile and shared image (`pro.md` 2.4, 2.5): `src/lib/pile.ts` (pure: exercises → plates), `src/lib/shareCards.ts` (pure: what each shared picture says),
  `src/ui/pileShapes.ts` (pure: the drawing as a list of paths and texts), drawn by `src/ui/PlatePile.tsx` with
  `react-native-svg` on screen and by `src/core/shareImage.ts` on a canvas for the web file, because an SVG turned into an
  image cannot use the page's fonts (`shareImage.native.ts` reads the SVG on screen instead). The pictures are drawn in `src/ui/shareShapes.ts`, the body and
  the objects in `src/ui/shareObjects.ts`. `ShareWorkout.tsx` makes
  the file before the tap: Safari only opens the share sheet right from one.
- Shared workout link (`pro.md` 2.6, D139): `src/core/sharedWorkout.ts` (publish, fetch, validate, and the link kept while
  someone creates an account; `AccountGate` brings them back), `/t/[token]` (`SharedWorkout.tsx`, outside the gate).
  Database: `shared_workouts`, `share_workout()` and `shared_workout()`, a read open to `anon` (0026). The landing
  redirects `ascendlift.app/t/*` to the app (`apps/landing/vercel.json`).
- Picture of that link (`pro.md` 2.6, D140): `src/core/linkPicture.ts` lays the chosen picture out at 1200×630 and
  `share_workout()` stores the JPEG in the link's row (0027). Services that build previews run no JavaScript, so
  `vercel.json` sends them, by user agent, from `/t/<token>` to `api/share.js` (`apps/api/src/sharePage.ts`), which
  answers the Open Graph tags and the picture from `shared_workout_preview()` with the anon key. People get the app.
- `proNotice.ts`: which end-of-trial or end-of-year notice is due; the card is in `Home.tsx`, the automatic opening in the
  tabs layout (`TrialPrompt`).
- Tests: `apps/mobile/test/pro.test.tsx`, `plan.test.tsx`, `coach-gate.test.tsx`.
- `/coach` shows the Coach when `pro_available` and `features.coach`, otherwise `CoachSoon` (with the trial and the link to `/pro` when `pro_available`).

**Not built yet:** a real gateway behind `PaymentProvider` (D110).

## Mobile app (`apps/mobile`)

- Expo SDK 57, React Native 0.86, React 19.2.3 (one copy, root `overrides`, D14), expo-router. One code base for
  Android (APK), iOS and the web (PWA, `web.output: "single"`, service worker; D23, D39, D79). Installed on the iOS
  home screen (`navigator.standalone`), `public/index.html` sizes the page to the screen: iOS 26 reports a viewport
  shorter by the status bar, which left an empty strip under the tab bar.
- **Routes** (`app/`) only re-export screens from `src/screens/`. Tabs (`app/(tabs)/`, headless `expo-router/ui`):
  Home, Workout, Diet, with the in-progress bar and the coach button (`CoachFab`). Stacked: `workout` (full-screen
  modal, singular), `coach`, `login`, `your-name`, `install-app` (modals), `profile`, `settings`, `plan`,
  `statistics`, `exercises`, `exercise/[id]`, `history/[id]`, `routine/[id]`, `routine-detail/[id]`, `import-plan`, `starter-plans`,
  `import-diet`, `feedback`, `credits`. From 900 px wide on the web, a side navigation replaces the tabs (D77).
  Screens leave through `useGoBack` (`src/core/useGoBack.ts`), never a bare `router.back()`: after a web reload there
  is no screen behind and it would do nothing (`tracker.md` N1).
- **Providers** (`app/_layout.tsx`, outer to inner): `AppProvider` (runtime from `runtime.ts`, profile, theme,
  toast, exercise catalog in memory; remounts on language or theme change) → `CloudProvider` (Supabase session, device
  binding, background sync) → `EntitlementProvider` → `SessionProvider` (active workout, draft persistence, rest
  timer, notifications) → `PickerProvider` (exercise picker).
- **Runtime** (`src/core/runtime.ts`): storage (SQLite on the phone, IndexedDB on the web), `@ascend/app` services,
  `CoachService`, `RemoteCoach`, coach chats and the generation coordinator. Tests inject `runtimeFactory`.
- **Platform files:** native-only code lives in `.native.ts(x)` files (`WorkoutNotification`, `restBeep`,
  `sqliteDriver`, `kvStore`, `installLocalStorage`, `exerciseMediaStore`), web-only in `.web.tsx` (`WebAnalytics`, D69).
- **Other modules:** `src/i18n` (gettext-style `t`, pt dictionary checked by a test), `src/ui` (theme D75, kit,
  charts), `src/illustrations` (exercise figures drawn from code, D24, and RepDB images, below), `telemetry.ts`
  (anonymous usage and errors, D68), `feedback.ts` (D70), `crashReport.tsx` (D58).
- **Exercise images** (D128): `src/illustrations/repdbIds.ts` maps built-in slugs to RepDB ids; the WebP pose files
  (`<id>-start.webp`, `<id>-peak.webp`) sit in `public/exercise-media/`, so the web export serves them from our
  origin (`vercel.json` keeps that path out of the SPA rewrite, so a missing file is a 404, not `index.html`).
  `exerciseMedia.ts` resolves an exercise to its files and loads them through an `ExerciseMediaStore`: on the web the
  URL itself (the service worker caches `/exercise-media/` cache-first); on the phone `exerciseMediaStore.native.ts`
  downloads from `ASCEND_PUBLIC_BASE_URL` into `Paths.document/exercise-media` (through a `.part` file, renamed on
  success). `ExercisePhoto.tsx` renders the thumbnail still and the crossfade loop, falling back to the drawn figure.
  The tabs' `Prefetch` downloads both poses of the exercises in active routines. Tests replace the store
  (`setExerciseMediaStore`; `test/setup.ts` defaults to an empty, offline one).

## Delivery

- **Vercel** (Git integration): every push to `main` builds the coach bundles and the PWA (`vercel.json`:
  `bundle:vercel-tutor` + `build:web`) and publishes them to production; PRs get preview deployments. No manual web
  deploy.
- **CI** (`.github/workflows/ci.yml`, D41): `npm run lint` (ESLint, `eslint.config.js`, no warnings allowed), `npm test`,
  `npm run typecheck` and `npm run smoke:api` on every PR and manual run, not again on the push to `main` (the branch
  rules below already made the merged code the tested code). `smoke:api` (`scripts/smoke-vercel-bundle.mjs`)
  imports the committed `api/*.js` bundles in plain Node with the coach and Supabase settings removed and makes requests
  that reach neither a model nor the network, so a bundle that fails to load (`ERR_REQUIRE_ESM`, a broken import) fails
  CI before Vercel deploys it. On a push to `main`, `.github/scripts/release-check.mjs` decides whether the change is JS-only and publishes an EAS Update to
  the `production` channel, which installed APKs download at launch (D38); a native change is reported as needing a
  new APK (EAS Build, D37).
- **Branch rules** (repository ruleset `main`, on the default branch, no bypass, admins included): the CI `test`
  check must pass on a commit that is up to date with `main` before it lands, so every change goes through a PR;
  force pushes and deleting `main` are blocked. No review is required: the owner merges.
- **Database:** the `migrate` job applies pending migrations (secret `SUPABASE_DB_URL`, optional `SUPABASE_DB_CA`,
  GitHub environment `production`) and the EAS Update job waits for it (see "Cloud schema").
- **PR guards** (`.github/scripts/pr-guards.mjs`, in the `test` job): migrations on `main` are immutable, and a PR
  that changes behaviour code (`src/` of packages and apps, migrations) updates `docs/specs/` or carries the commit
  trailer `Spec-Change: none (<reason>)`.

- **Videos:** `apps/videos` draws the Instagram reels in code (each frame an SVG rendered by `@resvg/resvg-js`, sound
  synthesized, joined by a local `ffmpeg`), with the colours of `packages/brand`. Run by hand
  (`npm run render --workspace apps/videos -- <reel>`); nothing in it is deployed and the MP4s are not committed.
- **Landing (D131):** `apps/landing`, a static Astro site (no client JS except Vercel's Web Analytics script, page views only, added to Vercel builds) in the npm workspaces, built by the second
  Vercel project `ascend-landing` (root directory `apps/landing`, Astro preset; the root `vercel.json` is the app's
  and does not apply). It answers at `ascendlift.app` (`www` redirects with a 308; DNS at Hostinger: `A` on the root and `CNAME` on
  `www`, both to Vercel) and is open to search engines only there: every other host gets an `X-Robots-Tag: noindex` header
  (`missing` host rule in `apps/landing/vercel.json`). The colours, spacing and the mark come from `packages/brand` (`@ascend/brand`, plain data with no
  React Native), which the app's `theme.ts` also re-exports, so the site cannot drift from the app (the app's own
  folder is not imported: Vercel installs only the landing's dependencies, without Expo); Manrope comes from
  `@fontsource/manrope` (self-hosted, only the weights in use and only the Latin subset). The CSS is inlined in each
  page (`inlineStylesheets: "always"`), so nothing blocks the first paint. `vercel.json` turns on `cleanUrls`: the
  build names pages by file (`termos.html`) and the links, canonical URLs and sitemap use `/termos`.
  `src/lib/seo.ts` builds the canonical URL, `robots.txt`, `sitemap.xml` and the home page's structured data from `SITE_ORIGIN`. The account buttons open `APP_ORIGIN`
  (`src/lib/links.ts`, the PWA's `*.vercel.app` host). `/privacidade`, `/termos` and `/suporte` are data in
  `src/content/legal.ts` rendered by one component (`LegalPage.astro`). Lint, `astro check` (typecheck) and vitest run
  with the root scripts. The PWA has no address on the domain (D137): `*.vercel.app` keeps serving it, without a
  redirect (installed apps and IndexedDB are per origin). Rules in `docs/specs/landing.md`.

## Security properties and where they are tested

| Property | Tests |
|---|---|
| The coach never writes history | `packages/tutor/test/coach.test.ts` (history writes throw during a full coach session), `boundary.test.ts` |
| History changes only through user revisions, with an audit trail | `packages/domain/test/finish-history.test.ts`, storage contract suite |
| Coach output cannot express routine edits other than one swap | `packages/tutor/test/contractA.test.ts` |
| The coach never states a load other than the engine's | `contractA.test.ts`, `engineCoverage.test.ts` |
| Stale or foreign proposals cannot be applied | `packages/domain/test/coaching.test.ts`, `swap.test.ts`, `coach.test.ts` |
| Prompt injection in user text is data only | `coach.test.ts`, `sessionMatrix.test.ts` |
| The prompt and SDKs never reach the app bundle | `boundary.test.ts`, `scripts/check-web-bundle.mjs` |
| Logs carry no secrets, personal data or upstream text | `packages/tutor/test/entry.test.ts`, `observability.test.ts` |
| Imports cannot overwrite existing workouts | `packages/storage/test/adapters.test.ts` |
| Each account sees only its own rows; history cannot be deleted by clients | `supabase/test/rls.test.ts` |
| The plan and the price cannot be set by the app; limits hold under concurrency | `supabase/test/billing.test.ts`, `billing-checkout.test.ts`, `routine-limit.test.ts`, `coach-plan.test.ts` |
| Mailbox: one model run per send, fenced late writes, own rows only | `supabase/test/coach-generations.test.ts`, `coach-generation-stack.test.ts`, `packages/tutor/test/generationApi.test.ts` |
| Deleting an account leaves no row with its id and touches no one else | `supabase/test/delete-account.test.ts`, `apps/mobile/test/delete-account.test.tsx` |
| One bad document cannot stop the sync; plan refusals are retried | `packages/storage/test/sync.test.ts`, `supabase/test/sync-fallback.test.ts` |
