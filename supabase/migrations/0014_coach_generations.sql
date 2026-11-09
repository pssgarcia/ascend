-- Coach background generation mailbox (docs/superpowers/specs/2026-11-08-coach-background-generation-design.md).
--
-- A generation is accepted atomically (quota ticket + request + pending attempt), executed by the accepting Vercel
-- invocation (waitUntil) and stored here until the app has saved it locally and acknowledges it. This table is a
-- MAILBOX, not an executor: nothing here calls a model, and nothing re-runs an attempt. A pending/processing row past its
-- lease (`deadline_at`) reads as failed (generation_expired), so no row stays "processing" forever.
--
-- WRITES: only through the service-role-only functions below (the coach server verifies the user's JWT, then passes the
-- verified user id). Owners may SELECT their own rows (owner allowlist included, like the coach itself); there are no
-- INSERT/UPDATE/DELETE grants or policies for `anon`/`authenticated`. The service role bypasses RLS, so every function
-- predicates on the verified user id itself.
--
-- PRIVACY: results may carry personal training/health content and are NOT covered by the model provider's zero data
-- retention. A completed result is kept until the app acknowledges it (then cleared at once) or 7 days (safety TTL);
-- request/attempt metadata for 30 days (dedupe window). Request, history, full context, provider bodies, JWTs and API
-- keys are never stored. Fingerprints are private digests used only for equality checks.
--
-- NOT APPLIED by the code change that added this file. Run it in the SQL editor only after the separate production
-- approval (docs/superpowers/plans/2026-11-08-coach-background-generation.md, Task 6), before deploying the capability.
-- Housekeeping (hourly) is `select public.coach_gen_purge(200);` from pg_cron or any scheduler that runs as the
-- database owner/service role; scheduling it is part of that approval, not of this file. Additive: it never alters the
-- synchronous coach functions of 0006-0008, which keep working for installed clients.

-- ---------------------------------------------------------------------------------------------------------------
-- Roles (Supabase has this one; the guard keeps local test databases honest)
-- ---------------------------------------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.coach_generation_requests (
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

create table if not exists public.coach_generations (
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
    'internal','api','refused','refusal','truncated','not_configured','generation_expired','interrupted')),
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
  check (result is null or octet_length(result::text) <= 200000),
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

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'current_generation_belongs_to_request') then
    alter table public.coach_generation_requests add constraint current_generation_belongs_to_request
      foreign key (current_generation_id, id)
      references public.coach_generations(id, request_id)
      deferrable initially deferred;
  end if;
end
$$;

create unique index if not exists coach_one_active_generation_per_chat
  on public.coach_generations(user_id, chat_id)
  where status in ('pending','processing');
create index if not exists coach_generation_lease_scan on public.coach_generations(deadline_at)
  where status in ('pending','processing');
create index if not exists coach_generation_payload_expiry on public.coach_generations(payload_expires_at)
  where result is not null;
create index if not exists coach_generation_owner_created on public.coach_generations(user_id, created_at desc);
create index if not exists coach_generation_request_expiry on public.coach_generation_requests(metadata_expires_at);

-- ---------------------------------------------------------------------------------------------------------------
-- RLS and grants: owner-only SELECT of non-private columns; no client writes of any kind
-- ---------------------------------------------------------------------------------------------------------------
alter table public.coach_generation_requests enable row level security;
alter table public.coach_generations enable row level security;
revoke all on public.coach_generation_requests, public.coach_generations from anon, authenticated;
grant select (id, user_id, chat_id, user_message_id, current_generation_id, created_at, metadata_expires_at)
  on public.coach_generation_requests to authenticated;
grant select (id, request_id, user_id, chat_id, user_message_id, attempt_no,
  assistant_message_id, swap_recommendation_id, status, created_at, started_at, finished_at,
  updated_at, deadline_at, error_category, result, requested_model, returned_model,
  prompt_version, schema_version, acknowledged_at, payload_expires_at, payload_purged_at)
  on public.coach_generations to authenticated;

