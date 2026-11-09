# Coach P0 reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Ascend override: coordinator hands the reviewed plan to Claude Code on Pedro's connected computer, not a cloud implementation agent. Load claude-session-manager and obtain the implementation handoff first. Pedro approved the P0 design conditionally; this is the finalized documentation plan, not authorization to mutate env/billing/deploy/data during this verification task. Read docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md first.

**Goal:** Pin the benchmarked default, distinguish provider admission/auth/request failures, correlate every stage safely, and verify existing/new/reply conversations through the real contract.

**Architecture:** Preserve the existing synchronous tutor path and structured output. Add a small server observability boundary, additive client request metadata, scoped model-parse classification and shared execution deadline. Background generation and P1/P2 UX are separate changes.

**Tech Stack:** TypeScript, Zod4, locked OpenAI SDK, OpenRouter Responses API, Vercel Web Handler/@vercel/functions, Expo/RN, Vitest, Jest, npm workspaces.

## Global Constraints

- Spec: companion `docs/superpowers/specs/2026-11-08-coach-reliability-design.md`; baseline main/#41 (`47e4fe3`). Recheck main before execution; reconcile changed paths instead of blindly applying old line numbers.
- Default `deepseek/deepseek-v4.1-flash-1017` + OpenRouter default output cap16000; trimmed nonempty TUTOR_MODEL override still wins. Current production override is confirmed unversioned: source-only default fix is insufficient; report required separately approved alignment.
- OpenRouter: `zdr: true`, `data_collection: "deny"`, `require_parameters: true`; `maxRetries: 0`; no model/provider fallback or new transport retry.
- Contract A, progression/load guards, explicit swap confirmation, owner allowlist, quota/auth, legacy chats/wire alias unchanged. `FEATURES.coach` remains false.
- Empty implementation diff for `packages/tutor/src/rules.ts`, `packages/domain`, owner list and global feature flags.
- Approved test output cap16000; existing function60s, default call55s; reserve3s of total invocation budget. No env/billing/deploy/rollback changes.
- Never log private input/output, request bodies, tokens, keys, account URLs/hashes, user IDs/IPs or unrestricted error objects. Synthetic fixtures only.
- No Co-Authored-By/agent trailers; explicitly stage task files. No reset/force-push. Local commits below are future implementation checkpoints, not actions executed while authoring this plan.
- Commands run in PowerShell at confirmed repo location (normally `C:\dev\ascend`); separate commands, check `$LASTEXITCODE` after each. Stop on baseline failures/unexpected tracked edits.

---

## File and interface map

Modify:
- `packages/tutor/src/server.ts`: default model, scoped SDK classification/parse handling, stages, deadline, safe public mapping.
- `packages/tutor/src/gateway.ts`: provider categories, safe optional requestId/status diagnostics, RemoteConfig.requestMetadata, request headers and named server errors.
- `packages/tutor/src/model.ts`: optional ModelExecution context on ModelGateway.generate; never add tracing fields to provider prompt/request schema.
- `packages/tutor/src/ask.ts`: engine/schema/semantic stage observation and remaining-budget propagation on both existing attempts.
- `apps/api/src/vercel-tutor.ts`: request correlation from receipt, entry errors, total deadline, response headers and terminal event.
- `apps/mobile/src/core/runtime.ts`: UUID/build/schema metadata callback for RemoteCoach.
- `apps/mobile/src/i18n/pt.ts`: fixed safe translations for all categories in design section2.
- `api/tutor.js`: regenerate only, never edit manually.
- Existing tutor `test/{gateway,server,remote,contractA,vercelEntry}.test.ts`; existing mobile `test/coach.test.tsx`.

