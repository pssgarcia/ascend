# Etapa 0 — Publish the existing AI API

**Status:** approved by Pedro on 2026-11-02. This file is the design. It does not change the app.

**Decision:** the implementation appends D93, drafted at the bottom of this spec, to `docs/DECISIONS.md`. This spec does not edit that file.

## Goal

Put the coach HTTP handler that already exists in `apps/api` on the same Vercel project as the PWA (`ascend`, public host `https://ascend-one-amber.vercel.app`), at `GET`/`POST /api/tutor`. Point the web app at that same origin when no coach URL is baked in, and point native builds at the production URL. Leave the coach UI off.

Etapa 0 is done when the acceptance checks below pass. Pedro merges the implementation pull request. The author of that pull request does not merge it and does not run the production deploy by hand. A push to `main` is what publishes the PWA (Vercel Git integration) and what the CI release check considers for an EAS Update (D41).

## What already exists

- Handler: `apps/api/api/tutor.ts`. `GET` returns `tutorStatus` (`{ configured: boolean }`). `POST` parses JSON, rate-limits (30/minute per caller, 120/minute per instance), and calls `handleTutorRequest` from `@ascend/tutor/server`. A missing `Authorization: Bearer` token returns 401 `{ error: "unauthorized", message: "Sign in to use the AI coach" }` only after the provider key and Supabase URL plus anon key are both present. Missing server settings return 503 `{ error: "not_configured" }` with message `The coach is not configured on this server (missing API key).` or `The coach is not configured on this server (missing Supabase settings).` before the token is considered. The call record uses `waitUntil` from `@vercel/functions` (D66).
- Local process: `apps/api/src/dev-server.ts` on `PORT` (default 8787). `npm run dev` starts it when `apps/api/.env.local` exists and sets `EXPO_PUBLIC_TUTOR_URL` to `http://<lan>:8787/api/tutor`.
- Web host: root `vercel.json` builds `@ascend/mobile` with `npm run build:web -w @ascend/mobile` into `apps/mobile/dist` and rewrites unknown paths to `/index.html`. The rewrite already leaves out `_expo/`, `_vercel/`, `assets/`, `icons/`, `sw.js`, `manifest.webmanifest`, and `favicon.ico` (D69). There is no `api/` directory at the repo root, so Vercel does not publish the handler. `docs/PROGRESS.md` still records `apps/api` as not deployed.
- Client default: `defaultCoachUrl()` in `apps/mobile/src/core/clientSettings.ts` returns `EXPO_PUBLIC_TUTOR_URL` when set, otherwise `http://localhost:8787/api/tutor`. Saved `aft.client-settings` overlay that default.
- Native public env: `apps/mobile/eas.json` `build.preview.env` and `build.production.env` carry the Supabase URL and anon key. They do not carry a coach URL. CI (`.github/workflows/ci.yml`) exports every key of `build.production.env` into the EAS Update. `.github/scripts/release-check.mjs` skips that update when `eas.json` changed.
- UI gate: `FEATURES.coach` is `false` in `apps/mobile/src/core/features.ts` (D33). The Coach route renders `CoachSoon`. Settings hides the server-address block.

## Approved shape

One Vercel project, one origin. The handler stays in the `@ascend/api` workspace. A root file exists so Vercel's file routing can see it. The web bundle calls a relative URL. Native bundles call the production absolute URL baked in at build time.

### 1. Root re-export

Create `api/tutor.ts` at the repository root:

```ts
// Vercel serves serverless functions from the repository-root api/ directory.
// The implementation stays in the @ascend/api workspace.
export { GET, POST } from "../apps/api/api/tutor";
```

Rules for that file:

