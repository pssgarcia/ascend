# Verification facts — P0 and mailbox prerequisites

Date: 2026-11-08, Brasília (UTC−3). Read-only verification after Pedro's conditional approval. No secrets or secret hashes recorded; no paid inference, top-up, env mutation, deployment or database write performed in this verification.

## Production credential identity: **not verifiable through available sanctioned reads**

Source `apps/api/src/vercel-tutor.ts` passes `process.env.TUTOR_API_KEY` to server; it does not read OPENROUTER_API_KEY. Box harness uses OPENROUTER_API_KEY.

Sanctioned Vercel `filter_project_envs(decrypt=false)` identified production TUTOR_API_KEY as sensitive/secret. Targeted `get_project_env` returned metadata only, `decrypted=false`, no value. Vercel CLI is not installed on the box; no alternate authentication, session/credential files or lower-level API was used. Do not infer identity from common project/account ownership. No secret was retrieved and no SHA256 comparison or production-key GET /key was possible.

Allowed box-key GET `/api/v1/key` metadata at verification: label hint `sk-or-v1-50b...d4c`; limit1 USD; usage0.170148555 USD; limit_remaining0.829851445 USD; is_free_tier=true. These are **key allowance** metadata, not account credit balance. Earlier `/credits` for the box credential returned total_credits0; this does not prove the production key belongs to that account.

Manual non-secret check for Pedro (do not paste the key): open OpenRouter dashboard → Keys in the intended production account/workspace. Locate the label/key hint used when production TUTOR_API_KEY was saved; compare its usage/activity with the box label hint and the three failing production requests at **15:57:27,15:57:41,15:59:16 Brasília (UTC−3), 2026-11-08**, preceded by successes15:49–15:55. Inspect request model/status402 in Activity and the account/workspace credit balance. Same label/usage alone is circumstantial, not cryptographic proof. If production key cannot be mapped from the original setup record, record identity as unknown; do not create/rotate keys just to make this check. A later secure sanctioned in-process dual-key hash/GET-key comparison may establish identical keys (identical hash implies same key/account); unequal hashes do not prove different accounts. Never share key values or full key hashes.

## Current non-secret production environment

Read via sanctioned project-variable metadata; no mutations:

|Variable|Present / current value|
|---|---|
|TUTOR_PROVIDER|yes, `openrouter`|
|TUTOR_BASE_URL|yes, `https://openrouter.ai/api/v1`|
|TUTOR_MODEL|yes, **`deepseek/deepseek-v4.1-flash`**, explicit override|
|TUTOR_MAX_OUTPUT_TOKENS|yes, **`16000`**|
|TUTOR_TIMEOUT_MS|yes, **`55000`**|
|TUTOR_API_KEY|yes, sensitive secret, unreadable|

Important: changing the source default alone will NOT pin production while TUTOR_MODEL explicitly overrides it. A separately approved env/config rollout must set the override to `deepseek/deepseek-v4.1-flash-1017` (or remove it to use pinned default). None was done here. Production environment comment on16000 says volume answers hit8k incomplete/cutoff; comment is corroborating configuration history, not a fresh test.

## Token/model evidence and decision

|Evidence|Requested cap|Result / limit of evidence|
|---|---:|---|
|`review/smoke/contract-a-rebench-prod.mjs:9` + results-contract-a-prod-rebench.json|8000|Older alias/schema mirror, two volume_frequency runs incomplete. Filename “prod” did not mean an authenticated deployed `/api/tutor` call.|
|`review/smoke/concise-before-after-bench.mjs:10` + CONCISE-BEFORE-AFTER-REPORT.md:3–8|16000|Pinned ...-1017,12 before/after runs, strict output accepted; reconstructed request.|
|`review/smoke/conversational/bench.mjs:11,66`|16000|Pinned ...-1017, reconstructed multi-turn provider calls, not actual server route.|
|`review/p0-coach-failure/reproduce.mjs:7` + reproduction-result.json|16000|Exact committed production-bundle OpenAIGateway/buildParams + locked SDK/Zod parsed successfully; HTTP200,4.915s. Still not deployed owner-auth entry/quota path.|
|Current production TUTOR_MAX_OUTPUT_TOKENS|16000|Config metadata verified; this cap was in place for production successes and failures.|