Create:
- `packages/tutor/src/observability.ts`: server-safe event type, correlation/header sanitizer, allowlist serialization and no-throw observer factory. No model/user content accepted by interface.
- `packages/tutor/test/observability.test.ts`: schema/redaction/stage isolation tests.
- `packages/tutor/test/reliability.test.ts`: HTTP-mocked actual SDK parser + handler matrix; fake clock deadline tests.
- `apps/mobile/src/core/coachRequestMetadata.ts` and `apps/mobile/test/coach-request-metadata.test.ts`: public build/UUID metadata, no device identifier.
- `scripts/smoke-coach-production.mjs` and `packages/tutor/test/productionSmoke.test.ts`: dry-run-first operator smoke, no live test in CI.
- Evidence index under `docs/superpowers/review/2026-11-08-coach-reliability/`; no raw tokens/provider-account/private content.

Locked interfaces (all additions optional for existing callers):

```ts
// gateway.ts
// GatewayError.code adds:
// provider_billing | provider_bad_request | provider_auth | provider_rate_limited
export type CoachRequestMetadata = {
  requestId: string;
  appBuild: string;
  schemaVersion: "coach.followup.v1";
};
// RemoteConfig adds requestMetadata?: () => CoachRequestMetadata
// GatewayError adds optional safe diagnostics after existing spent argument:
// { requestId?: string; httpStatus?: number }

// observability.ts: server-only observer data; code definitions include the
// stage/phase/category closed enums from design section 4, never free text.
export type CoachObserver = (event: CoachStageEvent) => void;
// createCoachObserver(input: {requestId:string; now:()=>number;
//   startedAtMs:number; sink:(line:string)=>void}): CoachObserver
// sanitizeRequestMetadata(headers: Headers, nextId:()=>string):
//   {requestId:string; appBuild:string; schemaVersion:string}

// model.ts
export type ModelExecution = {
  observer?: CoachObserver;
  attempt: number;
  deadlineMs?: number;
};
// ModelGateway.generate(req: TutorRequest,
//   execution?: ModelExecution): Promise<ModelResult>
// OpenAIGateway.buildParams(req: TutorRequest) stays content-equivalent.

// ask.ts — preserve third-argument fake-clock callers
// runCoach(gateway, question, now = Date.now,
//   options: {observer?:CoachObserver; deadlineMs?:number} = {})
// handleTutorRequest opts adds observer?, requestId?, deadlineMs?.
```

Observer shape uses only the exact design allowlist. `error_category`, stage and issue codes are closed enums; upstream_code numeric only; returned/requested model strings max128, restricted identifier alphabet; unknown endpoint provider → null. Drop all other fields at serialization even when passed by an unsafe cast.

## Task 0: Baseline, failing reproducer and evidence boundaries

**Files:** read existing source/tests and REPORT; create evidence README. Consumes current main, no product modifications yet.

- [ ] Confirm repo and clean tracked baseline: `git status --short`; `git log -1 --oneline`; `git branch --show-current`. Do not change branch or overwrite work without coordinator direction.
- [ ] Record outstanding account/Fluid/deployed-function gates from docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md; do not claim account identity from missing decrypted secret. Read `REPORT.md` and companion design, specifically the distinction between reproduced402 and historical inferred402. Read current server/gateway/ask/entry and lockfile; do not access provider credentials.
- [ ] Run `npm test -w @ascend/tutor`, `npm test -w @ascend/mobile`, both workspace typechecks. Record actual exits/counts.
- [ ] Add README table: baseline revision, reproduced stages/categories, dependency versions, no production/native evidence yet, authoring vs execution status.
- [ ] Keep synthetic402 fixture free of copied upstream account links. Use message `Synthetic upstream credit admission failure`; assert public message never equals it.

## Task 1: Pin default and classify upstream errors (TDD)

**Files:** server.ts, gateway.ts, pt.ts; tutor gateway/server/remote tests and mobile coach error test.
**Consumes:** existing error boundary. **Produces:** exact provider public categories; old categories untouched.

- [ ] Add default-selection assertion and override controls, plus buildParams max_output_tokens16000 by default for OpenRouter, explicit token override test and unchanged other-provider defaults:

```ts
expect(DEFAULT_OPENROUTER_MODEL).toBe("deepseek/deepseek-v4.1-flash-1017");
expect(createGateway({ TUTOR_PROVIDER: "openrouter", TUTOR_API_KEY: "synthetic" })
  .info.model).toBe("deepseek/deepseek-v4.1-flash-1017");
expect(createGateway({ TUTOR_PROVIDER: "openrouter", TUTOR_API_KEY: "synthetic",
  TUTOR_MODEL: "  allowed-test-override  " }).info.model).toBe("allowed-test-override");
```

- [ ] Parameterize upstream400/401/402/403/429/503/timeout and policy404. Mock SDK transport, not real provider. Expect design's exact HTTP/wire-code pairs;402→503 provider_billing; upstream401/403→502, never app sign-out/forbidden. Add genuine app401/403/quota429 controls.
- [ ] Run `npm test -w @ascend/tutor -- test/gateway.test.ts test/server.test.ts test/remote.test.ts`; expect failure on old default/category conflation.
- [ ] Change model constant and OpenRouter-specific output default16000 only; preserve override normalization and other providers' defaults. Extend GatewayError union, server PUBLIC_ERRORS and RemoteCoach.SERVER_ERRORS. Make `classifyProviderError(e, provider?)` provider-aware, preserving timeout/policy precedence. Core branch contract:

```ts
if (provider === "openrouter" && status === 402)
  return new GatewayError("provider_billing", "The coach is temporarily unavailable");
// After current data-policy400/404 handling:
const code = status === 400 ? "provider_bad_request"
  : status === 401 || status === 403 ? "provider_auth" : undefined;
if (code) return new GatewayError(code, code === "provider_bad_request"
  ? "The coach could not answer now; try rephrasing your message"
  : "The coach is temporarily unavailable");
// Upstream429 -> provider_rate_limited; app daily quota retains existing rate_limited.
```

- [ ] Localize fixed English source keys to the exact pt-BR table in design section2 (temporary unavailable, rephrase, busy, unavailable, timeout, unreliable output, generic failure); never copy upstream text. Use upstream401/403 category provider_auth and retain their distinct numeric operator status. Render via existing errorText; do not change error UI hierarchy.
- [ ] Re-run focused tests, then full tutor + mobile coach tests. Confirm no new SDK transport attempt on any upstream error, failed-call refund still closes existing quota ticket.
- [ ] Review/stage explicit changed files; local checkpoint message: `fix: pin coach model and distinguish provider admission failures`.

## Task 2: Scoped structured parsing failures and total deadline (TDD)

**Files:** server.ts, ask.ts, model.ts; create reliability.test.ts; existing contractA tests.
**Consumes:** new taxonomy. **Produces:** parse/output failures never generic500; bounded ModelExecution per attempt.

- [ ] Build a mock OpenAI fetch returning HTTP200 Responses API message with output_text set to invalid JSON, then valid JSON with701-character message, then closed followUp with one/duplicate option. Use locked actual SDK `responses.parse`; do not pre-parse fixture in ScriptedGateway. Expected: syntax502 unparseable; every model Zod shape/bound/refine failure422 invalid_output. Unexpected injected programming TypeError remains500 internal.
- [ ] Add refusal/truncated controls, wrong/missing parsed output, and engine-conflict semantic controls. Run `npm test -w @ascend/tutor -- test/reliability.test.ts test/contractA.test.ts`; verify failing classification assertions.
- [ ] Scope handling to gateway structured parse + runCoach runtime validation. SDK SyntaxError → fixed unparseable; SDK ZodError and failed runtime TutorOutputSchema.safeParse → fixed invalid_output. Never include exception.message/issue values publicly. No repair on schema/JSON failure; keep existing semantic repair conditions and guardrails.
- [ ] Add fake-clock cases: auth/quota consumed budget; first attempt at55s; semantic repair begins at29s with only remaining total budget; no attempt starts after deadline; platform deadline earlier than configured fallback wins. Assert retries0 throughout. Use injected now/deadline/timeout stubs, not real sleep.
- [ ] Add optional ModelExecution argument; gateways enforce remaining timeout per generate. Entry deadline is receipt+60000ms or earlier platform deadline minus3000ms reserve. Keep minimum/maximum output-token handling unchanged. Repair passes attempt2 and SAME deadline, not a new55s budget.
- [ ] Run focused tests plus `npm run typecheck -w @ascend/tutor`. Review empty protected diff. Local checkpoint: `fix: classify coach output failures and bound invocation deadline`.

