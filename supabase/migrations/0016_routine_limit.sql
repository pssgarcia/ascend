-- Free plan routine limit, enforced by the database (docs/PRO-SPEC.md 2.2; D108).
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
-- Run once in the Supabase SQL editor, after 0015. Safe to run again.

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