drop policy if exists coach_generation_request_owner_select on public.coach_generation_requests;
create policy coach_generation_request_owner_select on public.coach_generation_requests
  for select to authenticated using (
    user_id = (select auth.uid())
    and user_id = 'd41da888-43c0-481c-ad30-9eacd9388724'::uuid
    and metadata_expires_at > now());
drop policy if exists coach_generation_owner_select on public.coach_generations;
create policy coach_generation_owner_select on public.coach_generations
  for select to authenticated using (
    user_id = (select auth.uid())
    and user_id = 'd41da888-43c0-481c-ad30-9eacd9388724'::uuid
    and metadata_expires_at > now()
    and (result is null or payload_expires_at > now()));
-- No authenticated/anon INSERT/UPDATE/DELETE grants or policies.

grant select, insert, update, delete on public.coach_generation_requests, public.coach_generations to service_role;
-- The service functions below also settle the quota tickets and the call log of 0006-0008 on the user's behalf.
grant select, insert, update, delete on public.coach_usage, public.coach_tickets, public.coach_calls to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Lifecycle guard: constraints alone do not enforce every rule
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.coach_generations_guard()
returns trigger
language plpgsql
as $$
begin
  if new.id is distinct from old.id
     or new.request_id is distinct from old.request_id
     or new.user_id is distinct from old.user_id
     or new.chat_id is distinct from old.chat_id
     or new.user_message_id is distinct from old.user_message_id
     or new.attempt_no is distinct from old.attempt_no
     or new.retry_of_generation_id is distinct from old.retry_of_generation_id
     or new.input_fingerprint is distinct from old.input_fingerprint
     or new.assistant_message_id is distinct from old.assistant_message_id
     or new.swap_recommendation_id is distinct from old.swap_recommendation_id
     or new.created_at is distinct from old.created_at
     or new.deadline_at is distinct from old.deadline_at
     or new.requested_model is distinct from old.requested_model
     or new.prompt_version is distinct from old.prompt_version
     or new.schema_version is distinct from old.schema_version then
    raise exception 'coach generation identity is immutable' using errcode = '23514';
  end if;
  if new.status is distinct from old.status
     and not ((old.status = 'pending' and new.status in ('processing', 'failed'))
           or (old.status = 'processing' and new.status in ('completed', 'failed'))) then
    raise exception 'invalid coach generation transition % -> %', old.status, new.status using errcode = '23514';
  end if;
  if old.claim_token is not null and new.claim_token is distinct from old.claim_token then
    raise exception 'coach generation claim is immutable' using errcode = '23514';
  end if;
  if old.finished_at is not null and new.finished_at is distinct from old.finished_at then
    raise exception 'coach generation finished_at is immutable' using errcode = '23514';
  end if;
  if old.status in ('completed', 'failed') then
    if new.error_category is distinct from old.error_category
       or new.returned_model is distinct from old.returned_model
       or new.started_at is distinct from old.started_at then
      raise exception 'a finished coach generation keeps its outcome' using errcode = '23514';
    end if;
    if old.result is not null and new.result is not null and new.result is distinct from old.result then
      raise exception 'a completed coach result cannot be replaced' using errcode = '23514';
    end if;
    if old.result is null and new.result is not null then
      raise exception 'a purged coach result cannot be restored' using errcode = '23514';
    end if;
    if old.result is not null and new.result is null and new.acknowledged_at is null and new.payload_purged_at is null then
      raise exception 'a coach result is only cleared by an acknowledgement or a purge' using errcode = '23514';
    end if;
    if old.acknowledged_at is not null and new.acknowledged_at is distinct from old.acknowledged_at then
      raise exception 'coach generation acknowledgement is immutable' using errcode = '23514';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists coach_generations_guard on public.coach_generations;
create trigger coach_generations_guard before update on public.coach_generations
  for each row execute function public.coach_generations_guard();

-- ---------------------------------------------------------------------------------------------------------------
-- Internal helpers (reachable only through the service-role functions that call them)
-- ---------------------------------------------------------------------------------------------------------------

