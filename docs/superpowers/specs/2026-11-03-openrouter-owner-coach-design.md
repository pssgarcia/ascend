# Design: OpenRouter (TUTOR_*) + owner-only Coach (app + server)

**Date:** 2026-11-03  
**Status:** revised draft — conceptually approved; **verification 2026-11-03 recorded** — implementation paused pending Pedro decision on quality/alternatives  
**Supersedes:** prior draft on PR #37 that used app-only allowlist and deferred model id  
**Scope:** Free OpenRouter model on production `/api/tutor`, clean `TUTOR_*` envs, Coach unlocked only for Pedro’s Supabase user UUID (UI + **server** enforcement), provider resilience, privacy constraints, usage/pricing hygiene, tests.  
**Out of scope:** Voice → draft → edit → confirm; global Coach; billing/credits/subscription entitlements; new provider gateway classes; automatic provider retries that burn free-tier quota.

## Context

- Etapa 0 published `/api/tutor` (esbuild bundle). Live can report `configured:false` until a provider key exists.
- Gateways today (`packages/tutor/src/server.ts`):
  - Anthropic via Messages structured outputs
  - OpenAI via **Responses API** `responses.parse` + `zodTextFormat(TutorOutputSchema)`
  - Env keys still `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` with `TUTOR_PROVIDER` / `TUTOR_MODEL`
- Auth today: `Authorization: Bearer <access_token>` → `consume_coach_quota` (Supabase RPC as the user via `auth.uid()`). The handler **never** decodes the JWT and **never** learns the user UUID today. Missing/invalid token or Supabase 401/403 from the RPC → **401**. No owner allowlist. Quota can be consumed before the model call.
- Metrics: `finish_coach_call` inserts `coach_calls` only (clamps; missing usage → **0**; does **not** read `coach_model_prices`). Cost is computed only in `coach_daily_stats` via **LEFT JOIN** (missing price → `cost_usd` NULL). `supabase/checks/usage.sql` `sum(cost_usd)` **skips NULLs** and silently under-reports. `OpenAIGateway` currently hardcodes `info.provider = "openai"` and records the **configured** model, not `response.model`.
- `FEATURES.coach` is global `false` in `apps/mobile/src/core/features.ts`.
- Product lock: AI stays unavailable to general users until paid subscription + server entitlements exist. This change is **temporary owner-only testing**, not that architecture.
- Product direction (separate): prefer voice → draft → edit → confirm; not built here.

## Decisions (revised)

| Topic | Choice |
|---|---|
| Provider | OpenRouter via existing OpenAI-compatible path (`baseURL`) — **no** new `OpenRouterGateway` |
| Env naming | Clean migration: **only** `TUTOR_*` (drop `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` from code) |
| Default free model | **`xingchen-agi/xing4.0-29b-a4b:free`** (pinned; still overridable by `TUTOR_MODEL`) |
| Structured outputs | Keep Responses API + `TutorOutputSchema`; require model endpoint with `structured_outputs` / JSON schema |
| Allowlist key | Supabase **user UUID** |
| Allowlist location | **App UI + server `/api/tutor`** (same UUID constant/source) |
| Auth identity | Verified Supabase Auth user id from the access token — **never** trust a client-supplied UUID |
| Unauthorized | Anonymous / invalid token → **401**; authenticated non-owner → **403** before provider and before quota consume |
| Resilience | Configurable timeout; SDK `maxRetries: 0`; map 429 / provider down; sanitize public errors; no transport auto-retry |
| Pricing | Free model may have **zero** unit cost row; unknown models must **not** be coerced to $0 |
| Voice / billing / global coach | Out of scope |

## Architecture

### 1. Env / server (`@ascend/tutor/server` + Vercel entry)

**Required Production env (Vercel):**

| Name | Purpose |
|---|---|
| `TUTOR_PROVIDER` | `openrouter` (preferred) · `openai` (OpenAI-compatible alias) · `anthropic` (kept) |
| `TUTOR_API_KEY` | Provider API key (OpenRouter or Anthropic depending on provider) |
| `TUTOR_BASE_URL` | `https://openrouter.ai/api/v1` for OpenRouter; ignored for Anthropic |
| `TUTOR_MODEL` | Exact model id; default documented value `xingchen-agi/xing4.0-29b-a4b:free` |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | already present |
| `COACH_DAILY_LIMIT` | optional, existing |

**Optional:**

