-- The picture a chat shows on the link of a shared workout (#201, D140; docs/specs/pro.md 2.6): the one the person chose
-- in the app, sent by their device. api/share.js serves it to the services that build link previews.
--
-- It lives in the row of the link, so it goes away with the account, and it is not served once the workout is deleted.

alter table public.shared_workouts add column if not exists preview bytea
  check (octet_length(preview) <= 250000 and substring(preview from 1 for 3) = '\xffd8ff'::bytea);

-- The new argument has a default: the app still on people's phones calls without it.
drop function if exists public.share_workout(text, text, numeric, text[]);
create or replace function public.share_workout(p_token text, p_workout_id text, p_volume_kg numeric, p_records text[], p_preview text default null)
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
  if (select count(*) from public.shared_workouts s where s.user_id = uid) >= 2000 then
    raise exception 'too many shared workouts' using errcode = '54000';
  end if;
  -- The workout may still be on its way here (the sync runs after finishing), so it is not checked.
  insert into public.shared_workouts (token, user_id, workout_id, volume_kg, records, preview)
  values (p_token, uid, p_workout_id, p_volume_kg, coalesce(p_records, '{}'), decode(p_preview, 'base64'))
  on conflict (token) do nothing;
  -- A chat keeps its own copy of the picture, so only the newest ones are worth the space.
  update public.shared_workouts s set preview = null
  where s.user_id = uid and s.preview is not null and s.token not in (
    select n.token from public.shared_workouts n where n.user_id = uid and n.preview is not null
    order by n.created_at desc, n.token limit 50);
end;
$$;
revoke all on function public.share_workout(text, text, numeric, text[], text) from public, anon;
grant execute on function public.share_workout(text, text, numeric, text[], text) to authenticated;

-- First name and picture (base64) of a link. A workout that has not reached the cloud yet still has its picture: the chat
-- asks for it seconds after sharing. Null when the token is unknown or the workout was deleted.
create or replace function public.shared_workout_preview(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', nullif(split_part(btrim(coalesce(p.data ->> 'displayName', '')), ' ', 1), ''),
    'preview', encode(s.preview, 'base64'))
  from public.shared_workouts s
  left join public.workouts w on w.user_id = s.user_id and w.id = s.workout_id
  left join public.profiles p on p.user_id = s.user_id
  where s.token = p_token and not coalesce(w.deleted, false) and not coalesce((w.data ->> 'deleted')::boolean, false)
$$;
revoke all on function public.shared_workout_preview(text) from public;
grant execute on function public.shared_workout_preview(text) to anon, authenticated;