-- The generation as the API returns it: camelCase, no claim token, no ticket, no fingerprint. The result is withheld
-- once acknowledged or past its safety TTL (delivery_expired metadata, not a model failure).
create or replace function public.coach_gen_json(g public.coach_generations)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'generationId', g.id,
    'chatId', g.chat_id,
    'userMessageId', g.user_message_id,
    'assistantMessageId', g.assistant_message_id,
    'swapRecommendationId', g.swap_recommendation_id,
    'status', g.status,
    'attemptNo', g.attempt_no,
    'retryOfGenerationId', g.retry_of_generation_id,
    'deadlineAt', g.deadline_at,
    'createdAt', g.created_at,
    'updatedAt', g.updated_at,
    'finishedAt', g.finished_at,
    'errorCategory', g.error_category,
    'requestedModel', g.requested_model,
    'returnedModel', g.returned_model,
    'promptVersion', g.prompt_version,
    'schemaVersion', g.schema_version,
    'delivered', g.acknowledged_at is not null,
    'deliveryExpired', g.status = 'completed' and g.acknowledged_at is null
      and (g.result is null or g.payload_expires_at <= now()),
    'result', case when g.status = 'completed' and g.acknowledged_at is null and g.result is not null
      and g.payload_expires_at > now() then g.result else null end
  )
$$;

-- Counts one question for the user (same counter, ticket and refund cap as consume_coach_quota in 0008) and returns the
-- ticket, or null when today's limit is used up (nothing is counted then).
create or replace function public.coach_gen_reserve_quota(p_user_id uuid, p_limit integer)
returns uuid
language plpgsql
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  used integer;
  ticket uuid;
begin
  delete from public.coach_tickets where user_id = p_user_id and created_at < now() - interval '1 day';
  insert into public.coach_usage as u (user_id, day, calls)
  values (p_user_id, today, 1)
  on conflict (user_id, day) do update set calls = u.calls + 1 where u.calls < p_limit
  returning calls into used;
  if used is null or used > p_limit then
    return null;
  end if;
  insert into public.coach_tickets (user_id, day, refund_cap) values (p_user_id, today, greatest(p_limit, 0))
  returning id into ticket;
  return ticket;
end;
$$;

-- Closes a ticket with its call record and gives a failed answer back (finish_coach_call of 0008, for a verified user
-- id instead of auth.uid(): the worker cannot rely on a user token that outlives the disconnect). A ticket closes once.
create or replace function public.coach_gen_close_ticket(p_user_id uuid, p_ticket uuid, p jsonb)
returns void
language plpgsql
as $$
declare
  tk public.coach_tickets%rowtype;
  clamp_ms constant integer := 3600000;
  clamp_in constant integer := 2000000;
  clamp_out constant integer := 200000;
  input_n integer;
  cached_n integer;
begin
  if p_ticket is null then
    return;
  end if;
  delete from public.coach_tickets where id = p_ticket and user_id = p_user_id returning * into tk;
  if not found then
    return;
  end if;
  input_n := least(greatest(coalesce((p ->> 'input_tokens')::integer, 0), 0), clamp_in);
  cached_n := least(greatest(coalesce((p ->> 'cached_input_tokens')::integer, 0), 0), input_n);
  insert into public.coach_calls (user_id, provider, model, prompt_version, status, duration_ms, attempts, input_tokens,
    output_tokens, cached_input_tokens, cache_write_input_tokens, reasoning_tokens, proposals, rejected, issue_codes, history_turns)
  values (
    p_user_id,
    left(coalesce(p ->> 'provider', ''), 40),
    left(coalesce(p ->> 'model', ''), 80),
    left(coalesce(p ->> 'prompt_version', ''), 40),
    left(coalesce(p ->> 'status', ''), 40),
    least(greatest(coalesce((p ->> 'duration_ms')::integer, 0), 0), clamp_ms),
    least(greatest(coalesce((p ->> 'attempts')::integer, 0), 0), 2),
    input_n,
    least(greatest(coalesce((p ->> 'output_tokens')::integer, 0), 0), clamp_out),
    cached_n,
    least(greatest(coalesce((p ->> 'cache_write_input_tokens')::integer, 0), 0), input_n - cached_n),
    least(greatest(coalesce((p ->> 'reasoning_tokens')::integer, 0), 0), clamp_out),
    least(greatest(coalesce((p ->> 'proposals')::integer, 0), 0), 3),
    least(greatest(coalesce((p ->> 'rejected')::integer, 0), 0), 3),
    coalesce((select array_agg(left(c, 40)) from (select jsonb_array_elements_text(coalesce(p -> 'issue_codes', '[]'::jsonb)) as c limit 40) codes), '{}'),
    least(greatest(coalesce((p ->> 'history_turns')::integer, 0), 0), 100)
  );
  if coalesce(p ->> 'status', '') <> 'ok' then
    update public.coach_usage
    set calls = greatest(calls - 1, 0), refunds = refunds + 1
    where user_id = p_user_id and day = tk.day and refunds < tk.refund_cap;
  end if;
