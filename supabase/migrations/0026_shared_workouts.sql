-- The link of a shared workout (#72, D139; docs/specs/pro.md 2.6). Sharing a workout from the app creates a link anyone
-- who has it can open, without an account.
--
-- A row only points at a workout: `shared_workout()` reads the workout itself on every visit, so a correction shows up
-- and a deleted workout (or account) takes the link down. The device picks the token (a random UUID) because the phone
-- opens the share sheet right from the tap, before any answer from here.
--
-- What a visitor gets is listed in `shared_workout()`: first name, title, dates, exercises and sets. Never notes, RPE,
-- e-mail, account id or anything else of the profile. `volume_kg` and `records` come from the device because they
-- depend on data a visitor must not see (body weight, the rest of the history).

create table if not exists public.shared_workouts (
  token      text primary key check (token ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  user_id    uuid not null references auth.users (id) on delete cascade,
  workout_id text not null check (length(workout_id) <= 200),
  volume_kg  numeric check (volume_kg >= 0 and volume_kg < 1e9),
  -- Ids of the exercises lifted heavier than ever in this workout.
  records    text[] not null default '{}' check (cardinality(records) <= 50 and octet_length(array_to_string(records, '')) <= 10000),
  created_at timestamptz not null default now()
);
create index if not exists shared_workouts_user on public.shared_workouts (user_id);
alter table public.shared_workouts enable row level security;
revoke all on public.shared_workouts from anon, authenticated;

create or replace function public.share_workout(p_token text, p_workout_id text, p_volume_kg numeric, p_records text[])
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
  insert into public.shared_workouts (token, user_id, workout_id, volume_kg, records)
  values (p_token, uid, p_workout_id, p_volume_kg, coalesce(p_records, '{}'))
  on conflict (token) do nothing;
end;
$$;
revoke all on function public.share_workout(text, text, numeric, text[]) from public, anon;
grant execute on function public.share_workout(text, text, numeric, text[]) to authenticated;

-- Null when the token is unknown, the workout was deleted or it has not reached the cloud yet.
create or replace function public.shared_workout(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', nullif(split_part(btrim(coalesce(p.data ->> 'displayName', '')), ' ', 1), ''),
    'unit', p.data ->> 'weightUnit',
    'volume_kg', s.volume_kg,
    'records', to_jsonb(s.records),
    'workout', jsonb_build_object(
      'title', w.data -> 'title',
      'startedAt', w.data -> 'startedAt',
      'endedAt', w.data -> 'endedAt',
      'durationSeconds', w.data -> 'durationSeconds',
      'exercises', coalesce((
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'exercise', e.value -> 'exercise',
          'restSeconds', e.value -> 'restSeconds',
          'supersetGroup', e.value -> 'supersetGroup',
          'sets', coalesce((
            select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'type', t.value -> 'type',
              'weightKg', t.value -> 'weightKg',
              'reps', t.value -> 'reps',
              'distanceMeters', t.value -> 'distanceMeters',
              'durationSeconds', t.value -> 'durationSeconds',
              'customMetric', t.value -> 'customMetric',
              'blocks', t.value -> 'blocks')) order by t.ordinality)
            from jsonb_array_elements(e.value -> 'sets') with ordinality t), '[]'::jsonb))) order by e.ordinality)
        from jsonb_array_elements(w.data -> 'exercises') with ordinality e), '[]'::jsonb)))
  from public.shared_workouts s
  join public.workouts w on w.user_id = s.user_id and w.id = s.workout_id
  left join public.profiles p on p.user_id = s.user_id
  where s.token = p_token and not w.deleted and w.data is not null and not coalesce((w.data ->> 'deleted')::boolean, false)
$$;
revoke all on function public.shared_workout(text) from public;
grant execute on function public.shared_workout(text) to anon, authenticated;