- It re-exports the handlers and contains no other logic, env reading, CORS headers, or timeout.
- For each later file `apps/api/api/<name>.ts`, add `api/<name>.ts` the same way. Etapa 0 adds only `tutor`.
- `apps/api/tsconfig.json` `include` gains `../../api` next to the existing `src`, `api`, and `test` entries, so `npm run typecheck -w @ascend/api` compiles the re-export and fails if `GET` or `POST` is dropped.
- `maxDuration` lives only in `vercel.json` (next section), not as `export const maxDuration` in the function file.

`installCommand` stays `npm ci` at the repo root, so the workspace links `@ascend/tutor` and `@vercel/functions` resolve when Vercel bundles the root file. The handler keeps importing `@ascend/tutor/server`. No new dependency.

### 2. `vercel.json`

Add a functions entry and extend the SPA rewrite. Leave `installCommand`, `buildCommand`, `outputDirectory`, `cleanUrls`, and the existing headers as they are.

```json
"functions": {
  "api/tutor.ts": { "maxDuration": 60 }
}
```

`60` is the duration for this etapa. It is the highest value a Hobby project accepts, and a Pro project accepts it too. One coach turn (the model call plus the single retry already inside `runCoach`) has that long before the platform ends the invocation. The handler does not add a second timer.

A platform cutoff does not run `waitUntil`, so the quota ticket stays open. The existing SQL already drops a ticket older than one day (`consume_coach_quota` in migrations 0007 and 0011). Etapa 0 adds no refund path for that case. Raising the number later, up to whatever cap the Vercel plan then allows, is a one-line follow-up and is not part of this etapa.

Rewrite `source`, with `api/` added to the existing negative lookahead:

```text
/((?!api/|_expo/|_vercel/|assets/|icons/|sw\\.js|manifest\\.webmanifest|favicon\\.ico).*)
```

`/api/tutor` therefore stays out of the SPA rewrite, the same way `/_vercel/` already does. `/coach` and the other app routes still rewrite to `/index.html`. `cleanUrls` stays `false`, so the route is not rewritten to a trailing-slash or `.html` path.

The production function keeps the headers it has today. It does not send `Access-Control-Allow-Origin`. The web app is same-origin, and the native client is not a browser. The `access-control-allow-origin: *` header in `apps/api/src/dev-server.ts` stays local-only, because Expo web on another port needs it during development.

### 3. Web default URL

`defaultCoachUrl()` resolves in this order:

1. `process.env.EXPO_PUBLIC_TUTOR_URL` when the value is non-blank after trim. Return the trimmed string. This wins on every platform.
2. On web (`Platform.OS === "web"`), return the path `/api/tutor`. `fetch("/api/tutor")` is same-origin, so a production deploy, a Vercel preview, and a local static host each call their own host. Do not prefix `https://ascend-one-amber.vercel.app` in this branch.
3. Otherwise return `http://localhost:8787/api/tutor` (Android emulator note in the current comment stays).

Implement the three branches as a pure function so the test does not depend on Expo inlining `EXPO_PUBLIC_*` at transform time:

```ts
export function resolveCoachUrl(fromEnv: string | undefined, platform: string): string {
  const trimmed = fromEnv?.trim();
  if (trimmed) return trimmed;
  if (platform === "web") return "/api/tutor";
  return "http://localhost:8787/api/tutor";
}

export function defaultCoachUrl(): string {
  return resolveCoachUrl(process.env.EXPO_PUBLIC_TUTOR_URL, Platform.OS);
}
```

Remove the `void Platform` line in that file; `Platform.OS` is then a real use.

`createClientSettings` keeps overlaying saved `aft.client-settings`. Etapa 0 does not rewrite a stored `coachUrl`. The coach UI is off, so a stored `http://localhost:8787/api/tutor` is not called. The etapa that sets `FEATURES.coach` to `true` must, on web, ignore a saved URL equal to `http://localhost:8787/api/tutor` and use `resolveCoachUrl` instead. That replacement is not part of Etapa 0.

