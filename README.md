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
| `docs/` | Behavior spec, decisions, progress, architecture. |

## Run it

```bash
npm install
npm test            # all packages
npm run typecheck

# App (Expo)
cd apps/mobile
npm run android     # or: npm start, then scan the QR code with Expo Go
npm run web         # browser preview
```

### AI coach (optional)

The rule-based suggestions need nothing. For the AI coach, start the key-holding server and point the app at it:

```bash
cd apps/api
cp .env.example .env.local      # add ANTHROPIC_API_KEY (and optionally APP_TOKEN, TUTOR_MODEL)
npm run dev                     # http://localhost:8787/api/tutor
```

In the app open **Settings > Coach server** and enter the address. Android emulator: `http://10.0.2.2:8787/api/tutor`. Physical phone on the same Wi-Fi: `http://<your PC's LAN IP>:8787/api/tutor`. The API key never ships in the app. Default model is `claude-opus-5-5`; override with `TUTOR_MODEL`.

When deploying `apps/api` (for example on Vercel), set `APP_TOKEN` on the server and the same token in the app's settings. The token deters casual use of your key; it is **not** user authentication, so add real authentication before sharing the app publicly.

## Status

See [docs/PROGRESS.md](docs/PROGRESS.md). Verified so far: automated tests (domain 93, storage 43, app 18, tutor 66, mobile UI/i18n 19), typecheck, Android Hermes bundle build, web preview render, app running on a phone through Expo Go. The app is in Portuguese (pt-BR) by default; English is selectable in Settings. **Not yet verified: a live call to the Anthropic API, and visual parity with the app that inspired it.** Project context for contributors and assistants: [CLAUDE.md](CLAUDE.md).
