# Ascend

A local-first workout tracker with an AI coach that reads your real training data.

- **Tracker**: exercise library, routines and programs (versioned), workouts with set logging and rest timers, history, personal records, charts and streaks. Everything is stored on the device.
- **Coach**: suggestions grounded in your logged training. Fixed rules (double progression, plateau detection) work offline. An optional AI coach (Claude) builds or adapts routines. The coach can only propose changes to routines; you accept or dismiss each one; accepted changes become new routine versions; **completed workouts are never edited by the coach** (enforced by types, module boundaries and tests).

This is an independent implementation. The behavior was informed by a static study of a commercial workout app (notes live outside this repo in `C:\dev\docs\reverse-engineering\hevy`); no source code, data, assets or branding from it are used.

## Layout

| Path | What it is |
|---|---|
| `packages/domain` | Pure TypeScript business rules: catalog, workout session state machine, rest timer, history (immutable), planning (versioned routines, programs), analytics (1RM, volume, records, streaks), coaching model. No framework or I/O imports. |
| `packages/storage` | Repository adapters behind the domain ports: in-memory, IndexedDB (web preview), SQLite (device), JSON backup/restore. One contract suite runs against all adapters. |
| `packages/app` | Use-case services: session persistence, finishing a workout, routine write-back, history edits (audited), recommendations. |
| `packages/tutor` | Coach: training-context builder, rule engine, guardrails, prompt, model gateway. Client-safe entry + `@ascend/tutor/server` (the only place the Anthropic SDK is used). |
| `apps/mobile` | Expo / React Native app (Android, iOS, web preview). |
| `apps/api` | Tiny server that holds the Anthropic API key and exposes `POST /api/tutor` (Vercel function or local dev server). |
| `docs/` | Living specs (`docs/specs/`), architecture, decisions, Supabase runbook. |

## Run it

```bash
npm install
npm test            # all packages
npm run typecheck

# App (Expo)
npm run dev         # test on the phone before shipping: Metro for Expo Go (cache cleared) + coach server
                    # if apps/api/.env.local exists; extra args go to expo start (e.g. npm run dev -- --tunnel)
npm start           # from the repo root (never "npx expo start" at the root)
npm run start:clear # same, clearing the Metro cache (needed after changing apps/mobile/.env)
npm run web -w @ascend/mobile   # browser preview
```

### Android on your phone (no Android SDK needed)

1. Install **Expo Go** from Google Play on the phone.
2. Put the phone and the PC on the same Wi-Fi.
3. Run `npm start` at the repo root and scan the QR code with Expo Go.

If the phone cannot reach the PC (guest Wi-Fi, firewall, VPN), use `npm start -- --tunnel`.

### Android over USB or on an emulator (`npm run android`)

`npm run android` (in `apps/mobile`) calls `adb`, so it needs the Android SDK. Without it the command fails with
"Failed to resolve the Android SDK path" and "'adb' is not recognized".

1. Install the SDK: either Android Studio (it also gives you emulators) or only the
   [SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools) for a physical phone. Unzip
   Platform-Tools into `%LOCALAPPDATA%\Android\Sdk\platform-tools` (the default location Android Studio uses).
2. Point the tools at it (PowerShell, then open a new terminal):
   ```powershell
   $sdk = "$env:LOCALAPPDATA\Android\Sdk"
   [Environment]::SetEnvironmentVariable("ANDROID_HOME", $sdk, "User")
   $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
   [Environment]::SetEnvironmentVariable("Path", "$userPath;$sdk\platform-tools", "User")
   ```
3. Phone: turn on Developer options > **USB debugging**, plug it in, accept the prompt, and check that
   `adb devices` lists it as `device`. Emulator: start one from Android Studio's Device Manager.
4. Run `npm run android` in `apps/mobile`. It opens the app in Expo Go on the device (and installs Expo Go if missing).

For the AI coach over USB, also forward its port: `adb reverse tcp:8787 tcp:8787`.

### Installable APK

Releases are APKs built on EAS (no app stores; see D34/D37 in [docs/DECISIONS.md](docs/DECISIONS.md)):
`cd apps/mobile && npx eas-cli build -p android --profile production`.

### AI coach (optional)

The rule-based suggestions need nothing. For the AI coach, start the key-holding server and point the app at it:

```bash
cd apps/api
cp .env.example .env.local      # TUTOR_API_KEY (+ TUTOR_PROVIDER, TUTOR_BASE_URL, TUTOR_MODEL), SUPABASE_URL, SUPABASE_ANON_KEY (optional: COACH_DAILY_LIMIT). Only accounts whose plan includes the coach (Pro, with the `pro` flag on) may use it
npm run dev                     # http://localhost:8787/api/tutor
```

In the app open **Settings > Coach server** and enter the address. Android emulator: `http://10.0.2.2:8787/api/tutor`. Physical phone on the same Wi-Fi: `http://<your PC's LAN IP>:8787/api/tutor`. The API key never ships in the app. Default model is `claude-opus-5-5`; override with `TUTOR_MODEL`.

The coach answers signed-in users only: the app sends the user's Supabase access token, and the server checks it and counts the question against a daily limit through `consume_coach_quota` (`supabase/migrations/0006_coach_quota.sql`, run it first; D61). The prompt, the model call and the retry loop live only on the server (`@ascend/tutor/server`); `build:web` fails if any of it reaches the app bundle (`scripts/check-web-bundle.mjs`).

## Status

Current state: section 6 of [CLAUDE.md](CLAUDE.md); decisions in [docs/DECISIONS.md](docs/DECISIONS.md); work in progress in GitHub issues and pull requests. Verified so far: automated tests (domain 93, storage 43, app 18, tutor 66, mobile UI/i18n 19), typecheck, Android Hermes bundle build, web preview render, app running on a phone through Expo Go. The app is in Portuguese (pt-BR) by default; English is selectable in Settings. **Not yet verified: a live call to the Anthropic API, and visual parity with the app that inspired it.** Project context for contributors and assistants: [CLAUDE.md](CLAUDE.md).
