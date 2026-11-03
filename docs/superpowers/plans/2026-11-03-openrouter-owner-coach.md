# OpenRouter Owner-Only Coach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Ascend:** After Pedro approves this plan, implement with Claude Code on his machine (load `ascend-spec-claude-code` + `claude-session-manager`). Do **not** deploy production or flip global Coach without explicit approval.

**Goal:** Ship a secure, inexpensive owner-only AI Coach test using OpenRouter free model `xingchen-agi/xing4.0-29b-a4b:free` behind clean `TUTOR_*` envs, with app + server UUID allowlisting.

**Architecture:** Extend existing `OpenAIGateway` with `baseURL`/timeout/headers/`maxRetries:0` (no new gateway). Resolve user via `GET /auth/v1/user` from Bearer token; 403 non-owners before quota and before provider. App unlocks UI via the same shared UUID allowlist. Metrics: `info.provider=openrouter`, record `response.model` when present; free model gets explicit zero price row; add unpriced-calls visibility + `usage_reported` (or nullable tokens); missing prices stay NULL cost.

**Tech Stack:** Expo/RN monorepo `pssgarcia/ascend`, `@ascend/tutor` server handlers, OpenAI SDK Responses API (Chat Completions fallback only if Responses structured outputs fail on the free endpoint), Supabase Auth + `consume_coach_quota` / `finish_coach_call`, Vercel `api/tutor.js` esbuild bundle.

## Global Constraints

- Only Pedro’s Supabase UUID may access Coach (UI + `/api/tutor`).
- Do not enable Coach globally; do not introduce billing/credits/subscription entitlements.
- Do not use `openrouter/free` dynamic routing; pin/configure exact `:free` model ids only.
- Do not add a separate OpenRouter gateway class.
- No transport auto-retries on provider 429/5xx/timeout (SDK `maxRetries: 0`). Keep at most one content/guardrail repair attempt in `runCoach`.
- Never echo raw provider error bodies to clients.
- Never log API keys, Authorization headers, tokens, or raw coach PII payloads.
- Voice → draft → edit → confirm remains out of scope.
- Owner ops (Vercel env, Supabase price row, live acceptance) stay Pedro-gated after merge.
- **Prerequisite:** Pedro supplies his Supabase user UUID before Task 2 coding.

## File map

| File | Responsibility |
|---|---|
| Shared allowlist module (new, client-safe) | `COACH_ALLOWLIST_USER_IDS`, `isCoachUnlocked(userId)` |
| `packages/tutor/src/server.ts` | `TUTOR_*` env, gateway factory, Auth user resolve, allowlist order, timeout/error mapping, logging |
| `OpenAIGateway` / `AnthropicGateway` in `server.ts` | `baseURL`, `maxRetries:0`, timeout, OpenRouter headers/`require_parameters`; Responses path (+ optional chat branch); `info.provider`; capture `response.model` |
| `packages/tutor/src/gateway.ts` | `RemoteCoach` maps HTTP 403; GatewayError codes (`forbidden`/`timeout`/`provider_rate_limited`/…) |
| `packages/tutor/src/ask.ts` | Keep ≤1 content-repair retry; document free-tier cost |
| `packages/tutor/src/model.ts` | Allow usage absence to be represented honestly if needed |
| `apps/mobile/src/core/CloudProvider.tsx` | Expose `userId` from session on `CloudValue` |
| `apps/mobile/src/core/features.ts`, `app/coach.tsx`, `screens/Settings.tsx` | UI gate via shared `isCoachUnlocked` (only known `FEATURES.coach` sites) |
| `apps/api/src/vercel-tutor.ts`, `dev-server.ts`, `.env.example`, rebuild `api/tutor.js` | Read only `TUTOR_*`; committed bundle must match sources |
| `packages/tutor/test/*.test.ts` | Authz, spoof, gateway, timeout, 429, usage-missing, vercel entry, RemoteCoach 403 |
| Migration e.g. `supabase/migrations/0010_*.sql` + `checks/usage.sql` | `usage_reported` (or nullable tokens), unpriced-calls in stats/check; optional zero-price seed |
| Ops SQL / docs | Zero-cost row if not seeded by migration; `CLOUD-SETUP` / DECISIONS / README / CLAUDE env rename |

---

### Task 1: Confirm OpenRouter model + Responses smoke (read-only / spike) — DONE 2026-11-03

**Files:** none in repo (spike notes only)

**Interfaces:**
- Consumes: OpenRouter API key in a local/dev secret (never commit)
- Produces: go/no-go on Responses `text.format` json_schema for `TutorOutputSchema` against `xingchen-agi/xing4.0-29b-a4b:free`

