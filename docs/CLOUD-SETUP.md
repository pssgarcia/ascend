# Cloud accounts and sync (Supabase)

The app works fully offline. Signing in adds a copy of the user's data in Supabase so it comes back after a
reinstall or on another phone (Android APK, iPhone web app, browser).

## One-time setup (project owner)

1. Create a free project at https://supabase.com (region: South America / São Paulo).
2. **SQL Editor** → paste and run, in order, `supabase/migrations/0001_documents.sql`,
   `0002_protect_history.sql`, `0004_entity_tables.sql`, `0005_profiles_email.sql` and `0006_coach_quota.sql` (0003 is the optional e-mail in step 7).
   0006 is the AI coach's daily quota (D61): the coach server calls it with the user's token on every question.
   0007 is the coach's usage metrics (D64, D66): question tickets (`consume_coach_quota` returns a ticket; `finish_coach_call`
   records the question and gives it back when the answer failed), `coach_calls` and the views `coach_daily_stats`, `coach_guardrail_issues`,
   `coach_suggestion_outcomes`, `coach_dismiss_notes`. Fill `coach_model_prices` (USD per million tokens) to see cost.
   0008 records prompt-cache writes per question (D67) and adds `coach_model_prices.cache_write_usd_per_mtok`
   (leave it empty when the provider does not charge extra for writes); run it before deploying the coach server.
   0009 is the anonymous usage and error reports (D68): `app_ping` / `app_report_error` (callable without an account)
   and the views `app_usage_summary`, `app_usage_daily`, `app_installs`, `app_error_groups`. Run it before the app
   version that sends reports reaches users.
   0010 is in-app feedback (D70): `app_submit_feedback` (callable without an account), the view `app_feedback_recent`
   (mark `handled` in `app_feedback` once answered) and an e-mail per message with the Vault secrets of step 7.
   Run it before the app version with the feedback form reaches users.
   The data lives in one table per entity (D53): `profiles`, `custom_exercises`, `routine_folders`, `routines`,
   `routine_versions`, `programs`, `workouts`, `workout_revisions`, `recommendations`, `diet_protocols`,
   `diet_days`. Each has Row Level Security (each user reads/writes only their own rows); completed workouts and
   their revisions cannot be deleted or tombstoned by clients (only CSV-imported ones, for "undo import").
   `documents` was the old single table: 0004 copies it into the new tables and forwarded writes from app versions
   that still used it; 0012 drops it (D81). A new project still runs 0001 and 0002 first, since 0004 reads from it.
   0013 is the storage quota (D88): at most 20 000 documents and 50 MB per account (a write past it fails with
   SQLSTATE 23514), counted in `user_storage` (owner only), and a size cap per table instead of one 256 KB cap for all.
   Run it before the push to `main`; it counts what is already stored. Safe to run again.

   **Existing project:** run `0004_entity_tables.sql` once **before** publishing the app version that uses the new
   tables (a push to `main`), or every sync from that version fails. It is safe to run again.
3. **Authentication → Sign In / Providers → Email**: keep Email enabled, set **Minimum password length** to 8 (the app
   asks new accounts for 8+, D71) and turn on **Confirm email** once step 4 is done. Without confirmation anyone can
   create accounts with any address, and each account gets its own coach quota.
4. **Authentication → Emails → SMTP**: set up a custom sender first (the built-in one only delivers to the project's
   team and a few messages an hour). With Resend: host `smtp.resend.com`, port 465, user `resend`, password = a Resend
   API key, sender on a domain verified in Resend. Then turn on Confirm email; the app already shows "open the link we
   sent you". Set **URL Configuration → Site URL** to the PWA address so the link opens somewhere useful.
4b. **Authentication → Attack Protection**: turn on bot protection (Turnstile or hCaptcha) for sign-ups once the app
   sends the captcha token (not yet), and keep the default rate limits.
4c. **Project Settings → Billing / Usage** (or Observability): set an alert on database size, so a fast-growing project
   is noticed before it reaches the plan limit. The per-account quota (0013) bounds one account; it does not replace
   the alert. `select user_id, row_count, bytes from public.user_storage order by bytes desc limit 10` shows the
   largest accounts.
4d. **Query limits (manual, not part of migration 0013)**: two more hardening settings from the audit are configured
   by hand in the Supabase dashboard / server side: a Postgres `statement_timeout` for the API roles (for example
   `alter role authenticated set statement_timeout = '15s'`, or Database → Settings) and a PostgREST `db-max-rows`
   default (Project Settings → API → Max rows). They cap runaway queries and oversized responses.
5. **Project Settings → API**: copy the Project URL and the `anon` / publishable key into
   `apps/mobile/.env` (see `.env.example`):

   ```
   EXPO_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=...
   ```

   The anon key is meant to ship in clients; RLS is what protects the data. Never put the `service_role`
   key in the app.
6. Restart Metro (`npx expo start -c`). The app opens a sign-in screen on first launch ("Agora não" skips it); it is also under Settings → Conta and in a banner on Início.

7. Optional: an e-mail to the owner for every new account (D40).
   - Create a free account at https://resend.com with the e-mail that should receive the notices, and an
     API key (Sending access). Without a verified domain Resend sends only from `onboarding@resend.dev` and
     only to the address that owns the Resend account, which is all this needs.
   - **SQL Editor**, once (fill in the values here, never commit them):

     ```sql
     select vault.create_secret('re_...', 'resend_api_key');
     select vault.create_secret('you@example.com', 'new_account_notify_to');
     ```

   - Then run `supabase/migrations/0003_notify_new_account.sql`. Test by creating an account in the app.
     Delivery is logged in `net._http_response` (status 200 = sent) and in the Resend dashboard.
   - To change a value later: `select vault.update_secret((select id from vault.secrets where name = 'resend_api_key'), 're_new...');`
     To stop the notices: `drop trigger on_auth_user_created_notify on auth.users;`

Free-tier notes: the default e-mail sender is rate-limited (a few e-mails per hour) and meant for testing;
configure a custom SMTP sender before inviting many people. Inactive free projects are paused after a week
without traffic (data is kept; resume from the dashboard).

## How sync works

`packages/storage/src/sync.ts` (tested in `packages/storage/test/sync.test.ts`):

- Every document (profile, custom exercise, folder, routine, routine version, program, completed workout,
  workout revision, coach recommendation) is one row keyed `kind:id`.
- Each device remembers the hash of every document at its last sync (per user). A sync pulls all rows,
  applies remote changes the device did not also change, then pushes what differs.
- Both sides changed the same document → this device wins, except completed workouts: they are append-only;
  edits travel as revisions and are replayed only if they start from the local copy. A clash is counted
  (`historyConflicts`) and both revisions stay in the cloud, so history is never silently rewritten.
- Triggers: sign-in, app start, return to foreground, and 4 s after any local change. "Sincronizar agora" in
  Settings forces one.
- Not synced: the in-progress workout draft and device settings (theme, coach server).

## Moving from Expo Go to the installed app

Data in Expo Go lives inside Expo Go. Before switching, either sign in inside Expo Go and let it sync, or
use Settings → Exportar backup and import the file in the new app.