| Name | Purpose | Default |
|---|---|---|
| `TUTOR_TIMEOUT_MS` | Upstream inference timeout | `60000` |
| `TUTOR_MAX_OUTPUT_TOKENS` | Cap completion tokens | existing gateway caps (e.g. 16000) unless lowered for free tier |
| `TUTOR_HTTP_REFERER` | OpenRouter `HTTP-Referer` | omit if unset |
| `TUTOR_APP_TITLE` | OpenRouter `X-Title` | omit if unset |

**Code changes:**

- `TutorEnv`: replace `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` with `TUTOR_API_KEY`; add `TUTOR_BASE_URL`, timeout, optional referer/title.
- `providerKey(env)` → `env.TUTOR_API_KEY`.
- `createGateway(env)`:
  - `anthropic` → `AnthropicGateway({ apiKey: TUTOR_API_KEY, model })`
  - `openrouter` | `openai` → `OpenAIGateway({ apiKey, model, baseURL: TUTOR_BASE_URL || default OpenAI URL, timeoutMs, defaultHeaders })`
- Extend **existing** `OpenAIGateway` with `baseURL` + timeout + optional headers. Do **not** add a second gateway class.
- Prefer keeping Responses API (`responses.parse` + `TutorOutputSchema`). Implement-time verification gate: one live OpenRouter call with the pinned model. If free endpoint cannot satisfy Responses structured outputs, add a **minimal branch inside `OpenAIGateway`** using Chat Completions `response_format: json_schema` + Zod parse — still one class.
- When calling OpenRouter, set provider routing prefs that keep the request on endpoints advertising structured outputs (`provider.require_parameters: true` or equivalent extra body). Do **not** use `openrouter/free` dynamic router.
- SDK clients (OpenAI + Anthropic): set **`maxRetries: 0`** and **`timeout: TUTOR_TIMEOUT_MS`** explicitly (defaults today are retries=2 and ~10 min timeout).
- For OpenRouter path, set `info.provider = "openrouter"` (not hardcoded `"openai"`) and record **`response.model` when present**, else configured model.
- `tutorStatus` / GET: `configured: true` iff `TUTOR_API_KEY` + Supabase URL/anon present. **Configured ≠ available.** Do not probe the model on GET (would burn free quota). Document that POST may still return 429/502/timeout.
- Public error bodies must **not** echo provider `e.message` (today 502 can include upstream text such as `"Model request failed (429): …"`).
- Vercel handler / `.env.example` / ops notes: only `TUTOR_*` (+ Supabase/limit). Breaking ops: Pedro sets new names and removes old keys.

### 2. Selected OpenRouter model

**Pinned default:** `xingchen-agi/xing4.0-29b-a4b:free`

| Criterion | Finding (as of 2026-11-03) |
|---|---|
| Exact id | `xingchen-agi/xing4.0-29b-a4b:free` |
| Price | $0 prompt / $0 completion |
| Context | 262,144 tokens |
| Host | Phala (single endpoint) |
| Privacy (OpenRouter provider table) | Phala: **Zero retention**, does **not** train |
| Structured outputs | Yes — `response_format` + `structured_outputs` (JSON schema) |
| Tools | Yes |
| Latency / throughput (OR page) | ~1.3s P50 latency, ~48 tok/s; availability ~99% recent |
| Rate limits (OpenRouter free variants) | Typically 20 req/min and 50 req/day until account has bought ≥$10 credits, then higher daily cap — treat as soft and changing |
| Known limitations | Free catalog churn (models appear/disappear); single host (no free fallback); new model (listed ~Oct 2026); reasoning may be on by default (token burn); complex `TutorOutputSchema` (discriminated unions) may stress strict JSON-schema subsets; OpenRouter’s own no-log defaults **do not** automatically bind every underlying host — always check host policy |

**Why not alternatives checked today:**

- `openrouter/free` — dynamic routing; rejected by this revision.
- `google/gemma-4-26b-a4b-it:free` — popular, `response_format` present, but OpenRouter marks **no** `structured_outputs`; host Google AI Studio **retains 55 days**. Keep as documented `TUTOR_MODEL` escape hatch only.
- `nvidia/nemotron-3.5-super-vl:free` — large context + structured_outputs listed, but host privacy/training must be re-checked on the model page before any swap; prefer Phala ZDR pin unless privacy proves equal-or-better.
- Older zero-retention free ids (`qwen/…:free`, `apodex/…:free`) — **not listed** on `/api/v1/models` at research time (churn).