**Chosen release configuration: `deepseek/deepseek-v4.1-flash-1017` +16000 output tokens.** Make OpenRouter source defaults match both; retain deliberate overrides. Do not reduce to8000 based on lower credit admission: it has truncation evidence. “Can afford N tokens” depends on account credits, pricing/routing, prompt/input cost and requested maximum output; it is not a schema token limit and can change as balance changes. Pinned16000 succeeding once is not a substitute for production validation after a confirmed top-up.

## Vercel execution facts (verified vs unavailable)

- Project: prj_SQ8FfwNHIYotLEsGedx5j6V6cxiJ, team team_ZqP0qLGeJp55zNb5rSj5vNfC. `get_git_deployment_context` reports **Hobby** for this linked project/team.
- Current deployment reported by project: dpl_847rqippsrUSJKBkdNP5KucwCx3V. Repository `vercel.json` explicitly sets `functions["api/tutor.js"].maxDuration=60`; source/bundle exports GET/POST but no conflicting function duration export. Thus **verified configured tutor ceiling60s**, provider timeout55000ms. New mailbox function needs its OWN explicit60s entry; current exact api/tutor.js rule does not automatically cover it.
- `get_project` reports Node setting24.x. Historical runtime log marked nodejs26.x; do not silently equate current project setting with deployed runtime version.
- **Fluid on/off and dashboard project-default duration are NOT exposed by available project/team/deployment-flag tool responses** (`flags=[]`,status=null is not “Fluid off”). Do not claim Fluid on because modern projects default to it. Effective deployed function runtime configuration was not independently inspected. Pedro must verify project Settings → Functions/Advanced Settings (Fluid state/default duration) and deployment Function details for actual api/tutor duration/cancellation; this is a pre-rollout verification gate. Existing source config60s remains a known bound regardless of an unverified higher default.
- No supportsCancellation opt-in found in source config. Actual deployment cancellation settings still require confirmation; future mailbox explicitly protects invoked Promise with waitUntil, does not pass client request.signal upstream and must be tested with a real disconnect.

Official docs checked2026-11-08:

1. https://vercel.com/docs/functions/functions-api-reference#cancel-requests — cancellation is opt-in for Node routes; enabled disconnect termination can reclaim execution. Required post-disconnect work must be protected with waitUntil/after. No unconditional “every function always survives every client disconnect/crash” guarantee.
2. https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#waituntil — invoked Promise continues beyond response within **same invocation deadline**; timeout cancels it. getDeadline includes waitUntil work. Non-Next Ascend uses @vercel/functions; after() is analogous Next.js API, not required here.
3. https://vercel.com/docs/functions/configuring-functions/duration — explicit function maxDuration wins; Fluid Hobby has300s platform default/max but this does not change Ascend's60s rule. Timeout terminates function; crash has no promise replay guarantee.
4. https://supabase.com/docs/guides/queues — pgmq makes messages durable/visible to consumers; does not by itself run a consumer or guarantee exactly-once OpenRouter inference.

Conclusion: waitUntil is sufficient for approved client-close/reopen recovery **with a persisted mailbox and terminal failure lease**, not durable successful execution after server crash. Verify live disconnect behaviour before claiming device acceptance. No queue is required unless Pedro wants automatic worker-start/re-execution guarantees; that changes the no-automatic-model-retry contract.

## Release verification gates still open

1. Pedro maps production key/account (or secure sanctioned comparison becomes available).
2. Confirm Fluid/default/deployed function settings without changes.
3. Explicit approval for changing deployed TUTOR_MODEL override and any mailbox credential/migration/deploy, in a later execution task.
4. After Pedro confirms credit top-up on the correct account, obtain his go for ONE synthetic owner-auth production-route validation with pinned model/16000; no automatic repeat. Then separately approve the bounded multi-scenario reliability/device run. Do not perform credit purchases or paid calls from these docs.

## Additional source compatibility check

Read at47e4fe3 via GitHub: Coach.tsx:28 defines newId as Crypto.randomUUID, so chat/user message UUID anchors match current stored format. coachChats.ts write catches storage failures and save returns void; future mailbox ACK requires a new checked commit/read-back boundary, not trusting that current save succeeded. Native/web storage remains local-only.
