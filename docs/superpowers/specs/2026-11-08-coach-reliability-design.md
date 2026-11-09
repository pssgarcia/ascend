# Coach P0 reliability — design

Date: 2026-11-08 (America/Sao_Paulo) | Status: approved conditionally by Pedro; verification gates open; not implemented | Baseline: main / #41 (`47e4fe3`)

## Goal and scope

Make recurring Coach failures diagnosable and correctly categorized, align the default model with the model actually benchmarked, and prove the existing request path works across sessions and reply modes. Evolve CoachService → RemoteCoach → `/api/tutor` → OpenAIGateway → validation; do not build a new chat system.

Companion: `docs/superpowers/plans/2026-11-08-coach-reliability-p0.md`. Background generation is an independent approved design in `docs/superpowers/specs/2026-11-08-coach-background-generation-design.md`, approved as Option2, with its companion docs/superpowers/plans/2026-11-08-coach-background-generation.md. Implementation remains a subsequent authorized task. These files are box-only documentation, not repository commits or authorization to change production.

## Audited baseline and evidence limits

Evidence: `/workspace/ascend-docs/review/p0-coach-failure/REPORT.md` and its synthetic reproductions. Repository conventions: existing `docs/superpowers/specs/2026-11-08-coach-conversational-ux-design.md` and companion plan, read at main.

- Production logged five successful requests then three `outcome=api` failures in 176–337ms, not 55-second timeouts. Historical upstream status was discarded, and Vercel Hobby retention prevented recovery of earlier logs.
- Production used `deepseek/deepseek-v4.1-flash`; prior bench used `deepseek/deepseek-v4.1-flash-1017`. Exact committed-bundle reproduction with locked SDK/Zod versions: pinned ID succeeded; unversioned alias returned HTTP402 credit/max-output admission failure.
- High-confidence explanation, not conclusive identification of historical production402: box/production credential identity was not established and upstream status was not retained. Do not claim a fix merely because one synthetic call succeeded.
- `packages/tutor/src/server.ts:159–190` builds the Responses API request and parses via SDK; `:45–60` discards upstream detail during classification; `:398–410` maps errors publicly; `:447–559` handles validation/auth/quota/model/metrics. `gateway.ts:76–103` sends app requests and validates replies.
- Malformed model JSON and SDK Zod bound violations currently escape as500 internal; malformed followUp refinement is502 unparseable. Input JSON/shape failures are separate400 errors.
- `api/tutor.js` is generated from `apps/api/src/vercel-tutor.ts`; SDK/Zod are external at runtime. Prior bench mirrored schemas, used different dependency versions, `responses.create` and a240s timeout: not production equivalence.

## Invariants (release blockers)

- Preserve Contract A, deterministic engine, all progression/load guardrails, evidence checks, completed workouts and explicit confirmed-swap gate. `Sim` with replyContext is not swap consent.
- Empty implementation diff for `packages/tutor/src/rules.ts`, `packages/domain`, owner allowlist and global feature flags. `FEATURES.coach` remains false; no general-user access.
- OpenRouter policy exactly `zdr: true`, `data_collection: "deny"`, `require_parameters: true`; SDK `maxRetries: 0`; no fallback, privacy relaxation or new automatic model retries.
- Keep existing canonical followUp shape, strict structured output, message/analysis bounds, history12×4000, replyContext validation and derived legacy followUpQuestions wire alias.
- Keep `TUTOR_MAX_OUTPUT_TOKENS=16000` in the approved production test configuration. Do not solve admission failure by silently shrinking reasoning/output budget.
- Existing TUTOR_MODEL override remains supported. No env/billing/deploy/rollback action is included. A stale deployed override must be reported, not secretly changed. Verified current production TUTOR_MODEL explicitly contains the unversioned alias, so source-default changes alone cannot fix production; a later approved env rollout must align it.
- No private question/history/context/answer/health content, credentials, tokens or account identifiers in logs, commits, screenshots or benchmark artifacts.

## 1. Model selection and parity

