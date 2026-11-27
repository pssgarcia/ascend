-- Migration history (#122, D126). From here on the push to main applies every file of supabase/migrations that is not
-- listed in private.schema_migrations, in order, one transaction each (supabase/migrate), and records its SHA-256. An
-- applied migration is never edited: the runner refuses to deploy when a recorded checksum no longer matches its file.
--
-- The LAST migration run by hand: run it once in the SQL editor, after 0017, before merging the PR that adds the runner.
-- It records 0001-0018 as applied with no checksum; the runner's first deploy fills them in from the files. Safe to run
-- again. Only the database owner (the runner connects as `postgres`) can see the schema.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;

create table if not exists private.schema_migrations (
  version text primary key check (version ~ '^\d{4}$'),
  name text not null,
  sha256 text,
  applied_at timestamptz not null default now()
);
revoke all on private.schema_migrations from public, anon, authenticated, service_role;

insert into private.schema_migrations (version, name) values
  ('0001', 'documents'),
  ('0002', 'protect_history'),
  ('0003', 'notify_new_account'),
  ('0004', 'entity_tables'),
  ('0005', 'profiles_email'),
  ('0006', 'coach_quota'),
  ('0007', 'coach_metrics'),
  ('0008', 'coach_cache_writes'),
  ('0009', 'app_telemetry'),
  ('0010', 'app_feedback'),
  ('0011', 'names_and_limits'),
  ('0012', 'drop_documents'),
  ('0013', 'storage_quota'),
  ('0014', 'coach_generations'),
  ('0015', 'billing'),
  ('0016', 'routine_limit'),
  ('0017', 'coach_by_plan'),
  ('0018', 'migration_history')
on conflict (version) do nothing;
