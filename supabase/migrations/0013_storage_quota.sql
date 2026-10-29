-- Per-account storage quota and per-table document caps (D88, audit ASC-01).
--
-- Row Level Security decides whose rows an account may write, not how many: with the public app key and its own
-- token, one account could upsert thousands of 256 KB documents (any id; diet days with any date) and fill the shared
-- database. Two limits close that:
-- 1) A quota per account across all synced tables: at most 20 000 documents and 50 MB of document text (`data`),
--    sized far above real use (the largest document today is ~10 KB; years of daily use stay in the low thousands of
--    rows and a few MB). A write that would pass either ceiling fails with SQLSTATE 23514 (check_violation); writes
--    that do not grow the account (deleting, or replacing a document with a smaller one) always go through, so an
--    account over the limit can clean up. The totals live in `user_storage`, kept by an AFTER trigger on each synced
--    table (one counter row per account; no table scan per write), closed to the app roles.
-- 2) A cap per document that fits its table, replacing the single 256 KB cap of 0011: 8 KB custom exercises and
--    folders; 32 KB profiles and diet days; 64 KB routines, routine versions, programs and recommendations; 128 KB
--    workouts, their revisions and diet protocols.
-- Not SQL, set in the dashboard (docs/CLOUD-SETUP.md): Confirm email and bot protection on sign-up, and a database
-- size alert.
-- Run once in the Supabase SQL editor, after 0001-0012. Safe to run again.

-- 1) Totals per account ---------------------------------------------------------------------------------------------

create table if not exists public.user_storage (
  user_id   uuid   primary key references auth.users (id) on delete cascade,
  row_count bigint not null default 0 check (row_count >= 0),
  bytes     bigint not null default 0 check (bytes >= 0)
);

-- Owner only (read it in the SQL editor): no policy, and no grants for the app roles.
alter table public.user_storage enable row level security;
revoke all on public.user_storage from public, anon, authenticated;

-- Moves one account's totals by the given amounts and refuses the write when it grows past a ceiling.
create or replace function public.charge_user_storage(p_user uuid, p_rows bigint, p_bytes bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  max_rows constant bigint := 20000;
  max_bytes constant bigint := 52428800; -- 50 MB
  total public.user_storage;
begin
  insert into public.user_storage as s (user_id, row_count, bytes)
  values (p_user, greatest(p_rows, 0), greatest(p_bytes, 0))
  on conflict (user_id) do update
    set row_count = greatest(s.row_count + p_rows, 0), bytes = greatest(s.bytes + p_bytes, 0)
  returning * into total;

  if (p_rows > 0 and total.row_count > max_rows) or (p_bytes > 0 and total.bytes > max_bytes) then
    raise exception 'storage quota exceeded: at most % documents and % MB per account', max_rows, max_bytes / 1048576
      using errcode = '23514', hint = 'delete data you no longer need';
  end if;
end;
$$;

-- AFTER trigger, so the row has already passed Row Level Security (a write in someone else's name stays a 42501).
create or replace function public.track_user_storage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_bytes bigint;
  new_bytes bigint;
begin
  if tg_op <> 'INSERT' then
    old_bytes := coalesce(octet_length(old.data::text), 0);
  end if;
  if tg_op <> 'DELETE' then
    new_bytes := coalesce(octet_length(new.data::text), 0);
  end if;

  if tg_op = 'INSERT' then
    perform public.charge_user_storage(new.user_id, 1, new_bytes);
  elsif tg_op = 'DELETE' then
    -- Only lowers the totals. When the account itself is being deleted its counter row is gone or going: never recreate it.
    update public.user_storage set row_count = greatest(row_count - 1, 0), bytes = greatest(bytes - old_bytes, 0)
    where user_id = old.user_id;
  elsif old.user_id = new.user_id then
    perform public.charge_user_storage(new.user_id, 0, new_bytes - old_bytes);
  else
    update public.user_storage set row_count = greatest(row_count - 1, 0), bytes = greatest(bytes - old_bytes, 0)
    where user_id = old.user_id;
    perform public.charge_user_storage(new.user_id, 1, new_bytes);
  end if;
  return null;
end;
$$;

revoke all on function public.charge_user_storage(uuid, bigint, bigint) from public, anon, authenticated;
revoke all on function public.track_user_storage() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'custom_exercises', 'routine_folders', 'routines', 'routine_versions', 'programs',
                           'workouts', 'workout_revisions', 'recommendations', 'diet_protocols', 'diet_days'] loop
    execute format('drop trigger if exists track_user_storage on public.%I', t);
    execute format(
      'create trigger track_user_storage after insert or update or delete on public.%I for each row execute function public.track_user_storage()', t);
  end loop;
end;
$$;

-- What is already stored (counted again on every run, so the totals are right whatever came before).
with stored as (
  select user_id, data from public.profiles
  union all select user_id, data from public.custom_exercises
  union all select user_id, data from public.routine_folders
  union all select user_id, data from public.routines
  union all select user_id, data from public.routine_versions
  union all select user_id, data from public.programs
  union all select user_id, data from public.workouts
  union all select user_id, data from public.workout_revisions
  union all select user_id, data from public.recommendations
  union all select user_id, data from public.diet_protocols
  union all select user_id, data from public.diet_days
)
insert into public.user_storage as s (user_id, row_count, bytes)
select user_id, count(*), coalesce(sum(octet_length(data::text)), 0)
from stored
group by user_id
on conflict (user_id) do update set row_count = excluded.row_count, bytes = excluded.bytes;

-- 2) Size of one document, per table ------------------------------------------------------------------------------

do $$
declare
  c record;
begin
  for c in
    select * from (values
      ('profiles', 32), ('custom_exercises', 8), ('routine_folders', 8), ('routines', 64), ('routine_versions', 64),
      ('programs', 64), ('workouts', 128), ('workout_revisions', 128), ('recommendations', 64), ('diet_protocols', 128),
      ('diet_days', 32)
    ) v(tbl, kb)
  loop
    execute format('alter table public.%I drop constraint if exists %I', c.tbl, c.tbl || '_data_size');
    execute format('alter table public.%I add constraint %I check (data is null or octet_length(data::text) <= %s)',
                   c.tbl, c.tbl || '_data_size', c.kb * 1024);
  end loop;
end;
$$;