**Ops:** Re-check `/api/v1/models` before coding if weeks pass; if pinned id vanishes, switch via `TUTOR_MODEL` only after re-validating structured outputs + host policy.

### 3. Owner allowlist (app + server)

**Shared constant:** one exported allowlist of Supabase user UUIDs (Pedro’s id filled at implement time), importable from:

- Mobile UI gating
- Server `/api/tutor` enforcement

Prefer a **client-safe** shared module (e.g. under `packages/tutor` non-server export or `packages/domain`) so the app never imports `@ascend/tutor/server`. Same UUID string in both places by construction — not duplicated by hand.

**App (`apps/mobile`):**

- Today `FEATURES.coach` gates `apps/mobile/app/coach.tsx` and Settings server-address UI only (no separate CoachFab gate found).
- Replace global `FEATURES.coach === true` unlock with `isCoachUnlocked(userId)` at those call sites.
- Only allowlisted UUID sees real Coach UI; everyone else keeps “coming soon” / hidden server settings.
- Do **not** flip Coach on for all users.

**Server (`handleTutorRequest` order):**

1. Configured checks (missing key/Supabase → 503)  
2. Bearer present else **401**  
3. Cheap body validation (size/shape)  
4. **Verify auth:** `GET {SUPABASE_URL}/auth/v1/user` with `apikey: SUPABASE_ANON_KEY` + `Authorization: Bearer <access_token>` (no service role; no JWT secret required). Invalid/expired → **401**. This is new relative to today (quota RPC was the only auth check).  
5. **Allowlist:** if authenticated user id ∉ allowlist → **403** `{ error: "forbidden", ... }`. Must happen **before** `consume_coach_quota` and **before** any provider call. Do **not** fold this into the existing “Supabase RPC 403 → 401” mapping.  
6. Quota consume (unchanged RPC semantics; still uses user Bearer)  
7. Provider call with timeout / error mapping  
8. `finish_coach_call` metrics (best effort)

**Client:** `RemoteCoach` today maps only 401 and 429; add an explicit **403** mapping (forbidden / Coach locked) so it does not fall through to generic `"api"`.

**Spoofing:** Ignore any client body field claiming a user id. Only the verified Auth context counts.

**Temporary:** This is owner-only testing, **not** subscription entitlements. Do not invent billing/credits.

### 4. Provider resilience & request controls

- **Timeout:** `AbortSignal` / client timeout from `TUTOR_TIMEOUT_MS` (default 60s). On timeout → GatewayError → client-safe **504** or **502** with generic message (no stack, no upstream body dump, no keys).
- **HTTP 429 from provider:** map to distinct error (e.g. `provider_rate_limited`) and HTTP **429** with message that does not expose OpenRouter internals. Distinguish from Ascend daily quota `quota_exceeded` via `error` code.
- **Provider unavailable / 5xx / network:** **502** `provider_unavailable` (or existing `api` code with stable public message).
- **No transport auto-retry** on 429/5xx/timeout (SDK `maxRetries: 0`). Existing `runCoach` **content/guardrail repair** currently allows a second attempt (`attempts` up to 2). Decision for this PR: **keep at most one content-repair retry** (product quality), visible in `attempts` metrics; do **not** add transport retries. Optional follow-up: disable content retry when provider is free OpenRouter if quota is tight.
- **Input validation:** keep existing request/context/history ceilings (`MAX_CONTEXT_CHARS`, history caps, string bounds).
- **Output token cap:** pass `max_output_tokens` / `max_tokens` from env/default; never unbounded.
- **Logging:** structured log of provider, model, latency_ms, status/outcome, token usage when present. **Never** log API keys, Authorization headers, access tokens, raw training context, question text, or model answer bodies.

### 5. Privacy & provider selection

Fitness context may include training history, body weight, measurements, nutrition, goals.

Requirements:

- Send only what the current coach turn needs (existing context builder ceilings; no auth tokens, no Supabase keys, no device ids, no emails in model payload).
- Prefer hosts with **no training** and **zero / short retention**. Pinned model’s host (Phala) is ZDR + no-train per OpenRouter’s provider table as of research date.
- Document clearly: **OpenRouter account policy ≠ every upstream host policy.** Free endpoints can change hosts; re-verify on model change.
- **Mandatory on OpenRouter requests:** `provider.zdr: true`, `provider.data_collection: "deny"`, `provider.require_parameters: true`. Verified enforceable on a free OpenRouter account (2026-11-03). Do not require paid Standard-plan features beyond that.
- Do not claim Ascend or OpenRouter make the pipeline HIPAA/LGPD-complete; owner-only test accepts residual third-party inference risk with minimization + ZDR preference.

