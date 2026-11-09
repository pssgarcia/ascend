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
