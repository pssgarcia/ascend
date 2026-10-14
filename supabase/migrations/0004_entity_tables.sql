-- Cloud schema v2 (D53): one table per entity instead of the single `documents` table.
--
-- Each table keeps the domain aggregate whole in `data` (a workout is one row, written once; edits travel as
-- revisions), so the local-first sync (packages/storage/src/sync.ts) still writes whole documents. What is
-- filtered or sorted on (dates, routine, folder, protocol...) is a generated column: derived from `data` by the
-- database, indexed, never sent by the client and never out of step. Reports that need rows per set can be
-- built later as derived tables filled by triggers, without touching the app.
--
-- Common columns:
--   data            the document as the app stores it; null for a tombstone
--   deleted         tombstone flag (the sync never hard-deletes)
--   updated_at      client epoch ms of the push
--   schema_version  format of `data`; bumped by a future migration that rewrites it
-- No foreign keys between these tables: a sync may bring a routine version before its routine.
--
-- Old app versions keep writing to `documents` until they download the update; a trigger at the end forwards
-- those writes here. `documents` is dropped by a later migration once no old version is left.
-- Run once in the Supabase SQL editor, after 0001-0003. Safe to run again.

-- 1) Tables ----------------------------------------------------------------------------------------------------

create table if not exists public.profiles (
  user_id        uuid     primary key default auth.uid() references auth.users (id) on delete cascade,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1
);

create table if not exists public.custom_exercises (
  user_id        uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  id             text     not null,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1,
  name           text     generated always as (data ->> 'name') stored,
  primary_muscle text     generated always as (data ->> 'primaryMuscle') stored,
  equipment      text     generated always as (data ->> 'equipment') stored,
  archived       boolean  generated always as ((data ->> 'archived')::boolean) stored,
  primary key (user_id, id)
);

create table if not exists public.routine_folders (
  user_id        uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  id             text     not null,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1,
  name           text     generated always as (data ->> 'name') stored,
  position       numeric  generated always as ((data ->> 'order')::numeric) stored,
  primary key (user_id, id)
);

-- The current version of each routine.
create table if not exists public.routines (
  user_id        uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  id             text     not null,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1,
  name           text     generated always as (data ->> 'name') stored,
  folder_id      text     generated always as (data ->> 'folderId') stored,
  position       numeric  generated always as ((data ->> 'order')::numeric) stored,
  version        integer  generated always as ((data ->> 'version')::integer) stored,
  archived       boolean  generated always as ((data ->> 'archived')::boolean) stored,
  primary key (user_id, id)
);

-- Every saved version of a routine (immutable snapshots; workouts point at one through routineRef).
create table if not exists public.routine_versions (
  user_id        uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  routine_id     text     not null,
  version        integer  not null,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1,
  name           text     generated always as (data ->> 'name') stored,
  primary key (user_id, routine_id, version)
);

create table if not exists public.programs (
  user_id        uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  id             text     not null,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1,
  name           text     generated always as (data ->> 'name') stored,
  primary key (user_id, id)
);

-- Completed workouts: history. Never deleted (see the trigger below); a user edit replaces `data` and is
-- recorded as a row in workout_revisions.
create table if not exists public.workouts (
  user_id          uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id               text        not null,
  data             jsonb,
  deleted          boolean     not null default false,
  updated_at       bigint      not null,
  schema_version   smallint    not null default 1,
  title            text        generated always as (data ->> 'title') stored,
  started_at       timestamptz generated always as (to_timestamp(((data ->> 'startedAt')::numeric / 1000)::double precision)) stored,
  ended_at         timestamptz generated always as (to_timestamp(((data ->> 'endedAt')::numeric / 1000)::double precision)) stored,
  duration_seconds integer     generated always as (round((data ->> 'durationSeconds')::numeric)::integer) stored,
  routine_id       text        generated always as (data -> 'routineRef' ->> 'id') stored,
  routine_version  integer     generated always as ((data -> 'routineRef' ->> 'version')::integer) stored,
  primary key (user_id, id)
);

