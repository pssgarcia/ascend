# Coach background generation — approved Option2 design

Date: 2026-11-08 (America/Sao_Paulo) | Status: Option2 approved by Pedro with conditions; implementation not started | Baseline: main/#41 (`47e4fe3`)

Companions: `docs/superpowers/plans/2026-11-08-coach-background-generation.md`, `docs/superpowers/specs/2026-11-08-coach-reliability-design.md`, `docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md`. All SQL/HTTP below is specification, **not executed code or a production migration**. P0 and background are first; P1/P2 remain separate.

## Goal, current cause and non-goals

Keep the existing local chat UI/storage, but move accepted generation execution and its recoverable result to the server. Current Coach.tsx waiting/chat state is screen-local; reopening reads a one-time snapshot. Old requests can save answers while the new screen remains stale. There is no send AbortController-on-unmount; killing the JS runtime loses its continuation. Local chats use native expo-sqlite/kv-store or web localStorage, not Supabase chats. Captured-snapshot append can lose concurrent writes. Evidence/source references are in the P0 REPORT.

The new table is a **mailbox**, not an executor. Executor is precisely the accepting Vercel Node function invocation, kept alive with an invoked `waitUntil(processGeneration(...))` Promise. No WebSockets, queue, daemon, Workflow or automatic model retry is introduced. Supabase stores state/results; it does not spontaneously execute rows.

## Verified execution envelope and remaining verification gates

See docs/superpowers/specs/2026-11-08-coach-reliability-verification-facts.md for tool evidence. Vercel team plan is **Hobby**. Existing `api/tutor.js` source config is explicitly maxDuration60; provider timeout env55000ms, cap16000; production TUTOR_MODEL currently explicitly overrides default with the unversioned alias. Fluid on/off and dashboard default/deployed-function effective settings were **not exposed** by sanctioned connector responses and must be verified before rollout, not assumed. Current project Node setting24.x is not proof of runtime used by the existing deployment.

New mailbox function MUST receive its own explicit maxDuration60 configuration; existing exact tutor.js rule does not cover it. Do not raise duration silently. Shared execution budget begins at invocation receipt, includes acceptance/auth/DB/model/parse/persist, uses earlier platform deadline if supplied, and reserves3s before termination for terminal storage. Model attempt gets min(55000ms, remaining execution budget), never request.signal. One generation attempt means one runCoach execution; its already-existing bounded semantic repair may make a second model call only under current rules (not an SDK retry). Existing semantic repair can run only within the original runCoach policy and remaining budget; maxRetries remains0.

Official sources checked2026-11-08:
- https://vercel.com/docs/functions/functions-api-reference#cancel-requests — Node request cancellation is opt-in. Enabled disconnects can terminate unprotected work; required post-disconnect work uses waitUntil/after. Existing source has no supportsCancellation opt-in; actual deployed settings still need checking.
- https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#waituntil — waitUntil takes an invoked Promise, shares the function deadline, and is cancelled on timeout. It extends response lifetime, not crash durability. after() is the analogous Next.js API; Ascend is a non-Next Web Handler and uses @vercel/functions.
- https://vercel.com/docs/functions/configuring-functions/duration — function duration configuration bounds request plus background work. Fluid Hobby300s default/max does not override this project's60s config.

Timeout/crash can stop the worker before it persists anything. No promise replay is guaranteed, even with waitUntil. Expired lease produces a recoverable failed state instead of eternal processing. Test actual connection loss before declaring device acceptance.

## Release invariants

Contract A; deterministic engine/progression/load rules; evidence/lab guards; optional compatible swap with explicit confirmation; canonical followUp/replyContext and old-chat compatibility; ZDR=true, data_collection=deny, require_parameters=true; SDK maxRetries0; no model fallback. Owner allowlist remains UUID `d41da888-43c0-481c-ad30-9eacd9388724`, FEATURES.coach remains false. Every new API authenticates with current Supabase identity and enforces allowlist before data/model operations. Client quote/reply never grants swap consent. No general rollout.

## Options decision (approval recorded)

