-- Names on profiles, and limits that do not trust the caller (D71).
--
-- 1) `profiles.display_name`: the name the person gave (sign-up, the one-time question, or Settings), read from the
--    synced profile like the other generated columns (D53). The app also copies it to the account (auth user metadata
--    `full_name`, shown as "Display name" in the dashboard).
-- 2) Functions callable without signing in counted per install id, which the caller makes up: a new id per call
--    skipped every limit. Each now also has a ceiling for everyone together, and feedback requires an install id:
--      app_submit_feedback  10 a day per install and per account; 30 an hour without an account; 100 an hour in all
--                           (every message is e-mailed to the owner, so this also caps the e-mails)
--      app_ping             new installs stop being recorded past 5000 in a day
--      app_report_error     300 an hour in all
--    The contact address of a feedback is kept only when it looks like an e-mail.
-- 3) `consume_coach_quota` took the daily limit from the caller; a caller could pass any number. Clamped to 100.
-- 4) The new-account e-mail to the owner stops past 20 sign-ups in an hour (a sign-up burst is not 20 e-mails a minute).
-- 5) Synced documents: at most 256 KB each (the largest today is ~10 KB). This limits one document only: how many an
--    account may store is limited by 0013 (per-account quota, tighter caps per table).
-- Not SQL, set in the dashboard (docs/CLOUD-SETUP.md): Confirm email on, minimum password length 8, bot protection.
-- Run once in the Supabase SQL editor, after 0001-0010. Safe to run again.

-- 1) Name -------------------------------------------------------------------------------------------------------

alter table public.profiles add column if not exists display_name text generated always as (data ->> 'displayName') stored;

-- 2) Ceilings on the anonymous functions --------------------------------------------------------------------------