create table if not exists public.workout_revisions (
  user_id        uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id             text        not null,
  data           jsonb,
  deleted        boolean     not null default false,
  updated_at     bigint      not null,
  schema_version smallint    not null default 1,
  workout_id     text        generated always as (data ->> 'workoutId') stored,
  kind           text        generated always as (data ->> 'kind') stored,
  revised_at     timestamptz generated always as (to_timestamp(((data ->> 'at')::numeric / 1000)::double precision)) stored,
  primary key (user_id, id)
);

-- Coach suggestions and what the user decided about them.
create table if not exists public.recommendations (
  user_id        uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id             text        not null,
  data           jsonb,
  deleted        boolean     not null default false,
  updated_at     bigint      not null,
  schema_version smallint    not null default 1,
  kind           text        generated always as (data ->> 'kind') stored,
  status         text        generated always as (data ->> 'status') stored,
  created_at     timestamptz generated always as (to_timestamp(((data ->> 'createdAt')::numeric / 1000)::double precision)) stored,
  primary key (user_id, id)
);

-- Diet protocols imported from the nutritionist's plan (D51). One is active; older ones are archived.
create table if not exists public.diet_protocols (
  user_id        uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  id             text     not null,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1,
  name           text     generated always as (data ->> 'name') stored,
  starts_on      text     generated always as (data ->> 'startsOn') stored, -- "YYYY-MM-DD" (a text->date cast is not immutable)
  archived       boolean  generated always as (coalesce((data ->> 'archived')::boolean, false)) stored,
  primary key (user_id, id)
);

-- Per-day adherence log, keyed by the user's local date.
create table if not exists public.diet_days (
  user_id        uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  date           date     not null,
  data           jsonb,
  deleted        boolean  not null default false,
  updated_at     bigint   not null,
  schema_version smallint not null default 1,
  protocol_id    text     generated always as (data ->> 'protocolId') stored,
  primary key (user_id, date)
);

create index if not exists workouts_user_started on public.workouts (user_id, started_at desc);
create index if not exists workouts_user_routine on public.workouts (user_id, routine_id);
create index if not exists workout_revisions_user_workout on public.workout_revisions (user_id, workout_id);
create index if not exists routines_user_folder on public.routines (user_id, folder_id);
create index if not exists recommendations_user_created on public.recommendations (user_id, created_at desc);

-- 2) Row Level Security: every user sees and writes only their own rows; history is never hard-deleted. ---------