## Task 3: Safe stage observer and upstream evidence (TDD)

**Files:** create observability.ts / observability.test.ts; server.ts, ask.ts, model.ts, vercel-tutor.ts; server/gateway/vercelEntry tests.
**Consumes:** ModelExecution. **Produces:** per-request sanitized spans, HTTP evidence captured before classification, exactly one terminal event.

- [ ] Define test matrices from design section4 for success, pre-body/rate-limited400/413/429, auth/quota failures, prompt failure, network failure, upstream402, SDK parse failure and semantic repair. Assertions: no provider event for early exits; failed_stage exact; terminal request count1; attempt2 only existing semantic repair.
- [ ] Add concurrency test with interleaved two requests returning different HTTP/model outcomes; assert each serialized event retains its own requestId/attempt and no global mutable trace.
- [ ] Add hostile string corpus `synthetic-secret-key`, fake bearer JWT, `private@example.invalid`, private training note, account URL/hash and injected newline. Put values in unknown metadata, upstream messages, validation values and unknown paths. Assert none survives allowlist serialization:

```ts
const serialized = lines.join("\n");
for (const forbidden of sensitiveCanaries) expect(serialized).not.toContain(forbidden);
expect(lines.map(JSON.parse)).toEqual(expect.arrayContaining([
  expect.objectContaining({ stage: "provider_response", upstream_http_status: 402 }),
]));
```

- [ ] Run `npm test -w @ascend/tutor -- test/observability.test.ts test/reliability.test.ts`; expect missing event/redaction assertions to fail.
- [ ] Implement event allowlist/types and safe serializer first. Sink exception is swallowed; event emission cannot fail user success. Keep auth/quota validation failures fail-closed. Use known issue paths/codes only and max10 issues.
- [ ] Thread observer without adding tracing to TutorRequest's provider content. SDK fetch observer records HTTP status/header-arrival stage without body clones/reads. Gateway catch emits safe status/numeric code/known limit_source before classifyProviderError discards upstream error. Structured parse span ends on return/error; no raw exception dump. Separate requested/returned model and nullable endpoint provider.
- [ ] Entry owns timing from receipt, rate-limit/body errors, Cache-Control:no-store, requestId response header and terminal-once guard; handler/runCoach own their documented stages. Existing coach_call aggregate retains meaning; record total elapsed separately.
- [ ] Emit quota_finalize outcome in existing waitUntil best-effort path, not as durable generation. Assert log persistence failure cannot turn200 into failure.
- [ ] Run focused/full tutor tests and typecheck. Local checkpoint: `feat: trace coach stages with redacted upstream diagnostics`.

## Task 4: Client request metadata and safe errors (TDD)

**Files:** gateway.ts, runtime.ts, new coachRequestMetadata.ts and its test; remote.test.ts, mobile coach.test.tsx; pt.ts only if Task1 did not add translation.
**Consumes:** new categories and requestId response header. **Produces:** three diagnostic request headers; no prompt/auth semantic changes.