end;
$$;

-- Turns ONE expired pending/processing attempt into failed(generation_expired) and settles its ticket once. Never calls
-- a model. Zero-model pending expiry records attempts 0, not a fictitious provider attempt. Skips rows another
-- transaction holds (a worker finishing right now wins).
create or replace function public.coach_gen_expire(p_id uuid)
returns boolean
language plpgsql
as $$
declare
  g public.coach_generations%rowtype;
begin
  select * into g from public.coach_generations
  where id = p_id and status in ('pending', 'processing') and deadline_at <= now()
  for update skip locked;
  if not found then
    return false;
  end if;
  update public.coach_generations
  set status = 'failed', finished_at = now(), error_category = 'generation_expired', quota_ticket_id = null
  where id = g.id;
  perform public.coach_gen_close_ticket(g.user_id, g.quota_ticket_id, jsonb_build_object(
    'provider', 'openrouter', 'model', g.requested_model, 'prompt_version', g.prompt_version,
    'status', 'generation_expired', 'attempts', case when g.status = 'processing' then 1 else 0 end));
  return true;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Service-role lifecycle functions
-- ---------------------------------------------------------------------------------------------------------------

-- Accepts a logical send: inserts or dedupes the (user, chat, user message) key, reserves the quota once and creates the
-- first pending attempt, all or nothing. Outcomes: created | existing | fingerprint_conflict | active_conflict | over_quota.
-- Only `created` may start a worker. A replay of the same key returns the current attempt without quota or execution.
create or replace function public.coach_gen_accept(
  p_user_id uuid, p_chat_id uuid, p_user_message_id uuid, p_fingerprint text,
  p_request_id uuid, p_generation_id uuid, p_assistant_message_id uuid, p_swap_recommendation_id uuid,
  p_requested_model text, p_prompt_version text, p_schema_version text, p_deadline_at timestamptz, p_limit integer)
returns jsonb
language plpgsql
as $$
declare
  req public.coach_generation_requests%rowtype;
  g public.coach_generations%rowtype;
  ticket uuid;
  r record;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_chat_id::text, 0));
  -- Expired attempts of this chat first, so a stuck row never blocks a new send.
  for r in select id from public.coach_generations where user_id = p_user_id and chat_id = p_chat_id and status in ('pending', 'processing') and deadline_at <= now() loop
    perform public.coach_gen_expire(r.id);
  end loop;

  select * into req from public.coach_generation_requests where user_id = p_user_id and chat_id = p_chat_id and user_message_id = p_user_message_id;
  if found then
    if req.input_fingerprint <> p_fingerprint then
      return jsonb_build_object('outcome', 'fingerprint_conflict');
    end if;
    select * into g from public.coach_generations where id = req.current_generation_id;
    return jsonb_build_object('outcome', 'existing', 'generation', public.coach_gen_json(g));
  end if;

  if exists (select 1 from public.coach_generations where user_id = p_user_id and chat_id = p_chat_id and status in ('pending', 'processing')) then
    return jsonb_build_object('outcome', 'active_conflict');
  end if;

  ticket := public.coach_gen_reserve_quota(p_user_id, p_limit);
  if ticket is null then
    return jsonb_build_object('outcome', 'over_quota');
  end if;

  insert into public.coach_generation_requests (id, user_id, chat_id, user_message_id, input_fingerprint, current_generation_id)
  values (p_request_id, p_user_id, p_chat_id, p_user_message_id, p_fingerprint, p_generation_id);
  insert into public.coach_generations (id, request_id, user_id, chat_id, user_message_id, attempt_no, input_fingerprint,
    assistant_message_id, swap_recommendation_id, quota_ticket_id, deadline_at, requested_model, prompt_version, schema_version)
  values (p_generation_id, p_request_id, p_user_id, p_chat_id, p_user_message_id, 1, p_fingerprint,
    p_assistant_message_id, p_swap_recommendation_id, ticket, p_deadline_at, left(p_requested_model, 80), left(p_prompt_version, 40), left(p_schema_version, 40))
  returning * into g;
  return jsonb_build_object('outcome', 'created', 'generation', public.coach_gen_json(g));
