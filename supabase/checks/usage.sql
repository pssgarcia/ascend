-- How Ascend is being used. Read-only: paste into the Supabase SQL editor.
-- The editor shows the result of the last statement only: run the overview as is, or select one of the detail queries
-- below and run just the selection ("Run selected").
-- Days follow Brazil's time zone, like the reports themselves (0009).

-- Overview -------------------------------------------------------------------------------------------------------
with today as (select (now() at time zone 'America/Sao_Paulo')::date as d),
lifters as (
  select user_id, max(started_at) as last_workout, count(*) as workouts
  from public.workouts where not deleted and data is not null group by user_id
)
select 1 as ord, 'accounts' as metric, (select count(*) from auth.users)::text as value
union all select 2, 'accounts created in the last 7 days', (select count(*) from auth.users where created_at > now() - interval '7 days')::text
union all select 3, 'accounts with e-mail confirmed', (select count(*) from auth.users where email_confirmed_at is not null)::text
union all select 4, 'accounts signed in during the last 7 days', (select count(*) from auth.users where last_sign_in_at > now() - interval '7 days')::text
union all select 5, 'installs active today', (select active_today from public.app_usage_summary)::text
union all select 6, 'installs active in 7 days (with / without account)',
  (select active_7d || ' (' || active_7d_with_account || ' / ' || active_7d_without_account || ')' from public.app_usage_summary)
union all select 7, 'installs active in 30 days', (select active_30d from public.app_usage_summary)::text
union all select 8, 'installs ever', (select installs_ever from public.app_usage_summary)::text
union all select 9, 'accounts that logged a workout in 7 / 30 days',
  (select count(*) filter (where last_workout > now() - interval '7 days') || ' / ' || count(*) filter (where last_workout > now() - interval '30 days') from lifters)
union all select 10, 'workouts synced (all / last 7 days)',
  (select count(*) || ' / ' || count(*) filter (where started_at > now() - interval '7 days') from public.workouts where not deleted and data is not null)
union all select 11, 'workouts per active account (30 days, median)',
  (select coalesce(percentile_cont(0.5) within group (order by n)::text, '-') from (
     select count(*) as n from public.workouts where not deleted and data is not null and started_at > now() - interval '30 days' group by user_id) x)
union all select 12, 'routines (accounts with at least one)',
  (select count(*) || ' (' || count(distinct user_id) || ')' from public.routines where not deleted and not coalesce(archived, false))
union all select 13, 'accounts using the diet tab', (select count(distinct user_id) from public.diet_protocols where not deleted)::text
union all select 14, 'coach questions (7 days / users)',
  (select count(*) || ' / ' || count(distinct user_id) from public.coach_calls where created_at > now() - interval '7 days')
union all select 15, 'coach failures in 7 days',
  (select count(*) filter (where status <> 'ok') || ' of ' || count(*) from public.coach_calls where created_at > now() - interval '7 days')
union all select 16, 'coach cost in 30 days (USD; needs coach_model_prices)',
  (select coalesce(sum(cost_usd)::text, '-') from public.coach_daily_stats, today where day > today.d - 30)
union all select 17, 'coach suggestions applied / dismissed / open',
  (select coalesce(sum(applied), 0) || ' / ' || coalesce(sum(dismissed), 0) || ' / ' || coalesce(sum(open), 0) from public.coach_suggestion_outcomes)
union all select 18, 'app errors in 7 days (installs affected)',
  (select count(*) || ' (' || count(distinct install_id) || ')' from public.app_errors where created_at > now() - interval '7 days')
union all select 19, 'feedback not handled yet', (select count(*) from public.app_feedback where not handled)::text
order by ord;

-- Details (select one and "Run selected") --------------------------------------------------------------------------

-- Active installs per day, last 30 days
-- select * from public.app_usage_daily where day > (now() at time zone 'America/Sao_Paulo')::date - 30 order by day desc;

-- New accounts per week
-- select date_trunc('week', created_at at time zone 'America/Sao_Paulo')::date as week, count(*) from auth.users group by 1 order by 1 desc;

