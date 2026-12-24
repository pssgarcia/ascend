# Cloud setup (Supabase) — runbook

How the project owner sets up and maintains the Supabase project. What sync does is in `docs/specs/sync.md`; how it is
built is in `docs/ARCHITECTURE.md` ("Storage and sync", "Cloud schema", "Billing").

The app works fully offline. Signing in adds a copy of the user's data in Supabase so it comes back after a
reinstall or on another phone (Android APK, iPhone web app, browser).

## One-time setup (project owner)

1. Create a free project at https://supabase.com (region: South America / São Paulo).
2. **SQL Editor** → run the files in `supabase/migrations/` **in order** up to **0018** (0001, 0002, …). Each one is
   safe to run again. 0018 creates the migration history (`private.schema_migrations`) and records 0001–0018 as
   applied; from then on CI applies every new migration on the push to `main` (step 2a). Applied migrations are never
   edited. Notes per migration:
   - **0001, 0002**: the old single `documents` table and the history protection. A new project still runs them,
     since 0004 reads from `documents`.
   - **0003**: optional e-mail to the owner for every new account (step 7). Needs the Vault secrets first.
   - **0004**: one table per entity (D53): `profiles`, `custom_exercises`, `routine_folders`, `routines`,
     `routine_versions`, `programs`, `workouts`, `workout_revisions`, `recommendations`, `diet_protocols`,
     `diet_days`. Each has Row Level Security (each user reads and writes only their own rows); completed workouts and
     their revisions cannot be deleted or tombstoned by clients (only CSV-imported ones, for "undo import").
   - **0005**: `profiles.email`, to tell accounts apart in the table editor (D60).
   - **0006**: the coach's daily quota (D61): the coach server calls `consume_coach_quota` with the user's token.
   - **0007**: coach usage metrics (D64, D66): question tickets (`finish_coach_call` gives a failed question back),
     `coach_calls` and the views `coach_daily_stats`, `coach_guardrail_issues`, `coach_suggestion_outcomes`,
     `coach_dismiss_notes`. Fill `coach_model_prices` (USD per million tokens) to see cost.
   - **0008**: prompt-cache writes per question (D67) and `coach_model_prices.cache_write_usd_per_mtok` (leave it
     empty when the provider does not charge extra for writes).
   - **0009**: anonymous usage and error reports (D68): `app_ping` / `app_report_error` and the views
     `app_usage_summary`, `app_usage_daily`, `app_installs`, `app_error_groups`.
   - **0010**: in-app feedback (D70): `app_submit_feedback`, the view `app_feedback_recent` (mark `handled` in
     `app_feedback` once answered) and an e-mail per message with the Vault secrets of step 7.
   - **0011**: names on profiles and ceilings for the functions callable without an account, the coach quota clamp,
     the new-account e-mail burst cap and a 256 KB cap per synced document (D71).
   - **0012**: drops the old `documents` table (D81).
   - **0013**: storage quota (D88): at most 20 000 documents and 50 MB per account (a write past it fails with
     SQLSTATE 23514), counted in `user_storage` (owner only), with a size cap per table.
   - **0014**: the coach mailbox (D121): `coach_generation_requests`, `coach_generations` and the service-role-only
     `coach_gen_*` functions. The Vercel project then needs `SUPABASE_SERVICE_ROLE_KEY`, read **only** by
     `api/tutor-generations.js`, and `COACH_GENERATIONS=1` to switch the mailbox on (`GET /api/tutor` reports it).
     Housekeeping: schedule `select public.coach_gen_purge(200);` hourly (pg_cron or any scheduler running as the
     database owner).
   - **0015**: billing (D107): `plans`, `billing_customers`, `subscriptions`, `entitlement_grants`,
     `coach_bonus_credits`, `billing_events`, `effective_entitlement`, `my_entitlement`, `start_trial`. It seeds the
     Free and Pro plans and the owner's `owner` grant (Pro without a subscription). More grants (testers, courtesy) are
     inserted by hand in `entitlement_grants`, with a reason and a note.
   - **0016**: the `pro` flag (`app_flags`, D120) and the Free routine limit trigger (D108). The flag is seeded off for
     everyone and on for the owner. **Launch command** (turns Pro on for everyone, no deploy):
     `update public.app_flags set enabled = true where key = 'pro';`. To let one more person in before launch, add
     their user id to `app_flags.user_ids`.
   - **0017**: the coach by plan (D123): `coach_reserve` decides every coach question from the flag, the plan and the
     bonus; the mailbox tables become readable by their own users. Run it before deploying a coach server that relies
     on it.
   - **0020**: checkout (D110, D134): `subscriptions.kind`, `begin_checkout`, `apply_billing_event` and the role
     `billing_server`. Nothing to set up until the real gateway (#64). Then the Vercel project needs `BILLING_PROVIDER`,
     `APP_URL` and `BILLING_DB_TOKEN`: a JWT signed with the project's JWT key whose `role` claim is `billing_server`.
     It is a secret (server only), though it can only run the billing functions.
   - **0021**: daily billing reconciliation. With the real gateway, also set `CRON_SECRET` (a long random value; Vercel
     Cron sends it) and register the webhook address `/api/billing/webhook/<provider>` at the gateway.
   - **0022**: life of a subscription (D135). At launch, set the published end of the founder period:
     `update public.plans set founder_until = '<date>' where code = 'pro';` (null: nobody becomes a founder).
   - **0023**: what the plan screens read (offers, refund window, trial use). Nothing to set up.
   - **0024**: weekly summary (D136). Nothing to set up: `/api/summary` uses the coach's settings (`TUTOR_*`,
     `SUPABASE_URL`, `SUPABASE_ANON_KEY`).
   - **0026**: link of a shared workout (D139). Nothing to set up.
   - **0027**: picture of that link (D140). Nothing to set up: `/api/share` uses `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
2a. **Migrations from CI (#122, D126).** GitHub → Settings → Environments → `production` → secrets:
   - `SUPABASE_DB_URL`: Supabase → Connect → **Session pooler** connection string (GitHub runners have no IPv6, so
     not the direct connection), user `postgres.<project-ref>`, with the database password.
   - `SUPABASE_DB_CA` (recommended): Supabase → Project Settings → Database → SSL Configuration → Download certificate; paste its
     PEM text. Without it the connection is encrypted but the server certificate is not verified.
   The `migrate` job then runs on every push to `main` and the EAS Update waits for it. To see what ran:
   `select * from private.schema_migrations order by version;`. If a migration fails, its transaction is rolled
   back, the job goes red and nothing after it runs: fix it in a new PR (the failed file was never recorded, so it
   can still be edited).
3. **Authentication → Sign In / Providers → Email**: keep Email enabled, set **Minimum password length** to 8 (the app
   asks new accounts for 8+, D71) and turn on **Confirm email** once step 4 is done. Without confirmation anyone can
   create accounts with any address.
4. **Authentication → Emails → SMTP**: set up a custom sender first (the built-in one only delivers to the project's
   team and a few messages an hour). With Resend: host `smtp.resend.com`, port 465, user `resend`, password = a Resend
   API key, sender on a domain verified in Resend. Then turn on Confirm email; the app already shows "open the link we
   sent you". Set **URL Configuration → Site URL** to the PWA address so the link opens somewhere useful.
   Under **URL Configuration → Redirect URLs**, add the password reset page (#126):
   `https://ascend-one-amber.vercel.app/reset-password`, `http://localhost:8081/reset-password` and, for previews,
   the previews' own pattern (`https://ascend-*-<vercel-team>.vercel.app/reset-password`; never a bare
   `*.vercel.app`, which would send recovery tokens to anyone's Vercel app). A link whose `redirectTo` is
   not listed falls back to the Site URL, where nothing reads it.