end;
$$;

-- pending -> processing, once, for the invocation that accepted the row (it alone holds the claim token).
create or replace function public.coach_gen_claim(p_generation_id uuid, p_user_id uuid, p_claim_token uuid)
returns boolean
language plpgsql
as $$
declare
  n integer;
begin
  update public.coach_generations
  set status = 'processing', claim_token = p_claim_token, started_at = now()
  where id = p_generation_id and user_id = p_user_id and status = 'pending' and deadline_at > now();
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

-- Stores the terminal outcome of a claimed attempt, once. A late, duplicate or fenced-out finish (wrong token, expired
-- lease, already terminal) changes nothing and returns 'ignored'. Settles the ticket in the same transaction.
create or replace function public.coach_gen_finish(
  p_generation_id uuid, p_user_id uuid, p_claim_token uuid,
  p_result jsonb, p_error_category text, p_returned_model text, p_metrics jsonb)
returns text
language plpgsql
as $$
declare
  g public.coach_generations%rowtype;
  succeeded boolean := p_result is not null;
begin
  if (p_result is null) = (p_error_category is null) then
    raise exception 'exactly one of result and error_category is required' using errcode = '22023';
  end if;
  if p_result is not null and octet_length(p_result::text) > 200000 then
    raise exception 'coach result is too large' using errcode = '22023';
  end if;
  select * into g from public.coach_generations
  where id = p_generation_id and user_id = p_user_id and status = 'processing' and claim_token = p_claim_token and deadline_at > now()
  for update;
  if not found then
    return 'ignored';
  end if;
  update public.coach_generations
  set status = case when succeeded then 'completed' else 'failed' end,
      result = p_result,
      payload_expires_at = case when succeeded then now() + interval '7 days' end,
      error_category = p_error_category,
      returned_model = left(p_returned_model, 80),
      finished_at = now(),
      quota_ticket_id = null
  where id = g.id;
  perform public.coach_gen_close_ticket(g.user_id, g.quota_ticket_id,
    coalesce(p_metrics, '{}'::jsonb) || jsonb_build_object('status', case when succeeded then 'ok' else p_error_category end));
  return 'committed';
end;
$$;

-- Explicit manual retry of a FAILED current attempt: a NEW attempt (new id, new quota ticket, fresh input fingerprint) for
-- the same logical request and user message. The same failed id returns the same child; a stale failed id returns the
-- current attempt and never creates a grandchild.
-- Outcomes: created | existing | stale | not_found | not_failed | active_conflict | over_quota.
create or replace function public.coach_gen_retry(
  p_failed_generation_id uuid, p_user_id uuid, p_new_fingerprint text,
  p_generation_id uuid, p_assistant_message_id uuid, p_swap_recommendation_id uuid,
  p_requested_model text, p_prompt_version text, p_schema_version text, p_deadline_at timestamptz, p_limit integer)
returns jsonb
language plpgsql
as $$
declare
  failed public.coach_generations%rowtype;
  req public.coach_generation_requests%rowtype;
  child public.coach_generations%rowtype;
  cur public.coach_generations%rowtype;
  ticket uuid;
  horizon timestamptz := now() + interval '30 days';
  r record;