create or replace function public.app_submit_feedback(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  iid uuid;
  uid uuid := auth.uid();
  msg text := btrim(coalesce(p ->> 'message', ''));
  k text := coalesce(p ->> 'kind', '');
  reply_to text := btrim(coalesce(p ->> 'contact', ''));
  mail text;
begin
  if msg = '' then
    raise exception 'feedback_empty';
  end if;
  if k not in ('suggestion', 'problem', 'criticism', 'praise') then
    k := 'suggestion';
  end if;
  begin
    iid := (p ->> 'install_id')::uuid;
  exception when others then
    iid := null;
  end;
  if iid is null then
    raise exception 'feedback_invalid';
  end if;
  if (select count(*) from public.app_feedback f where f.install_id = iid and f.created_at > now() - interval '1 day') >= 10
    or (uid is not null and (select count(*) from public.app_feedback f where f.user_id = uid and f.created_at > now() - interval '1 day') >= 10)
    or (uid is null and (select count(*) from public.app_feedback f where f.user_id is null and f.created_at > now() - interval '1 hour') >= 30)
    or (select count(*) from public.app_feedback f where f.created_at > now() - interval '1 hour') >= 100 then
    raise exception 'feedback_limit';
  end if;
  if uid is not null then
    select u.email into mail from auth.users u where u.id = uid;
  elsif length(reply_to) <= 254 and reply_to ~* '^[^\s@]+@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' then
    mail := reply_to;
  end if;
  insert into public.app_feedback (kind, message, contact, user_id, install_id, platform, app_version, language)
  values (
    k,
    left(msg, 4000),
    left(mail, 254),
    uid,
    iid,
    left(coalesce(p ->> 'platform', ''), 20),
    left(coalesce(p ->> 'app_version', ''), 60),
    left(coalesce(p ->> 'language', ''), 10)
  );
end;
$$;

revoke all on function public.app_submit_feedback(jsonb) from public;
grant execute on function public.app_submit_feedback(jsonb) to anon, authenticated;

create index if not exists app_feedback_user_created on public.app_feedback (user_id, created_at);

create or replace function public.app_ping(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  iid uuid;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  begin
    iid := (p ->> 'install_id')::uuid;
  exception when others then
    return;
  end;
  if iid is null then
    return;
  end if;
  if not exists (select 1 from public.app_pings a where a.install_id = iid and a.day = today)
    and (select count(*) from public.app_pings a where a.day = today) >= 5000 then
    return;
  end if;
  insert into public.app_pings as a (install_id, day, platform, app_version, signed_in)
  values (
    iid,
    today,
    left(coalesce(p ->> 'platform', ''), 20),
    left(coalesce(p ->> 'app_version', ''), 60),
    coalesce((p ->> 'signed_in')::boolean, false)
  )
  on conflict (install_id, day) do update
  set signed_in = a.signed_in or excluded.signed_in, app_version = excluded.app_version, platform = excluded.platform;
end;
$$;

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
  if (select count(*) from public.app_errors e where e.install_id = iid and e.created_at > now() - interval '1 day') >= 30
    or (select count(*) from public.app_errors e where e.created_at > now() - interval '1 hour') >= 300 then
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

-- 3) Coach quota: the limit is clamped, whatever the caller passes ------------------------------------------------

create or replace function public.consume_coach_quota(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  lim integer := least(greatest(coalesce(p_limit, 0), 0), 100);
  used integer;
  ticket uuid;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- A ticket left open for a day belongs to an answer that never finished; it can no longer be closed.
  delete from public.coach_tickets where user_id = uid and created_at < now() - interval '1 day';
  -- A question over the limit is not counted, so a later refund always frees a question.
  insert into public.coach_usage as u (user_id, day, calls)
  values (uid, today, 1)
  on conflict (user_id, day) do update set calls = u.calls + 1 where u.calls < lim
  returning calls into used;
  if used is null or used > lim then
    return jsonb_build_object('left', -1, 'ticket', null);
  end if;
  insert into public.coach_tickets (user_id, day, refund_cap) values (uid, today, lim)
  returning id into ticket;
  return jsonb_build_object('left', lim - used, 'ticket', ticket);
end;
$$;

revoke all on function public.consume_coach_quota(integer) from public, anon;
grant execute on function public.consume_coach_quota(integer) to authenticated;

-- 4) New-account e-mail: at most 20 an hour -----------------------------------------------------------------------

create or replace function public.notify_new_account() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  api_key text;
  recipient text;
  total bigint;
begin
  if (select count(*) from auth.users u where u.created_at > now() - interval '1 hour') > 20 then
    return new;
  end if;
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'resend_api_key';
  select decrypted_secret into recipient from vault.decrypted_secrets where name = 'new_account_notify_to';
  if api_key is null or recipient is null then
    return new;
  end if;
  select count(*) into total from auth.users;

  perform net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
    body := jsonb_build_object(
      'from', 'Ascend <onboarding@resend.dev>',
      'to', jsonb_build_array(recipient),
      'subject', 'Ascend: nova conta (' || coalesce(new.email, 'sem e-mail') || ')',
      'text', 'Nova conta criada no Ascend.' || chr(10) || chr(10)
        || 'Nome: ' || coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'full_name'), 60), ''), '-') || chr(10)
        || 'E-mail: ' || coalesce(new.email, '-') || chr(10)
        || 'Criada em: ' || to_char(new.created_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') || chr(10)
        || 'Total de contas: ' || total
    )
  );
  return new;
exception when others then
  -- Never let the notification break a sign-up.
  raise warning 'notify_new_account failed: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_new_account() from public, anon, authenticated;

-- 5) Size of synced documents -------------------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['documents', 'profiles', 'custom_exercises', 'routine_folders', 'routines', 'routine_versions',
                           'programs', 'workouts', 'workout_revisions', 'recommendations', 'diet_protocols', 'diet_days'] loop
    continue when to_regclass('public.' || t) is null; -- `documents` is gone after 0012
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_data_size');
    execute format('alter table public.%I add constraint %I check (data is null or octet_length(data::text) <= 262144)', t, t || '_data_size');
  end loop;
end;
$$;

