-- Billing schema of Ascend Pro (docs/PRO-SPEC.md section 3; D107, D111, D114-D116).
--
-- A person's plan is never stored: it is derived by `effective_entitlement` from paid subscriptions and grants
-- (owner, tester, comp, support, trial, and later org). The app learns it through `my_entitlement()`; limits are read
-- from `plans.limits`, never from the caller.
--
-- WRITES: subscriptions, customers, events and bonus credits come only from the billing server (webhooks, PR-08) and
-- the functions below; grants from the owner (SQL editor) and `start_trial`. People may SELECT their own
-- subscriptions, grants and bonus credits; there are no INSERT/UPDATE/DELETE policies for `anon`/`authenticated`.
-- These tables are not sync documents (not in CLOUD_TABLES).
--
-- Run once in the Supabase SQL editor, after 0001-0014, before deploying code that reads plans. Safe to run again.

-- 1) Plan catalog ----------------------------------------------------------------------------------------------------

create table if not exists public.plans (
  code        text        primary key,
  name        text        not null,
  active      boolean     not null default true,
  limits      jsonb       not null,
  features    jsonb       not null,
  prices      jsonb       not null default '{}',   -- cents per interval: { "month": 1490, "year": 9990 }
  created_at  timestamptz not null default now()
);
alter table public.plans enable row level security;
-- No policies: the app reads its plan through my_entitlement().

insert into public.plans (code, name, limits, features, prices) values
  ('free', 'Ascend Free',
   '{"routines": 5, "daily_coach": 0, "rolling_30d_coach": 0, "weekly_summary_retries": 0, "annual_bonus_coach": 0}',
   '{"coach": false, "unlimited_routines": false, "weekly_summary": false, "full_post_workout_summary": false}',
   '{}'),
  ('pro', 'Ascend Pro',
   '{"routines": null, "daily_coach": 10, "rolling_30d_coach": 150, "weekly_summary_retries": 1, "annual_bonus_coach": 100}',
   '{"coach": true, "unlimited_routines": true, "weekly_summary": true, "full_post_workout_summary": true}',
   '{"month": 1490, "year": 9990}')
on conflict (code) do nothing;

-- 2) Gateway customers and subscriptions -----------------------------------------------------------------------------

create table if not exists public.billing_customers (
  user_id               uuid        not null references auth.users (id) on delete cascade,
  provider              text        not null,
  provider_customer_id  text        not null,
  created_at            timestamptz not null default now(),
  primary key (provider, provider_customer_id),
  unique (user_id, provider)
);
alter table public.billing_customers enable row level security;
-- No policies: only the billing server reads and writes customers.

create table if not exists public.subscriptions (
  id                        uuid        primary key default gen_random_uuid(),
  user_id                   uuid        not null references auth.users (id) on delete cascade,
  provider                  text        not null,   -- web_<gateway>; later app_store, play_store
  provider_subscription_id  text        not null,
  plan_code                 text        not null references public.plans (code),
  interval                  text        not null check (interval in ('month', 'year')),
  price_cents               integer     not null check (price_cents >= 0),
  founder                   boolean     not null default false,
  status                    text        not null check (status in
                              ('pending', 'trialing', 'active', 'past_due', 'canceled', 'expired', 'refunded')),
  current_period_start      timestamptz,
  current_period_end        timestamptz,
  cancel_at_period_end      boolean     not null default false,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (provider, provider_subscription_id)
);
create index if not exists subscriptions_user on public.subscriptions (user_id);
alter table public.subscriptions enable row level security;
drop policy if exists "own rows: read" on public.subscriptions;
create policy "own rows: read" on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()));

-- 3) Grants: Pro without a subscription ------------------------------------------------------------------------------

create table if not exists public.entitlement_grants (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users (id) on delete cascade,
  plan_code   text        not null references public.plans (code),
  reason      text        not null check (reason in ('owner', 'tester', 'comp', 'support', 'trial', 'org')),
  expires_at  timestamptz,                -- null: no end
  revoked_at  timestamptz,
  created_by  uuid,                       -- who granted it (null: a function or the SQL editor)
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists entitlement_grants_user on public.entitlement_grants (user_id);
-- One trial per account, ever (D111), also under concurrent calls.
create unique index if not exists entitlement_grants_one_trial on public.entitlement_grants (user_id) where reason = 'trial';
alter table public.entitlement_grants enable row level security;
drop policy if exists "own rows: read" on public.entitlement_grants;
create policy "own rows: read" on public.entitlement_grants
  for select to authenticated using (user_id = (select auth.uid()));

-- The owner (until now COACH_OWNER_IDS in packages/tutor/src/owner.ts) keeps Pro without a subscription.
insert into public.entitlement_grants (user_id, plan_code, reason, note)
select u.id, 'pro', 'owner', 'project owner'
from auth.users u
where u.id = 'd41da888-43c0-481c-ad30-9eacd9388724'
  and not exists (select 1 from public.entitlement_grants g where g.user_id = u.id and g.reason = 'owner');

-- 4) Annual bonus of coach questions (D116) --------------------------------------------------------------------------