- [ ] Add RemoteCoach tests: callback metadata produces x-ascend-request-id/build/schema; body remains ONLY request/context/history/optional replyContext; access token stays solely authorization header. Legacy config without callback works. Metadata must never enter provider params/history.
- [ ] Header sanitizer tests: valid UUIDv4 accepted; malformed/oversized/newline input replaced by server random ID and unknown labels without logging raw value; missing headers supported. Existing early errors all echo canonical requestId.
- [ ] Metadata helper tests: deterministic injected UUID, Expo native app/build versions, web app version+unknown fallback; no install/device/email/id/token; sanitize build to64 safe ASCII characters. Use existing expo-constants/expo-crypto only.
- [ ] Mobile tests: upstream402 shows Portuguese temporary unavailable;401/403 provider_auth category does not set rejectedLogin; real app401 still asks sign-in. Responder request carries only user answer with current replyContext unchanged.
- [ ] Run `npm test -w @ascend/tutor -- test/remote.test.ts`; `npm test -w @ascend/mobile -- coach-request-metadata`; `npm test -w @ascend/mobile -- coach.test.tsx`; verify failures then implement optional callback and bounded safe diagnostics. Do not persist exception/request bodies in local diagnostic records.
- [ ] Re-run focused tests and both typechecks. Check old-client unknown-code safe-text behaviour and legacy alias. Local checkpoint: `feat: correlate coach requests across client and server`.

## Task 5: Reliability matrix through production code (TDD)

**Files:** reliability.test.ts; existing server/remote/contractA tests and mobile coach.test.tsx. Evidence README.
**Consumes:** complete P0 boundaries. **Produces:** executable regression matrix, no live network.

- [ ] Parameterize session matrix: existing conversation ordinary answer; closed option; Responder open answer; closed free text; separate new session; empty first message. Each uses null/open/closed returned followUp. Assert question never sent as user's message, association preserved, no duplicate user message, original session target unchanged.
- [ ] Exercise malformed/absent replyContext, selectedOption mismatch, old request headers omitted, old-client wire parse and legacy local chat read. Invalid request makes zero provider calls.
- [ ] Run SDK HTTP failure matrix400/401/402/403/429/500/502/503/timeout/network; policy404; malformed model JSON; wrong shapes; message701; question161; option41; null/missing key; empty/duplicate/single closed option; refusal/truncated; semantic engine/swap controls. Assert exact categories/copy/status/log stage and at most one transport call, except existing valid semantic repair case.
- [ ] Run `npm test -w @ascend/tutor -- test/reliability.test.ts test/server.test.ts test/remote.test.ts test/contractA.test.ts`; fix only in-scope defects with a failing test first. Never alter load/swap/privacy gates to turn matrix green.
- [ ] Add actual buildParams snapshot/equality assertion against real schema and provider policy/default/override, using lockfile deps; no schema mirror. Assert model metadata reflects requested vs returned IDs separately.
- [ ] Update evidence table with actual tested rows/counts, not historical test totals; local checkpoint: `test: cover coach session reply and provider reliability matrix`.

## Task 6: Explicitly gated production-route smoke (offline TDD only)

**Files:** scripts/smoke-coach-production.mjs; productionSmoke.test.ts; evidence README.
**Consumes:** real handler/client schema + synthetic context fixtures. **Produces:** no-network default smoke command requiring explicit operator approval before live execution.

- [ ] Add tests with injected transport: default invocation never calls fetch; --execute without approval record/target/budget/token fails before fetch; credentials never appear in output; no production URL constant; budget failure prevents next request. Use the real model schema/SDK-free RemoteCoach validation, not copied schemas.
- [ ] Define CLI contract: `--execute`, `--approved-run-id`, `--base-url`, `--max-calls` (ceiling4), `--budget-usd` (ceiling0.05), `--output`; secure token input from `ASCEND_SMOKE_OWNER_ACCESS_TOKEN`. Target may default from ASCEND_PUBLIC_BASE_URL, but never from a source-code URL. No token CLI argument. Live HTTPS origin must exactly match the approved target; reject URL userinfo/query-token parameters and all redirects (never forward auth to another origin). Dry-run ignores token and emits only planned scenario metadata.
- [ ] Four sequential scenario requests exactly as spec section6; synthetic prior open/closed questions are labelled injected context, not genuine model choices. Validate actual returned canonical + legacy wire compatibility. Stop on unexpected failure, expiry, quota or insufficient conservative budget reservation; no failed-call resend or private output dump.
- [ ] Implement budget admission before every call from approved price upper bounds, maximum input/output tokens and call cap, reserving both permitted semantic attempts (repair input included) per POST. If upper bound cannot be established, fail before live fetch. No lowering16000 cap, fallback or account changes. Report actual usage/cost separately; operator approval authorizes production quota/metrics writes explicitly.
- [ ] Run `npm test -w @ascend/tutor -- test/productionSmoke.test.ts`; `node scripts/smoke-coach-production.mjs` with NO execute flag; expected dry-run metadata and zero network. Record offline results.
- [ ] Local checkpoint: `test: add authorized production-path coach smoke`.
- [ ] STOP before live mode. Coordinator obtains Pedro's explicit target/date/scenarios/cost/normal-quota-write approval; no key lookup/deployment by Claude. If approval is absent, mark live evidence pending. This plan itself is not that approval.

