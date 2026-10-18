-- Daily quota for the AI coach (D61). The coach server (apps/api) calls `consume_coach_quota` with the user's
-- own access token on every question: Supabase rejects a missing, forged or expired token (so the call is the
-- authentication), and the function counts the question for that user. The server needs no service key.
--
-- `coach_usage` is not a sync table: the app never pushes or pulls it (not in CLOUD_TABLES). Users may read
-- their own counts; only the function writes them.
-- Run once in the Supabase SQL editor, after 0001-0005. Safe to run again.

create table if not exists public.coach_usage (
  user_id  uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  day      date     not null,
  calls    integer  not null default 0,
  primary key (user_id, day)
);

alter table public.coach_usage enable row level security;

drop policy if exists "own rows: read" on public.coach_usage;
create policy "own rows: read" on public.coach_usage
  for select to authenticated using (user_id = (select auth.uid()));
-- No insert/update/delete policies: clients cannot change their counts directly.

-- Counts one question for the signed-in user and returns how many are left today (negative: over the limit).
-- The day follows Brazil's time zone, so the quota resets at local midnight.
create or replace function public.consume_coach_quota(p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  used integer;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  insert into public.coach_usage as u (user_id, day, calls)
  values (uid, (now() at time zone 'America/Sao_Paulo')::date, 1)
  on conflict (user_id, day) do update set calls = u.calls + 1
  returning calls into used;
  return p_limit - used;
end;
$$;

revoke all on function public.consume_coach_quota(integer) from public, anon;
grant execute on function public.consume_coach_quota(integer) to authenticated;
