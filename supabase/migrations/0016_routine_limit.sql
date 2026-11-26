-- Free plan routine limit, enforced by the database (docs/PRO-SPEC.md 2.2; D108), behind the `pro` flag (D120).
--
-- A routine becomes active when it is inserted not deleted, or restored (deleted -> not deleted). Then the person's
-- active routines (archived ones count) are counted under a per-user lock and, if the effective plan has a limit
-- (`plans.limits.routines`, Free: 5) that is already reached, the row is refused with SQLSTATE 23514 and the message
-- `routine limit exceeded`. The app's sync already handles 23514 row by row (`upsertWithFallback`), so a refused
-- routine stays on the device and the rest of the sync goes through.
--
-- Editing, archiving or deleting an existing routine always passes, so an account already above the limit keeps all its
-- routines and only cannot add more. An upsert fires the INSERT trigger even when the row exists (ON CONFLICT runs
-- after BEFORE INSERT triggers), so the function looks the row up instead of trusting TG_OP.
--
-- A routine version is refused while its routine is not on the server (`routine missing`), so a refused routine leaves
-- no versions behind. The app sends routines before their versions.
--
-- Run once in the Supabase SQL editor, after 0015. Safe to run again (the flag row is kept as it is).

-- 0) The `pro` flag (D120) ------------------------------------------------------------------------------------------
-- Ascend Pro exists for a person only while the flag is on for everyone (`enabled`) or for them (`user_ids`, the owner
-- while validating). Off: no routine limit, no trial, and the app shows nothing about plans. Turned on for everyone
-- at launch (docs/PRO-SPEC.md, PR-15) without a deploy:
--   update public.app_flags set enabled = true where key = 'pro';

create table if not exists public.app_flags (
  key         text        primary key,
  enabled     boolean     not null default false,
  user_ids    uuid[]      not null default '{}',
  note        text,
  updated_at  timestamptz not null default now()
);
alter table public.app_flags enable row level security;
-- No policies: read through functions only (my_entitlement), written by the owner in the SQL editor.

insert into public.app_flags (key, enabled, user_ids, note)
values ('pro', false, array['d41da888-43c0-481c-ad30-9eacd9388724']::uuid[], 'Ascend Pro (billing, limits, trial); owner validates first')
on conflict (key) do nothing;

create or replace function public.flag_on(p_key text, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select f.enabled or p_user = any (f.user_ids) from public.app_flags f where f.key = p_key), false)
$$;

revoke all on function public.flag_on(text, uuid) from public, anon, authenticated;

-- my_entitlement (0015) also says whether Pro exists for the person; start_trial refuses while it does not.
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
    'pro_available', public.flag_on('pro', uid),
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
  if not public.flag_on('pro', uid) then
    raise exception 'pro_unavailable' using errcode = 'P0001';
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

-- 1) Routine limit ---------------------------------------------------------------------------------------------------

create or replace function public.enforce_routine_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  was_active boolean;
  lim integer;
  kept integer;
begin
  if new.deleted then
    return new;
  end if;
  -- Only a person's own writes are limited. A write in someone else's name (or signed out) is refused by Row Level
  -- Security after this trigger, so say nothing about their plan; the server (service role) is trusted.
  if caller is null or new.user_id is distinct from caller then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    was_active := not old.deleted;
  else
    select not r.deleted into was_active from public.routines r where r.user_id = new.user_id and r.id = new.id;
  end if;
  if coalesce(was_active, false) then
    return new; -- an edit of a routine already kept
  end if;
  if not public.flag_on('pro', new.user_id) then
    return new; -- Pro is not launched for this person: no plans, no limit (D120)
  end if;

  select (p.limits ->> 'routines')::integer into lim
  from public.plans p
  where p.code = coalesce((select e.plan_code from public.effective_entitlement(new.user_id) e), 'free');
  if lim is null then
    return new; -- no limit on this plan
  end if;

  -- Two routines created at once must not both take the last place.
  perform pg_advisory_xact_lock(hashtextextended('routine_limit:' || new.user_id::text, 0));
  select count(*) into kept from public.routines r where r.user_id = new.user_id and not r.deleted and r.id <> new.id;
  if kept >= lim then
    raise exception 'routine limit exceeded (% of %)', kept, lim using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_routine_limit() from public, anon, authenticated;

drop trigger if exists enforce_routine_limit on public.routines;
create trigger enforce_routine_limit
  before insert or update on public.routines
  for each row execute function public.enforce_routine_limit();

-- 2) Routine versions -------------------------------------------------------------------------------------------------

create or replace function public.enforce_routine_version_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted then
    return new;
  end if;
  -- As above: only a person's own writes are checked here; Row Level Security handles the rest.
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    return new;
  end if;
  if not exists (select 1 from public.routines r where r.user_id = new.user_id and r.id = new.routine_id) then
    raise exception 'routine missing for version %:%', new.routine_id, new.version using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_routine_version_parent() from public, anon, authenticated;

drop trigger if exists enforce_routine_version_parent on public.routine_versions;
create trigger enforce_routine_version_parent
  before insert on public.routine_versions
  for each row execute function public.enforce_routine_version_parent();
