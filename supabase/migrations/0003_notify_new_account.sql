-- E-mail the project owner whenever a new account is created.
-- The insert into auth.users fires a trigger that posts to the Resend API through pg_net (asynchronous: the
-- request is queued and sent after the sign-up commits, so a slow or failing e-mail never blocks a sign-up).
-- The Resend key and the recipient live in Supabase Vault, never in this repo. Setup in docs/CLOUD-SETUP.md.
-- Run once in the Supabase SQL editor after storing the two Vault secrets.

create extension if not exists pg_net with schema extensions;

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

drop trigger if exists on_auth_user_created_notify on auth.users;
create trigger on_auth_user_created_notify
  after insert on auth.users
  for each row execute function public.notify_new_account();