- [x] **Step 1–2: Live smoke** — OpenAI SDK `responses.parse` + full `TutorOutputSchema` via `zodTextFormat` against Xing4.0 free → **PASS** once (`review/smoke/results.json` `smoke_schema`).
- [x] **Privacy probes** — `zdr` + `data_collection:deny` enforceable on free plan; Phala accepts; Gemma/Liquid free reject (404). See verification doc.
- [x] **Quality benchmark** — **FAIL / weak** (garbled rationales, wrong ops, null parses, 429s). Details in `review/2026-11-03-openrouter-verification.md`.
- [ ] **Step 3: Decision gate (Pedro)** — schema smoke alone is **not** enough to start Tasks 2+. Choose: (A) accept weak quality for owner-only experiment, (B) BYOK/re-test, (C) paid ZDR model, (D) other free after full re-validation. **Do not implement until Pedro picks.**
- [ ] **Step 4:** Paste verification summary into PR #37 (docs). No product code until gate clears.

---

### Task 2: Shared owner allowlist module

**Files:**
- Create: client-safe shared module (choose existing pattern; preferred `packages/tutor/src/allowlist.ts` exported from a non-server package entry, **or** `packages/domain` if tutor client import is blocked by boundary tests)
- Test: `packages/tutor/test/allowlist.test.ts` (or mobile unit colocated if module lives in app — prefer shared)
- Modify: `packages/tutor/test/boundary.test.ts` if new export edges appear

**Interfaces:**
- Produces:
  - `export const COACH_ALLOWLIST_USER_IDS: readonly string[]` — includes Pedro’s UUID
  - `export function isCoachUnlocked(userId: string | null | undefined): boolean`

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it } from "vitest";
import { COACH_ALLOWLIST_USER_IDS, isCoachUnlocked } from "../src/allowlist";

