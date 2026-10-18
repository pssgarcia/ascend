-- Anonymous usage and error reports (D68).
--
-- People can use the app without an account, so accounts alone do not say how many people use it. Each install
-- keeps a random id on the device (no name, e-mail, account id or training data) and, at most once a day, says the
-- app was opened: platform, app version and whether it is signed in. Uncaught errors are reported with their message,
-- the screen (route template, never ids) and a short stack. Both go through functions callable without signing in;
-- values are clamped, one row per install per day, and at most 30 error reports per install per day, so a caller
-- cannot fill the tables. The user can switch reports off in Settings.
-- Views for the owner (SQL editor / table editor; not exposed to app users):
--   app_usage_summary  installs active in the last 1 / 7 / 30 days, with and without an account, and all-time total
--   app_usage_daily    active installs per day, by account and platform, and new installs
--   app_installs       one row per install: platform, first and last day, days active, last version
--   app_error_groups   errors grouped by message and screen: occurrences, installs affected, versions, last seen
-- Run once in the Supabase SQL editor, after 0001-0008, before shipping the app version that sends reports (an
-- older database only makes the reports fail, silently). Safe to run again.

create table if not exists public.app_pings (
  install_id   uuid    not null,
  day          date    not null,
  platform     text    not null,
  app_version  text    not null,
  signed_in    boolean not null,
  primary key (install_id, day)
);
create index if not exists app_pings_day on public.app_pings (day);
alter table public.app_pings enable row level security;
-- No policies: only app_ping writes and only the owner reads.

create table if not exists public.app_errors (
  id           bigint      generated always as identity primary key,
  created_at   timestamptz not null default now(),
  install_id   uuid        not null,
  platform     text        not null,
  app_version  text        not null,
  screen       text        not null,
  fatal        boolean     not null,
  message      text        not null,
  stack        text        not null
);
create index if not exists app_errors_created on public.app_errors (created_at desc);
create index if not exists app_errors_install_created on public.app_errors (install_id, created_at);
alter table public.app_errors enable row level security;
-- No policies: only app_report_error writes and only the owner reads.

-- Records that an install opened the app today (Brazil's day). The same day again only updates the row: the account
-- flag stays true once seen, the version is the latest.
create or replace function public.app_ping(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  iid uuid;
begin
  begin
    iid := (p ->> 'install_id')::uuid;
  exception when others then
    return;
  end;
  if iid is null then
    return;
  end if;
  insert into public.app_pings as a (install_id, day, platform, app_version, signed_in)
  values (
    iid,
    (now() at time zone 'America/Sao_Paulo')::date,
    left(coalesce(p ->> 'platform', ''), 20),
    left(coalesce(p ->> 'app_version', ''), 60),
    coalesce((p ->> 'signed_in')::boolean, false)
  )
  on conflict (install_id, day) do update
  set signed_in = a.signed_in or excluded.signed_in, app_version = excluded.app_version, platform = excluded.platform;
end;
$$;

-- Stores one uncaught error of an install, up to 30 a day per install.
create or replace function public.app_report_error(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  iid uuid;
begin
  begin
    iid := (p ->> 'install_id')::uuid;
  exception when others then
    return;
  end;
  if iid is null then
    return;
  end if;
  if (select count(*) from public.app_errors e where e.install_id = iid and e.created_at > now() - interval '1 day') >= 30 then
    return;
  end if;
  insert into public.app_errors (install_id, platform, app_version, screen, fatal, message, stack)
  values (
    iid,
    left(coalesce(p ->> 'platform', ''), 20),
    left(coalesce(p ->> 'app_version', ''), 60),
    left(coalesce(p ->> 'screen', ''), 120),
    coalesce((p ->> 'fatal')::boolean, false),
    left(coalesce(p ->> 'message', ''), 500),
    left(coalesce(p ->> 'stack', ''), 4000)
  );
end;
$$;

revoke all on function public.app_ping(jsonb) from public;
revoke all on function public.app_report_error(jsonb) from public;
grant execute on function public.app_ping(jsonb) to anon, authenticated;
grant execute on function public.app_report_error(jsonb) to anon, authenticated;

-- An install counts as "with account" in the last 7 days if it was signed in on any of them.
create or replace view public.app_usage_summary with (security_invoker = true) as
with today as (select (now() at time zone 'America/Sao_Paulo')::date as d),
per_install as (
  select
    p.install_id,
    bool_or(p.day = t.d)                      as today,
    bool_or(p.day > t.d - 7)                  as in_7d,
    bool_or(p.day > t.d - 7 and p.signed_in)  as account_7d,
    bool_or(p.day > t.d - 30)                 as in_30d
  from public.app_pings p cross join today t
  group by p.install_id
)
select
  count(*) filter (where today)                        as active_today,
  count(*) filter (where in_7d)                        as active_7d,
  count(*) filter (where in_7d and account_7d)         as active_7d_with_account,
  count(*) filter (where in_7d and not account_7d)     as active_7d_without_account,
  count(*) filter (where in_30d)                       as active_30d,
  count(*)                                             as installs_ever
from per_install;

create or replace view public.app_usage_daily with (security_invoker = true) as
with first_day as (select install_id, min(day) as day from public.app_pings group by 1)
select
  p.day,
  count(*)                                       as active,
  count(*) filter (where p.signed_in)            as with_account,
  count(*) filter (where not p.signed_in)        as without_account,
  count(*) filter (where p.platform = 'android') as android,
  count(*) filter (where p.platform = 'web')     as web,
  count(*) filter (where f.day = p.day)          as new_installs
from public.app_pings p
join first_day f on f.install_id = p.install_id
group by p.day;

create or replace view public.app_installs with (security_invoker = true) as
select
  left(p.install_id::text, 8)                                     as install,
  (array_agg(p.platform order by p.day desc))[1]                 as platform,
  min(p.day)                                                     as first_day,
  max(p.day)                                                     as last_day,
  count(*)                                                       as days_active,
  bool_or(p.signed_in)                                           as ever_signed_in,
  (array_agg(p.app_version order by p.day desc))[1]              as last_version
from public.app_pings p
group by p.install_id;

create or replace view public.app_error_groups with (security_invoker = true) as
select
  e.message,
  e.screen,
  count(*)                                         as occurrences,
  count(distinct e.install_id)                     as installs,
  bool_or(e.fatal)                                 as fatal,
  array_agg(distinct e.app_version)                as versions,
  max(e.created_at)                                as last_seen,
  (array_agg(e.stack order by e.created_at desc))[1] as last_stack
from public.app_errors e
group by e.message, e.screen;

revoke all on public.app_pings, public.app_errors from anon, authenticated;
revoke all on public.app_usage_summary, public.app_usage_daily, public.app_installs, public.app_error_groups from anon, authenticated;