`npm run dev` still sets `EXPO_PUBLIC_TUTOR_URL` to the LAN coach server when `apps/api/.env.local` exists, so local web and native dev keep talking to the local process. A web session started without that variable calls `/api/tutor` on the Metro origin, where no function is mounted; `status()` then reports not configured. That is the signal to use `npm run dev` or to set the variable.

Do not set `EXPO_PUBLIC_TUTOR_URL` in the Vercel project. An absolute value there would override the same-origin path for every web build, including preview deployments.

### 4. `eas.json`

Add the same variable to `build.preview.env` and `build.production.env`:

```json
"EXPO_PUBLIC_TUTOR_URL": "https://ascend-one-amber.vercel.app/api/tutor"
```

Leave the existing Supabase entries unchanged. Do not copy their values into this spec or into new files.

Effect on release (D41), accepted for this etapa:

- The push that changes `eas.json` fails the release check with `eas.json changed: check it, then build or force an update`. No EAS Update is published for that push. Do not run `workflow_dispatch` with `force_update` to override it.
- Installed APKs keep their current JavaScript. `FEATURES.coach` remains false, so they do not call the coach.
- A later push that changes app code and does not change `eas.json` publishes an update. That update's script already exports every production env key, so the URL is included then.
- A new APK is not required to finish Etapa 0. The next APK built from `preview` or `production` picks the URL up from `eas.json`.

The web PWA does not read `eas.json`. Vercel publishes it from the Git push, with the relative URL from section 3.

### 5. `FEATURES.coach` stays `false`

`apps/mobile/src/core/features.ts` keeps `coach: false`. The Coach route keeps rendering `CoachSoon`. Settings keeps hiding the server-address block. Etapa 0 does not change coach screens, proposal apply/dismiss, or history rules.

Update the comment on `FEATURES.coach` so it states both facts: the server is published at `/api/tutor` on the PWA host (D93), and the flag stays false until a later etapa turns the UI on.

### 6. Small fixes in the same implementation

These ship in the implementation pull request, beside the publish change.

**Jest timeout.** `apps/mobile/jest.config.js` sets `testTimeout: 15000`. The mobile suite uses Jest (default 5000 ms) and React Native Testing Library; the longer limit is the suite default. Vitest workspaces are unchanged.

**Settings copy.** The server-address hint in `apps/mobile/src/screens/Settings.tsx` currently says the server holds "your Anthropic API key". The key is the project key on the server (D11, D61), and the provider may be OpenAI (D62). Replace that `t()` string with:

```text
The AI coach runs on this app's server. The model key stays on that server and is never stored in this app.
```

Portuguese entry in `apps/mobile/src/i18n/pt.ts`:

```text
O coach de IA roda no servidor deste app. A chave do modelo fica nesse servidor e nunca é guardada neste app.
```

Remove the old English key from `pt.ts` in the same change. The hint is the only caller. `apps/mobile/test/i18n.test.ts` already fails the suite when a `t()` literal has no entry or the placeholders differ. The block stays behind `FEATURES.coach`, so no screen test has to open it.

**Dev leftover.** Delete the `APP_TOKEN` branch in `scripts/dev.mjs` (the lines that copy `coachEnv.APP_TOKEN` into `EXPO_PUBLIC_TUTOR_TOKEN`). D61 removed the app token; a leftover `APP_TOKEN` in `apps/api/.env.local` must not be injected into Metro. Keep the `EXPO_PUBLIC_TUTOR_URL` assignment and the coach process launch.

## Tests the implementation adds

New file `apps/mobile/test/clientSettings.test.ts`, calling `resolveCoachUrl` directly:

| `fromEnv` | `platform` | result |
|---|---|---|
| `https://example.test/api/tutor` | `web` | `https://example.test/api/tutor` |
| `https://example.test/api/tutor` | `android` | `https://example.test/api/tutor` |
| `  https://example.test/api/tutor  ` | `ios` | `https://example.test/api/tutor` |
| `undefined` | `web` | `/api/tutor` |
| `""` and `"   "` | `web` | `/api/tutor` |
| `undefined` | `android` | `http://localhost:8787/api/tutor` |
| `undefined` | `ios` | `http://localhost:8787/api/tutor` |