|Option|Trade-off|Decision|
|---|---|---|
|1 Client-only reactive store + merge-by-ID + persisted pending marker|Smallest change; fixes stale-screen/snapshot races while JS lives, cannot finish/recover lost HTTP result after app kill; fails test5|Foundational client work, insufficient alone|
|2 Supabase mailbox + accepting invocation waitUntil + lease/poll/ACK|Survives client lifecycle, finite failed on server loss; adds service-role/RLS/retention, not a durable worker|**Approved recommendation**, simplest to satisfy8cases with recoverable failures|
|3 Supabase pgmq + explicit consumer|Durable dispatch; extra executor/schedule/input retention and ambiguous model retry policy|Only if eventual server-crash execution becomes required|

## Protocol and exact executor

Public paths (proposed routing through generated `api/tutor/[...path].js`):

- POST `/api/tutor/generations`: validate/authenticate/create or idempotently recover current generation; return202 `{generationId}` and anchors/status metadata.
- GET `/api/tutor/generations/:id`: owner-auth status, optionally validated result; no-store.
- POST `/api/tutor/generations/:id/ack`: after local durable merge, mark delivered and clear server payload atomically; idempotent204.
- POST `/api/tutor/generations/:id/retry`: explicit user action on failed current generation; creates a NEW generation attempt without another user message. Lost response can safely repeat this exact operation.

Create/retry JSON envelope is `{chatId, userMessageId, input: {request, context, history?, replyContext?}}`. Anchors are UUIDs (current Coach.tsx newId uses Expo Crypto.randomUUID); never regenerate an existing chat/message ID on recovery. `input` is precisely the current tutor request shape and uses the SAME pure validation extracted from the synchronous server, including trimmed request/selectedOption rule and body/history bounds. Retry anchors must equal stored logical request anchors. Share response decoding with current RemoteCoach; mailbox result stores the validated normalized **wire success DTO**, not a prebuilt local Recommendation or fabricated client CoachAnswer. Client applies current materialization once.

Existing synchronous `/api/tutor` remains supported for installed clients. New client uses existing public-base configuration, no end-user server URL setting. Deploy capabilities before switching clients in a separately authorized rollout.

### Logical-send identity and manual-retry identity

Idempotency key is the pair **client chatId + userMessageId**, scoped to verified user_id. Enforce unique(user_id,chat_id,user_message_id) in a small request/anchor table. It points to the current generation. Generation table has immutable attempts with unique(request_id,attempt_no), plus unique(retry_of_generation_id). This two-table structure reconciles two requirements: same logical send must dedupe forever within metadata retention, yet explicit retry must create a new generation for the same user bubble.

Normal repeated creation POST returns current generation, whether pending, processing, completed or failed; it never re-executes or starts an extra attempt. Only the explicit retry endpoint with failed generationId can advance the pointer. Concurrent retry of the same failed ID returns the same child generation; a stale retry for an older ID returns the already current generation and never creates a grandchild. The next deliberate retry must name the new failed ID.

### Acceptance / work sequence