Set `DEFAULT_OPENROUTER_MODEL` to `deepseek/deepseek-v4.1-flash-1017` and OpenRouter-specific default output cap to16000 in server.ts; keep other provider defaults unchanged. `createGateway` continues using trimmed nonempty `TUTOR_MODEL` when provided; empty/whitespace override falls back to pinned default. Do not pin a provider endpoint or add a model fallback.

Log requested model and returned model separately. Distinguish aggregator `openrouter` from endpoint provider (nullable; populate only when the upstream supplies a bounded allowlisted provider name). Do not label every response DigitalOcean without evidence.

Bench imports real `OpenAIGateway.buildParams`, `runCoach`, current contract and locked workspace dependencies. Assert exact outgoing model,16000 token cap, provider policy, Responses API `text.format`, strict schema and prompt version; never hand-maintain a schema mirror. A production default correction is ineffective when an explicit alias override still wins: release evidence must identify effective requested model via logs, not decrypted environment dumps. Pinning also does not guarantee funded capacity.

### Verified configuration / benchmark decision

See `docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md`: production TUTOR_MODEL is present as `deepseek/deepseek-v4.1-flash`, cap16000, timeout55000; production TUTOR_API_KEY is unreadable via targeted sanctioned read, so same-account identity remains unproved. Choose pinned ...-1017 plus16000, tested by the passing concise/conversational benches AND exact committed-bundle/locked-SDK request reproduction. Older8000 rebench produced volume truncation. None of those is an authenticated deployed-route test; do not relabel them. Admission402 depends on available account credits × requested max output and routing/input pricing, not an intrinsic16000 incompatibility. Funded capacity and the exact production route need validation after top-up, with Pedro's go.

## 2. Error taxonomy and public compatibility

Classify sanitized upstream status **before** replacing errors with fixed public messages. Upstream errors must never masquerade as the user's Supabase authentication/allowlist failure.

| Upstream condition | Internal / wire category | Public HTTP | User-safe pt-BR (fixed, no upstream detail) |
|---|---|---:|---|
|OpenRouter402 credit/max-output admission|`provider_billing`|503|Coach temporariamente indisponível. Tente novamente mais tarde.|
|400 except recognized policy failure|`provider_bad_request`|502|Não consegui responder agora. Tente reformular sua mensagem.|
|401 or403 upstream|`provider_auth`|502|Coach temporariamente indisponível. Tente novamente mais tarde.|
|429 upstream|`provider_rate_limited`|429|O Coach está ocupado. Aguarde um pouco e tente novamente.|
|5xx /408 /404 except policy|`provider_unavailable`|502|O Coach está indisponível no momento. Tente novamente mais tarde.|
|recognized400/404 private-provider policy|`provider_policy`|503|O Coach está indisponível no momento. Tente novamente mais tarde.|
|SDK/server deadline timeout|`timeout`|504|O Coach demorou para responder. Você pode tentar novamente.|
|malformed model JSON / no usable parsed output|`unparseable`|502|Não consegui preparar uma resposta confiável. Tente novamente.|
|parsed JSON fails model/runtime Zod schema or bounds / semantic guardrails|`invalid_output`|422|Não consegui preparar uma resposta confiável. Tente novamente.|
|unexpected programming error|`internal`|500|Não foi possível concluir agora. Tente novamente.|

Use fixed English source keys in existing i18n convention, mapped exactly to these pt-BR sentences; do not use provider text as a source key. 401/403 share provider_auth category but operator upstream_http_status distinguishes them. Preserve existing refusal/truncated handling with equally safe localized wording. Every category records requestId, failed_stage, upstream_http_status (null when unavailable), safe numeric upstream_code, category, requested/returned model, endpoint_provider if known, duration_ms, attempt and public_http_status. Parse failures add bounded known issue codes/paths only; internal500 logs known exception class, never raw exception content.

402-specific classification applies to OpenRouter, not arbitrary other providers' undocumented statuses. Preserve current timeout/policy precedence. Other unrecognized SDK numeric statuses retain api classification. SDK rejection carrying SyntaxError or ZodError is interpreted as output failure only inside the model structured-parse boundary, never broadly for request JSON, auth or programming errors. Refusal/truncation keep their existing explicit categories; do not call partial output valid.

