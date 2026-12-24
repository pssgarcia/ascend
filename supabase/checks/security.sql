-- Security check of the Ascend database. Read-only: paste into the Supabase SQL editor and run.
--
-- One row per check: `status` is ok / FAIL / warn. Everything should be ok. The same query runs in the automated tests
-- (supabase/test/rls.test.ts) against the migrations, so a migration that weakens one of these fails `npm test`.
-- Not visible from SQL, check in the dashboard (docs/CLOUD-SETUP.md): Confirm email on, minimum password length 8,
-- bot protection, and the Security Advisor.

with
-- Tables people sync: every user reads and writes only their own rows (0004).
own_tables(name) as (values ('profiles'), ('custom_exercises'), ('routine_folders'), ('routines'),
  ('routine_versions'), ('programs'), ('workouts'), ('workout_revisions'), ('recommendations'), ('diet_protocols'),
  ('diet_days')),
-- Tables only functions write; people read at most their own rows (0006-0010, 0013, 0015, 0024, 0026).
owner_tables(name, readable) as (values ('coach_usage', true), ('coach_calls', true), ('coach_tickets', false),
  ('coach_model_prices', false), ('app_pings', false), ('app_errors', false), ('app_feedback', false),
  ('user_storage', false), ('plans', false), ('billing_customers', false), ('billing_events', false),
  ('subscriptions', true), ('entitlement_grants', true), ('coach_bonus_credits', true), ('app_flags', false),
  ('weekly_summaries', true), ('shared_workouts', false)),
-- Functions anyone may call without signing in (0009-0011, 0026, 0027).
anon_functions(name) as (values ('app_ping'), ('app_report_error'), ('app_submit_feedback'), ('shared_workout'),
  ('shared_workout_preview')),