1. **Before network**, client writes its user message once plus a local `submitting` intent: owner scope, chatId, userMessageId, operation=create (or retry with immutable retryOfGenerationId for an explicitly requested manual retry), immutable bounded request/context/history/replyContext snapshot, local submission timestamp, generationId=null. This snapshot is needed to replay an unacknowledged create after app restart without changing its input. It remains local, not server-stored, and is removed after generationId is durably recorded. Storage failure stops send.
2. POST validates body size/schema/anchors/replyContext and verifies signed-in allowed owner. Correlation uses P0 safe requestId/build/schema headers; never log chat/health content. Rejected input/auth/quota starts no inference.
3. One **server-only atomic acceptance transaction** inserts or locks request row. If key exists, compare stored input fingerprint; same reconciles any expired lease and returns current generation without quota consumption; differing payload returns409 (manual retry is a different endpoint). New key first reconciles expired rows for that chat, then checks per-chat pending uniqueness, reserves existing daily quota exactly once, inserts ticket and pending generation and current pointer. All commit together, or none do. Never call the old user-auth quota RPC separately before dedupe; its side effects would double-count replays.
4. Only the invocation whose acceptance result says `created=true` is permitted to execute. It starts and immediately registers `waitUntil(processGeneration(...))` with an **invoked Promise** before returning202. No await of model in the HTTP response path. Worker CAS claims pending→processing using a random server-only claim_token; no other creation POST can claim an existing row. This closes “double POST double inference” races.
5. `processGeneration` calls actual runCoach/OpenAIGateway with minimized validated in-memory input and pinned/effective model/cap. **No client request.signal is forwarded or linked**. A server-owned AbortController represents only this invocation's own total deadline; it bounds OpenRouter fetch, body/parse handling where possible and existing repair. Capture errors with P0 safe categories/stage logs; no secret/private body persistence.
6. Result is validated before persistence; one conditional transaction stores completed + result (or failed + safe error), updates timestamps and consumes/finalizes ticket once with existing refund cap rules. Result commit precedes any client delivery. Database retries may retry the SAME terminal write only, never call runCoach again. If commit outcome is ambiguous, reread row; if still unknown, let lease resolve rather than generate twice.
7. If crash occurs after insert but before claim/waitUntil registration, row expires from pending. If after claim/provider response but before commit, it expires from processing. Replay POST/GET does not rescue by re-executing. “Payload absent” is not proof no upstream charge occurred.

Atomic acceptance is the durable admission boundary, **not a distributed transaction with registering waitUntil or with OpenRouter**. Thus we promise independent client-close execution during an intact bounded invocation, and recoverable failure on worker loss—not guaranteed success for every accepted row.

### Quota/metrics adaptation

Existing migrations0007/0008 use public coach_usage/coach_tickets/coach_calls and user-JWT RPCs; worker cannot rely on a token still valid after disconnect. Add **new service-role-only SECURITY INVOKER RPCs** for acceptance/finish/reconcile, copying existing counter/ticket/refund/clamp semantics with verified p_user_id and Brazil quota day. Revoke their EXECUTE from public,anon,authenticated; grant only service_role. No newly exposed SECURITY DEFINER function. Existing synchronous RPCs remain unchanged for old clients.

Accept reserves count/ticket in same transaction as generation; finish/reconcile deletes only that ticket and writes one numeric coach_calls record, refunds failed once subject to current daily refund cap. Zero-model pending expiry records attempts0, not fictitious provider attempts1. Store quota_ticket_id privately; a completed generation's missing ACK is NOT a model failure/refund. Test these constraints against latest0008 function/columns, not a stale copied0007 schema.

## Schema DDL (specification only)

Create via a future CLI-generated migration file, not by executing this document. SQL outlines exact table/constraints/grants. Atomic RPC bodies and service-only lifecycle trigger belong to the implementation plan and are tested locally before any authorized apply.

