-- Show who owns each row of `profiles` (D60): an `email` column copied from auth.users.
--
-- The app only collects e-mail + password (D27), so the account e-mail is the one human-readable identity.
-- It cannot be a generated column (those may not read other tables), so triggers keep it in step:
--   * before insert/update on profiles: fill it from auth.users (the client never sends it; an upsert from
--     the sync would otherwise leave it as is, and this also covers the documents -> profiles forwarding);
--   * after update of email on auth.users: follow an e-mail change.
-- Run once in the Supabase SQL editor, after 0004. Safe to run again.

alter table public.profiles add column if not exists email text;

create or replace function public.profiles_fill_email() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select u.email into new.email from auth.users u where u.id = new.user_id;
  return new;
end;
$$;

revoke all on function public.profiles_fill_email() from public, anon, authenticated;

drop trigger if exists profiles_fill_email on public.profiles;
create trigger profiles_fill_email
  before insert or update on public.profiles
  for each row execute function public.profiles_fill_email();

create or replace function public.auth_user_email_changed() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where user_id = new.id;
  return new;
end;
$$;

revoke all on function public.auth_user_email_changed() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.auth_user_email_changed();

-- Backfill the rows that already exist.
update public.profiles p set email = u.email from auth.users u where u.id = p.user_id;