Use provider_billing/provider_bad_request/provider_auth/provider_rate_limited in GatewayError and RemoteCoach.SERVER_ERRORS; retain legacy rate_limited for app quota compatibility, not upstream classification. Return502 for upstream401/403 so the app does not sign the user out or claim access is forbidden. Genuine app401/403 continue to mean unauthorized/forbidden. Legacy clients still display safe fixed text, although they may collapse unknown wire codes to api. No response field is removed; requestId is an additive response header. Failed questions retain existing quota-refund/metrics path. No credits purchase, retry loop or user-facing provider-account URL.

## 3. Correlation metadata (not authentication)

New app sends:

| Header | Content / bound |
|---|---|
|`x-ascend-request-id`|fresh random UUIDv4 per HTTP question; reused for its local diagnostic record, not across unrelated sends|
|`x-ascend-app-build`|public version/build descriptor, max64 ASCII characters `[A-Za-z0-9._+-]`; generated from existing Expo app/build metadata, never device/install/user ID|
|`x-ascend-coach-schema`|literal `coach.followup.v1`, representing current wire shape, not prompt version|

RemoteConfig gets optional `requestMetadata: () => { requestId: string; appBuild: string; schemaVersion: "coach.followup.v1" }`. Runtime supplies Expo Crypto UUID and existing expo-constants version/native build metadata; web version plus public bundled build marker when available, otherwise `<version>+unknown`. Missing version is `unknown`. No new dependency, secret, server-URL setting or deployment env is required. Missing metadata callback remains valid for older callers.

Entry generates authoritative requestId when header is missing/invalid; only canonical UUIDv4 is accepted/echoed. Invalid/missing build becomes `unknown`, schema becomes `unknown` unless recognized; log no raw rejected header value. These labels are untrusted diagnostics, never access controls. Return `x-ascend-request-id` on every POST response, including rate-limit/invalid-body/unauthenticated exits. Add `Cache-Control: no-store`; avoid including IDs in publicly cached response bodies. Do not forward auth/header metadata into prompt or provider request.

RemoteCoach retains requestId and public category on a failed GatewayError for diagnostics without displaying the ID in normal chat text. A local bounded diagnostic record may include category/status/requestId/build only; no console dump of requests or exceptions. Network exceptions have category network/api and no fictitious upstream HTTP status.

## 4. Structured stage logging and redaction

Keep existing `coach_call` aggregate event compatible. Add a typed request-scoped observer with an allowlist serializer; no generic console.error(error), spread-error object, request object or raw provider body.

Lifecycle `event=coach_stage`, `phase=start|end|error|skipped`; request event `coach_request_end` exactly once. Stage names:

`request_received`, `request_validate`, `auth`, `quota`, `context_engine`, `prompt_build`, `provider_request`, `provider_response`, `parse`, `runtime_validate`, `semantic_validate`, `normalize`, `response`, `quota_finalize`.