```sql
create table public.coach_generation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chat_id uuid not null,
  user_message_id uuid not null,
  input_fingerprint text not null check (input_fingerprint ~ '^[a-f0-9]{64}$'),
  current_generation_id uuid not null,
  created_at timestamptz not null default now(),
  metadata_expires_at timestamptz not null default now() + interval '30 days',
  unique (user_id, chat_id, user_message_id),
  unique (id, user_id, chat_id, user_message_id)
);

create table public.coach_generations (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  chat_id uuid not null,
  user_message_id uuid not null,
  attempt_no integer not null check (attempt_no >= 1),
  retry_of_generation_id uuid unique,
  input_fingerprint text not null check (input_fingerprint ~ '^[a-f0-9]{64}$'),
  assistant_message_id uuid not null,
  swap_recommendation_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending','processing','completed','failed')),
  claim_token uuid,
  quota_ticket_id uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  deadline_at timestamptz not null,
  error_category text check (error_category in (
    'provider_billing','provider_bad_request','provider_auth','provider_rate_limited',
    'provider_unavailable','provider_policy','timeout','unparseable','invalid_output',
    'internal','api','refused','truncated','not_configured','generation_expired','interrupted')),
  result jsonb,
  requested_model text not null,
  returned_model text,
  prompt_version text not null,
  schema_version text not null,
  acknowledged_at timestamptz,
  payload_expires_at timestamptz,
  payload_purged_at timestamptz,
  metadata_expires_at timestamptz not null default now() + interval '30 days',
  foreign key (request_id, user_id, chat_id, user_message_id)
    references public.coach_generation_requests(id,user_id,chat_id,user_message_id)
    on delete cascade,
  foreign key (retry_of_generation_id, request_id)
    references public.coach_generations(id,request_id) deferrable initially deferred,
  unique (request_id, attempt_no),
  unique (id, request_id),
  check (result is null or status = 'completed'),
  check (result is null or payload_expires_at is not null),
  check (acknowledged_at is null or (status = 'completed' and result is null)),
  check ((attempt_no = 1 and retry_of_generation_id is null)
      or (attempt_no > 1 and retry_of_generation_id is not null)),
  check (status = 'failed' or error_category is null),
  check (status <> 'processing' or (started_at is not null and claim_token is not null)),
  check ((status in ('pending','processing') and finished_at is null)
      or (status in ('completed','failed') and finished_at is not null)),
  check (status <> 'failed' or (error_category is not null and result is null)),
  check (status <> 'completed' or
      (error_category is null and (result is not null or acknowledged_at is not null
       or payload_purged_at is not null)))
);

alter table public.coach_generation_requests add constraint current_generation_belongs_to_request
  foreign key (current_generation_id,id)
  references public.coach_generations(id,request_id)
  deferrable initially deferred;

create unique index coach_one_active_generation_per_chat
  on public.coach_generations(user_id,chat_id)
  where status in ('pending','processing');
create index coach_generation_lease_scan on public.coach_generations(deadline_at)
  where status in ('pending','processing');
create index coach_generation_payload_expiry on public.coach_generations(payload_expires_at)
  where result is not null;
create index coach_generation_owner_created on public.coach_generations(user_id,created_at desc);

alter table public.coach_generation_requests enable row level security;
alter table public.coach_generations enable row level security;
revoke all on public.coach_generation_requests, public.coach_generations
  from anon, authenticated;
grant select (id,user_id,chat_id,user_message_id,current_generation_id,created_at,metadata_expires_at)
  on public.coach_generation_requests to authenticated;
grant select (id,request_id,user_id,chat_id,user_message_id,attempt_no,
  assistant_message_id,swap_recommendation_id,status,created_at,started_at,finished_at,
  updated_at,deadline_at,error_category,result,requested_model,returned_model,
  prompt_version,schema_version,acknowledged_at,payload_expires_at,payload_purged_at)
  on public.coach_generations to authenticated;

create policy coach_generation_request_owner_select on public.coach_generation_requests
  for select to authenticated using (
    user_id = (select auth.uid())
    and user_id = 'd41da888-43c0-481c-ad30-9eacd9388724'::uuid
    and metadata_expires_at > now());
create policy coach_generation_owner_select on public.coach_generations
  for select to authenticated using (
    user_id = (select auth.uid())
    and user_id = 'd41da888-43c0-481c-ad30-9eacd9388724'::uuid
    and metadata_expires_at > now()
    and (result is null or payload_expires_at > now()));
-- No authenticated/anon INSERT/UPDATE/DELETE grants or policies.
grant select,insert,update,delete on public.coach_generation_requests,public.coach_generations
  to service_role;
```

The deferred current-pointer FK permits preallocating both UUIDs then inserting request+generation in one transaction without a null-pointer gap. Deferred retry FK permits purging an entire expired request/attempt chain in the transaction that deletes its request (child generations cascade). Never delete one attempt independently. On explicit retry, extend request and ALL attempt metadata_expires_at to the same new30-day horizon so references cannot strand tombstones. Local Postgres tests must prove insert/retry/delete ordering and constraints before any authorized migration. Request and per-attempt fingerprints are private server-only digests for equality checks, never logged or included in client SELECT grants.