4a. **Auth e-mail templates** (#135): the six auth e-mails (confirm sign-up, reset password, magic link, change
   e-mail, invite, reauthentication) and their subjects live in `supabase/auth-emails/templates.ts`, in Portuguese
   and English chosen by the account's `user_metadata.language`. Do not edit them in the dashboard (the next push
   overwrites it): change `templates.ts` and push with a personal access token (Account → Access Tokens):
   `SUPABASE_ACCESS_TOKEN=sbp_... SUPABASE_PROJECT_REF=<ref> npx tsx supabase/auth-emails/cli.ts`. It sends only the
   fields that changed. `npx tsx supabase/auth-emails/cli.ts --preview <dir>` writes each e-mail as HTML to look at.
4e. **Continue with Google** (#128):
   1. Google Cloud Console (https://console.cloud.google.com) → new project "Ascend" → **APIs & Services → OAuth
      consent screen** (Google Auth Platform): app name "Ascend", support e-mail, audience **External**, scopes only
      `openid`, `email`, `profile` (no verification needed for these). While the status is **Testing** only the test
      users you list can sign in (up to 100); **Publish app** to open it to everyone.
   2. **Clients → Create client → Web application**. Authorized JavaScript origins: the PWA address
      (`https://ascend-one-amber.vercel.app`) and `http://localhost:8081`. Authorized redirect URI: the project's
      callback, `https://<ref>.supabase.co/auth/v1/callback` (Supabase shows it on the Google provider page), and
      `https://ascendlift.app/auth-callback`, which the production web app uses (#141). Copy the client ID and secret;
      the ID is also in `apps/mobile/src/lib/oauthLink.ts`.
   3. Supabase → **Authentication → Sign In / Providers → Google**: enable, paste the client ID and secret, save.
   4. **URL Configuration → Redirect URLs**: add where the app comes back: `https://ascend-one-amber.vercel.app/auth-callback`,
      `http://localhost:8081/auth-callback`, the previews' pattern (`https://ascend-*-<vercel-team>.vercel.app/auth-callback`),
      the installed app `ascend://auth-callback` and, for Expo Go, `exp://**`. A `redirectTo` not listed falls back
      to the Site URL and the app never receives the session.
   A Google sign-in with the address of an existing confirmed e-mail account enters that same account (Supabase links
   the identities automatically).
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
   key in the app; on the server it belongs only to the mailbox function (0014).
6. Restart Metro with `npm run start:clear` (required after changing `.env`). The app opens a sign-in screen on first
   launch ("Agora não" skips it); it is also under Settings → Conta and in a banner on Início.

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

## Checks

`supabase/checks/security.sql` and `supabase/checks/usage.sql` are read-only queries for the owner (RLS and grants,
usage and cost). Run them in the SQL Editor after a migration or when something looks wrong.

## Moving from Expo Go to the installed app

Data in Expo Go lives inside Expo Go. Before switching, either sign in inside Expo Go and let it sync, or
use Settings → Exportar backup and import the file in the new app.