- Entry owns receipt/body/rate limiting and final HTTP response. Handler owns validation/auth/quota. runCoach owns engine and validation. Gateway owns prompt build/provider/structured parse. normalize means server wire shaping/question dedupe; client display normalization is a separate local event, not a claimed server stage.
- Each executed stage has one terminal record; early exits mark subsequent stages skipped, or omit unstarted stages with terminal `failed_stage` identifying exit. Never claim a provider call on pre-provider failures. Existing semantic repair uses `attempt=2` in the same request, not a new transport retry.
- All records: `requestId`, `stage`, `phase`, `elapsed_ms` since receipt, stage `duration_ms` on termination, `outcome`. HTTP terminal record adds `public_http_status`, `error_category`, `failed_stage`, `attempts`. Start timing before body/auth/quota, unlike current model-only latency; retain old latency field semantics in aggregate event.
- Optional bounded fields: `aggregator`, `requested_model`, `returned_model`, `endpoint_provider`, `upstream_http_status`, known upstream numeric `upstream_code`, `error_category`, `exception_class` (closed known class enum), `attempt`, public app build/schema labels, known validation issue paths/codes, prompt version, token counts and reported cost. No charge estimate passed off as actual cost.
- Capture HTTP status in an injected SDK fetch observer before SDK parsing/classification. It must not read/clone/log response bodies or change SDK transport/retry behaviour. SDK catch then extracts allowlisted numeric status/code and known metadata `limit_source` enum (`openrouter_credits|key_limit|unknown`) and classifies. Never log free-text upstream message, URLs, previous_errors arrays, provider account/key hashes or arbitrary metadata.
- HTTP header arrival is `provider_response`; parse span covers body JSON consumption plus SDK structured parsing, ending on parsed output or a parse exception. Its timing is labelled honestly, not “pure Zod time.” Observer is per request/attempt to prevent cross-request leakage on concurrent Fluid instances.
- Validation issues max10; paths are schema property names/indexes from a closed field set, never arbitrary record keys or values. Store codes such as `too_big`, `invalid_type`, `custom`, not Zod issue messages that may interpolate data. Unknown keys become `unknown_field` rather than logging their spelling.
- Emit operator provider failures at error level; terminal failure category remains in metrics. Do not depend on runtime error clusters seeing caught info-level errors.
- Logging/metrics persistence failure must not change a successful model answer; use best-effort safe events. Auth checks, quota and owner gates themselves remain fail-closed.

Redaction tests inject a synthetic API-key string, bearer JWT, email, private note, URL/account hash, model answer and newline-bearing error/header. Assert NONE appears in serialized logs or public failures; assert status/category/known issue codes/requestId still do.

## 5. Deadline handling

Keep current60s function configuration and55s per-call default; do not increase production duration in this PR. Add a shared total execution deadline propagated from the entry. Use60s configured ceiling from request receipt, or earlier platform deadline when supported by installed @vercel/functions, reserving3s for shaping/finalization. Explicit smaller TUTOR_TIMEOUT_MS remains respected. Each provider attempt uses `min(configuredTimeoutMs, remainingBudgetMs)`; do not start with nonpositive remaining budget.

Existing semantic repair remains allowed only by its current30s gate AND remaining total deadline; it receives only remaining time, never a fresh55s past function termination. No extra repair is introduced for schema/parse/admission errors. If remaining time is exhausted, return timeout and finalize quota; no model retry. Test using a fake clock, not minute-long waits. Source constant ties fallback60s budget to tested vercel.json maxDuration to prevent drift.

## 6. Verification and evidence

Automated matrix must exercise actual server and SDK parse path (mock HTTP, not only pre-parsed ScriptedGateway output):

- Existing chat ordinary reply; closed quick answer; Responder open reply; closed-question free text; fresh new session; first message in empty session; null/open/closed followUp.
- Old request without headers/replyContext; old-client legacy followUpQuestions wire parse; old stored chats unchanged; selectedOption mismatch400 and no provider call.
- Model invalid JSON, missing fields, >700 message, overlong question/options, duplicate/empty/single closed option, invalid kind/options pairing, refusal/truncation and semantic guardrail failure. No fabricated load/lab allowed through.
- Upstream400/401/402/403/429/5xx/timeout; data-policy404; connection failure; unexpected bug500. Assert public HTTP/category/pt-BR copy/operator stage and no upstream text leakage.
- Distinct app401/403, quota429, input400/413 and entry rate limiting; exactly one correlated terminal request event even for these exits. No transport retries; existing semantic repair bounded and privacy-preserving.
- Concurrent requests have isolated IDs/stage/model metadata. Logger failure doesn't fail success. Shared deadline covers auth, quota, first call, optional repair and parse.

Full tutor/mobile tests, typechecks, generated-bundle drift test, protected diffs and web secret boundary check. P0 before/after evidence is the same synthetic error state/log table and pt-BR screen, not a claimed P1/P2 redesign. Device smoke must cover existing/new sessions and Responder; mark unavailable device checks pending.

### Explicitly gated real-production-path smoke

