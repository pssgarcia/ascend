-- The AI coach by plan (docs/PRO-SPEC.md 2.1; D114, D116, D120). Replaces the owner allowlist (COACH_OWNER_IDS, D95).
--
-- Every coach question, synchronous (`consume_coach_quota`, D61/D66) or through the background mailbox (`coach_gen_accept`
-- and `coach_gen_retry`, 0014, D121), now reserves its ticket through ONE internal function, `coach_reserve`:
--   1. Access: the `pro` flag is on for the person (`flag_on`, 0016) AND their effective plan (`effective_entitlement`,
--      0015) has `features.coach`. Otherwise `plan_required`, before anything is counted (and so before any model call).
--   2. Limits come from `plans.limits`, never from the caller: `daily_coach` (day in America/Sao_Paulo, renews at local
--      midnight) and `rolling_30d_coach` (sum of coach_usage over the days after today - 30). `p_limit` (the server's
--      COACH_DAILY_LIMIT) may only LOWER the daily limit, as an emergency cap; null means no cap.
--   3. Annual bonus (D116): when the daily or the 30-day quota is used up, one unit of the person's unexpired
--      `coach_bonus_credits` (soonest to expire first, used < granted) is taken in the same ticket
--      (`coach_tickets.bonus_credit_id`). A bonus question is not counted in coach_usage, so it never eats the next days.
--   4. One lock per person: N simultaneous questions with k left -> exactly k pass.
-- A failed answer is given back where it came from: to the bonus credit when the ticket used one, otherwise to the day
-- (refunds capped at the daily limit, as in 0007).
--
-- The mailbox tables' SELECT policies of 0014 hard-coded the owner's id; they now let each person read their own rows
-- (column grants of 0014 still hide the claim token, the ticket and the fingerprint).
--
-- Run once in the Supabase SQL editor, after 0016, BEFORE deploying the coach server that reads the new answer. The
-- server deployed before it keeps working (same function names and signatures; `left` is still -1 when refused). Safe to
-- run again.

alter table public.coach_tickets add column if not exists bonus_credit_id uuid;
-- No foreign key on purpose: a refund (D116) may delete the bonus row while a ticket is open; the ticket must still read
-- as a bonus ticket, so that a failure then gives nothing back to the day.

-- 1) The one place that decides whether a question may be asked ---------------------------------------------------------