### 6. Usage metrics & pricing

Facts from current schema (`0007_coach_metrics.sql` + checks):

- `finish_coach_call` **never reads** prices — a missing `coach_model_prices` row does **not** fail the user response.
- Cost appears only in `coach_daily_stats` via LEFT JOIN (`cost_usd` NULL when unpriced).
- `usage.sql` `sum(cost_usd)` **ignores NULLs** → silent under-report. Fix: expose an **unpriced_calls** (or equivalent) count/flag in the view or check query so unknown cost is visible.
- Missing usage is written as **0** today — cannot tell “zero tokens” from “unknown”. Prefer nullable token columns **or** a `usage_reported` boolean (migration) so metrics stay honest.
- Gateway must record **`info.provider` matching the real provider** (`openrouter` for this path) and the **model that actually ran** (`response.model` when returned).

Requirements for this change:

- Insert an explicit zero-cost `coach_model_prices` row for `(openrouter, xingchen-agi/xing4.0-29b-a4b:free)` (provider string **must** match `gateway.info.provider`).
- Do **not** hardcode “all models are free forever.”
- Do **not** coerce missing prices to `$0` in views or checks.
- Preserve token usage when the provider returns it; tolerate missing usage without failing the coach response.
- Avoid silently treating unknown model costs as zero (fix the under-report path above).

### 7. Product restrictions (preserve)

- Only Pedro’s UUID accesses Coach (UI + API).
- Do not enable Coach globally / do not set `FEATURES.coach = true` for everyone.
- No billing, credits, or subscription entitlements in this change.
- Voice → draft → edit → confirm remains future work.

### 8. Tests (required)

Add/extend tests covering:

- Allowlisted owner POST succeeds path (gateway mocked) → 200  
- Authenticated non-owner → **403**; gateway **never** called; quota **not** consumed  
- Anonymous → **401**  
- Client body with spoofed UUID still **403/401** based on Auth token, never on body  
- OpenRouter/`TUTOR_*` configuration: `createGateway` uses `TUTOR_API_KEY` + `TUTOR_BASE_URL` + pinned/default model  
- Provider timeout → safe error, no key leakage  
- Provider HTTP 429 / unavailable → mapped status + safe JSON  
- Missing usage metadata → call completes; metrics record zeros  
- Existing Anthropic + OpenAI-compatible gateway behavior still covered (`maxRetries: 0`, timeout wired)  
- `RemoteCoach` maps HTTP **403** explicitly  
- Vercel bundling / entry (`vercelEntry` / bundle scripts) still green — re-run `bundle:vercel-tutor` so committed `api/tutor.js` matches sources  

Primary suites: `packages/tutor/test/server.test.ts`, `gateway.test.ts`, `vercelEntry.test.ts`, plus mobile unit for `isCoachUnlocked`.

### 9. Verification (after merge + Pedro sets env)

1. Vercel Production: `TUTOR_*` (+ Supabase). Redeploy if needed.  
2. `GET /api/tutor` → `{ "configured": true }` (keys present only).  
3. Anonymous POST → **401**.  
4. Signed-in non-owner POST → **403**; no provider hit.  
5. Signed-in Pedro → Coach UI; one question → 200 or mapped provider error (not module-load 500).  
6. Other accounts → Coach still “coming soon”.  
7. Confirm `coach_calls` row shows actual model id; price row optional for response success.

## Conflicts with prior approved draft

| Prior | Now | Why |
|---|---|---|
| App-only allowlist; server risk accepted | App **and** server 403 | Client hide is not authorization |
| Model id deferred | Pin `xingchen-agi/xing4.0-29b-a4b:free` | Need concrete structured-output + privacy choice |
| Minimal resilience | Timeout, 429/unavailable, logging, token caps, no transport retry | Free tier + fitness data |
| Privacy not detailed | Minimization + host policy docs | Fitness PII leaves Ascend |
| Pricing “zero is fine” only | Zero OK for free row; never silent $0 for unknown | Cost integrity |
| Tests lighter | Explicit authz / spoof / 429 / timeout / usage-missing | Security bar |
| Implicit “price row needed for metrics” (old draft) | Prices optional for success; fix under-report of NULL costs | Match real SQL |
| SDK default retries/timeout | `maxRetries: 0` + `TUTOR_TIMEOUT_MS` | Free quota + predictable failures |
| 502 echoes provider message | Sanitized public errors | No secret/internal leak |
| `info.provider` always `openai` | `openrouter` when using OpenRouter; record `response.model` | Honest metrics |

