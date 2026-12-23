-- The weekly summary (#66; docs/specs/pro.md 2.3, D109, D114, D136). Generated on demand by POST /api/summary for the last
-- full week (Monday to Sunday, Sao Paulo time), once per person and week, with `weekly_summary_retries` more tries after a
-- failure. It has its own budget: nothing here touches the coach quota.
--
-- Both functions run with the person's own token (no service key). `claim_weekly_summary` counts the try BEFORE the model
-- is called and hands the server a claim; only the holder of the claim may close it. The claim is not readable, so nobody
-- can give back a try the server is spending. Old rows stay readable after a downgrade.
--
-- `my_entitlement()` is 0023's plus `trial.weekly_summaries`. The app before this migration ignores the new field.

create table if not exists public.weekly_summaries (
  user_id     uuid not null references auth.users (id) on delete cascade,
  week_start  date not null check (extract(isodow from week_start) = 1),
  -- empty: nothing to write about yet (no workouts in the cloud for that week); it costs no try and can be claimed again.
  status      text not null check (status in ('generating', 'ready', 'failed', 'empty')),
  attempts    smallint not null default 0,
  facts       jsonb check (octet_length(facts::text) <= 100000),
  reading     jsonb,
  -- Model, tokens, cost and error code of the last try. Never text.
  call        jsonb check (octet_length(call::text) <= 2000),
  claim       uuid,
  claimed_at  timestamptz,
  finished_at timestamptz,
  created_at  timestamptz not null default now(),
  primary key (user_id, week_start)
);
alter table public.weekly_summaries enable row level security;
drop policy if exists "own weekly summaries" on public.weekly_summaries;
create policy "own weekly summaries" on public.weekly_summaries for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.weekly_summaries from anon, authenticated;
grant select (user_id, week_start, status, facts, reading, finished_at) on public.weekly_summaries to authenticated;

-- Returns { status, week_start, can_retry, claim?, facts?, reading? }. status: claimed (the caller generates it now),
-- generating (someone else is), ready, failed (p_retry asks for another try), plan_required.
create or replace function public.claim_weekly_summary(p_retry boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  week date := (date_trunc('week', now() at time zone 'America/Sao_Paulo') - interval '7 days')::date;
  s public.weekly_summaries%rowtype;
  p public.plans%rowtype;
  max_attempts integer;
  new_claim uuid := gen_random_uuid();
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('weekly_summary:' || uid::text, 0));
  select * into s from public.weekly_summaries w where w.user_id = uid and w.week_start = week;
  if s.status = 'ready' then
    return jsonb_build_object('status', 'ready', 'week_start', week, 'can_retry', false, 'facts', s.facts, 'reading', s.reading);
  end if;

  select * into p from public.plans where code = coalesce((select e.plan_code from public.effective_entitlement(uid) e), 'free');
  if not public.flag_on('pro', uid) or not coalesce((p.features ->> 'weekly_summary')::boolean, false) then
    return jsonb_build_object('status', 'plan_required', 'week_start', week, 'can_retry', false);
  end if;
  max_attempts := 1 + greatest(coalesce((p.limits ->> 'weekly_summary_retries')::integer, 0), 0);

  -- The function is stopped after 60 s, so an older claim belongs to an invocation that died: a failed try.
  if s.status = 'generating' then
    if s.claimed_at > now() - interval '90 seconds' then
      return jsonb_build_object('status', 'generating', 'week_start', week, 'can_retry', false);
    end if;
    update public.weekly_summaries set status = 'failed', claim = null, finished_at = now()
    where user_id = uid and week_start = week
    returning * into s;
  end if;

  if s.status = 'failed' and (not coalesce(p_retry, false) or s.attempts >= max_attempts) then
    return jsonb_build_object('status', 'failed', 'week_start', week, 'can_retry', s.attempts < max_attempts, 'facts', s.facts);
  end if;

  insert into public.weekly_summaries as w (user_id, week_start, status, attempts, claim, claimed_at)
  values (uid, week, 'generating', 1, new_claim, now())
  on conflict (user_id, week_start) do update
    set status = 'generating', attempts = w.attempts + 1, claim = new_claim, claimed_at = now()
  returning * into s;
  return jsonb_build_object('status', 'claimed', 'week_start', week, 'can_retry', s.attempts < max_attempts, 'claim', new_claim);
end;
$$;

revoke all on function public.claim_weekly_summary(boolean) from public, anon;
grant execute on function public.claim_weekly_summary(boolean) to authenticated;

-- Closes a claim once. p: { status: ready | failed | empty, facts, reading: { focus, text }, call }. False when the claim is
-- not open any more (closed, or taken over after it expired).
create or replace function public.finish_weekly_summary(p_claim uuid, p jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  outcome text := p ->> 'status';
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if outcome is null or outcome not in ('ready', 'failed', 'empty')
     or (outcome = 'ready' and (coalesce(p #>> '{reading,focus}', '') = '' or coalesce(p #>> '{reading,text}', '') = '')) then
    raise exception 'invalid summary' using errcode = '22023';
  end if;
  update public.weekly_summaries w set
    status = outcome,
    attempts = w.attempts - case when outcome = 'empty' then 1 else 0 end,
    facts = nullif(p -> 'facts', 'null'::jsonb),
    reading = case when outcome = 'ready' then
      jsonb_build_object('focus', left(p #>> '{reading,focus}', 200), 'text', left(p #>> '{reading,text}', 1000)) end,
    call = nullif(p -> 'call', 'null'::jsonb),
    claim = null,
    finished_at = now()
  where w.user_id = uid and w.claim = p_claim and w.status = 'generating';
  return found;
end;
$$;

revoke all on function public.finish_weekly_summary(uuid, jsonb) from public, anon;
grant execute on function public.finish_weekly_summary(uuid, jsonb) to authenticated;

create or replace function public.my_entitlement()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  e record;
  p public.plans%rowtype;
  used_today integer;
  used_30d integer;
  bonus_left integer;
  kept integer;
  trial jsonb;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select * into e from public.effective_entitlement(uid);
  select * into p from public.plans where code = coalesce(e.plan_code, 'free');

  select coalesce(sum(u.calls) filter (where u.day = today), 0), coalesce(sum(u.calls), 0)
    into used_today, used_30d
  from public.coach_usage u
  where u.user_id = uid and u.day > today - 30;

  select coalesce(sum(b.granted - b.used), 0) into bonus_left
  from public.coach_bonus_credits b
  where b.user_id = uid and b.expires_at > now();

  select count(*) into kept from public.routines r where r.user_id = uid and not r.deleted;

  select jsonb_build_object(
      'ends_at', g.ends_at,
      'coach_questions', (select coalesce(sum(u.calls), 0) from public.coach_usage u
                          where u.user_id = uid
                            and u.day between (g.created_at at time zone 'America/Sao_Paulo')::date
                                          and (g.ends_at at time zone 'America/Sao_Paulo')::date),
      'weekly_summaries', (select count(*) from public.weekly_summaries w
                           where w.user_id = uid and w.status = 'ready' and w.finished_at between g.created_at and g.ends_at))
    into trial
  from (select t.created_at, least(t.revoked_at, t.expires_at) as ends_at
        from public.entitlement_grants t where t.user_id = uid and t.reason = 'trial') g;

  return jsonb_build_object(
    'pro_available', public.flag_on('pro', uid),
    'plan', p.code,
    'status', coalesce(e.status, 'none'),
    'source', e.source,
    'current_period_end', e.current_period_end,
    'cancel_at_period_end', coalesce(e.cancel_at_period_end, false),
    'interval', e.interval,
    'founder', coalesce(e.founder, false),
    'trial_used', trial is not null,
    'trial', trial,
    'features', p.features,
    'limits', p.limits,
    'usage', jsonb_build_object(
      'coach_left_today', greatest(coalesce((p.limits ->> 'daily_coach')::integer, 0) - used_today, 0),
      'coach_left_30d', greatest(coalesce((p.limits ->> 'rolling_30d_coach')::integer, 0) - used_30d, 0),
      'coach_bonus_left', bonus_left,
      'routines', kept
    ),
    'billing', jsonb_build_object(
      'offers', jsonb_build_object('month', public.billing_offer(uid, 'month'), 'year', public.billing_offer(uid, 'year')),
      -- Null while there is no founder period, or after it.
      'founder_until', (select f.founder_until from public.plans f where f.code = 'pro' and f.founder_until > now()),
      -- Same rule as begin_cancel(true).
      'refundable_until', (select max(s.paid_at) + interval '7 days' from public.subscriptions s
                           where s.user_id = uid and s.status in ('active', 'canceled') and s.paid_at > now() - interval '7 days'),
      -- Same rule as begin_cancel(false).
      'renews', exists (select 1 from public.subscriptions s
                        where s.user_id = uid and s.kind = 'recurring' and not s.cancel_at_period_end
                          and s.status in ('trialing', 'active', 'past_due')),
      'overdue', exists (select 1 from public.subscriptions s
                         where s.user_id = uid and s.kind = 'recurring' and not s.cancel_at_period_end and s.status = 'past_due'),
      -- An unpaid Pix or card page left behind stops counting after a day.
      'pending', exists (select 1 from public.subscriptions s
                         where s.user_id = uid and s.status = 'pending' and s.created_at > now() - interval '1 day')
    )
  );
end;
$$;

revoke all on function public.my_entitlement() from public, anon;
grant execute on function public.my_entitlement() to authenticated;
