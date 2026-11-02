# Etapa 0 — Publish the existing AI API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish the coach HTTP handler that already lives in `apps/api` on the same Vercel project as the PWA, point web at a same-origin `/api/tutor` when no coach URL is baked in, point native builds at the production URL, and leave the coach UI off.

**Architecture:** One Vercel project, one origin. The handler stays in `@ascend/api`. A root `api/tutor.ts` only re-exports `GET` and `POST` so Vercel file routing can see it. `vercel.json` gives that function 60 seconds and keeps `/api/` out of the SPA rewrite. `resolveCoachUrl` picks the client URL with no I/O. Native preview and production builds bake the absolute production URL. `FEATURES.coach` stays `false`.

**Tech Stack:** npm workspaces, TypeScript (`tsc --noEmit`), Vercel (`vercel.json` `functions` + SPA rewrite), Expo web export (`npm run build:web -w @ascend/mobile`), Jest via `jest-expo` in `@ascend/mobile`, EAS `eas.json` `EXPO_PUBLIC_TUTOR_URL`.

## Global Constraints

Every task includes this section.

- Open a pull request only. Pedro merges. Do not merge. Do not set Vercel secrets.
- The author of the implementation pull request does not merge it and does not run the production deploy by hand. A push to `main` is what publishes the PWA (Vercel Git integration) and what the CI release check considers for an EAS Update (D41).
- Do not run `workflow_dispatch` with `force_update`.
- Do not set `EXPO_PUBLIC_TUTOR_URL` on the Vercel project. An absolute value there would override the same-origin path for every web build, including preview deployments.
- Do not put `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `TUTOR_PROVIDER`, `TUTOR_MODEL`, or `COACH_DAILY_LIMIT` into a committed file. Those are owner dashboard steps after merge.
- `FEATURES.coach` stays `false`. Do not change Coach screens, proposal apply/dismiss, or history rules.
- `functions["api/tutor.ts"].maxDuration` is `60`. That number lives only in `vercel.json`, not as `export const maxDuration` in the function file.
- Etapa 0 adds no refund path for a platform cutoff. `waitUntil` behavior and `consume_coach_quota` stay as they are.
- Web `defaultCoachUrl()` is the path `/api/tutor` when `EXPO_PUBLIC_TUTOR_URL` is unset or blank. Do not prefix `https://ascend-one-amber.vercel.app` on that branch.
- `eas.json` `build.preview.env` and `build.production.env` set `EXPO_PUBLIC_TUTOR_URL` to `https://ascend-one-amber.vercel.app/api/tutor`. Leave the existing Supabase entries unchanged. Do not copy their values into this plan, into new files, or into command output.
- The production function does not send `Access-Control-Allow-Origin`. Do not edit `apps/api/src/dev-server.ts`.
- `installCommand` stays `npm ci`. No new dependency. The handler keeps importing `@ascend/tutor/server`.
- Etapa 0 adds only `api/tutor.ts`. Do not add `api/<name>.ts` for any other handler.
- Do not edit `apps/api/api/tutor.ts`, `packages/tutor`, Supabase migrations, or the value of `FEATURES.coach`.
- Do not rewrite a stored `aft.client-settings` `coachUrl`.
- Jest `testTimeout` is `15000` in `apps/mobile/jest.config.js` only. Vitest workspaces stay unchanged.
- No new test hits the network. Do not duplicate the 401-without-bearer and `{ configured: false }` cases in `packages/tutor/test/server.test.ts`.
- `cleanUrls` stays `false`.
- The diff of the implementation stays inside the file map below. `docs/superpowers/specs/2026-11-02-etapa-0-publish-api-design.md` is the source of truth. Do not implement token measurement, a captcha token, a live model call, a second Vercel project, or any later etapa from the audit.
- On the implementation pull request these three commands exit 0: `npm test`, `npm run typecheck`, `npm run build:web -w @ascend/mobile`.
- Node engine for this repo is `>=20.0.0`. Run every command from the repository root unless a step says otherwise.
- If `node_modules/.bin/tsc` is missing, run `npm install` once before Task 1. If that rewrites `package-lock.json`, restore it with `git checkout -- package-lock.json` and do not commit the lockfile.

---

## File map