-- New accounts per week and sign-up source ("landing" = created from the landing's button, #145; "instagram" = from the
-- link in the Instagram bio, #209; "workout" = from a shared
-- workout's link, #72; empty = elsewhere)
-- select date_trunc('week', created_at at time zone 'America/Sao_Paulo')::date as week,
--   coalesce(raw_user_meta_data->>'signup_source', '') as source, count(*)
-- from auth.users group by 1, 2 order by 1 desc, 2;

-- Workouts shared with a link per week, and by how many people (#72)
-- select date_trunc('week', created_at at time zone 'America/Sao_Paulo')::date as week, count(*) as links, count(distinct user_id) as people
-- from public.shared_workouts group by 1 order by 1 desc;

-- Activation funnel: where accounts stop (no routine, a routine but no workout, 1 workout, 2-4, 5+), with how many of
-- each stage logged a workout in the last 14 days and the median days from sign-up to the first workout
-- with acc as (
--   select u.id, u.created_at,
--     exists (select 1 from public.routines r where r.user_id = u.id and not r.deleted) as has_routine,
--     (select count(*) from public.workouts w where w.user_id = u.id and not w.deleted and w.data is not null) as workouts,
--     (select min(started_at) from public.workouts w where w.user_id = u.id and not w.deleted and w.data is not null) as first_workout,
--     (select max(started_at) from public.workouts w where w.user_id = u.id and not w.deleted and w.data is not null) as last_workout
--   from auth.users u
-- )
-- select case when workouts = 0 and not has_routine then '1. no routine, no workout'
--             when workouts = 0 then '2. routine, no workout'
--             when workouts = 1 then '3. one workout'
--             when workouts < 5 then '4. 2-4 workouts'
--             else '5. 5+ workouts' end as stage,
--   count(*) as accounts,
--   count(*) filter (where last_workout > now() - interval '14 days') as trained_last_14d,
--   percentile_cont(0.5) within group (order by extract(epoch from first_workout - created_at) / 86400) as median_days_to_first
-- from acc group by 1 order by 1;

-- Activation by sign-up week (#183): share of accounts that logged a workout within 7 days of signing up. Weeks whose
-- accounts have not all had their 7 days yet are left out
-- with acc as (
--   select date_trunc('week', u.created_at at time zone 'America/Sao_Paulo')::date as week, u.created_at,
--     exists (select 1 from public.routines r where r.user_id = u.id and not r.deleted) as has_routine,
--     (select min(started_at) from public.workouts w where w.user_id = u.id and not w.deleted and w.data is not null) as first_workout
--   from auth.users u
-- )
-- select week, count(*) as accounts, count(*) filter (where has_routine) as with_routine,
--   count(*) filter (where first_workout < created_at + interval '7 days') as trained_in_7d,
--   round(100.0 * count(*) filter (where first_workout < created_at + interval '7 days') / count(*), 1) as trained_in_7d_pct
-- from acc group by week having max(created_at) < now() - interval '7 days' order by week desc;

-- Per account: workouts, last workout, routines, diet, coach questions (no names: e-mail only, handle as personal data)
-- select u.email, u.created_at::date as since,
--   (select count(*) from public.workouts w where w.user_id = u.id and not w.deleted and w.data is not null) as workouts,
--   (select max(started_at)::date from public.workouts w where w.user_id = u.id and not w.deleted) as last_workout,
--   (select count(*) from public.routines r where r.user_id = u.id and not r.deleted) as routines,
--   (select count(*) from public.diet_protocols d where d.user_id = u.id and not d.deleted) as diets,
--   (select count(*) from public.diet_days d where d.user_id = u.id and not d.deleted) as diet_days_logged,
--   (select max(d.date) from public.diet_days d where d.user_id = u.id and not d.deleted) as last_diet_day,
--   (select count(*) from public.coach_calls c where c.user_id = u.id) as coach_questions
-- from auth.users u order by last_workout desc nulls last;

-- Coach per day and model
-- select * from public.coach_daily_stats order by day desc limit 30;

-- Coach prompt cache: share of input tokens read from the provider's cache, per day and prompt version (#84, D125)
-- select (created_at at time zone 'America/Sao_Paulo')::date as day, prompt_version, count(*) as calls,
--   round(100.0 * sum(cached_input_tokens) / nullif(sum(input_tokens), 0), 1) as cached_pct,
--   count(*) filter (where history_turns > 0) as follow_ups,
--   count(*) filter (where history_turns > 0 and cached_input_tokens > 0) as follow_ups_cached
-- from public.coach_calls where status = 'ok' group by 1, 2 order by 1 desc, 2 limit 30;

-- Weekly summaries per week: how many people opened one, failures, cost (#66)
-- select week_start, count(*) as people, count(*) filter (where status = 'ready') as written,
--   count(*) filter (where status = 'failed') as failed, sum(attempts) as tries, sum((call ->> 'cost_usd')::numeric) as last_try_usd
-- from public.weekly_summaries group by 1 order by 1 desc limit 12;

-- Most frequent errors
-- select message, screen, occurrences, installs, fatal, versions, last_seen from public.app_error_groups order by last_seen desc limit 20;

-- Latest feedback
-- select * from public.app_feedback_recent limit 20;
