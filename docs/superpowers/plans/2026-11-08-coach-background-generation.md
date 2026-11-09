# Coach background generation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Ascend override: coordinator hands reviewed spec+plan to Claude Code on Pedro's connected computer; load claude-session-manager and obtain the implementation handoff first. Do not launch a cloud implementation agent. This document is a future implementation plan; the current verification task authorizes box docs only, not code/env/billing/deploy/production-data changes.

**Goal:** Make accepted Coach generation independent of screen/app lifetime, recover server results by ID and persist them locally exactly once, with finite recoverable failure after server interruption.

**Architecture:** Supabase owner-only temporary mailbox + same accepting Vercel invocation's waitUntil worker, service-role-only writes, local reactive chat store/app coordinator. No queue or automatic model retry. Current synchronous endpoint remains compatible. Exactly-once logical admission/local materialization is enforced; successful inference after arbitrary worker crash is NOT guaranteed.

**Tech Stack:** TypeScript, Supabase Postgres/RLS/RPC/pg_cron, @vercel/functions, Zod4, existing OpenRouter Responses gateway, native expo-sqlite/kv-store + web localStorage, Vitest/Jest and local Supabase integration tests.

## Global Constraints / verified gates

- Read companion docs/superpowers/specs/2026-11-08-coach-background-generation-design.md, P0 docs and docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md; baseline main/#41 47e4fe3. Reconcile current main and actual source paths before coding.
- Preserve Contract A, deterministic engine/progression/load rules, optional swap gates and explicit confirmation, old chats, owner allowlist, auth/quota/refund caps; FEATURES.coach stays false. No changes to tutor rules/domain/feature gate semantics.
- ZDR=true, data_collection=deny, require_parameters=true, maxRetries0; no fallback or automatic provider retries. Existing bounded semantic repair policy is not expanded.
- Effective OpenRouter model ...-1017/cap16000 from P0; current prod explicit alias override requires separately approved alignment. Key/account identity unknown pending manual check; no assumption from box metadata.
- Existing configured tutor duration60s, provider timeout55s; new function explicit60s. Fluid/deployed details unknown until operator check. Reserve3s for storage, fixed deadline from invocation start, no client AbortSignal. waitUntil is not durable.
- New mailbox secret is service-role-only; never public/Expo/browser/env dump. Provisioning, migration apply, scheduling, env changes/deploy and live tests require separate production approval. SQL below/design is not an applied migration.
- P0 implementation + tests first; background second; P1/P2 after, in separate PR(s). Separate logical changes/review checkpoints; no unrelated redesign.
- Commands shown for confirmed repository path on Pedro's computer (normally C:\dev\ascend), PowerShell, one command at a time; inspect `$LASTEXITCODE`. Stop on baseline failures/unknown edits. Use synthetic data only, local tests no paid OpenRouter calls. Local commit checkpoints are future actions, not executed during docs authoring; no agent/coauthor trailers, destructive git or blanket staging.

## File/interface map

Modify existing:
- `apps/mobile/src/core/coachChats.ts`: versioned optional generation intent, reactive subscription, latest-store merge-by-ID, bounded retention, per-owner scope and serialization. Keep old v1 read compatibility.
- `apps/mobile/src/core/runtime.ts`: mailbox client + app-lifetime coordinator creation; keep legacy CoachService helpers/Contract A behavior.
- `apps/mobile/src/core/services.ts` / `AppProvider.tsx`: expose coordinator/store subscription, start/stop on auth/network/foreground, not screen mount. Confirm actual provider path before edit.
- `apps/mobile/src/screens/Coach.tsx`: use subscribed store, send/retry intents and persisted statuses instead of awaiting screen-owned service call/captured snapshots. Preserve UI structure and optional swap confirmation.
- `apps/mobile/src/i18n/pt.ts`: safe fixed failure/retry/delivery-expired wording, no upstream body or technical detail.
- `packages/tutor/src/server.ts` / `gateway.ts`: share pure existing tutor-input validation and wire-response decode with new path; do not call synchronous handler from worker and double-consume quota.
- `scripts/bundle-vercel-tutor.mjs`: add generated mailbox entry; preserve synchronous bundle; use real locked deps and gateway.
- `vercel.json`: retain tutor exact60s; add `functions["api/tutor/*.js"].maxDuration=60` for new catch-all bundle. No broad project duration change.