| Path | Responsibility |
|---|---|
| `api/tutor.ts` | Create. Re-export `GET` and `POST` only. |
| `apps/api/tsconfig.json` | Compile that re-export with `@ascend/api` (`include` gains `../../api`). |
| `vercel.json` | `functions["api/tutor.ts"].maxDuration` = 60. Add `api/` to the SPA rewrite lookahead. Leave every other field as it is. |
| `apps/mobile/src/core/clientSettings.ts` | `resolveCoachUrl` and `defaultCoachUrl`. |
| `apps/mobile/test/clientSettings.test.ts` | Create. The eight `resolveCoachUrl` rows from the spec. |
| `apps/mobile/eas.json` | Add `EXPO_PUBLIC_TUTOR_URL` on preview and production. |
| `apps/mobile/src/core/features.ts` | Comment only. `coach` stays `false`. |
| `apps/mobile/jest.config.js` | `testTimeout: 15000`. |
| `apps/mobile/src/screens/Settings.tsx` | Replace the server-address hint string. |
| `apps/mobile/src/i18n/pt.ts` | New Portuguese entry for that hint. Delete the old key. |
| `scripts/dev.mjs` | Delete the `APP_TOKEN` / `EXPO_PUBLIC_TUTOR_TOKEN` lines. Keep the LAN URL and the coach process. |
| `docs/DECISIONS.md` | Append D93, dated 2026-11-02, Decision and Why verbatim. |
| `docs/PROGRESS.md` | New dated section. Check the existing "`apps/api` not deployed" item by pointing it at D93. |
| `docs/BACKLOG.md` | Replace the "Still to do: publish `apps/api`…" clause. |

Do not edit any other path.

## Out of scope

- Setting `FEATURES.coach` to `true`, and any Coach screen or Settings-field work beyond the hint string.
- On web, ignoring a saved `http://localhost:8787/api/tutor` (that replacement belongs to the etapa that turns the flag on).
- A live model call, a new APK, `force_update`, CORS on the production function, a second Vercel project, moving the handler out of `apps/api`, and a captcha token in the client.
- Vercel environment variables, Supabase Confirm email, password length, `coach_model_prices`, and `supabase/checks/security.sql`. Pedro does those in the dashboards after the implementation is on `main`. Nothing in that list is committed. No service-role key is placed on Vercel or in the app.
- Editing the design spec.

## After merge (Pedro only — not an implementation task)

Do not run these during implementation. They require the merge and the owner variables. Send each check once against `https://ascend-one-amber.vercel.app`. A 429 `{ error: "rate_limited" }` does not pass. `{ configured: false }` or a 503 `not_configured` does not pass. A POST that reaches the model is not an acceptance check.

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

The Coach tab still shows the coming-soon screen, and Settings still has no server-address field.

Owner variables on Vercel project `ascend` (Production), names only, values from the dashboards and `apps/api/.env.example`: `ANTHROPIC_API_KEY`, or `OPENAI_API_KEY` when `TUTOR_PROVIDER` is `openai` (default provider is Anthropic when `TUTOR_PROVIDER` is unset); `SUPABASE_URL` and `SUPABASE_ANON_KEY`; optional `TUTOR_PROVIDER`, `TUTOR_MODEL`, `COACH_DAILY_LIMIT` (default 30). Leave `EXPO_PUBLIC_TUTOR_URL` unset. Preview may receive the same server variables; without them, a preview `GET /api/tutor` returns `{ configured: false }` and that preview is not the acceptance host. Supabase Auth follows `docs/CLOUD-SETUP.md` steps 3, 4, and 4b (minimum password length 8; custom SMTP, then Confirm email; Site URL is the PWA origin). A CAPTCHA that requires a client token stays off. Confirm a `coach_model_prices` row for the configured model, including `cache_write_usd_per_mtok` when that provider charges for cache writes (D64, D67). Paste `supabase/checks/security.sql` into the SQL editor and run it; every row's `status` is `ok`. Etapa 0 adds no migration.

---

### Task 1: `resolveCoachUrl`

**Files:**
- Create: `apps/mobile/test/clientSettings.test.ts`
- Modify: `apps/mobile/src/core/clientSettings.ts`
- Test: `apps/mobile/test/clientSettings.test.ts`

**Interfaces:**
- Consumes: `process.env.EXPO_PUBLIC_TUTOR_URL` (`string | undefined`) and `Platform.OS` from `react-native` (`string`). Existing `createClientSettings` still overlays saved `aft.client-settings` on top of `defaultCoachUrl()`.
- Produces:

```ts
export function resolveCoachUrl(fromEnv: string | undefined, platform: string): string
export function defaultCoachUrl(): string
```

`resolveCoachUrl` returns the trimmed env string when that trim is non-empty; otherwise `"/api/tutor"` when `platform === "web"`; otherwise `"http://localhost:8787/api/tutor"`. `defaultCoachUrl` returns `resolveCoachUrl(process.env.EXPO_PUBLIC_TUTOR_URL, Platform.OS)`.

- [ ] **Step 1: Write the failing test**

Create `apps/mobile/test/clientSettings.test.ts` with this exact contents:

