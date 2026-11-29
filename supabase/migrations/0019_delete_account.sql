-- Deleting one's own account (#127, D129; docs/specs/sync.md Y15). Required by the LGPD and by the stores (Apple 5.1.1(v),
-- Google Play): the person deletes the account from Settings or from the web page /delete-account.
--
-- `delete_my_account()` removes the signed-in person from auth.users. Every table keyed by the account references it
-- with `on delete cascade` (documents, storage counter, coach usage, tickets and mailbox, billing rows, grants), so one
-- delete takes all of it, together with Supabase's own sessions and identities. Two places keep personal data without a
-- cascade and are cleared first, in the same transaction:
--   * app_feedback: `on delete set null` keeps the message for the owner, but `contact` holds the account's e-mail.
--     The person's messages go too.
--   * app_flags.user_ids: the people a flag is on for.
-- Usage and error reports (0009) are keyed by a random install id, never by the account, and stay.
--
-- No service-role key is involved: the function runs as its owner (security definer) and only ever deletes auth.uid().
-- Safe to run again.

create or replace function public.delete_my_account()
returns void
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
  delete from public.app_feedback where user_id = uid;
  update public.app_flags set user_ids = array_remove(user_ids, uid), updated_at = now() where uid = any (user_ids);
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