public_tables as (
  select c.oid, c.relname as name, c.relrowsecurity as rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')
),
public_views as (
  select c.oid, c.relname as name, coalesce(c.reloptions::text[] @> array['security_invoker=true'], false) as invoker
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'v'
),
public_functions as (
  select p.oid, p.proname as name, p.prosecdef as definer,
    coalesce(exists (select 1 from unnest(p.proconfig) s where s like 'search_path=%'), false) as fixed_path
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f'
),
checks(area, object, status, detail) as (
  -- 1) Row Level Security on every table of the public schema.
  select 'rls', t.name, case when t.rls then 'ok' else 'FAIL' end,
    case when t.rls then 'row level security on' else 'row level security OFF: anyone with the app key reads and writes it' end
  from public_tables t

  -- 2) The synced tables exist, with read/insert/update policies limited to the row owner.
  union all
  select 'own rows', o.name,
    case when t.oid is null then 'FAIL'
         when (select count(distinct cmd) from pg_policies p where p.schemaname = 'public' and p.tablename = o.name
               and p.cmd in ('SELECT', 'INSERT', 'UPDATE')) = 3 then 'ok' else 'FAIL' end,
    case when t.oid is null then 'table missing (migration not run?)'
         else 'policies: ' || coalesce((select string_agg(p.cmd, ', ' order by p.cmd) from pg_policies p
                                        where p.schemaname = 'public' and p.tablename = o.name), 'none') end
  from own_tables o left join public_tables t on t.name = o.name

  -- 3) Every policy is for signed-in users and tied to auth.uid(); none for anon or public.
  union all
  select 'policy', p.tablename || ': ' || p.policyname,
    case when p.roles <> array['authenticated']::name[] then 'FAIL'
         when coalesce(p.qual, '') || coalesce(p.with_check, '') not like '%auth.uid()%' then 'FAIL'
         else 'ok' end,
    p.cmd || ' to ' || array_to_string(p.roles, ',') || ' using ' || coalesce(p.qual, p.with_check, '-')
  from pg_policies p where p.schemaname = 'public'

  -- 4) Recorded history is never deleted: no DELETE policy, and the trigger refuses tombstones.
  union all
  select 'history', h.name,
    case when exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = h.name and p.cmd in ('DELETE', 'ALL'))
           then 'FAIL'
         when not exists (select 1 from pg_trigger g join public_tables t on t.oid = g.tgrelid
                          where t.name = h.name and g.tgname = 'protect_history' and g.tgenabled <> 'D') then 'FAIL'
         else 'ok' end,
    'no delete policy + protect_history trigger'
  from (values ('workouts'), ('workout_revisions')) h(name)

  -- 5) Tables that only functions write: no write policy, and readable only where meant to be.
  union all
  select 'function-only', o.name,
    case when t.oid is null then 'FAIL'
         when exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = o.name and p.cmd <> 'SELECT') then 'FAIL'
         when not o.readable and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = o.name) then 'FAIL'
         else 'ok' end,
    case when t.oid is null then 'table missing (migration not run?)'
         when o.readable then 'people read their own rows; only functions write'
         else 'only functions and the owner' end
  from owner_tables o left join public_tables t on t.name = o.name

  -- 6) SECURITY DEFINER functions fix their search_path, and the app roles may call only the intended ones.
  union all
  select 'function', f.name,
    case when f.definer and not f.fixed_path then 'FAIL'
         when has_function_privilege('anon', f.oid, 'execute') and f.name not in (select name from anon_functions)
              and f.definer then 'FAIL'
         when f.name in (select name from anon_functions) and not has_function_privilege('anon', f.oid, 'execute') then 'warn'
         else 'ok' end,
    case when f.definer then 'security definer' else 'security invoker' end
      || case when f.fixed_path then ', fixed search_path' else '' end
      || case when has_function_privilege('anon', f.oid, 'execute') then ', anon may call'
              when has_function_privilege('authenticated', f.oid, 'execute') then ', signed-in may call'
              else ', internal' end
  from public_functions f

  -- 7) Views run with the caller's permissions and are not readable by the app roles.
  union all
  select 'view', v.name,
    case when not v.invoker then 'FAIL'
         when has_table_privilege('anon', v.oid, 'select') or has_table_privilege('authenticated', v.oid, 'select') then 'FAIL'
         else 'ok' end,
    case when v.invoker then 'security_invoker' else 'runs as its owner (bypasses RLS)' end
      || case when has_table_privilege('anon', v.oid, 'select') or has_table_privilege('authenticated', v.oid, 'select')
              then ', readable by the app' else ', owner only' end
  from public_views v

  -- 8) Latest migrations applied.
  union all
  select 'migration', m.name, case when m.applied then 'ok' else 'FAIL' end, m.detail
  from (values
    ('0007 coach tickets', exists (select 1 from public_tables where name = 'coach_tickets'), 'coach_tickets table'),
    ('0008 cache writes', exists (select 1 from information_schema.columns where table_schema = 'public'
       and table_name = 'coach_calls' and column_name = 'cache_write_input_tokens'), 'coach_calls.cache_write_input_tokens'),
    ('0011 limits', exists (select 1 from pg_constraint where conname = 'workouts_data_size'), 'documents capped in size'),
    ('0013 storage quota', exists (select 1 from pg_trigger where tgname = 'track_user_storage' and tgenabled <> 'D'),
       'per-account quota trigger (20 000 documents, 50 MB)'),
    ('0011 names', exists (select 1 from information_schema.columns where table_schema = 'public'
       and table_name = 'profiles' and column_name = 'display_name'), 'profiles.display_name'),
    ('0016 routine limit', exists (select 1 from pg_trigger where tgname = 'enforce_routine_limit' and tgenabled <> 'D'),
       'Free routine limit trigger + pro flag'),
    ('0017 coach by plan', exists (select 1 from information_schema.columns where table_schema = 'public'
       and table_name = 'coach_tickets' and column_name = 'bonus_credit_id')
       and not exists (select 1 from pg_policies where schemaname = 'public' and qual like '%d41da888%'),
       'coach gated by plan and pro flag, annual bonus, no hard-coded owner in policies'),
    ('0024 weekly summaries', exists (select 1 from public_tables where name = 'weekly_summaries')
       and not has_column_privilege('authenticated', 'public.weekly_summaries', 'claim', 'select'), 'weekly_summaries, claim unreadable'),
    ('0015 billing', exists (select 1 from public_tables where name = 'subscriptions'), 'plans, subscriptions, grants'),
    ('0012 drop documents', not exists (select 1 from public_tables where name = 'documents'), 'legacy documents table gone')
  ) m(name, applied, detail)

  -- 9) No public file buckets (the app stores no files).
  union all
  select 'storage', b.id, 'warn', 'public bucket: anyone with the link reads its files'
  from storage.buckets b where b.public
)
select area, object, status, detail
from checks
order by case status when 'FAIL' then 0 when 'warn' then 1 else 2 end, area, object;