```ts
import { resolveCoachUrl } from "../src/core/clientSettings";

describe("resolveCoachUrl", () => {
  const rows: Array<[string | undefined, string, string]> = [
    ["https://example.test/api/tutor", "web", "https://example.test/api/tutor"],
    ["https://example.test/api/tutor", "android", "https://example.test/api/tutor"],
    ["  https://example.test/api/tutor  ", "ios", "https://example.test/api/tutor"],
    [undefined, "web", "/api/tutor"],
    ["", "web", "/api/tutor"],
    ["   ", "web", "/api/tutor"],
    [undefined, "android", "http://localhost:8787/api/tutor"],
    [undefined, "ios", "http://localhost:8787/api/tutor"],
  ];

  it.each(rows)("resolveCoachUrl(%j, %j) → %j", (fromEnv, platform, result) => {
    expect(resolveCoachUrl(fromEnv, platform)).toBe(result);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
npm test -w @ascend/mobile -- test/clientSettings.test.ts
```

Expected: exit code 1. The output names `test/clientSettings.test.ts` as `FAIL` and contains `resolveCoachUrl` together with `is not a function` (the export does not exist yet). Do not change the test to make this pass.

- [ ] **Step 3: Write the minimal implementation**

Replace `apps/mobile/src/core/clientSettings.ts` with this exact contents. `createClientSettings` still overlays a saved `coachUrl` and does not rewrite `http://localhost:8787/api/tutor`. The `void Platform` line is gone because `Platform.OS` is a real use. The Android emulator note stays on the native return.

```ts
import { Platform } from "react-native";
import { createKvStore } from "./kvStore";

/** Device-local settings that are not part of the training data. */
export interface ClientSettings {
  coachUrl: string;
  theme: "system" | "light" | "dark";
  /** Hides the "What is RIR?" link under exercise notes (for people who already know the term). */
  hideRirInfo?: boolean;
}

const KEY = "aft.client-settings";

export function resolveCoachUrl(fromEnv: string | undefined, platform: string): string {
  const trimmed = fromEnv?.trim();
  if (trimmed) return trimmed;
  if (platform === "web") return "/api/tutor";
  // With `adb reverse tcp:8787 tcp:8787` a physical phone reaches the PC's coach server as localhost.
  // The Android emulator reaches the host at 10.0.2.2 instead (set it in Settings).
  return "http://localhost:8787/api/tutor";
}

export function defaultCoachUrl(): string {
  return resolveCoachUrl(process.env.EXPO_PUBLIC_TUTOR_URL, Platform.OS);
}

export function createClientSettings() {
  const store = createKvStore();
  let current: ClientSettings = { coachUrl: defaultCoachUrl(), theme: "system" };
  try {
    const raw = store.get(KEY);
    if (raw) current = { ...current, ...(JSON.parse(raw) as Partial<ClientSettings>) };
  } catch {
    // keep defaults
  }
  return {
    get: (): ClientSettings => current,
    save(patch: Partial<ClientSettings>) {
      current = { ...current, ...patch };
      try {
        store.set(KEY, JSON.stringify(current));
      } catch {
        // settings stay in memory for this run
      }
      return current;
    },
  };
}

export type ClientSettingsStore = ReturnType<typeof createClientSettings>;
```

- [ ] **Step 4: Run the test to verify it passes**

Run:

```bash
npm test -w @ascend/mobile -- test/clientSettings.test.ts
```

Expected: exit code 0. Output includes `PASS test/clientSettings.test.ts` and `Tests:       8 passed, 8 total`.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/core/clientSettings.ts apps/mobile/test/clientSettings.test.ts
git commit -m "feat(mobile): resolve the coach URL per platform"
```

---

### Task 2: Root re-export

**Files:**
- Create: `api/tutor.ts`
- Modify: `apps/api/tsconfig.json`

**Interfaces:**
- Consumes: `GET` and `POST` exported by `apps/api/api/tutor.ts`. `GET` is `() => Promise<Response>`. `POST` is `(request: Request) => Promise<Response>`.
- Produces: the same two names from `api/tutor.ts`, and no other export. Later tasks do not import this module from the app.

- [ ] **Step 1: Add the re-export**

Create `api/tutor.ts` with this exact contents. No env reading, no CORS headers, no timeout, no `maxDuration`.

```ts
// Vercel serves serverless functions from the repository-root api/ directory.
// The implementation stays in the @ascend/api workspace.
export { GET, POST } from "../apps/api/api/tutor";
```

- [ ] **Step 2: Compile it with `@ascend/api`**

Replace `apps/api/tsconfig.json` with this exact contents:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true, "types": ["node"], "lib": ["ES2022", "DOM"] },
  "include": ["src", "api", "test", "../../api"]
}
```

- [ ] **Step 3: Run the typecheck**

Run:

```bash
npm run typecheck -w @ascend/api
```

Expected: exit code 0. `tsc --noEmit` prints no errors. A dropped `GET` or `POST` fails this command (TS2305 / TS2614, module has no exported member). Do not add `export const maxDuration`.