Constraints do not alone enforce every lifecycle rule. Add service-only write RPCs and a BEFORE UPDATE guard: owner/request/chat/message/attempt/IDs/claim are immutable after claim; only pending→processing/failed, processing→completed/failed; completed/failed never return to active or change outcome. Completed result cannot be replaced; only set to null together with ACK or expiry purge. finished_at remains immutable. A late result write includes status=processing, claim_token match and execution cutoff; affected-row count0 means discard, never upsert an answer over a terminal result. Error category comes from P0 closed enum plus generation_expired/interrupted; no arbitrary raw text. Tighten allowed text/json sizes to current wire limits/maximum JSON bytes in RPC validation.

Service-role credentials bypass RLS: keep server-only, never in Expo/public env, logs or mailbox. Every API still verifies user JWT/allowlist, then uses p_user_id from that verification; never body identity. Owner-select RLS is defense for direct reads, not a substitute for service query ownership predicates. Existing app currently has no service-role worker integration; provisioning the credential/deployment is a later explicit gate, not done by this design.

## Lease, HTTP disconnect and failure semantics

On acceptance, record invocationStartedAt (server), fixed maxDuration60000 and worker execution cutoff = min(platform deadline, invocationStartedAt+60000)−3000ms. Initialize deadline_at = invocationStartedAt+60000+5000ms settlement margin (or earlier known platform termination+5000); claim sets started_at but never extends cutoff. Therefore the lease is deliberately conservative relative to request-start maxDuration, **not another60s beginning when the model starts**.

pending/processing past deadline_at is semantically failed(generation_expired). GET performs an owner-scoped service-only reconcile transaction before returning; pg_cron sweep is fallback. Reconcile conditionally sets failed, finalizes/refunds once; never invokes model. Poll failure does not mean generation failed; only server state/deadline decides. Late worker commit after expiry or terminal failure is fenced out. Normal caught model timeout writes failed(timeout) before termination; abrupt function timeout/crash is handled by lease after termination. No eternal processing, no reliance on a finally block running after a killed invocation.

Disconnect after202 does not cancel waitUntil work by design: work does not use client AbortSignal and is registered before response. Connection loss before202 can occur after acceptance; recreated POST returns same current generation and never launches its worker a second time. If no prior row exists, replay is **first durable acceptance**, not model re-execution. If a row was inserted but worker never started, it expires rather than being automatically rescued. A runtime can crash in any registration gap; this is why “202 guarantees a successful answer” is false. It guarantees recoverable server identity/state.

## Client coordinator, recovery, ACK and deduplication

Evolve existing runtime/chat store; no new chat UI:

- Coordinator lives at AppProvider/runtime lifetime, not Coach.tsx. Store subscriptions are sole source of truth. Persist markers and merge messages by ID against latest stored chat, not a captured snapshot. Current coachChats.save/write silently swallow storage exceptions and return void: they cannot prove delivery. Add a checked commit API (success/error + read-back verification of saved anchors/result) and propagate failure before ACK; notify subscribers only after successful persisted commit. Never ACK merely because current save() returned. Native serialize writes; web coordinate tabs using storage events plus a tested single-writer/locking mechanism. Do not claim localStorage read/modify/write itself is atomic across tabs.
- Persist `submitting` intent before POST; atomically record returned generationId immediately on202, then discard local input snapshot. HTTP202 may already represent terminal status on replay; poll immediately. On restart, scan ALL owner-scoped pending markers, not just visible chat.
- Before202/lost202: recover the persisted operation with **same chatId+userMessageId and identical persisted snapshot**: creation re-POSTs root; a previously user-authorized retry re-POSTs its exact `/failedId/retry` path. Never change the persisted failedId or infer a new retry from a failed status. Use controlled transport recovery2s,5s,10s then max30s, pause offline/background, stop unresolved submission after24h and show recoverable submission error. This is explicitly idempotent admission recovery permitted by Pedro, not calling the model again for an existing generation. Server must return existing row on same key. This loop may replay only an already persisted user-requested retry operation, never initiate a fresh retry or choose the current failed ID itself; unique retry_of guarantees such replay cannot start another attempt. Tombstone metadata lasts30days, longer than auto-admission recovery window.
- While ANY session has pending IDs and app is foreground, poll immediately then2s,3s,5s,8s→10s cap with±20% jitter; one in-flight poll per ID, maximum3 concurrent network operations globally. Back off transport failures5/10/20/30s; resume immediately on foreground/network restoration/opening pending chat. Pause on sign-out; do not mix previous-owner jobs into another account. Multiple chats run concurrently, same-chat send blocked during nonterminal generation.
- GET completed: validate canonical CoachAnswer and anchor user/chat/message, stable assistant_message_id and model/schema version. Recheck swap compatibility against current local routines, not stale send-time data; materialize optional recommendation using stable swap_recommendation_id, never duplicate cards or auto-apply. Do not call backend.ask to “recover.”
- Merge assistant result exactly once after its original userMessageId in that chat, retain timestamps/lineage. Existing completed answer cannot be overwritten by a late failure or result from another attempt. Manual retry updates the failed placeholder to a new canonical answer; no duplicate user bubble. Store failure does NOT ACK; show storage error and retry local delivery, not inference.
- **Only after durable local chat/result and recommendation materialization succeeds**, ACK with generationId and assistantMessageId. Server checks ownership/IDs/completed then atomically sets acknowledged_at, result=null, payload_purged_at. It retains terminal metadata/tombstone. Lost ACK response can be re-ACKed safely; result was already saved locally. GET after ACK returns completed+delivered metadata, not an automatic regeneration. App clears pending only after local terminal commit; unacknowledged terminal delivery is recoverable on restart.
- Deleted chat: local tombstone suppresses late merge, never resurrect chat. Do not falsely ACK as persisted; a separate authenticated discard operation may explicitly delete its mailbox payload when user deletes that chat, otherwise TTL expires it. Missing/pruned anchors must not cause wrong-session append. Protect active anchors within existing30-chat/200-message caps; reject new send if all capacity is protected rather than drop work silently.
- Failed: persistent safe error + manual `Tentar novamente`. User action calls retry endpoint, new generation UUID/attempt, same logical request/user message. No automatic provider call on GET/ACK/reconcile/error display. Before a manual retry HTTP request, persist operation=retry, the exact failed generationId and immutable fresh context snapshot; clear this intent only after child ID is saved or a known terminal submission rejection. Lost202 recovery replays the same manual operation, never another model attempt. Retry uses fresh current context, validated explicitly; immutable input fingerprint belongs to each attempt (DDL includes per-attempt fingerprint for fresh retry context), while original request fingerprint detects duplicate original create. Do not compare manual-retry context to original-create digest as if it were the same submission.

## Retention/privacy and housekeeping

ZDR applies to OpenRouter, NOT to our Supabase mailbox. Results may contain personal training/health content. Request/history/full context/provider raw body/JWT/API key are not stored on server for this executor; validated input lives in the accepting invocation. Local unacknowledged submission snapshot is health data on the device, purged after admission or24h unresolved intent expiry.

Completed unacknowledged result retained7days, then safety TTL permits purge even without ACK. This is the explicit exception to “delete only after ACK”; normal deletion happens only after ACK. No early payload removal just because HTTP response was sent or a poll fetched it. GET enforces TTL even if physical purge has not run. ACK removes payload immediately only after confirmed local persistence. Status remains completed after purge/TTL; missing result is delivery_expired metadata, not a generation reset/failed inference.

Future approved pg_cron housekeeping, hourly, performs: lease reconciliation/finalization; result payload nulling where payload_expires_at<=now;30-day metadata/request-chain cleanup. Retain generation source IDs needed for dedupe30days; extend whole chain's metadata expiry on explicit new attempts. Index scans bound jobs; use SKIP LOCKED batches to avoid worker/result races. Scope housekeeping RPC EXECUTE to service-role/DB job owner only, not authenticated. Record only counts/categories. If pg_cron unavailable, rollout stops until a scheduled purge is approved; no false TTL promise. Backups/PITR have separate configured retention to disclose; live TTL is not immediate backup erasure.