create table if not exists public.coach_bonus_credits (
  id               uuid        primary key default gen_random_uuid(),
  user_id          uuid        not null references auth.users (id) on delete cascade,
  subscription_id  uuid        not null references public.subscriptions (id) on delete cascade,
  period_start     timestamptz not null,
  granted          integer     not null check (granted >= 0),
  used             integer     not null default 0 check (used >= 0 and used <= granted),
  expires_at       timestamptz not null,
  created_at       timestamptz not null default now(),
  unique (subscription_id, period_start)
);
create index if not exists coach_bonus_credits_user on public.coach_bonus_credits (user_id, expires_at);
alter table public.coach_bonus_credits enable row level security;
drop policy if exists "own rows: read" on public.coach_bonus_credits;
create policy "own rows: read" on public.coach_bonus_credits
  for select to authenticated using (user_id = (select auth.uid()));

-- 5) Gateway events, recorded once each ------------------------------------------------------------------------------

create table if not exists public.billing_events (
  id                 bigint      generated always as identity primary key,
  provider           text        not null,
  provider_event_id  text        not null,
  event_type         text        not null,
  payload            jsonb       not null default '{}',
  received_at        timestamptz not null default now(),
  processed_at       timestamptz,
  processing_status  text        not null default 'received' check (processing_status in ('received', 'processed', 'failed', 'ignored')),
  error              text,
  unique (provider, provider_event_id)
);
alter table public.billing_events enable row level security;
-- No policies: only the billing server reads and writes events.

-- 6) Effective plan --------------------------------------------------------------------------------------------------

-- The plan that gives the person access now: an access-giving subscription first, then a valid grant; Free otherwise.
-- Access: trialing or active; canceled only until the paid period ends. Pending, past_due, expired and refunded give
-- none (tolerance for past_due is still to be decided, docs/PRO-SPEC.md section 5). Internal: the app calls my_entitlement.
create or replace function public.effective_entitlement(p_user uuid)
returns table (
  plan_code             text,
  status                text,
  source                text,
  current_period_end    timestamptz,
  cancel_at_period_end  boolean,
  "interval"            text,
  founder               boolean,
  subscription_id       uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select s.plan_code, s.status, s.provider as source, s.current_period_end, s.cancel_at_period_end,
           s.interval, s.founder, s.id as subscription_id, 0 as rank
    from public.subscriptions s
    where s.user_id = p_user
      and (s.status in ('trialing', 'active')
           or (s.status = 'canceled' and s.current_period_end > now()))
    union all
    select g.plan_code, case when g.reason = 'trial' then 'trialing' else 'granted' end, g.reason, g.expires_at, false,
           null, false, null, 1
    from public.entitlement_grants g
    where g.user_id = p_user
      and g.revoked_at is null
      and (g.expires_at is null or g.expires_at > now())
  )
  select c.plan_code, c.status, c.source, c.current_period_end, c.cancel_at_period_end, c.interval, c.founder,
         c.subscription_id
  from candidates c
  order by c.rank, c.current_period_end desc nulls first
  limit 1
$$;

revoke all on function public.effective_entitlement(uuid) from public, anon, authenticated;

-- The signed-in person's plan, limits and usage, for display. Never trusted by the server: every limit is checked again
-- where it is spent (coach quota, routine trigger, weekly summary).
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

  return jsonb_build_object(
    'plan', p.code,
    'status', coalesce(e.status, 'none'),
    'source', e.source,
    'current_period_end', e.current_period_end,
    'cancel_at_period_end', coalesce(e.cancel_at_period_end, false),
    'interval', e.interval,
    'founder', coalesce(e.founder, false),
    'trial_used', exists (select 1 from public.entitlement_grants g where g.user_id = uid and g.reason = 'trial'),
    'features', p.features,
    'limits', p.limits,
    'usage', jsonb_build_object(
      'coach_left_today', greatest(coalesce((p.limits ->> 'daily_coach')::integer, 0) - used_today, 0),
      'coach_left_30d', greatest(coalesce((p.limits ->> 'rolling_30d_coach')::integer, 0) - used_30d, 0),
      'coach_bonus_left', bonus_left,
      'routines', kept
    )
  );
end;
$$;

revoke all on function public.my_entitlement() from public, anon;
grant execute on function public.my_entitlement() to authenticated;

-- Starts the 7-day Pro trial of the signed-in person (D111): once per account, refused to someone who already has Pro.
create or replace function public.start_trial()
returns jsonb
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
  if exists (select 1 from public.effective_entitlement(uid) e where e.plan_code = 'pro') then
    raise exception 'already_pro' using errcode = 'P0001';
  end if;
  begin
    insert into public.entitlement_grants (user_id, plan_code, reason, expires_at, note)
    values (uid, 'pro', 'trial', now() + interval '7 days', '7-day trial');
  exception when unique_violation then
    raise exception 'trial_used' using errcode = 'P0001';
  end;
  return public.my_entitlement();
end;
$$;

revoke all on function public.start_trial() from public, anon;
grant execute on function public.start_trial() to authenticated;
