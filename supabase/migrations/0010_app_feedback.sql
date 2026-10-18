-- Suggestions, problems and criticism sent from the app (D70).
--
-- Settings and Profile open a form; the app calls app_submit_feedback with the kind, the message and, when the person
-- is not signed in, an optional e-mail to reply to. Signed-in senders are identified by their token: the function
-- stores their account id and e-mail itself, so the app never sends them. Each row also keeps the install id from
-- the usage reports (0009), platform and app version, so a problem can be matched to the errors of the same install.
-- At most 10 messages per install per day; values are clamped. Every new message is e-mailed to the owner through
-- Resend with the same Vault secrets as 0003 (resend_api_key, new_account_notify_to); without them it is only stored.
-- Owner view: app_feedback_recent (newest first). Read and answer in the SQL editor / table editor; not exposed to
-- app users.
-- Run once in the Supabase SQL editor, after 0001-0009, before shipping the app version with the form. Safe to run
-- again.

create extension if not exists pg_net with schema extensions;

create table if not exists public.app_feedback (
  id           bigint      generated always as identity primary key,
  created_at   timestamptz not null default now(),
  kind         text        not null check (kind in ('suggestion', 'problem', 'criticism', 'praise')),
  message      text        not null,
  contact      text,
  user_id      uuid        references auth.users (id) on delete set null,
  install_id   uuid,
  platform     text        not null,
  app_version  text        not null,
  language     text        not null,
  handled      boolean     not null default false
);
create index if not exists app_feedback_created on public.app_feedback (created_at desc);
create index if not exists app_feedback_install_created on public.app_feedback (install_id, created_at);
alter table public.app_feedback enable row level security;
-- No policies: only app_submit_feedback writes and only the owner reads.

-- Stores one message. Raises 'feedback_empty' / 'feedback_limit' so the app can tell the person why it failed.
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
  if iid is not null and (select count(*) from public.app_feedback f where f.install_id = iid and f.created_at > now() - interval '1 day') >= 10 then
    raise exception 'feedback_limit';
  end if;
  if uid is not null then
    select u.email into mail from auth.users u where u.id = uid;
  end if;
  insert into public.app_feedback (kind, message, contact, user_id, install_id, platform, app_version, language)
  values (
    k,
    left(msg, 4000),
    left(coalesce(mail, nullif(btrim(coalesce(p ->> 'contact', '')), '')), 200),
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

-- E-mails the owner about each new message (asynchronous through pg_net; a failure never loses the message).
create or replace function public.notify_app_feedback() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  api_key text;
  recipient text;
  label text;
begin
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'resend_api_key';
  select decrypted_secret into recipient from vault.decrypted_secrets where name = 'new_account_notify_to';
  if api_key is null or recipient is null then
    return new;
  end if;
  label := case new.kind when 'problem' then 'problema' when 'criticism' then 'crítica' when 'praise' then 'elogio' else 'sugestão' end;

  perform net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
    body := jsonb_build_object(
      'from', 'Ascend <onboarding@resend.dev>',
      'to', jsonb_build_array(recipient),
      'subject', 'Ascend: ' || label || ' — ' || left(regexp_replace(new.message, '\s+', ' ', 'g'), 60),
      'text', new.message || chr(10) || chr(10)
        || '---' || chr(10)
        || 'Tipo: ' || label || chr(10)
        || 'Contato: ' || coalesce(new.contact, '-') || chr(10)
        || 'Conta: ' || case when new.user_id is null then 'sem conta' else new.user_id::text end || chr(10)
        || 'Aparelho: ' || new.platform || ' · ' || new.app_version || ' · ' || new.language || chr(10)
        || 'Instalação: ' || coalesce(left(new.install_id::text, 8), '-') || chr(10)
        || 'Enviado em: ' || to_char(new.created_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI')
    )
  );
  return new;
exception when others then
  raise warning 'notify_app_feedback failed: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_app_feedback() from public, anon, authenticated;

drop trigger if exists on_app_feedback_notify on public.app_feedback;
create trigger on_app_feedback_notify
  after insert on public.app_feedback
  for each row execute function public.notify_app_feedback();

create or replace view public.app_feedback_recent with (security_invoker = true) as
select
  f.id,
  to_char(f.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') as sent_at,
  f.kind,
  f.message,
  f.contact,
  f.user_id is not null                                                       as signed_in,
  f.platform,
  f.app_version,
  left(f.install_id::text, 8)                                                 as install,
  f.handled
from public.app_feedback f
order by f.created_at desc;

revoke all on public.app_feedback from anon, authenticated;
revoke all on public.app_feedback_recent from anon, authenticated;