Create `scripts/smoke-coach-production.mjs` and offline tests. Default mode is dry-run/no network; live requires both `--execute` and `--approved-run-id=<operator record>` after Pedro explicitly authorizes this target/date/scenario count/budget. CLI flags alone do not grant permission. No CI/live default. Entry must be actual deployment `/api/tutor`, using normal allowlisted owner auth, not direct OpenRouter. Use ASCEND_PUBLIC_BASE_URL/explicit target argument; never hardcode or expose a URL setting to end users.

Inputs: environment-provided short-lived owner access token via approved secure mechanism (never CLI argv, file artifact or printed); repository synthetic context only. Token authenticates owner; body has no real training history or user identifiers. Normal quota/call metrics are production writes: authorization must cover them. Live target must be the exact HTTPS origin/path named in the approval; reject URL credentials/query-token parameters and redirects, especially cross-origin redirects, before attaching Authorization. No service key, bypass, special production fixture route or feature enablement.

Approved run executes4 POSTs sequentially: empty-session initial; same synthetic conversation's closed-option answer with metadata; Responder free answer to a labelled synthetic prior open question; separate new session first message. Histories are client-supplied synthetic fixtures; label forced followUp context rather than claiming the model naturally chose it. Validate actual returned followUp/null and derive any natural closed answer when available. Report schema/guardrail/wire acceptance, requestId/effective model, statuses/durations/tokens/reported cost and safe failures; no raw answer/context/Authorization logging. Stop on first unexpected failure or exhausted quota/budget; no automatic re-call of a failed generation.

Proposed approval budget ceiling $0.05 and maximum4 POSTs; operator must approve both. Enforce conservative per-call reserved cost from approved model/provider price upper bounds and input/output token ceilings before each call, reserving for both permitted semantic attempts (including repair input) per POST; stop when worst-case next call would exceed remaining budget. If reliable upper bound is unavailable, refuse live execution. Do not lower16000 cap or privacy policy to fit budget. No empirical cost guarantee from post-call usage alone. Provider-failure matrix is mocked, never manufactured in production by changing keys/billing or forcing outages.

Production evidence must show multiple successful old/new/reply scenarios with effective pinned model, not one200; record exact deployment/build and outstanding limitations. A successful smoke cannot establish week-long stability or funded capacity indefinitely.

### Post-top-up real call validation (operator gate)

After the correct production account/key is mapped and Pedro confirms its credits were topped up, obtain explicit go for ONE synthetic owner-auth deployed `/api/tutor` call with effective ...-1017 /16000. Read sanitized requestId/model/cap/status/parse logs and actual usage. If402 or any failure remains, stop and diagnose; no auto repeat. This call is separate from later approved multi-scenario smoke and makes normal production quota/metrics writes. Do not recharge, change env or run it while editing docs.

## Acceptance and stop conditions

- Default model and OpenRouter cap pinned to ...-1017 /16000; override supported; explicitly configured production override must be aligned only in a separately approved rollout; identity/deployed execution gates from docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md completed.
-402/400/401/403 distinguishable by category and upstream status to operators, safe Portuguese UI; no incorrect sign-out on upstream auth failures.
- Every failure has requestId + actual failing stage + sanitized status/category/duration; parsing/validation failure is not generic500.
- Matrix passes, actual bundle rebuilt, protected engine/access/privacy diffs empty; quota semantics preserved.
- Production smoke/native checks either explicitly approved and evidenced or clearly pending. Do not call production resolved from mocks/pinned direct-model success.
- Stop on access refusal, required credential/config/billing change, unexpected private data in artifacts, schema/Contract A regression, incompatible legacy clients or missing live authorization. No auto-merge/deploy/rollback.

## Sequencing P1/P2

Recommend **separate PR after P0**: P0 model/error/observability/deadline + reliability evidence first; then P1 question-focused concision and non-repetition between message/highlights; then P2 conclusion → action → applied state → question → expandable details. P1/P2 can share a focused UX PR if independently reviewable, but must not obscure P0 diagnosis. Preserve critical warnings and differentiate proposed/applied swap states. Background persistence is a separate approved design/workstream, not silently bundled into P0.

Pricing, per-user usage limits, OpenRouter auto top-up and balance alerting: PENDING decision (Pedro, 2026-11-08), out of scope here.