## Non-goals / follow-ups

- Voice logging MVP (separate design).  
- Subscription entitlements replacing allowlist.  
- Multi-provider failover arrays that might bill paid models.  
- Committing secrets. UUID is an identifier, not a secret, but treat as private.

## Open questions / risks

1. **Pedro’s Supabase user UUID** — required at coding time for the shared constant.  
2. **Responses API + complex Zod schema on free endpoint** — `TutorOutputSchema` uses nested `discriminatedUnion` / `anyOf`; may fail strict structured outputs; fallback is Chat Completions path inside `OpenAIGateway`, verified before merge.  
3. **Free model churn / single host** — pinned id may disappear or degrade; mitigation = `TUTOR_MODEL` swap after re-check (Nemotron / other `:free` only after privacy + structured-output re-validation).  
4. **Free rate limits** — ~20/min and ~50/day typical until ≥$10 credits purchased; no transport retry; keep content-repair retry ≤1.  
5. **Privacy residual risk** — even ZDR hosts are third parties; minimization required; not a compliance certification. OpenRouter policies do **not** auto-apply to every underlying host.  
6. **Quota vs allowlist ordering** — must 403 before consume (specified).  
7. Whether OpenRouter referer headers are required in 2026 — implement if docs/API demand.  
8. **Mobile session user id** — `CloudProvider` holds Supabase `Session` (`session?.user.id`) via `getSession` / `onAuthStateChange`, but `useCloud()` today exposes email/accountName/status and **not** `user.id`. Coach UI unlock must add `userId` (or equivalent) to `CloudValue`, or read the session at the gate sites. Tokens for `RemoteCoach` already come from `supabase().auth.getSession()` in `runtime.ts`.  
9. **Metrics migration scope** — include `usage_reported` (or nullable tokens) + unpriced-calls visibility in this PR vs a fast follow-up; prefer same PR if small.  
10. **Content-repair retry on free tier** — keep one guardrail retry (default in this design) vs disable for OpenRouter free; revisit if daily quota burns too fast.
11. **Quality gate failed on Xing4.0 free (2026-11-03)** — proceed as risky owner test, switch model, or BYOK? Implementation blocked until Pedro chooses.
12. **Shared-pool 429** — free Phala pool is contended; owner test may be unusable without BYOK or off-peak.

## Verification results (2026-11-03)

Full write-up: `review/2026-11-03-openrouter-verification.md` (+ smoke harness under `review/smoke/`).

| Gate | Outcome |
|---|---|
| Responses + full `TutorOutputSchema` via OpenAI SDK | **PASS** (at least one live parse); later calls sometimes `output_parsed: null` |
| `provider.zdr: true` / `data_collection: "deny"` on free account | **Enforced**; Phala/Xing accepts; Gemma/Liquid free reject with 404 policy filter |
| Coach quality benchmark | **FAIL / weak** — garbled fields, wrong ops, off-topic proposals; heavy Phala shared-pool 429 |
| Implementation | **Paused** until Pedro accepts risk or picks an alternative (BYOK, paid ZDR model, other free after re-test) |

**Required if OpenRouter path ships:** every inference request must include `provider: { zdr: true, data_collection: "deny", require_parameters: true }` — do not rely on Phala’s listing alone.

## Approval

- Prior Approach A + clean `TUTOR_*` + app-only allowlist: approved 2026-11-03.  
- This revision (server allowlist, pinned free model, resilience, privacy, pricing, tests): **pending Pedro approval** before implementation.

---
> **SUPERSEDED (2026-11-03):** The load-proposing coach contract in this document is replaced by **Contract A** — `docs/superpowers/specs/2026-11-03-coach-contract-a-design.md`. Progression/load/deload/set-rep stay with the deterministic engine; the Coach analyzes/explains and may only propose `swapProposal` (user confirm, backend validated). Benchmark: `review/2026-11-03-contract-a-verification.md`.