- [ ] **Step 4: Commit**

```bash
git add api/tutor.ts apps/api/tsconfig.json
git commit -m "feat(api): re-export the coach handler from the repo root"
```

---

### Task 3: `vercel.json` duration and rewrite

**Files:**
- Modify: `vercel.json`

**Interfaces:**
- Consumes: root `api/tutor.ts` from Task 2. Vercel routes `GET` and `POST /api/tutor` to that file.
- Produces: `functions["api/tutor.ts"].maxDuration` number `60`, and rewrite `source` equal to `/((?!api/|_expo/|_vercel/|assets/|icons/|sw\.js|manifest\.webmanifest|favicon\.ico).*)` after JSON parse.

- [ ] **Step 1: Write the config**

Replace `vercel.json` with this exact contents. `installCommand`, `buildCommand`, `outputDirectory`, `cleanUrls`, and the four header entries stay. `api/` is the new lookahead alternative.

```json
{
  "installCommand": "npm ci",
  "buildCommand": "npm run build:web -w @ascend/mobile",
  "outputDirectory": "apps/mobile/dist",
  "cleanUrls": false,
  "functions": {
    "api/tutor.ts": { "maxDuration": 60 }
  },
  "rewrites": [{ "source": "/((?!api/|_expo/|_vercel/|assets/|icons/|sw\\.js|manifest\\.webmanifest|favicon\\.ico).*)", "destination": "/index.html" }],
  "headers": [
    { "source": "/sw.js", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] },
    { "source": "/index.html", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] },
    { "source": "/manifest.webmanifest", "headers": [{ "key": "Content-Type", "value": "application/manifest+json" }] },
    { "source": "/_expo/static/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }] }
  ]
}
```

- [ ] **Step 2: Check the parsed config**

Run:

```bash
node --input-type=module -e '
import { readFileSync } from "node:fs";
const v = JSON.parse(readFileSync("vercel.json", "utf8"));
const expected = "/((?!api/|_expo/|_vercel/|assets/|icons/|sw\\.js|manifest\\.webmanifest|favicon\\.ico).*)";
if (v.functions["api/tutor.ts"].maxDuration !== 60) process.exit(1);
if (v.rewrites.length !== 1 || v.rewrites[0].source !== expected || v.rewrites[0].destination !== "/index.html") process.exit(1);
if (v.installCommand !== "npm ci") process.exit(1);
if (v.buildCommand !== "npm run build:web -w @ascend/mobile") process.exit(1);
if (v.outputDirectory !== "apps/mobile/dist") process.exit(1);
if (v.cleanUrls !== false) process.exit(1);
if (!Array.isArray(v.headers) || v.headers.length !== 4) process.exit(1);
console.log("vercel.json ok");
'
```

Expected: exit code 0 and the line `vercel.json ok`.

- [ ] **Step 3: Commit**

```bash
git add vercel.json
git commit -m "feat(web): keep /api/tutor out of the SPA rewrite for 60s"
```

---

### Task 4: Native production coach URL

**Files:**
- Modify: `apps/mobile/eas.json`

**Interfaces:**
- Consumes: the production origin `https://ascend-one-amber.vercel.app/api/tutor`. Does not import `resolveCoachUrl`. When this variable is set, Task 1's `resolveCoachUrl` returns it on every platform, including web. Vercel builds do not read `eas.json`.
- Produces: `build.preview.env.EXPO_PUBLIC_TUTOR_URL` and `build.production.env.EXPO_PUBLIC_TUTOR_URL`, both the string `https://ascend-one-amber.vercel.app/api/tutor`.

- [ ] **Step 1: Add the variable to both profiles**

In `apps/mobile/eas.json`, add this property as the third key of `build.preview.env` and as the third key of `build.production.env`:

```json
"EXPO_PUBLIC_TUTOR_URL": "https://ascend-one-amber.vercel.app/api/tutor"
```

Do not change `EXPO_PUBLIC_SUPABASE_URL` or `EXPO_PUBLIC_SUPABASE_ANON_KEY`. Do not print those values. Do not add the coach URL to any other profile. Leave `channel`, `distribution`, `android.buildType`, `cli`, and `production.environment` as they are.

- [ ] **Step 2: Check the diff without printing secrets**

Run this before committing. It compares the working tree with `HEAD` and exits 1 without printing secret values.

