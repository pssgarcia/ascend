# Design: OpenRouter (TUTOR_*) + owner-only Coach UI

**Date:** 2026-11-03  
**Status:** approved (Pedro) — awaiting implementation plan  
**Scope:** Plug a free OpenRouter model into production `/api/tutor`, clean env names to `TUTOR_*`, unlock Coach UI only for Pedro’s Supabase user id (app-only allowlist).  
**Out of scope:** Voice → draft → edit → confirm (future Etapa 1 redesign); server-side allowlist; FEATURES for other users; billing/credits.

## Context

- Etapa 0 published `/api/tutor` (bundled). Live returns `configured:false` until a provider key exists.
- Gateways today: Anthropic (default) or OpenAI via `TUTOR_PROVIDER` + `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`.
- `FEATURES.coach` is a global `false` in `apps/mobile/src/core/features.ts`. Flipping it to `true` would expose Coach to every install.
- Pedro wants zero paid API credits for now → OpenRouter free models; Coach visible only to his user for testing.
- Product direction (separate): prefer **voice → draft → edit → confirm** over typed smart-log; not built in this change.

## Decisions (locked)

| Topic | Choice |
|---|---|
| Provider | OpenRouter, OpenAI-compatible SDK path |
| Env naming | Clean migration: **only** `TUTOR_*` (no `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` in code) |
| Allowlist key | Supabase **user id** |
| Allowlist location | **App only** for this PR (server does not enforce) |
| Approach | Extend existing OpenAI gateway with `baseURL` (no separate OpenRouterGateway) |

## Architecture

### 1. Env / server (`@ascend/tutor/server` + Vercel entry)

**Required Production env (Vercel):**

| Name | Purpose |
|---|---|
| `TUTOR_PROVIDER` | `openrouter` (or `openai` as alias for OpenAI-compatible) · `anthropic` kept for optional Anthropic path |
| `TUTOR_API_KEY` | OpenRouter API key (or Anthropic key if provider=anthropic) |
| `TUTOR_BASE_URL` | e.g. `https://openrouter.ai/api/v1` when using OpenRouter; ignored for Anthropic |
| `TUTOR_MODEL` | OpenRouter free model id (exact id chosen at implement time; must exist on OpenRouter `:free` or equivalent) |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | already present |
| `COACH_DAILY_LIMIT` | optional, existing |

Optional OpenRouter attribution headers (if required by OpenRouter at implement time):

| Name | Purpose |
|---|---|
| `TUTOR_HTTP_REFERER` | `HTTP-Referer` |
| `TUTOR_APP_TITLE` | `X-Title` |

**Code changes:**

- `TutorEnv`: replace `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` with `TUTOR_API_KEY`; add `TUTOR_BASE_URL`, optional referer/title.
- `providerKey(env)` → `env.TUTOR_API_KEY`.
- `createGateway(env)`:
  - `anthropic` → `AnthropicGateway({ apiKey: TUTOR_API_KEY, model: TUTOR_MODEL })`
  - `openrouter` | `openai` → `OpenAIGateway({ apiKey, model, baseURL: TUTOR_BASE_URL || default OpenAI URL })`
- `OpenAIGateway` constructor accepts `baseURL` and passes it to `new OpenAI({ apiKey, baseURL })`. Set default headers for OpenRouter when referer/title envs are set.
- `tutorStatus`: `configured: true` iff `TUTOR_API_KEY` + Supabase URL/anon present (same rule as today, new key name).
- Root Vercel handler / `apps/api` env mapping: read only `TUTOR_*` (and existing Supabase/limit). Update any `.env.example` / CLOUD-SETUP / DECISIONS note (D-next) documenting the rename.
- **Breaking ops note:** Pedro must set the new env names in Vercel Production (and remove old keys when done). Document in PR body.

**Prices:** Insert/ensure a `coach_model_prices` row for the chosen `TUTOR_MODEL` (zero unit cost is fine) so finish/metrics do not fail if the RPC expects a price.

### 2. Owner-only Coach UI (app)

- Keep `FEATURES.coach` as “feature exists” metadata **or** replace usage with `isCoachUnlocked(userId: string | null): boolean`.
- Hardcode allowlist: Pedro’s Supabase user UUID in one constant (e.g. `COACH_ALLOWLIST_USER_IDS` in `features.ts` or adjacent module). No email check in this PR.
- Call sites that currently gate on `FEATURES.coach` (Coach route “coming soon”, Settings server address, CoachFab behavior) must use `isCoachUnlocked(currentUserId)` so only that UUID sees the real Coach UI.
- Everyone else keeps “coming soon” / hidden server settings — same as today with `coach: false`.
- **No server allowlist** in this PR: a crafted client could still hit `/api/tutor` if authenticated. Accepted risk for owner testing; follow-up can add `COACH_ALLOWLIST_USER_IDS` on the server.

### 3. Tests

- Unit: `createGateway` / env mapping uses `TUTOR_API_KEY` + `TUTOR_BASE_URL` for openrouter; Anthropic path still works with `TUTOR_API_KEY`.
- Unit: `tutorStatus` configured true/false with new env names.
- Unit: `isCoachUnlocked` true only for allowlisted id; false for null/other.
- Existing tutor suite green; update fixtures that referenced `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`.
- Guard: vercel entry still bundles; no regression on `api/tutor.js` packaging.

### 4. Verification (after merge + Pedro sets env)

1. Vercel Production: set `TUTOR_*` (+ keep Supabase). Redeploy if needed.
2. `GET /api/tutor` → `{"configured":true}`.
3. Anonymous `POST` → `401`.
4. Signed-in as Pedro → Coach UI available; ask one question → 200 or provider error (not module-load 500).
5. Other account / logged out → Coach still “coming soon”.

## Non-goals / follow-ups

- Voice logging MVP (separate design).
- Server-side allowlist.
- Renaming provider display strings in UI beyond unlock.
- Committing secrets; user id UUID is not a secret but treat as identifier only.

## Open at implement time (not blocking design)

- Exact free OpenRouter model id (pick a current `:free` model that supports structured / JSON-ish output well enough for coach schema; document in PR).
- Whether OpenRouter requires referer headers in 2026 — implement if docs/API say so.

## Approval

- Approach A + clean `TUTOR_*` + app-only user-id allowlist: approved by Pedro 2026-11-03.