Create (proposed filenames, reconcile during implementation):
- `packages/tutor/src/generationProtocol.ts`: versioned wire/status/anchor/result schemas independent of mobile/DB; derive validated result from canonical CoachAnswer.
- `apps/api/src/coachGenerationRepository.ts`: service-only RPC adapter; no unscoped tables queries or client credentials accepted.
- `apps/api/src/coachGenerationWorker.ts`: same-invocation deadline/claim/runCoach/finish, stage observer; OpenRouter never sees client signal.
- `apps/api/src/vercel-tutor-generations.ts`: authenticated route dispatcher; create/status/ACK/retry with no-store, CORS/header conventions matching existing tutor.
- Generated `api/tutor/[...path].js`: do not edit by hand; routes under `/api/tutor/generations`. Verify Vercel catch-all/coexistence with `api/tutor.js` in authorized preview before production.
- A future CLI-generated migration in `supabase/migrations/` containing DDL from design, lifecycle guard, service-only acceptance/finish/retry/reconcile/ACK/purge RPCs. Confirm current numbered migration convention before generating; never overwrite existing0001–0013.
- `apps/mobile/src/core/coachGenerationClient.ts`, `coachGenerationCoordinator.ts`: HTTP adapters, persisted intent recovery and cross-chat polling.
- Tests: `packages/tutor/test/generationProtocol.test.ts`, `generationWorker.test.ts`, `generationApi.test.ts`, `generationBundle.test.ts`; local DB test directory under `supabase/tests/`; mobile `test/coach-generations.test.ts`, `coach-generation-navigation.test.tsx`; evidence README under docs/superpowers/review/2026-11-08-coach-reliability/.

### Locked interfaces

```ts
// API paths: POST /api/tutor/generations; GET /api/tutor/generations/:id;
// POST /:id/ack; POST /:failedId/retry. No-store on every response.
type GenerationStatus = 'pending'|'processing'|'completed'|'failed';
type LocalGenerationIntent = {
  chatId: string; userMessageId: string; ownerScope: string;
  generationId?: string; status: 'submitting'|GenerationStatus;
  operation: {kind:'create'} | {kind:'retry';retryOfGenerationId:string};
  createdAt: string; // validated timestamp; no status derived solely from UI clock
  submissionSnapshot?: unknown; // replace unknown with bounded canonical submit schema
  assistantMessageId?: string; acknowledged?: boolean;
};
// POST create/retry: {chatId:UUID,userMessageId:UUID,input:{request,context,history?,replyContext?}}.
// Reuse existing pure input validator and RemoteCoach wire decoder; current chat IDs use Crypto.randomUUID.
// Server derives user_id from verified JWT, never body.
// Response202: { generationId, chatId, userMessageId, status, deadlineAt }.
// GET: same anchors + stable assistantMessageId, updatedAt, terminal safe error/result;
// after ACK/TTL: completed metadata with delivered/deliveryExpired, not model failure.
// Retry path names failedId; same retry operation returns same child/current generation.
// Coordinator.start()/stop(); send(intent); retry(failedId); hydrateAll(); subscribe().
```

DB RPC contracts (names finalized with migration, **service role EXECUTE only**):
- accept(verifiedUserId, anchorIds, originalFingerprint, model/schema/prompt metadata, invocationStartedAt, deadlineAt, preallocatedIds): atomically reconcile same-chat expired leases, insert-or-dedupe logical key, reserve quota/ticket and return created/current generation. Fingerprint conflict409; same key existing returns without new quota/worker. Unique per-chat active conflict409 (safe localized copy).
- claim(generationId, verifiedUserId, claimToken): pending→processing only, no expired lease; return claimed flag. Only new acceptance owner invocation calls this, never GET/replay worker.
- finish(generationId, verifiedUserId, claimToken, validatedResult OR safeError, numericMetrics): CAS active + not expired; commit result/status+ticket/metric/refund once; late/duplicate finish no-op. Completed immutable except ACK/purge fields.
- retry(failedGenerationId, verifiedUserId, newFingerprint, freshValidatedInputMetadata): lock logical request; current must equal named failed ID unless same retry already advanced pointer. Unique retry_of prevents duplicate child. New generationId/attempt/quota ticket; original create fingerprint unchanged. Return created flag to control one waitUntil invocation.
- reconcile(generationId OR bounded expired batch, verifiedUserId or job-owner scope): active expired→failed, ticket finalize/refund once; no provider.
- ack(generationId, verifiedUserId, assistantMessageId): only completed matching row; set acknowledged_at, purge result. Repeat safe; wrong ID/owner404. No processing cancellation.
- purge(job owner): reconcile expired, purge unacknowledged payload at7days, delete whole request chains30days; preserve status outcome until metadata expiry.