begin
  select * into failed from public.coach_generations where id = p_failed_generation_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || failed.chat_id::text, 0));
  for r in select id from public.coach_generations where user_id = p_user_id and chat_id = failed.chat_id and status in ('pending', 'processing') and deadline_at <= now() loop
    perform public.coach_gen_expire(r.id);
  end loop;
  select * into failed from public.coach_generations where id = p_failed_generation_id and user_id = p_user_id;
  select * into req from public.coach_generation_requests where id = failed.request_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  select * into child from public.coach_generations where retry_of_generation_id = p_failed_generation_id;
  if found then
    return jsonb_build_object('outcome', 'existing', 'generation', public.coach_gen_json(child));
  end if;
  select * into cur from public.coach_generations where id = req.current_generation_id;
  if cur.id <> p_failed_generation_id then
    return jsonb_build_object('outcome', 'stale', 'generation', public.coach_gen_json(cur));
  end if;
  if failed.status <> 'failed' then
    return jsonb_build_object('outcome', 'not_failed', 'generation', public.coach_gen_json(failed));
  end if;
  if exists (select 1 from public.coach_generations where user_id = p_user_id and chat_id = failed.chat_id and status in ('pending', 'processing')) then
    return jsonb_build_object('outcome', 'active_conflict');
  end if;

  ticket := public.coach_gen_reserve_quota(p_user_id, p_limit);
  if ticket is null then
    return jsonb_build_object('outcome', 'over_quota');
  end if;

  insert into public.coach_generations (id, request_id, user_id, chat_id, user_message_id, attempt_no, retry_of_generation_id,
    input_fingerprint, assistant_message_id, swap_recommendation_id, quota_ticket_id, deadline_at, requested_model, prompt_version, schema_version)
  values (p_generation_id, req.id, p_user_id, failed.chat_id, failed.user_message_id,
    (select max(attempt_no) + 1 from public.coach_generations where request_id = req.id), p_failed_generation_id,
    p_new_fingerprint, p_assistant_message_id, p_swap_recommendation_id, ticket, p_deadline_at,
    left(p_requested_model, 80), left(p_prompt_version, 40), left(p_schema_version, 40))
  returning * into child;
  update public.coach_generation_requests set current_generation_id = child.id, metadata_expires_at = horizon where id = req.id;
  -- The whole chain shares one retention horizon, so no attempt outlives (or strands) its tombstone.
  update public.coach_generations set metadata_expires_at = horizon where request_id = req.id;
  return jsonb_build_object('outcome', 'created', 'generation', public.coach_gen_json(child));
end;
$$;