No new test hits the network. Existing tutor server tests already cover 401 without a bearer token and `{ configured: false }` without keys (`packages/tutor/test/server.test.ts`). Do not duplicate them against the live host inside the suite.

## Files the implementation touches

| Path | Change |
|---|---|
| `api/tutor.ts` | Create. Re-export `GET` and `POST`. |
| `vercel.json` | `functions["api/tutor.ts"].maxDuration` = 60. Add `api/` to the rewrite lookahead. |
| `apps/api/tsconfig.json` | Include `../../api`. |
| `apps/mobile/src/core/clientSettings.ts` | `resolveCoachUrl` and the web default. |
| `apps/mobile/test/clientSettings.test.ts` | Create. Table above. |
| `apps/mobile/eas.json` | `EXPO_PUBLIC_TUTOR_URL` on preview and production. |
| `apps/mobile/src/core/features.ts` | Comment only. `coach` stays `false`. |
| `apps/mobile/jest.config.js` | `testTimeout: 15000`. |
| `apps/mobile/src/screens/Settings.tsx` | Hint string in section 6. |
| `apps/mobile/src/i18n/pt.ts` | New entry; delete the old key. |
| `scripts/dev.mjs` | Remove the `APP_TOKEN` lines. |
| `docs/DECISIONS.md` | Append the D93 row below, verbatim in the Decision and Why cells, dated 2026-11-02. |
| `docs/PROGRESS.md` | New dated section for the publish, and check the existing "`apps/api` not deployed" item by pointing it at D93. |
| `docs/BACKLOG.md` | In "Prerequisites before opening to other people", replace the clause "Still to do: publish `apps/api` next to the PWA on Vercel." with "Published on the PWA's Vercel project (D93). The coach UI stays behind `FEATURES.coach`." |

The implementation does not edit `apps/api/api/tutor.ts`, `packages/tutor`, Supabase migrations, or `FEATURES.coach`'s value.

## Owner operations (not the pull request)

Pedro does these in the dashboards after the implementation is on `main`. Nothing in this list is committed. No service-role key is placed on Vercel or in the app.

**Vercel project `ascend` (Production).** Set the variables the handler already reads (`apps/api/.env.example`):

- `ANTHROPIC_API_KEY`, or `OPENAI_API_KEY` when `TUTOR_PROVIDER` is `openai`. Default provider is Anthropic when `TUTOR_PROVIDER` is unset.
- `SUPABASE_URL` and `SUPABASE_ANON_KEY`, the same project the app already uses. The anon key is the public key. The server sends the user's access token to `consume_coach_quota` and `finish_coach_call` (D61). It has no service-role key.
- Optional: `TUTOR_PROVIDER`, `TUTOR_MODEL`, `COACH_DAILY_LIMIT` (default 30).

Leave `EXPO_PUBLIC_TUTOR_URL` unset on Vercel. The existing `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` stay. Preview may receive the same server variables; without them, a preview `GET /api/tutor` returns `{ configured: false }` and that preview is not the acceptance host.

**Supabase Auth.** Follow `docs/CLOUD-SETUP.md` steps 3, 4, and 4b: minimum password length 8; custom SMTP, then Confirm email, with Site URL set to the PWA origin. Attack Protection: a CAPTCHA that requires a client token stays off. Step 4b already records that the app does not send a captcha token, and Etapa 0 does not add one. Turning that challenge on would reject sign-up. Password length and Confirm email are the Auth changes this checklist turns on when they are still off.

**`coach_model_prices`.** Confirm a row for the provider and model that will answer (default `claude-opus-5-5` unless `TUTOR_MODEL` is set), including `cache_write_usd_per_mtok` when that provider charges for cache writes (D64, D67). Prices were entered on 2026-10-18; re-check them against the model actually configured. The repo does not gain price rows.