describe("isCoachUnlocked", () => {
  it("is true only for allowlisted ids", () => {
    expect(isCoachUnlocked(COACH_ALLOWLIST_USER_IDS[0])).toBe(true);
    expect(isCoachUnlocked("00000000-0000-4000-8000-000000000000")).toBe(false);
    expect(isCoachUnlocked(null)).toBe(false);
    expect(isCoachUnlocked(undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

Run: `pnpm --filter @ascend/tutor test -- allowlist`

- [ ] **Step 3: Implement allowlist**

```ts
/** Temporary owner-only Coach unlock. Not subscription entitlements. */
export const COACH_ALLOWLIST_USER_IDS = [
  "<PEDRO_SUPABASE_USER_UUID>",
] as const;

export function isCoachUnlocked(userId: string | null | undefined): boolean {
  if (!userId) return false;
  return (COACH_ALLOWLIST_USER_IDS as readonly string[]).includes(userId);
}
```

- [ ] **Step 4: Run tests — expect PASS**

- [ ] **Step 5: Commit**

```bash
git add packages/tutor/src/allowlist.ts packages/tutor/test/allowlist.test.ts
git commit -m "feat(tutor): shared owner Coach allowlist helper"
```

**Acceptance:** Same helper importable by server and app (or app re-exports from shared without duplicating UUID). Boundary test still forbids app importing `@ascend/tutor/server`.

---

### Task 3: TUTOR_* env + OpenAIGateway baseURL/timeout

**Files:**
- Modify: `packages/tutor/src/server.ts`
- Modify: `packages/tutor/test/gateway.test.ts`, `server.test.ts`, fixtures
- Modify: Vercel entry env mapping / `.env.example` / setup docs that still mention `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`

**Interfaces:**
- Consumes: `TutorEnv` with `TUTOR_API_KEY`, `TUTOR_BASE_URL?`, `TUTOR_PROVIDER?`, `TUTOR_MODEL?`, `TUTOR_TIMEOUT_MS?`, optional referer/title
- Produces: `createGateway(env)`, `tutorStatus(env)`, `OpenAIGateway` options `{ apiKey, model, baseURL?, timeoutMs?, defaultHeaders? }`

- [ ] **Step 1: Failing tests for env mapping**

Assert:
- `TUTOR_PROVIDER=openrouter` + `TUTOR_API_KEY` + `TUTOR_BASE_URL` constructs OpenAI client with that baseURL and model defaulting to `xingchen-agi/xing4.0-29b-a4b:free` when `TUTOR_MODEL` unset (or explicit default constant `DEFAULT_OPENROUTER_MODEL`).
- `tutorStatus` configured true only when `TUTOR_API_KEY` + Supabase present.
- Anthropic path uses `TUTOR_API_KEY` (no `ANTHROPIC_API_KEY`).
- Old env names are **not** read.

- [ ] **Step 2: Implement TutorEnv + createGateway + OpenAIGateway options**

Defaults:
- `DEFAULT_OPENROUTER_MODEL = "xingchen-agi/xing4.0-29b-a4b:free"`
- `DEFAULT_TIMEOUT_MS = 60000`
- OpenRouter baseURL default `https://openrouter.ai/api/v1` when provider is `openrouter` and `TUTOR_BASE_URL` empty

Wire timeout into SDK request opts / AbortSignal. Set OpenAI + Anthropic clients to `maxRetries: 0`. Map SDK abort to `GatewayError` with stable public message.

Set OpenRouter gateway `info.provider = "openrouter"`. Prefer recording `response.model` when the API returns it.

Always pass OpenRouter `provider: { zdr: true, data_collection: "deny", require_parameters: true }` on inference calls (verified on free plan 2026-11-03).

- [ ] **Step 3: Provider error mapping**

In gateway catch:
- status 429 → `GatewayError("provider_rate_limited", "...")`
- timeout → `GatewayError("provider_timeout", "...")`
- other API/network → existing `api` / unavailable mapping
Handler maps:
- `provider_rate_limited` → HTTP 429 (distinct `error` from `quota_exceeded`)
- `provider_timeout` → HTTP 504 (or 502 if 504 awkward on Vercel — pick one and test)
- never include upstream raw body or keys in JSON

- [ ] **Step 4: Logging**

After each attempt, log `{ provider, model, duration_ms, status, input_tokens?, output_tokens? }` only.

- [ ] **Step 5: Tests green + commit**

```bash
git commit -m "feat(tutor): TUTOR_* envs, OpenRouter baseURL, timeouts"
```

**Acceptance:** Unit tests cover openrouter/anthropic/openai alias; no references to `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` remain in runtime code; timeout test uses fake timer or aborted mock client; `maxRetries: 0` asserted; OpenRouter path reports provider `openrouter`.

---

### Task 4: Server-side allowlist in handleTutorRequest

**Files:**
- Modify: `packages/tutor/src/server.ts`
- Modify: `packages/tutor/test/server.test.ts`

**Interfaces:**
- Consumes: Bearer token; Supabase Auth user lookup; `isCoachUnlocked`
- Produces: 401 / 403 / continue; **403 before quota and before gateway**

- [ ] **Step 1: Write failing tests**

Cases:
1. No Authorization → 401; quota mock not called; gateway factory not called  
2. Auth resolves non-owner → 403; quota not called; gateway not called  
3. Auth resolves owner → proceeds to quota + gateway (mocked 200)  
4. Body contains `userId: "<owner>"` but token is non-owner → still 403  
5. Invalid token → 401  

Use injectable `resolveUser?: (accessToken) => Promise<{ id: string } | "unauthorized">` for tests. Default: `GET {SUPABASE_URL}/auth/v1/user` with anon `apikey` + Bearer (no service role).

Also add/adjust `RemoteCoach` test: HTTP 403 → distinct client error (not generic `api`).

- [ ] **Step 2: Implement resolve + order**

Order must match design §3. Prefer verifying user **before** `consume_coach_quota`.

- [ ] **Step 3: Run server tests — PASS**

- [ ] **Step 4: Commit**

```bash
git commit -m "feat(tutor): server owner allowlist before quota and provider"
```

**Acceptance:** Unauthorized never invokes provider; non-owner never consumes quota; spoof UUID in body irrelevant.

---

### Task 5: App UI unlock via shared allowlist

**Files:**
- Modify: `apps/mobile/src/core/features.ts` and every `FEATURES.coach` call site (`app/coach.tsx`, Settings server address — confirm no others)
- Test: mobile unit or existing feature tests

**Interfaces:**
- Consumes: current session user id
- Produces: `isCoachUnlocked(userId)` gating; `FEATURES.coach` must **not** become global `true`

- [ ] **Step 1: Expose `userId` from `useCloud()` / `CloudProvider` (`session?.user.id`) — it is not on `CloudValue` today
- [ ] **Step 2: Find all FEATURES.coach usages (`coach.tsx`, Settings) and rewrite to `isCoachUnlocked(userId)`
- [ ] **Step 3: Tests — owner true / other false / logged out false**
- [ ] **Step 4: Commit**

```bash
git commit -m "feat(mobile): unlock Coach UI only for allowlisted user"
```

**Acceptance:** Non-owner builds still show coming soon; owner sees Coach; no global flag flip.

---

### Task 6: Metrics / pricing hygiene

**Files:**
- Create: next free migration under `supabase/migrations/` (confirm number; exploration suggested ~`0010_*.sql`)
- Modify: `finish_coach_call` / `coach_calls` / `coach_daily_stats` as needed; `supabase/checks/usage.sql`
- Ops fallback: SQL snippet in PR body if seed is manual
- Tests: server metrics + RLS/check if migration covered by existing suites

- [ ] **Step 1: Confirm finish_coach_call does not require prices** (already true — do not invent a dependency)
- [ ] **Step 2: Distinguish missing usage from zero**
  - Add `usage_reported boolean` (preferred) **or** nullable token columns; write false/NULL when provider omits usage
  - Test: gateway result without usage still returns 200; metrics do not pretend usage was reported as zero-known
- [ ] **Step 3: Unpriced visibility**
  - Extend `coach_daily_stats` and/or `usage.sql` with `unpriced_calls` (count where price join missed) so `sum(cost_usd)` NULLs are not silently ignored
- [ ] **Step 4: Seed zero price row** matching `gateway.info.provider` (`openrouter`) and pinned model id

```sql
insert into public.coach_model_prices as p (provider, model, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
values ('openrouter', 'xingchen-agi/xing4.0-29b-a4b:free', 0, 0, 0)
on conflict (provider, model) do update set
  input_usd_per_mtok = excluded.input_usd_per_mtok,
  cached_input_usd_per_mtok = excluded.cached_input_usd_per_mtok,
  output_usd_per_mtok = excluded.output_usd_per_mtok;
```

- [ ] **Step 5: Commit migration + tests + docs**

**Acceptance:** Missing price does not fail requests; free row is explicit zeros; unknown models do not get silent $0; missing usage is distinguishable; recorded provider/model match OpenRouter reality.

---

### Task 7: Vercel bundle / entry regression

**Files:**
- Modify if needed: vercel tutor entry env reads
- Test: `packages/tutor/test/vercelEntry.test.ts` + existing bundle script checks

- [ ] **Step 1: Ensure entry reads TUTOR_* only**
- [ ] **Step 2: Run vercel entry + boundary + bundle checks**
- [ ] **Step 3: Commit**

**Acceptance:** Bundle still produces `api/tutor.js` without shipping workspace `.ts` via naked package exports; entry tests green.

---

### Task 8: PR + owner acceptance checklist (no auto-deploy)

- [ ] Open/update implementation PR (separate from docs-only if needed)
- [ ] PR body lists: env rename, pinned model, UUID allowlist, SQL price upsert, acceptance curls
- [ ] Pedro merges
- [ ] Pedro sets Vercel Production `TUTOR_PROVIDER=openrouter`, `TUTOR_API_KEY`, `TUTOR_BASE_URL=https://openrouter.ai/api/v1`, `TUTOR_MODEL=xingchen-agi/xing4.0-29b-a4b:free` (+ optional timeout/referer)
- [ ] Pedro runs price SQL
- [ ] Live checks from design §9

**Acceptance:** GET configured true; anon 401; non-owner 403; owner can complete one coach turn or receive mapped provider error; others still blocked in UI.

---

## Spec coverage self-check

| Spec requirement | Task |
|---|---|
| Server 403 + app allowlist + verified Auth UUID | 2, 4, 5 |
| Clean TUTOR_* + OpenRouter baseURL, no new gateway | 3 |
| Pinned free model + structured outputs verification | 1, 3 |
| Timeout / 429 / safe errors / no transport retry / logging | 3, 4 |
| Privacy minimization + host policy docs | design + PR body; payload already excludes tokens |
| Pricing zero row / no silent unknown $0 / track model / usage_reported / unpriced_calls | 6 |
| RemoteCoach 403 + sanitized errors + SDK maxRetries 0 | 3, 4 |
| Tests matrix | 2–7 |
| Product restrictions / voice out of scope | Global constraints |
| Vercel bundling | 7 |

## Execution handoff

Plan complete and saved under the review path  
`/workspace/ascend-docs/docs/superpowers/plans/2026-11-03-openrouter-owner-coach.md`  
(to be copied into the Ascend repo `docs/superpowers/plans/` when Pedro approves committing docs).

**Do not start coding until:** (1) Pedro approves this revision, (2) UUID provided, (3) Task 1 schema smoke recorded, (4) **Pedro decides on quality-gate failure / alternative**, (5) OpenRouter requests will send `zdr`+`data_collection:deny`+`require_parameters`.

**Repo exploration (2026-11-03) folded in:** Auth today has no UUID; need `/auth/v1/user`; allowlist before quota; sanitize 502 bodies; SDK retries/timeout; metrics under-report + usage-as-zero; `RemoteCoach` 403; FEATURES.coach only coach.tsx + Settings.

For Ascend implementation after approval: Claude Code on Pedro’s machine with Session Card from `claude-session-manager` (solo → Sonnet + appropriate effort unless he asks otherwise).