-- Owner-scoped read: settles an expired lease first (never calls a model), then returns the attempt, or null when it is
-- not the user's. GET never executes anything.
create or replace function public.coach_gen_get(p_generation_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
as $$
declare
  g public.coach_generations%rowtype;
begin
  perform public.coach_gen_expire(p_generation_id);
  select * into g from public.coach_generations where id = p_generation_id and user_id = p_user_id and metadata_expires_at > now();
  if not found then
    return null;
  end if;
  return public.coach_gen_json(g);
end;
$$;

-- After the app saved the answer locally: marks it delivered and clears the stored result. Only a completed attempt with
-- the matching assistant message id of the same owner; repeating it is safe. Returns ok | not_found.
create or replace function public.coach_gen_ack(p_generation_id uuid, p_user_id uuid, p_assistant_message_id uuid)
returns text
language plpgsql
as $$
declare
  g public.coach_generations%rowtype;
begin
  select * into g from public.coach_generations
  where id = p_generation_id and user_id = p_user_id and assistant_message_id = p_assistant_message_id and status = 'completed'
  for update;
  if not found then
    return 'not_found';
  end if;
  if g.acknowledged_at is not null then
    return 'ok';
  end if;
  update public.coach_generations set acknowledged_at = now(), result = null, payload_purged_at = now() where id = g.id;
  return 'ok';
end;
$$;

-- The user deleted a chat: discards the stored results of that chat's attempts (owner and chat scoped). Processing
-- attempts are not cancelled; their result is cleared when the app acknowledges or the TTL passes.
create or replace function public.coach_gen_discard_chat(p_user_id uuid, p_chat_id uuid)
returns integer
language plpgsql
as $$
declare
  n integer;
begin
  update public.coach_generations
  set result = null, payload_purged_at = now()
  where user_id = p_user_id and chat_id = p_chat_id and status = 'completed' and result is not null;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Hourly housekeeping (scheduler: service role / database owner only): settles expired leases, clears results past their 7
-- day safety TTL even without an acknowledgement, and deletes whole request chains after 30 days. Bounded batches, SKIP
-- LOCKED, so it never races a worker. Returns counts only.
create or replace function public.coach_gen_purge(p_batch integer default 200)
returns jsonb
language plpgsql
as $$
declare
  expired integer := 0;
  purged integer := 0;
  deleted integer := 0;
  r record;
begin
  for r in select id from public.coach_generations where status in ('pending', 'processing') and deadline_at <= now() order by deadline_at limit p_batch loop
    if public.coach_gen_expire(r.id) then expired := expired + 1; end if;
  end loop;
  with due as (
    select id from public.coach_generations
    where result is not null and payload_expires_at <= now()
    order by payload_expires_at limit p_batch for update skip locked)
  update public.coach_generations g set result = null, payload_purged_at = now() from due where g.id = due.id;
  get diagnostics purged = row_count;
  with due as (
    select r2.id from public.coach_generation_requests r2
    where r2.metadata_expires_at <= now()
      and not exists (select 1 from public.coach_generations a where a.request_id = r2.id and a.status in ('pending', 'processing'))
    order by r2.metadata_expires_at limit p_batch for update skip locked)
  delete from public.coach_generation_requests q using due where q.id = due.id;
  get diagnostics deleted = row_count;
  return jsonb_build_object('expired', expired, 'purged', purged, 'deleted', deleted);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Function privileges: service role only
-- ---------------------------------------------------------------------------------------------------------------
revoke all on function public.coach_gen_json(public.coach_generations) from public, anon, authenticated;
revoke all on function public.coach_gen_reserve_quota(uuid, integer) from public, anon, authenticated;
revoke all on function public.coach_gen_close_ticket(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.coach_gen_expire(uuid) from public, anon, authenticated;
revoke all on function public.coach_gen_accept(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, text, text, text, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.coach_gen_claim(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.coach_gen_finish(uuid, uuid, uuid, jsonb, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.coach_gen_retry(uuid, uuid, text, uuid, uuid, uuid, text, text, text, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.coach_gen_get(uuid, uuid) from public, anon, authenticated;
revoke all on function public.coach_gen_ack(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.coach_gen_discard_chat(uuid, uuid) from public, anon, authenticated;
revoke all on function public.coach_gen_purge(integer) from public, anon, authenticated;
revoke all on function public.coach_generations_guard() from public, anon, authenticated;

grant execute on function public.coach_gen_json(public.coach_generations) to service_role;
grant execute on function public.coach_gen_reserve_quota(uuid, integer) to service_role;
grant execute on function public.coach_gen_close_ticket(uuid, uuid, jsonb) to service_role;
grant execute on function public.coach_gen_expire(uuid) to service_role;
grant execute on function public.coach_gen_accept(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, text, text, text, timestamptz, integer) to service_role;
grant execute on function public.coach_gen_claim(uuid, uuid, uuid) to service_role;
grant execute on function public.coach_gen_finish(uuid, uuid, uuid, jsonb, text, text, jsonb) to service_role;
grant execute on function public.coach_gen_retry(uuid, uuid, text, uuid, uuid, uuid, text, text, text, timestamptz, integer) to service_role;
grant execute on function public.coach_gen_get(uuid, uuid) to service_role;
grant execute on function public.coach_gen_ack(uuid, uuid, uuid) to service_role;
grant execute on function public.coach_gen_discard_chat(uuid, uuid) to service_role;
grant execute on function public.coach_gen_purge(integer) to service_role;
