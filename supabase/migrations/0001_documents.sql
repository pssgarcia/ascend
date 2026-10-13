-- Ascend cloud sync: one row per synced document, per user.
-- The app is local-first; this table is the shared copy that devices merge with (packages/storage/src/sync.ts).
-- Run once in the Supabase SQL editor (or with `supabase db push`).

create table if not exists public.documents (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  key        text    not null,              -- `${kind}:${id}`
  kind       text    not null check (kind in ('profile','exercise','folder','routine','routine_version','program','workout','revision','recommendation')),
  data       jsonb,                         -- null for tombstones
  deleted    boolean not null default false,
  updated_at bigint  not null,              -- client epoch ms of the push
  primary key (user_id, key)
);

create index if not exists documents_user_updated on public.documents (user_id, updated_at);

-- Row Level Security: every user sees and writes only their own rows.
alter table public.documents enable row level security;

drop policy if exists "own rows: read" on public.documents;
create policy "own rows: read" on public.documents
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "own rows: insert" on public.documents;
create policy "own rows: insert" on public.documents
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "own rows: update" on public.documents;
create policy "own rows: update" on public.documents
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Completed workouts and their revisions are history: never hard-deleted by clients.
drop policy if exists "own rows: delete" on public.documents;
create policy "own rows: delete" on public.documents
  for delete to authenticated using (user_id = (select auth.uid()) and kind not in ('workout', 'revision'));