All RPCs use SECURITY INVOKER with explicit revoked EXECUTE for public/anon/authenticated and grant service_role only. All user operations predicate verified user_id even though service role bypasses RLS. Preserve existing public auth.uid()-based RPCs for synchronous clients; do not reuse them unchanged from a service-role worker.

## Task0: Baseline and red tests

**Files:** existing source/config/migrations, new review evidence README/test skeletons.
- [ ] Read main's services/runtime/store/entry and latest quota migration0008; verify listed paths and generated build script. Record initial git status and changed-file boundaries.
- [ ] Reproduce stale-screen/snapshot issue with deferred model result and rehydrated screen, plus app-runtime disposal before completion (synthetic); tests fail against current code.
- [ ] Run repository baseline commands independently: `npm run tutor:test`, `npm run test -w @ascend/mobile -- --runInBand`, `npm run build`; record actual scripts/exit codes and known unrelated failures instead of claiming green.
- [ ] Confirm local Supabase/test support (no remote project mutation). Run `supabase start` only in local development context after normal local-tool approval. Never use db push/reset against production.
- [ ] Obtain operator verification of actual Fluid/deployed duration/cancellation facts before designing rollout evidence; document unknowns honestly.

## Task1: DB schema, RLS and atomic lifecycle (TDD)

**Files:** future migration and local DB tests.
- [ ] Write failing SQL tests for unique logical pair scoped owner, current-generation FK, retry chain, partial active-per-chat index, terminal constraints, ACK/expiry payload exception, cascade whole-chain purge.
- [ ] Write owner/other-user/anon tests for SELECT, hidden expired payload and private column grants; direct client INSERT/UPDATE/DELETE and service RPC EXECUTE denial. API allowlist separate from RLS proof. Use two disposable local users; no production data.
- [ ] Generate a migration file via standard Supabase CLI/local repo convention; put design DDL there. No remote apply. Add explicit service-only function grants and tightly bounded input/result JSON sizes.
- [ ] Implement guarded transition trigger and RPC transactions. Match existing Brazil-day quota cap/refund/clamp/metrics semantics from current migration; distinguish pending attempt0 from actual provider attempt.
- [ ] Concurrent accept samekey→one request/attempt/ticket; samekey changedfingerprint→409; two different sends samechat→one active; differentchats→both active. Test1failure cannot partially reserve quota.
- [ ] Concurrent retry samefailedId→same child; original create replay after retry returns current; stale retry never creates third attempt; failed current retry consumes new quota once.
- [ ] Completion/expiry/ACK race tests: no overwrite of completed, no late finish after failed, no double refund/metric, no early payload purge, TTL7days and metadata30days common across chain, local deletion cascade works. Tests must exercise actual DB constraints and RPCs, not only fakes.
- [ ] Local migration from existing schema plus old synchronous quota/RPC regression tests. Rollback schema plan is additive: stop new admissions/client feature path first, drain/preserve mailbox; never drop unacknowledged result data as a quick rollback.
- [ ] Review migration/security diff before implementation commit. Future checkpoint: `feat(coach): add owner-only generation mailbox lifecycle`.

## Task2: Authenticated API and bounded waitUntil executor (TDD)

**Files:** generationProtocol, repository, worker, Vercel dispatcher + tests.
- [ ] Red tests instantiate actual handlers with fake repository/clock/provider/waitUntil sink. Invalid auth/owner/body/reply selectedOption mismatch makes zero DB/model writes; malformed path/oversize body safe4xx.
- [ ] Creation authenticates/validates then atomically accepts; only created=true starts exactly one invoked Promise and registers waitUntil BEFORE202. Returning an uninvoked function is a test failure. HTTP response must not await deferred provider completion.
- [ ] Abort/disconnect fake incoming signal before/after202; worker fetch has different server signal, remains running until its own deadline, persists result without screen or HTTP receiver. Never derive worker controller from client request.signal.
- [ ] Implement runCoach path with current validated context/history/replyContext and P0 observer/model/cap. Reuse existing engine/normalization/swap interpretation, not reconstructed provider params. Persist validated normalized tutor wire DTO, not local Recommendation records; reuse current response decoding/materialization. No service key in shared/mobile dependency graph.
- [ ] Bound execution from original invocation start, not model start:55s max attempt and3s storage reserve inside60s. Test slow auth/DB leaves shortened attempt budget; insufficient budget produces safe failed without starting model. Verify semantic repair uses same budget/maxRetries0, not extra55s.
- [ ] Provider400/401/402/403/429/5xx/timeout, malformed JSON/oversize/Zod invalid result produce stored P0 category and safe localized client copy; zero raw exception/provider-body logging. Internal bug distinct500/internal.
- [ ] Worker finish ambiguity can reread/retry DB commit with same identity but never repeat model. Simulated server crash (worker never resumes) reconciles pending/processing after fixed lease; GET and sweeper both idempotent. No reliance on finally after kill.
- [ ] GET/ACK/retry authenticate every time; other owner receives404; GET/ACK never run model; retry only explicit request naming failed generation, with fresh validated input and duplicate-safe creation flag.
- [ ] Structured log allowlist extends P0 only with random generationId/attempt/status/delivery stage; no chatId/userMessageId/userId, payload, fingerprints, auth headers or service credential. Correlate requestId to generationId; log stage/model/upstream status/category/duration and counts.
- [ ] Future checkpoint: `feat(coach): execute accepted generations with bounded waitUntil` after passing local tests.