```bash
node --input-type=module -e '
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const before = JSON.parse(execFileSync("git", ["show", "HEAD:apps/mobile/eas.json"], { encoding: "utf8" }));
const after = JSON.parse(readFileSync("apps/mobile/eas.json", "utf8"));
const url = "https://ascend-one-amber.vercel.app/api/tutor";
for (const name of ["preview", "production"]) {
  const b = before.build[name];
  const a = after.build[name];
  const { env: _be, ...restB } = b;
  const { env: _ae, ...restA } = a;
  if (JSON.stringify(restA) !== JSON.stringify(restB)) process.exit(1);
  if (a.env.EXPO_PUBLIC_TUTOR_URL !== url) process.exit(1);
  if (a.env.EXPO_PUBLIC_SUPABASE_URL !== b.env.EXPO_PUBLIC_SUPABASE_URL) process.exit(1);
  if (a.env.EXPO_PUBLIC_SUPABASE_ANON_KEY !== b.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) process.exit(1);
  if (Object.keys(a.env).length !== Object.keys(b.env).length + 1) process.exit(1);
}
if (JSON.stringify(after.cli) !== JSON.stringify(before.cli)) process.exit(1);
console.log("eas.json ok");
'
```

Expected: exit code 0 and the line `eas.json ok`.

Accepted release effect, with no extra edit: the push that changes `eas.json` fails the release check with `eas.json changed: check it, then build or force an update`. No EAS Update is published for that push. Do not run `workflow_dispatch` with `force_update`. Installed APKs keep their current JavaScript. `FEATURES.coach` remains false, so they do not call the coach. A later push that changes app code and does not change `eas.json` publishes an update, and that update's script already exports every production env key. A new APK is not required to finish Etapa 0.

- [ ] **Step 3: Commit**

```bash
git add apps/mobile/eas.json
git commit -m "feat(mobile): point native builds at the production coach URL"
```

---

### Task 5: Keep the coach UI off

**Files:**
- Modify: `apps/mobile/src/core/features.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks. The comment names D93, which Task 9 appends to `docs/DECISIONS.md`.
- Produces: `FEATURES.coach` remains the boolean `false`. `CoachSoon` and the Settings gate that reads `FEATURES.coach` stay unchanged.

- [ ] **Step 1: Replace the comment**

Replace `apps/mobile/src/core/features.ts` with this exact contents. The value stays `false`.

```ts
// Switches for features that are built but not ready to ship in the installed app.
export const FEATURES = {
  /** The server is published at `/api/tutor` on the PWA host (D93). The flag stays false until a later etapa turns the UI on: the Coach tab shows "coming soon" and Settings hides the server address. */
  coach: false,
};
```

- [ ] **Step 2: Check the flag and the comment**

Run:

```bash
grep -F "coach: false" apps/mobile/src/core/features.ts
grep -F "The server is published at" apps/mobile/src/core/features.ts
grep -F "on the PWA host (D93)" apps/mobile/src/core/features.ts
grep -F "The flag stays false until a later etapa turns the UI on" apps/mobile/src/core/features.ts
```

Expected: each command exits 0 and prints one matching line. `coach: false` is still the only flag value.

- [ ] **Step 3: Commit**

```bash
git add apps/mobile/src/core/features.ts
git commit -m "docs(mobile): note the coach server is published while the UI stays off"
```

---

### Task 6: Jest timeout

**Files:**
- Modify: `apps/mobile/jest.config.js`

**Interfaces:**
- Consumes: the existing `jest-expo` config. No new test file.
- Produces: `testTimeout` number `15000` on the mobile Jest config. Vitest configs are not modified.

- [ ] **Step 1: Set the suite default**

Replace `apps/mobile/jest.config.js` with this exact contents:

```js
module.exports = {
  preset: "jest-expo",
  setupFilesAfterEnv: ["<rootDir>/test/setup.ts"],
  testMatch: ["<rootDir>/test/**/*.test.tsx", "<rootDir>/test/**/*.test.ts"],
  testTimeout: 15000,
  // Workspace packages are TypeScript sources outside node_modules and must be transformed.
  transformIgnorePatterns: ["node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|zod|@anthropic-ai/.*))"],
};
```

- [ ] **Step 2: Check the loaded config**

Run:

```bash
node --input-type=module -e '
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const c = require("./apps/mobile/jest.config.js");
if (c.testTimeout !== 15000) process.exit(1);
if (c.preset !== "jest-expo") process.exit(1);
console.log("testTimeout", c.testTimeout);
'
```

Expected: exit code 0 and the line `testTimeout 15000`.

- [ ] **Step 3: Run the mobile suite**

Run:

```bash
npm test -w @ascend/mobile
```

Expected: exit code 0. Every suite passes, including `test/clientSettings.test.ts`.

- [ ] **Step 4: Commit**

```bash
git add apps/mobile/jest.config.js
git commit -m "test(mobile): raise the Jest timeout to 15s"
```

---

### Task 7: Settings hint

**Files:**
- Modify: `apps/mobile/src/screens/Settings.tsx` (the `t()` hint inside the `FEATURES.coach` block)
- Modify: `apps/mobile/src/i18n/pt.ts` (the dictionary entry next to `"Coach server"`)
- Test: `apps/mobile/test/i18n.test.ts` (existing; do not edit it)

**Interfaces:**
- Consumes: `t()` and the `pt` dictionary. The hint is the only caller of the old English key. Leave this other key untouched: `"The AI coach is not connected. Set the coach server address in Settings (and add your API key on that server). Rule-based suggestions above still work."`
- Produces: the English source `The AI coach runs on this app's server. The model key stays on that server and is never stored in this app.` mapped to `O coach de IA roda no servidor deste app. A chave do modelo fica nesse servidor e nunca é guardada neste app.`