**`security.sql`.** Paste `supabase/checks/security.sql` into the SQL editor and run it. It is read-only. Every row's `status` is `ok`. A `FAIL` is fixed before anyone relies on the live coach, in a change of its own if the fix is SQL. Etapa 0 adds no migration. Migrations 0006, 0007, and 0008 are already applied.

## Acceptance

Two gates. The pull request is ready for Pedro at the first gate. Etapa 0 is finished at the second, which only exists after merge and the owner checklist.

**On the implementation pull request**, all three commands exit 0:

```text
npm test
npm run typecheck
npm run build:web -w @ascend/mobile
```

CI runs the first two on the pull request. `build:web` is local: CI does not run it, and it is the check that server-only coach text stayed out of `apps/mobile/dist` (`scripts/check-web-bundle.mjs`, D61). `FEATURES.coach` is still `false`. The diff stays inside the file table above.

**On production after merge and the Vercel variables**, against `https://ascend-one-amber.vercel.app`:

```text
GET /api/tutor
→ 200
→ {"configured":true}
```

```text
POST /api/tutor
Content-Type: application/json
body: {}
no Authorization header
→ 401
→ {"error":"unauthorized","message":"Sign in to use the AI coach"}
```

Send each check once. A caller who already used the per-IP limit gets 429 `{ error: "rate_limited" }` instead, and that response does not pass. `{ configured: false }` or a 503 `not_configured` means a Production variable is still missing. That response does not pass. A POST that reaches the model is not an acceptance check: it spends quota and money. The Coach tab still shows the coming-soon screen, and Settings still has no server-address field.

## Out of scope

- Setting `FEATURES.coach` to `true`, and any Coach screen or Settings-field work beyond the hint string.
- Replacing a saved localhost coach URL (handed to the etapa that turns the flag on).
- A live model call, a new APK, `force_update`, CORS on the production function, a second Vercel project, moving the handler out of `apps/api`, and a captcha token in the client.
- Editing `docs/DECISIONS.md` from the pull request that only adds this spec.

## Suggested D93

Append this row to the table in `docs/DECISIONS.md` when the implementation lands. Decision and Why are the text to paste.

| # | Date | Decision | Why |
|---|---|---|---|
| D93 | 2026-11-02 | Publish the existing coach HTTP handler on the PWA's Vercel project (Etapa 0). Root `api/tutor.ts` re-exports `GET` and `POST` from `apps/api/api/tutor.ts`; `vercel.json` sets `functions["api/tutor.ts"].maxDuration` to 60 and keeps `/api/` out of the SPA rewrite. Web `defaultCoachUrl()` is same-origin `/api/tutor` when `EXPO_PUBLIC_TUTOR_URL` is unset (`resolveCoachUrl`); `eas.json` preview and production set `EXPO_PUBLIC_TUTOR_URL` to `https://ascend-one-amber.vercel.app/api/tutor`. `FEATURES.coach` stays `false` (Coach tab remains "coming soon"; Settings hides the server address). Same implementation: Jest `testTimeout` 15000 in `apps/mobile`, Settings hint no longer calls the model key the user's Anthropic key, and `scripts/dev.mjs` no longer copies `APP_TOKEN` into `EXPO_PUBLIC_TUTOR_TOKEN`. Vercel secrets, Supabase Confirm email / password length, a re-check of `coach_model_prices`, and `supabase/checks/security.sql` are owner steps outside the pull request. A CAPTCHA that needs a client token stays off until the app sends one. Pedro merges; the author does not deploy by hand. | The handler, auth, and quota already exist (D61) and the PWA is already on this Vercel project. A second origin would need CORS and another URL. The UI stays off until a production `GET` reports `configured: true` and an anonymous `POST` returns 401. |