## Task3: Reactive local store and app-lifetime coordinator (TDD)

**Files:** coachChats/runtime/provider, client/coordinator tests.
- [ ] Failing tests: old v1 data loads unchanged, simultaneous message merges do not lose unrelated writes, duplicate ID no-op, completed assistant immutable; store events update mounted/new screens.
- [ ] Persist user message + submitting immutable snapshot before network. Replace silent void-save semantics with checked commit/read-back; subscribers see state only after successful persistence. Storage failure prevents POST and any ACK.202 saves ID atomically then discards snapshot; kill before saving202 recovers via same key/snapshot and never duplicates inference for existing row.
- [ ] Coordinator starts once at authenticated app runtime, scans every chat marker; stops/pause on sign-out/background/offline, resumes foreground/restart. It is not owned by Coach.tsx effects. Multiple session jobs independent; max3 network requests and one in-flight per generation.
- [ ] Implement poll2/3/5/8/10s±20% jitter and transport5/10/20/30s; fake clock proves caps/pause/no tight loops. Unknownid resend2/5/10/30s, bounded24h using exact stored snapshot. Never invent a retry from serverfailed state. Only replay a previously persisted explicit-user retry intent to its SAME failedId endpoint; unique retry_of dedupes its admission just as the create key does. Cross-tab serialization tested, not assumed from localStorage.
- [ ] Completed materialization validates owner/chat/message/currentattempt/IDs/result; merge by ID against latest storage, preserve original order. Stable recommendation IDs and current-routine compatibility checks; explicit confirmation still required. Wrongchat/lateoldattempt/deletedchat are rejected, never appended to visiblechat.
- [ ] ACK only after durable local answer/recommendation; failed storage→no ACK, later delivery retries local write. Kill between merge/ACK→read local completed and re-ACK once; lost ACK response safe repeated ACK; no overwritten completed answer.
- [ ] Add persisted failed/delivery_expired/submission_expired states with fixed pt-BR copy and manual retry action. Persist explicit retry operation + exact failedId + immutable fresh snapshot before HTTP; kill/lost202 replays that same operation and returns the same child, never a third attempt. Retry creates new generation but same userbubble; active markers protected from30chat/200message pruning; explicit chat tombstone blocks late resurrection.
- [ ] Future checkpoint: `feat(coach): recover pending generations across app sessions`.

## Task4: Screen integration and production-entry bundle proof

**Files:** Coach.tsx/i18n/build script/vercel.json/generated catchall/tests.
- [ ] Replace local waiting-as-authority with subscribed store status; navigation/screen unmount does not stop coordinator or worker. No new cards/visual hierarchy changes in this PR.
- [ ] Keep legacy followUpQuestions, Responder and closed-option replyContext payload compatibility and swap UX; new client can detect unsupported generation endpoint without blind duplicate fallback to synchronous send after ambiguous admission. A capability/version gate selects transport before first send; do NOT resend through old endpoint on202/network ambiguity.
- [ ] Add generated catchall entry and explicit maxDuration60 glob `api/tutor/*.js`; test route root/id/ack/retry and coexistence with synchronous tutor.js, CORS/preflight, auth/no-store, P0 metadata headers. Regenerate both bundles through existing script, never manually edit generated code.
- [ ] Bundle test uses exact generated handler with locked deps and fake provider transport to prove same request schema/private policy/token config as source. Compare pinned model,16000,strict JSON schema, maxRetries0; no paid request.
- [ ] Run tutor/mobile tests, repo build, bundle diff, lint/typecheck scripts as currently defined; no domain/rules/feature gate diff. Request code/security review with evidence, not a single successful call.
- [ ] Future checkpoint: `test(coach): verify session-independent generation delivery`.

## Task5: Automated reliability matrix and real-device checklist