The block stays behind `FEATURES.coach`, so no screen test has to open it.

- [ ] **Step 1: Change the English hint first**

In `apps/mobile/src/screens/Settings.tsx`, replace only this call:

```tsx
hint={t("The AI coach runs on a small server that holds your Anthropic API key. Your key is never stored in this app.")}
```

with:

```tsx
hint={t("The AI coach runs on this app's server. The model key stays on that server and is never stored in this app.")}
```

Do not change the surrounding `FEATURES.coach` condition, the `TextField`, or the `Button`.

- [ ] **Step 2: Run the i18n test to verify it fails**

Run:

```bash
npm test -w @ascend/mobile -- test/i18n.test.ts
```

Expected: exit code 1. `Portuguese is complete › has a translation for every t() literal in the app` fails. The received array contains:

```text
The AI coach runs on this app's server. The model key stays on that server and is never stored in this app.  (Settings.tsx)
```

(two spaces before `(Settings.tsx)`).

- [ ] **Step 3: Replace the dictionary entry**

In `apps/mobile/src/i18n/pt.ts`, replace this line:

```ts
  "The AI coach runs on a small server that holds your Anthropic API key. Your key is never stored in this app.": "O coach de IA roda em um pequeno servidor que guarda sua chave da API da Anthropic. A chave nunca fica guardada neste app.",
```

with this line:

```ts
  "The AI coach runs on this app's server. The model key stays on that server and is never stored in this app.": "O coach de IA roda no servidor deste app. A chave do modelo fica nesse servidor e nunca é guardada neste app.",
```

The old English key must not remain anywhere in `pt.ts`.

- [ ] **Step 4: Run the i18n test to verify it passes**

Run:

```bash
npm test -w @ascend/mobile -- test/i18n.test.ts
```

Expected: exit code 0. `PASS test/i18n.test.ts`.

- [ ] **Step 5: Confirm the old key is gone and the new copy is present**

Run:

```bash
grep -F "holds your Anthropic API key" apps/mobile/src/screens/Settings.tsx apps/mobile/src/i18n/pt.ts
```

Expected: exit code 1 and no matches.

Run:

```bash
grep -F "The model key stays on that server and is never stored in this app." apps/mobile/src/screens/Settings.tsx apps/mobile/src/i18n/pt.ts
```

Expected: exit code 0 and one line from each file.

Run:

```bash
grep -F "O coach de IA roda no servidor deste app. A chave do modelo fica nesse servidor e nunca é guardada neste app." apps/mobile/src/i18n/pt.ts
```

Expected: exit code 0 and one line.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/screens/Settings.tsx apps/mobile/src/i18n/pt.ts
git commit -m "fix(mobile): stop calling the model key the user's Anthropic key"
```

---

### Task 8: Stop injecting `APP_TOKEN`

**Files:**
- Modify: `scripts/dev.mjs` (the `if (coachEnv)` block, currently the `APP_TOKEN` assignment just after `EXPO_PUBLIC_TUTOR_URL`)

**Interfaces:**
- Consumes: `coachEnv` from `apps/api/.env.local` via `readEnv`. A leftover `APP_TOKEN` in that file must not be copied.
- Produces: no `EXPO_PUBLIC_TUTOR_TOKEN` assignment. `mobileEnv.EXPO_PUBLIC_TUTOR_URL` is still `` `http://${lanIp()}:${coachPort}/api/tutor` ``, and `run("coach", ["run", "dev", "--workspace", "apps/api"])` still launches when `coachEnv` is set.

- [ ] **Step 1: Delete the token lines**

Replace this block in `scripts/dev.mjs`:

```js
if (coachEnv) {
  mobileEnv.EXPO_PUBLIC_TUTOR_URL = `http://${lanIp()}:${coachPort}/api/tutor`;
  if (coachEnv.APP_TOKEN) mobileEnv.EXPO_PUBLIC_TUTOR_TOKEN = coachEnv.APP_TOKEN;
  console.log(`[dev] coach server -> ${mobileEnv.EXPO_PUBLIC_TUTOR_URL}`);
  run("coach", ["run", "dev", "--workspace", "apps/api"]);
}
```

with:

```js
if (coachEnv) {
  mobileEnv.EXPO_PUBLIC_TUTOR_URL = `http://${lanIp()}:${coachPort}/api/tutor`;
  console.log(`[dev] coach server -> ${mobileEnv.EXPO_PUBLIC_TUTOR_URL}`);
  run("coach", ["run", "dev", "--workspace", "apps/api"]);
}
```

Leave the `else` branch and the Metro `run("metro", ...)` call as they are.

- [ ] **Step 2: Check the script text**

Run:

```bash
grep -n "APP_TOKEN\|EXPO_PUBLIC_TUTOR_TOKEN" scripts/dev.mjs
```

Expected: exit code 1 and no matches.

Run:

```bash
grep -n "EXPO_PUBLIC_TUTOR_URL" scripts/dev.mjs
```

Expected: exit code 0 and a line that assigns `` `http://${lanIp()}:${coachPort}/api/tutor` ``.

Run:

```bash
grep -n 'run("coach"' scripts/dev.mjs
```

Expected: exit code 0 and the coach `run` call.

- [ ] **Step 3: Commit**

```bash
git add scripts/dev.mjs
git commit -m "fix(dev): stop copying APP_TOKEN into the Metro env"
```

---

### Task 9: D93, progress, and backlog

**Files:**
- Modify: `docs/DECISIONS.md` (append one row after D92)
- Modify: `docs/PROGRESS.md` (the 2026-10-17 checkbox, a new section before "Not done / not verified", and the standing "Coach server deployed on Vercel" bullet)
- Modify: `docs/BACKLOG.md` (the clause under "Prerequisites before opening to other people")

**Interfaces:**
- Consumes: the behavior from Tasks 1–8. Decision and Why are copied verbatim from the design spec. Do not paraphrase those two cells.
- Produces: decision `D93` dated `2026-11-02`, a progress section that points at D93, and the backlog sentence `Published on the PWA's Vercel project (D93). The coach UI stays behind `FEATURES.coach`.`

- [ ] **Step 1: Append D93**

Append this exact row as the last row of the table in `docs/DECISIONS.md`, after the D92 row. Do not edit earlier rows.

```text
| D93 | 2026-11-02 | Publish the existing coach HTTP handler on the PWA's Vercel project (Etapa 0). Root `api/tutor.ts` re-exports `GET` and `POST` from `apps/api/api/tutor.ts`; `vercel.json` sets `functions["api/tutor.ts"].maxDuration` to 60 and keeps `/api/` out of the SPA rewrite. Web `defaultCoachUrl()` is same-origin `/api/tutor` when `EXPO_PUBLIC_TUTOR_URL` is unset (`resolveCoachUrl`); `eas.json` preview and production set `EXPO_PUBLIC_TUTOR_URL` to `https://ascend-one-amber.vercel.app/api/tutor`. `FEATURES.coach` stays `false` (Coach tab remains "coming soon"; Settings hides the server address). Same implementation: Jest `testTimeout` 15000 in `apps/mobile`, Settings hint no longer calls the model key the user's Anthropic key, and `scripts/dev.mjs` no longer copies `APP_TOKEN` into `EXPO_PUBLIC_TUTOR_TOKEN`. Vercel secrets, Supabase Confirm email / password length, a re-check of `coach_model_prices`, and `supabase/checks/security.sql` are owner steps outside the pull request. A CAPTCHA that needs a client token stays off until the app sends one. Pedro merges; the author does not deploy by hand. | The handler, auth, and quota already exist (D61) and the PWA is already on this Vercel project. A second origin would need CORS and another URL. The UI stays off until a production `GET` reports `configured: true` and an anonymous `POST` returns 401. |
```

- [ ] **Step 2: Point the old progress item at D93**

In `docs/PROGRESS.md`, inside `## 2026-10-17 (coach brain on the server, real auth, D61)`, replace:

```markdown
- [ ] `apps/api` not deployed.
```

with:

```markdown
- [x] `apps/api` published on the PWA's Vercel project (D93).
```

The standing "Not done" bullet is the same unpublished-server claim. Replace:

```markdown
- [ ] Coach server deployed on Vercel (auth and quota done, D61)
```

with:

```markdown
- [x] Coach server published on the PWA's Vercel project (D93). Auth and quota were already done (D61). Production variables and the live GET/POST checks stay outside this pull request.
```

- [ ] **Step 3: Add the dated section**

Insert this section in `docs/PROGRESS.md` immediately before `## Not done / not verified`:

```markdown
## Publish the coach HTTP handler (2026-11-02, D93)
- [x] Root `api/tutor.ts` re-exports `GET` and `POST` from `apps/api/api/tutor.ts`. `vercel.json` sets `functions["api/tutor.ts"].maxDuration` to 60 and keeps `/api/` out of the SPA rewrite.
- [x] Web `defaultCoachUrl()` is same-origin `/api/tutor` when `EXPO_PUBLIC_TUTOR_URL` is unset (`resolveCoachUrl`). `eas.json` preview and production set `EXPO_PUBLIC_TUTOR_URL` to `https://ascend-one-amber.vercel.app/api/tutor`. `FEATURES.coach` stays `false`.
- [x] Jest `testTimeout` is 15000 in `apps/mobile`. The Settings hint no longer calls the model key the user's Anthropic key. `scripts/dev.mjs` no longer copies `APP_TOKEN` into `EXPO_PUBLIC_TUTOR_TOKEN`.
- [ ] Owner steps after merge, not this pull request: Vercel Production variables, Supabase password length 8 and Confirm email, re-check `coach_model_prices`, run `supabase/checks/security.sql`. A CAPTCHA that needs a client token stays off. Pedro merges; the author does not deploy by hand.
- [ ] Production acceptance after those variables, once each: `GET /api/tutor` → 200 `{"configured":true}`; `POST /api/tutor` with `{}` and no Authorization → 401 `{"error":"unauthorized","message":"Sign in to use the AI coach"}`.
```

- [ ] **Step 4: Replace the backlog clause**

In `docs/BACKLOG.md`, under `### Prerequisites before opening to other people`, replace the whole bullet so it reads:

```markdown
- ~~**Real auth on the coach server**~~ and ~~**per-account quotas**~~: done in D61 (Supabase token checked through
  `consume_coach_quota`, daily limit per user). Published on the PWA's Vercel project (D93). The coach UI stays behind `FEATURES.coach`.
```

Do not change the token-estimate paragraph above that heading.

- [ ] **Step 5: Check the three docs**

Run:

```bash
grep -F "D93 | 2026-11-02" docs/DECISIONS.md
grep -F "Pedro merges; the author does not deploy by hand." docs/DECISIONS.md
grep -F "The handler, auth, and quota already exist (D61)" docs/DECISIONS.md
grep -F "Publish the coach HTTP handler (2026-11-02, D93)" docs/PROGRESS.md
grep -F "Published on the PWA's Vercel project (D93). The coach UI stays behind" docs/BACKLOG.md
```

Expected: each command exits 0 and prints one matching line. D92 is still the row above D93.

Run:

```bash
grep -F "not deployed" docs/PROGRESS.md
grep -F "Still to do: publish" docs/BACKLOG.md
```

Expected: each command exits 1 and prints nothing.

- [ ] **Step 6: Commit**

```bash
git add docs/DECISIONS.md docs/PROGRESS.md docs/BACKLOG.md
git commit -m "docs: record D93 for publishing the coach API"
```

---

### Task 10: Pull-request gate

**Files:**
- No new edits. This task checks the commits from Tasks 1–9.

**Interfaces:**
- Consumes: every path in the file map, as committed.
- Produces: a pull request that is ready for Pedro. Etapa 0 is not finished here. The production GET and POST checks are the "After merge" section above.

- [ ] **Step 1: Confirm the diff stays inside the file map**

Run:

```bash
git diff --name-only "$(git merge-base HEAD docs/etapa-0-design-spec)" HEAD
```

Every path below must appear. `docs/superpowers/plans/2026-11-02-etapa-0-publish-api.md` may also appear. Any other path fails this step. `apps/api/api/tutor.ts` and `docs/superpowers/specs/2026-11-02-etapa-0-publish-api-design.md` must not appear.

```text
api/tutor.ts
apps/api/tsconfig.json
apps/mobile/eas.json
apps/mobile/jest.config.js
apps/mobile/src/core/clientSettings.ts
apps/mobile/src/core/features.ts
apps/mobile/src/i18n/pt.ts
apps/mobile/src/screens/Settings.tsx
apps/mobile/test/clientSettings.test.ts
docs/BACKLOG.md
docs/DECISIONS.md
docs/PROGRESS.md
scripts/dev.mjs
vercel.json
```

- [ ] **Step 2: Run the three acceptance commands**

Run:

```bash
npm test
```

Expected: exit code 0.

Run:

```bash
npm run typecheck
```

Expected: exit code 0.

Run:

```bash
npm run build:web -w @ascend/mobile
```

Expected: exit code 0. Stdout includes a line `check-web-bundle: ` followed by a count and ` files clean`. CI does not run `build:web`; this local command is the check that server-only coach text stayed out of `apps/mobile/dist`.

- [ ] **Step 3: Open the pull request and stop**

Push the implementation branch and open one pull request. Do not merge it. Do not set Vercel secrets. Do not run a production deploy. Do not send the production GET or POST. Do not run `workflow_dispatch` with `force_update`.

No commit in this task unless a command failed and you fixed a file that already belongs to Tasks 1–9. Commit that fix on the task that owns the file, then rerun this task from Step 1.