Owner account deletion cascades rows. Authenticated explicit chat deletion may request payload discard for matching owner/chat only; do not bulk delete other owners. No result logging/analytics. RLS/grants tested with owner, unrelated user, anon and allowlisted-vs-not gate controls. Service role necessarily bypasses RLS, so manual code/SQL ownership predicates are part of the security proof.

## Does Option2 cover the required close/reopen scenarios?

**Yes for client lifecycle recovery with either completed result or recoverable terminal failure, after real-device proof. Not a guarantee of successful inference through server crashes.**

|Scenario|Specified evidence / outcome|
|---|---|
|1. Send and close Coach immediately|Coordinator continues admission; waitUntil runs off-screen; return sees processing/answer/error, user bubble once|
|2. Open another session while first processes|Both independent markers; first result never appears in second|
|3. Return before completion|Persisted processing indicator remains and updates via subscription/poll|
|4. Return after completion|Mailbox result recovered once even if no screen existed at completion|
|5. Kill/reopen app mid-generation|After202 ID resumes polling; before202 persisted snapshot re-POSTs same key and obtains existing/first accepted row; no duplicate model execution for existing row|
|6. Provider failure|Safe stored failed category, manual retry makes one new generation|
|7. Timeout/function crash|Caught timeout stored or pending/processing lease becomes failed; no eternal spinner; late write fenced|
|8. No duplicate messages/responses|Double tap, lost202, replayed create/retry, repeated GET, failed local save and lost ACK all use stable anchors/IDs and unique request/attempt constraints|

Additional tests: completed-result recovery before ACK; ACK loss; app kill between local merge and ACK; session deletion/tombstone; wrong-owner/wrong-chat/wrong-message delivery; stale failed-attempt result after successful retry; stuck pending before worker start; stuck processing after provider returns; cross-user RLS/API denial; service-only writes; refreshed/expired client auth; quota/refund exactly once; multiple sessions; per-chat active uniqueness; safety TTL.

Automated: Vitest actual worker/accept/reconcile with fake DB/clock/waitUntil/provider, HTTP/API tests and local Supabase/pgTAP transaction/RLS tests; Jest store/coordinator/navigation using deferred promises and rehydration. Device checklist and evidence live in plan; none claimed run during documentation.

## Minimal pgmq alternative — only if the guarantee is strengthened

Gap remaining: row accepted but invocation crashes before worker start; accepted work may never call provider and instead becomes failed. Client interruption alone does NOT require a queue; guaranteed eventual worker start after accepting-server crash does. Minimal upgrade would atomically enqueue generationId alongside acceptance in Supabase pgmq, plus an actual scheduled/triggered consumer (e.g. Supabase Edge Function called by pg_cron). A table or queue alone is not an executor.

Consumer visibility lease + claim fencing permits safe delivery retries of UNSTARTED jobs. Once model_dispatch_started is committed, redelivery after ambiguous failure must mark interrupted/failed rather than automatically call OpenRouter again unless Pedro explicitly approves model re-execution. pgmq's visibility-window delivery guarantee is NOT exactly-once external model billing; network ambiguity remains. It also requires persisting minimized job input to survive accepting invocation loss, a larger privacy/TTL surface. See https://supabase.com/docs/guides/queues .

Therefore **do not introduce pgmq now**: approved failed/manual-retry semantics close all8 tests without it. If Pedro instead demands automatic eventual success after crash, stop and obtain approval for this minimal queue/consumer/input-retention/retry-policy change before implementation.

## Acceptance gates / sequencing

P0 first, then this mailbox/store/coordinator work and real-device scenarios; P1/P2 separate. Before implementation/rollout: resolve/manual-confirm key/account mapping; verify actual Fluid/deployed duration/cancellation; review service-role provisioning; create local migration/RLS proof; obtain explicit production migration/env/deploy approval separately. Add new API function explicit60s and test waitUntil behaviour under real disconnect in an authorized controlled deployment. No code, env, billing, deploy or production data was changed while finalizing this design.