-- Reserves one question for a VERIFIED user id (the caller proves it: auth.uid() in consume_coach_quota, the coach
-- server's verified token in the mailbox). Returns
--   { status: ok | plan_required | over_quota, ticket, source: plan | bonus | null, left, left_30d, bonus_left, renews_at }
-- where left / left_30d / bonus_left are what remains AFTER this question, and renews_at is when the next question by the
-- plan becomes possible: the next midnight in Sao Paulo, or, when the 30-day cap is used up, the first later midnight at
-- which enough old days have left the window (coach_renews_at). Internal: service role and the functions below only.
-- The first Sao Paulo midnight after `p_today` at which the person's usage in the 30-day window (days after that date - 30)
-- is below `p_rolling`. No usage happens on later days yet, so on any later day the daily limit allows a question too.
create or replace function public.coach_renews_at(p_user_id uuid, p_today date, p_rolling integer)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d date := p_today + 1;
begin
  if p_rolling > 0 then
    while d < p_today + 30
      and (select coalesce(sum(u.calls), 0) from public.coach_usage u where u.user_id = p_user_id and u.day > d - 30) >= p_rolling loop
      d := d + 1;
    end loop;
  end if;
  return d::timestamp at time zone 'America/Sao_Paulo';
end;
$$;

revoke all on function public.coach_renews_at(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.coach_renews_at(uuid, date, integer) to service_role;

create or replace function public.coach_reserve(p_user_id uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  renews timestamptz := ((now() at time zone 'America/Sao_Paulo')::date + 1)::timestamp at time zone 'America/Sao_Paulo';
  plan public.plans%rowtype;
  daily integer;
  rolling integer;
  used_today integer;
  used_30d integer;
  bonus_id uuid;
  bonus_left integer;
  ticket uuid;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;
  -- One question at a time per person: the 30-day sum spans rows, so a row lock alone would not keep it exact.
  perform pg_advisory_xact_lock(hashtextextended('coach_quota:' || p_user_id::text, 0));
  -- A ticket left open for a day belongs to an answer that never finished; it can no longer be closed.
  delete from public.coach_tickets where user_id = p_user_id and created_at < now() - interval '1 day';

  select p.* into plan from public.plans p
  where p.code = coalesce((select e.plan_code from public.effective_entitlement(p_user_id) e), 'free');
  if not public.flag_on('pro', p_user_id) or not coalesce((plan.features ->> 'coach')::boolean, false) then
    return jsonb_build_object('status', 'plan_required', 'ticket', null, 'source', null, 'left', 0, 'left_30d', 0,
      'bonus_left', 0, 'renews_at', renews);
  end if;

  -- A missing limit is no quota at all (fail closed: every question costs money).
  daily := greatest(coalesce((plan.limits ->> 'daily_coach')::integer, 0), 0);
  if p_limit is not null then
    daily := least(daily, greatest(p_limit, 0));
  end if;
  rolling := greatest(coalesce((plan.limits ->> 'rolling_30d_coach')::integer, 0), 0);

  select coalesce(sum(u.calls) filter (where u.day = today), 0), coalesce(sum(u.calls), 0)
    into used_today, used_30d
  from public.coach_usage u
  where u.user_id = p_user_id and u.day > today - 30;

  if used_today < daily and used_30d < rolling then
    insert into public.coach_usage as u (user_id, day, calls) values (p_user_id, today, 1)
    on conflict (user_id, day) do update set calls = u.calls + 1;
    insert into public.coach_tickets (user_id, day, refund_cap) values (p_user_id, today, daily)
    returning id into ticket;
    select coalesce(sum(b.granted - b.used), 0) into bonus_left
    from public.coach_bonus_credits b where b.user_id = p_user_id and b.expires_at > now();
    if used_30d + 1 >= rolling then
      renews := public.coach_renews_at(p_user_id, today, rolling);
    end if;
    return jsonb_build_object('status', 'ok', 'ticket', ticket, 'source', 'plan',
      'left', least(daily - used_today - 1, rolling - used_30d - 1), 'left_30d', rolling - used_30d - 1,
      'bonus_left', bonus_left, 'renews_at', renews);
  end if;

  -- The day or the 30 days are used up: the annual bonus, soonest to expire first.
  select b.id into bonus_id from public.coach_bonus_credits b
  where b.user_id = p_user_id and b.expires_at > now() and b.used < b.granted
  order by b.expires_at, b.created_at
  limit 1
  for update;
  if bonus_id is not null then
    update public.coach_bonus_credits set used = used + 1 where id = bonus_id;
    insert into public.coach_tickets (user_id, day, refund_cap, bonus_credit_id) values (p_user_id, today, daily, bonus_id)
    returning id into ticket;
  end if;
  select coalesce(sum(b.granted - b.used), 0) into bonus_left
  from public.coach_bonus_credits b where b.user_id = p_user_id and b.expires_at > now();
  if used_30d >= rolling then
    renews := public.coach_renews_at(p_user_id, today, rolling);
  end if;
  return jsonb_build_object('status', case when ticket is null then 'over_quota' else 'ok' end, 'ticket', ticket,
    'source', case when ticket is null then null else 'bonus' end,
    'left', greatest(least(daily - used_today, rolling - used_30d), 0), 'left_30d', greatest(rolling - used_30d, 0),
    'bonus_left', bonus_left, 'renews_at', renews);
end;
$$;

revoke all on function public.coach_reserve(uuid, integer) from public, anon, authenticated;
grant execute on function public.coach_reserve(uuid, integer) to service_role;

-- 2) Closing a ticket: the call record, and a failed answer given back where it came from --------------------------------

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
    if tk.bonus_credit_id is not null then
      -- A ticket closes once, so each bonus refund matches one unit taken.
      update public.coach_bonus_credits set used = used - 1
      where id = tk.bonus_credit_id and user_id = p_user_id and used > 0;
    else
      update public.coach_usage
      set calls = greatest(calls - 1, 0), refunds = refunds + 1
      where user_id = p_user_id and day = tk.day and refunds < tk.refund_cap;
    end if;
  end if;
end;
$$;

revoke all on function public.coach_gen_close_ticket(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.coach_gen_close_ticket(uuid, uuid, jsonb) to service_role;

-- 3) The synchronous coach (apps/api /api/tutor), as the signed-in user ------------------------------------------------

-- Same name and parameter as 0006-0011, so the server deployed before this migration keeps working: `left` is -1 when the
-- question was refused (plan or quota), and `ticket` is set only when it was counted.
create or replace function public.consume_coach_quota(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  r jsonb;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  r := public.coach_reserve(uid, p_limit);
  if r ->> 'status' <> 'ok' then
    r := r || jsonb_build_object('left', -1, 'left_today', (r -> 'left'));
  else
    r := r || jsonb_build_object('left_today', (r -> 'left'));
  end if;
  return r - 'source';
end;
$$;

revoke all on function public.consume_coach_quota(integer) from public, anon;
grant execute on function public.consume_coach_quota(integer) to authenticated;

create or replace function public.finish_coach_call(p_ticket uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  perform public.coach_gen_close_ticket(uid, p_ticket, p);
end;
$$;

revoke all on function public.finish_coach_call(uuid, jsonb) from public, anon;
grant execute on function public.finish_coach_call(uuid, jsonb) to authenticated;

-- 4) The background mailbox (0014): the same rules through coach_reserve ----------------------------------------------

-- Kept for callers of 0014: the ticket, or null when refused (plan or quota).
create or replace function public.coach_gen_reserve_quota(p_user_id uuid, p_limit integer)
returns uuid
language plpgsql
as $$
begin
  return (public.coach_reserve(p_user_id, p_limit) ->> 'ticket')::uuid;
end;
$$;

revoke all on function public.coach_gen_reserve_quota(uuid, integer) from public, anon, authenticated;
grant execute on function public.coach_gen_reserve_quota(uuid, integer) to service_role;

-- As in 0014, plus the outcome `plan_required` and the quota left (`quota`) on created / over_quota / plan_required.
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
  q jsonb;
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

  q := public.coach_reserve(p_user_id, p_limit);
  if q ->> 'status' <> 'ok' then
    return jsonb_build_object('outcome', q ->> 'status', 'quota', q - 'ticket' - 'status' - 'source');
  end if;
  ticket := (q ->> 'ticket')::uuid;

  insert into public.coach_generation_requests (id, user_id, chat_id, user_message_id, input_fingerprint, current_generation_id)
  values (p_request_id, p_user_id, p_chat_id, p_user_message_id, p_fingerprint, p_generation_id);
  insert into public.coach_generations (id, request_id, user_id, chat_id, user_message_id, attempt_no, input_fingerprint,
    assistant_message_id, swap_recommendation_id, quota_ticket_id, deadline_at, requested_model, prompt_version, schema_version)
  values (p_generation_id, p_request_id, p_user_id, p_chat_id, p_user_message_id, 1, p_fingerprint,
    p_assistant_message_id, p_swap_recommendation_id, ticket, p_deadline_at, left(p_requested_model, 80), left(p_prompt_version, 40), left(p_schema_version, 40))
  returning * into g;
  return jsonb_build_object('outcome', 'created', 'generation', public.coach_gen_json(g), 'quota', q - 'ticket' - 'status' - 'source');
end;
$$;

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
  q jsonb;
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

  q := public.coach_reserve(p_user_id, p_limit);
  if q ->> 'status' <> 'ok' then
    return jsonb_build_object('outcome', q ->> 'status', 'quota', q - 'ticket' - 'status' - 'source');
  end if;
  ticket := (q ->> 'ticket')::uuid;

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
  return jsonb_build_object('outcome', 'created', 'generation', public.coach_gen_json(child), 'quota', q - 'ticket' - 'status' - 'source');
end;
$$;

revoke all on function public.coach_gen_accept(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, text, text, text, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.coach_gen_retry(uuid, uuid, text, uuid, uuid, uuid, text, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.coach_gen_accept(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, text, text, text, timestamptz, integer) to service_role;
grant execute on function public.coach_gen_retry(uuid, uuid, text, uuid, uuid, uuid, text, text, text, timestamptz, integer) to service_role;

-- 5) The mailbox rows: each person reads their own (no hard-coded owner) -----------------------------------------------

drop policy if exists coach_generation_request_owner_select on public.coach_generation_requests;
drop policy if exists "own rows: read" on public.coach_generation_requests;
create policy "own rows: read" on public.coach_generation_requests
  for select to authenticated using (
    user_id = (select auth.uid())
    and metadata_expires_at > now());
drop policy if exists coach_generation_owner_select on public.coach_generations;
drop policy if exists "own rows: read" on public.coach_generations;
create policy "own rows: read" on public.coach_generations
  for select to authenticated using (
    user_id = (select auth.uid())
    and metadata_expires_at > now()
    and (result is null or payload_expires_at > now()));