do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'custom_exercises', 'routine_folders', 'routines', 'routine_versions', 'programs',
                           'workouts', 'workout_revisions', 'recommendations', 'diet_protocols', 'diet_days'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows: read" on public.%I', t);
    execute format('create policy "own rows: read" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('drop policy if exists "own rows: insert" on public.%I', t);
    execute format('create policy "own rows: insert" on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('drop policy if exists "own rows: update" on public.%I', t);
    execute format('create policy "own rows: update" on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('drop policy if exists "own rows: delete" on public.%I', t);
    if t not in ('workouts', 'workout_revisions') then
      execute format('create policy "own rows: delete" on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t);
    end if;
  end loop;
end;
$$;

-- 3) Copy what is already in `documents` (newer rows win, so running this again never loses data). -------------
-- Done before the history triggers exist: a revision tombstone of an imported workout is valid, but the
-- trigger can only tell that from the row it replaces.

-- Writes one sync document into its table. Used by the copy below and by the forwarding trigger on `documents`.
create or replace function public.forward_document(p_user uuid, p_kind text, p_key text, p_data jsonb, p_deleted boolean, p_updated bigint)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id text := substr(p_key, length(p_kind) + 2); -- key is `${kind}:${id}`
  v_table text;
begin
  if p_kind = 'profile' then
    insert into public.profiles as t (user_id, data, deleted, updated_at)
    values (p_user, p_data, p_deleted, p_updated)
    on conflict (user_id) do update set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at
    where t.updated_at <= excluded.updated_at;
  elsif p_kind = 'routine_version' then
    -- id is `${routineId}:${version}`
    insert into public.routine_versions as t (user_id, routine_id, version, data, deleted, updated_at)
    values (p_user, regexp_replace(v_id, ':[^:]*$', ''), substring(v_id from '[^:]*$')::integer, p_data, p_deleted, p_updated)
    on conflict (user_id, routine_id, version) do update set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at
    where t.updated_at <= excluded.updated_at;
  elsif p_kind = 'diet_day' then
    insert into public.diet_days as t (user_id, date, data, deleted, updated_at)
    values (p_user, v_id::date, p_data, p_deleted, p_updated)
    on conflict (user_id, date) do update set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at
    where t.updated_at <= excluded.updated_at;
  else
    v_table := case p_kind
      when 'exercise' then 'custom_exercises'
      when 'folder' then 'routine_folders'
      when 'routine' then 'routines'
      when 'program' then 'programs'
      when 'workout' then 'workouts'
      when 'revision' then 'workout_revisions'
      when 'recommendation' then 'recommendations'
      when 'diet_protocol' then 'diet_protocols'
    end;
    if v_table is null then
      raise exception 'unknown document kind %', p_kind;
    end if;
    execute format(
      'insert into public.%I as t (user_id, id, data, deleted, updated_at) values ($1, $2, $3, $4, $5)
       on conflict (user_id, id) do update set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at
       where t.updated_at <= excluded.updated_at', v_table)
    using p_user, v_id, p_data, p_deleted, p_updated;
  end if;
end;
$$;

revoke all on function public.forward_document(uuid, text, text, jsonb, boolean, bigint) from public, anon;
grant execute on function public.forward_document(uuid, text, text, jsonb, boolean, bigint) to authenticated;

select public.forward_document(user_id, kind, key, data, deleted, updated_at)
from public.documents
order by key;

-- 4) History protection (replaces 0002 for the new tables). ----------------------------------------------------
-- Clients may update a workout (a user revision changes the stored snapshot) but may not turn a workout or a
-- revision into a tombstone, except workouts that came from a CSV import (ids start with "csv-") and their
-- revisions: that is the user-requested "undo import".

create or replace function public.protect_workout_history() returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not (new.deleted or new.data is null) then
    return new;
  end if;
  if tg_table_name = 'workouts' and new.id like 'csv-%' then
    return new;
  end if;
  -- A tombstone has no data, so which workout a revision belongs to comes from the row it replaces. On an
  -- upsert the BEFORE INSERT trigger runs before the conflict is resolved, so look the row up instead of OLD.
  -- A row that is already a tombstone stays one (nothing is lost; happens when the same deletion is re-sent).
  if tg_table_name = 'workout_revisions' and exists (
    select 1 from public.workout_revisions r
    where r.user_id = new.user_id and r.id = new.id and (r.deleted or coalesce(r.workout_id, '') like 'csv-%')
  ) then
    return new;
  end if;
  raise exception 'recorded workouts cannot be deleted (% %)', tg_table_name, new.id using errcode = '42501';
end;
$$;

drop trigger if exists protect_history on public.workouts;
create trigger protect_history
  before insert or update on public.workouts
  for each row execute function public.protect_workout_history();

drop trigger if exists protect_history on public.workout_revisions;
create trigger protect_history
  before insert or update on public.workout_revisions
  for each row execute function public.protect_workout_history();

-- 5) Old app versions: forward their writes to `documents` into the new tables. ---------------------------------

create or replace function public.documents_forward() returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  perform public.forward_document(new.user_id, new.kind, new.key, new.data, new.deleted, new.updated_at);
  return null;
end;
$$;

drop trigger if exists documents_forward on public.documents;
create trigger documents_forward
  after insert or update on public.documents
  for each row execute function public.documents_forward();