Automated fake tests are mandatory before any remote tests. Use Vitest for actual worker/API/protocol, Jest for store/coordinator/React navigation, local Postgres for SQL races/RLS. The following remain **not run** during this documentation task.

|Case|Automated assertion|Real-device/controlled deployment evidence|
|---|---|---|
|1 Send→close Coach immediately|Persist intent first; unmount has no cancel; result saved offscreen|Navigate away immediately, reopen; same answer or known processing/error, no missing state|
|2 Open other session mid-run|A/B markers independent; A delivery targets A only|Switch sessions repeatedly; B never displays A result|
|3 Return before finish|Subscribed persisted pending/processing indicator|Return while delayed provider runs; indicator continues|
|4 Return after finish|Background completed fetched+merged once|Leave until completion then reopen A; recover answer without new call|
|5 Kill/reopen app mid-run|Fresh coordinator rehydrates ID; unknownID exact snapshot re-POST dedup|Kill after202 and deliberately before/lost202; reopen/reconnect, one logical send/execution per existing row|
|6 Provider failure|All400/401/402/403/429/5xx safe categories + one explicit retry child|Injected controlled failure; safe error, one manual retry, no autonomous retry|
|7 Timeout/crash|Server deadline+lease cause finitefailed, late completion no-op|Controlled delayed/terminated invocation; reopen after lease sees recoverablefailure, not endlessdots|
|8 No duplicates|DoublePOST/retry/GET, lostACK, saveerror, mergeACKcrash all idempotent|Repeated taps/network interruption/apprestart, count user/assistant bubbles and provider requests|
|Completed recovery+ACK|Result retained beforeACK; localsave thenACKclear; TTLexception correct|Offline after completion, reopen before7days and receive; kill betweenlocalcommit/ACK thenrecover|
|Wrongsession/oldattempt|Anchor/currentgeneration checks, chatdelete/prune tombstones|Navigate/delete originalchat midrequest; no resurrection/wrongsession answer|
|Stuck pending/processing|Crash beforeclaim and aftermodeldispatch both leasefailed; no automatic execution|Kill controlled worker and inspect sanitized terminal category only|
|RLS/ownership|Local ownerSELECT yes, other/anon no; write/RPC denial; serviceAPI predicates|Authorized preview users only, never exercise unrelated prod accounts|
|Multi-session/quota|A/B concurrent, samechat blocked, tickets/refunds exactlyonce|Two sessions concurrently, distinct processing status; no mixed replies|

Provider failures/timeouts are injected in controlled local/preview harness, not induced by editing production billing/keys. Device report records build/schema version, screen path, requestId/generationId, stage/status/duration, timestamps in Brasília (UTC−3) and screenshots with private content redacted. No raw health message capture. Distinguish fake/unit from actual physical-device results.

## Task6: Explicit operator rollout / privacy gates (do not execute from this doc)

- [ ] Review P0 green matrix + exactmodel/token evidence first; manual key identity and correct-account top-up verification, then Pedro-authorized one production owner synthetic call as P0 specifies.
- [ ] Verify actual project Fluid, deployed60s, opt-in cancellation status and waitUntil on this Web Handler under disconnect in approved preview. If it cannot run independently until deadline, stop; don't call mailbox persistence an executor.
- [ ] Review migration/SQL grants/service credential storage,7day content TTL/30day metadata retention/backups and hourly pg_cron availability. No secret values in notes. Obtain explicit production migration/env/deploy/schedule approval and narrow reversible rollout plan.
- [ ] Deploy additive backend schema/capability before client transport adoption; old synchronous client remains functional. Apply new function duration explicitly, regenerate artifact; owner gate/FEATURES.coach false verified. No user-general release.
- [ ] Run approved physical-device8case checklist, disconnect-before/after202 and RLS tests; collect bounded evidence. Do not equate one successful model call with release acceptance.
- [ ] Rollback strategy stops new generation submissions and lets existing IDs be polled/ACKed until drain/TTL; do not delete mailbox results or dual-send ambiguous requests to old endpoint. Any actual rollback needs separate approval.
- [ ] Acceptance: client lifecycle tests recover completed result or known terminalfailed; no eternalprocessing/duplicates/wrongsession; privacy gates pass. If automatic eventualexecution despite worker crash becomes required, stop and present minimal pgmq+consumer/inputretention proposal with explicit re-execution policy approval; queue alone is not an executor.

## Handoff evidence

Report files actually modified, migration local-only/apply status, test commands/exit codes, exact versions/deadline settings, redacted stage traces, device evidence and remaining operator gates. Mark any unrun test explicitly. P1 concision/relevance and P2 hierarchy remain separate post-P0/background PR(s).
