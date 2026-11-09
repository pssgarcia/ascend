# Coach reliability — implementation evidence (P0, then background generation)

Branch `fix/coach-reliability` (work done on `fix/coach-reliability-impl`, fast-forward pushed to it). Specs and plans:
`docs/superpowers/specs/2026-11-08-coach-reliability-design.md`, `…-coach-background-generation-design.md`,
`…-coach-reliability-verification-facts.md`; plans `docs/superpowers/plans/2026-11-08-coach-reliability-p0.md`,
`…-coach-background-generation.md`. Synthetic data only; no paid model call, no env/billing/deploy/migration was applied.

## Status table

| Item | Status |
|---|---|
| Baseline | `main` @ `47e4fe3` + docs commit `d9c24a7`. tutor 201/202 (the one failure was `api/tutor.js` "stale" only because Windows `core.autocrlf` checks the committed bundle out as CRLF; regenerating gives the same content). |
| P0 default model/cap | `DEFAULT_OPENROUTER_MODEL = deepseek/deepseek-v4.1-flash-1017`, OpenRouter default `max_output_tokens = 16000` (floor 8000 / cap 32000 and `TUTOR_MODEL`/`TUTOR_MAX_OUTPUT_TOKENS` overrides unchanged; other providers' defaults unchanged). |
| **Production override caveat** | Verified in the facts doc: production `TUTOR_MODEL` explicitly holds the unversioned alias, so this source change does **not** pin production. A separately approved env change must set it to `deepseek/deepseek-v4.1-flash-1017` (or remove it). Not done here. |
| Error taxonomy | 402→503 `provider_billing`; 400→502 `provider_bad_request`; 401/403→502 `provider_auth` (never an app sign-out); 429→429 `provider_rate_limited`; 5xx/408/404→502 `provider_unavailable`; policy 400/404→503 `provider_policy`; timeout→504; malformed JSON→502 `unparseable`; Zod shape/bound/refine→422 `invalid_output`; bug→500 `internal`. App 401/403/quota 429 unchanged. |
| Structured logs | `event=coach_stage` per stage + one `coach_request_end` per request: requestId, stage, phase, elapsed/duration, model (requested vs returned), aggregator, endpoint provider (nullable), upstream HTTP status + numeric code + known limit source, category, closed exception class, known validation issue paths/codes (max 10), tokens/cost. Allowlist serializer; no free text. |
| Deadline | One shared budget: receipt + 60 000 ms (or earlier platform deadline) − 3 000 ms; each attempt gets `min(55 s, remaining)`; no attempt starts after it; semantic repair gets only the remainder. `maxRetries: 0`, no new retry. |
| Production smoke | `scripts/smoke-coach-production.mjs`: offline-tested, **dry-run by default**. **Live evidence: PENDING** (needs Pedro's explicit target/date/scenarios/budget approval; the script refuses without it). |
| Operator gates still open | key↔account mapping, Fluid/duration/cancellation facts, production env alignment, post-top-up single owner call (see verification-facts doc). None attempted. |

## Reproduced failure stages (all through the real SDK parser with a mocked transport)

`packages/tutor/test/reliability.test.ts` and `entry.test.ts` reproduce, with the real `openai` SDK and the real Vercel entry:
upstream 400/401/402/403/429/500/502/503/404-policy/404-other, network failure, SDK timeout, malformed JSON, a 701-character
message, an over-long question, >4 options, a missing field, a wrong type, one/duplicate/empty closed options, refusal,
incomplete (truncated), empty output, an injected `TypeError`, the single semantic repair (attempt 2), and a failed
call-log write. Each asserts the public status/code/text, the operator log line (stage, upstream status, category), the
number of transport calls (at most one, two only for the existing repair) and that no upstream text or secret appears.

### Redacted log table (synthetic, from `entry.test.ts`)

| requestId (synthetic) | stage | phase | upstream_http_status | category | public |
|---|---|---|---:|---|---:|
| 0b7d…7a21 | provider_response | error | 402 | provider_billing | 503 |
| (other req) | provider_response | error | 401 | provider_auth | 502 |
| 0b7d…7a21 | response (terminal) | error | — | provider_billing, failed_stage=provider_response | 503 |

## Tests actually run (this execution)

| Command | Result |
|---|---|
| `npm test -w @ascend/tutor` | 16 files, 300 tests pass |
| `npm test -w @ascend/mobile` (jest, hidden-dir workaround below) | 35 suites, 232 tests pass |
| `npm run typecheck -w @ascend/tutor`, `-w @ascend/mobile` | clean |
| `npm run build:web -w @ascend/mobile` | exported; `check-web-bundle: 3 files clean` (no server code/secret in the web bundle) |
| `npm run bundle:vercel-tutor` | regenerated `api/tutor.js`; `vercelEntry` drift test passes |
| `git diff main -- packages/tutor/src/rules.ts packages/domain packages/tutor/src/owner.ts` | empty; `FEATURES.coach` is still `false` (`apps/mobile/src/core/features.ts`) |
| `node scripts/smoke-coach-production.mjs` (no flags) | dry-run plan, zero network |

Note: the worktree lives under `.claude/` (a hidden directory), where jest's `testMatch` glob (dot:false) matches nothing. Tests
were run with an equivalent config using `testRegex`; normal checkouts run `npm test -w @ascend/mobile` unchanged.

## Device checklist for Pedro (Jest/web cannot prove native keyboard or persistence)

1. Existing chat: send an ordinary message and a quick (closed) answer; replies stay in that chat.
2. Responder: answer an open question; your text is the message and the question is not re-sent as yours.
3. New session: first message in an empty chat.
4. Temporary-unavailable state (only possible against a controlled failing server/preview): fixed Portuguese text, "Tentar de novo", no sign-in prompt.
5. A real signed-out state still asks to sign in.

---

# Background generation (Option 2, Supabase mailbox) — implemented, NOT deployed

Everything below is code and tests in the branch. **Nothing was applied**: the migration is a file only, no env var, service key, cron,
deploy or live call was touched.

## What exists

| Piece | Where |
|---|---|
| Migration (tables, RLS, guard trigger, service-role-only RPCs, purge) | `supabase/migrations/0014_coach_generations.sql` (idempotent; **not applied**) |
| Wire protocol (client-safe) | `packages/tutor/src/generationProtocol.ts` |
| Handlers, worker, fingerprint, route parser | `packages/tutor/src/generations.ts`; RPC repository + PostgREST adapter `generationRepository.ts` |
| Vercel catch-all + shared scope | `apps/api/src/vercel-tutor-generations.ts`, `coachHttp.ts` → generated `api/tutor/[...path].js`; `vercel.json` `api/tutor/*.js` maxDuration 60 |
| Store (merge-by-id, checked commit, subscribe, intents, tombstones, protected retention) | `apps/mobile/src/core/coachChats.ts` |
| HTTP client, app-level coordinator (poll/backoff/jitter, replay, deliver, ACK, retry, tab lease) | `coachGenerationClient.ts`, `coachGenerationCoordinator.ts`; started by `AppProvider`, not by `Coach.tsx` |
| Screen | `Coach.tsx` subscribes to the store; background transport only when the server reports `generations: true` |

Semantics honoured: POST validates → authenticates → one atomic accept (unique key chat+userMessage, one quota ticket, per-chat single
active attempt) → 202 `{generationId}`; the model run is an already-invoked promise registered with `waitUntil` **before** the 202 and never
reads a client signal (a test greps for it); `deadline_at = start + 60 s + 5 s`; expired pending/processing reads as
`failed(generation_expired)` on every GET and in `coach_gen_purge`; late/duplicate finishes are fenced; ACK clears the result only after the app saved
it; 7-day result TTL, 30-day metadata; owner-only SELECT, no client writes; retry is an explicit persisted user action naming the failed id.

## Tests actually run

| Command | Result |
|---|---|
| `npm test -w @ascend/tutor` | 17 files, 351 tests (generation API/worker: `generationApi.test.ts`, 50) |
| `npm test -w @ascend/supabase` | 4 files, 133 tests on PGlite: `coach-generations.test.ts` (33: constraints, races, lease, retry chain, ack/TTL/purge, RLS/grants, guard, idempotent migration) and `coach-generation-stack.test.ts` (13: real handlers + worker over the real SQL) |
| mobile jest (testRegex workaround) | 37 suites, 270 tests: `coach-generations.test.ts` (32: persistence order, cadence, recovery, ack ordering, retry, isolation, lease, store), `coach-generation-navigation.test.tsx` (6: leave/return screen) |
| typecheck tutor/mobile/api/supabase | clean |
| `npm run build:web -w @ascend/mobile` | `check-web-bundle: 3 files clean` (now also rejects the service key name and `coach_gen_*`) |

PGlite is a single connection: "concurrent" cases prove idempotency/constraints, **not** parallel lock timing. Real Postgres concurrency, the
Vercel catch-all coexisting with `api/tutor.js`, `waitUntil` surviving a real disconnect, and the 8 device scenarios are **not run** (they need
the gated preview/production steps below).

## Rollout gates still open (nothing here is authorized by this branch)

1. Pedro's manual OpenRouter key/account mapping and top-up; align `TUTOR_MODEL` override to `...-1017`.
2. Verify Fluid/duration/cancellation in the Vercel dashboard; verify the catch-all route and a real disconnect in an authorized preview.
3. Apply `0014` (SQL editor), store `SUPABASE_SERVICE_ROLE_KEY` as a server-only secret, schedule `select public.coach_gen_purge(200)` hourly.
4. Only then set `COACH_GENERATIONS=1` (the plain flag `GET /api/tutor` reports as `generations`; the app picks its transport from it before its first send).
   Without it the app keeps the synchronous path unchanged. Rollback = unset the flag; existing ids stay pollable/ackable until TTL.
5. Physical-device run of the 8-case checklist (plan Task 5) with redacted evidence.