### Operator-only post-top-up gate (not implementation execution)

- [ ] Resolve production key/account mapping without exposing secrets; confirm intended account top-up from Pedro. Current key is unreadable via sanctioned connector; use manual Keys/Activity check from docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md, not credential extraction.
- [ ] Obtain separate go for one synthetic owner-auth actual production `/api/tutor` call after approved effective TUTOR_MODEL alignment. Require pinned ...-1017,16000, normal auth/allowlist, requestId/stage evidence, actual status/usage. No fallback/retry; stop on failure. No env/top-up/deploy action included here.
- [ ] Record pass/fail and only then seek the independent bounded multi-scenario/device run authorization. A direct-model200 is not this test.

## Task 7: Bundle, regressions and evidence handoff

**Files:** generated api/tutor.js; reviewed tests/evidence/docs only.

- [ ] `npm run bundle:vercel-tutor`; review generated request/default/policy/error/observer changes. Do not hand-edit bundle. Re-run and verify no drift.
- [ ] Run all commands separately, record exits:

```powershell
npm test -w @ascend/tutor
npm test -w @ascend/mobile
npm run typecheck -w @ascend/tutor
npm run typecheck -w @ascend/mobile
npm run build:web -w @ascend/mobile
git diff --check
git diff main -- packages/tutor/src/rules.ts packages/domain packages/tutor/src/owner.ts
git diff main -- apps/mobile/src packages/tutor/src apps/api/src/vercel-tutor.ts
```

- [ ] Locate flag definition with `git ls-files '*feature*' '*flag*'`; confirm FEATURES.coach false and feature/allowlist implementation unchanged. Inspect complete diff for unintended dependency/env/schema/prompt/engine changes.
- [ ] Capture existing vs new localized failure state with identical synthetic fixture/viewport; include redacted log table demonstrating401/402 separation and requestId stages. No actual account screenshot/token. These are P0 evidence, not redesigned hierarchy screenshots.
- [ ] Give Pedro device checklist: existing chat reply, Responder, new session first message, temporary-unavailable failure, no wrong sign-out. Web/Jest cannot prove native keyboard or persistence. Background8-test suite belongs to its separate approved option.
- [ ] Report files, commands/counts, evidence paths, production smoke authorization/result or pending state, effective model/override caveat and remaining account-capacity risk. Local checkpoint: `chore: verify coach reliability and rebuild tutor bundle`.
- [ ] Prepare PR text locally; publish/merge/deploy only with separate explicit authorization. Merge method, if later authorized, is merge commit; no squash/rebase, agent trailers or generated footers. No automatic production rollout.

## Stop conditions and self-review

Stop on privacy/engine/access diff, unavailable privileges, secret exposure, unexplained baseline failure, changed main requiring redesign, missing production smoke authorization or provider capacity issue requiring billing/config change. Report rather than workaround.

Coverage review: model/errors Task1; SDK parse/deadline Task2; stage logs/redaction Task3; headers/UI Task4; full session/provider matrix Task5; real-route smoke guard Task6; bundle/regressions/evidence Task7. No P1/P2 presentation changes or background migrations are in this P0 plan; approved background work has its own design/plan. Choose16000 from passing latest benches/exact-bundle evidence, not older8000 incomplete volume runs. Implementation has not started.
