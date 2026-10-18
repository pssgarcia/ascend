-- Coach usage and quality metrics (D64), and refunds of failed answers.
--
-- Every question goes through a ticket. `consume_coach_quota` (replaced here; first in 0006) counts the question and
-- returns `{ left, ticket }`. After answering, the coach server (apps/api) closes the ticket with
-- `finish_coach_call(ticket, record)`: that writes the one `coach_calls` row of the question and, when the answer
-- failed (provider down, refusal, cut-off or unreadable answer), gives the question back. Both run with the user's
-- own token, so the server needs no service key. A ticket closes once and only its owner can close it, so rows
-- exist only for questions that were counted, and refunds stop at the daily limit: whoever calls the functions
-- directly gets at most twice the daily limit of rows a day, with clamped numbers, and never more questions.
--
-- `coach_calls` holds numbers only: provider, model, prompt version, outcome, time, tokens, how many proposals passed
-- or were discarded and why (guardrail codes). Never the question, the training data or the answer.
-- `coach_model_prices`: price per million tokens, filled by the owner (prices change; nothing is assumed here).
-- Views for the owner, read in the SQL editor or the table editor:
--   coach_daily_stats          questions, users, failures, time, tokens and cost per day and model
--   coach_guardrail_issues     why proposals were sent back, per model
--   coach_suggestion_outcomes  applied / dismissed / open suggestions per source (rules vs AI model) and kind
--   coach_dismiss_notes        the notes users wrote when dismissing (their own words: handle as personal data)
-- The views run with the caller's permissions (security_invoker) and are not exposed to app users.
-- Run once in the Supabase SQL editor, after 0001-0006, before deploying the coach server that uses tickets.
-- Safe to run again.

alter table public.coach_usage add column if not exists refunds integer not null default 0;

create table if not exists public.coach_tickets (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users (id) on delete cascade,
  day         date        not null,
  refund_cap  integer     not null,
  created_at  timestamptz not null default now()
);
create index if not exists coach_tickets_user_created on public.coach_tickets (user_id, created_at);
alter table public.coach_tickets enable row level security;
-- No policies: only the functions below read and write tickets.

create table if not exists public.coach_calls (
  id                   bigint      generated always as identity primary key,
  user_id              uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  created_at           timestamptz not null default now(),
  provider             text        not null,
  model                text        not null,
  prompt_version       text        not null,
  status               text        not null,
  duration_ms          integer     not null,
  attempts             smallint    not null,
  input_tokens         integer     not null,
  output_tokens        integer     not null,
  cached_input_tokens  integer     not null,
  reasoning_tokens     integer     not null,
  proposals            smallint    not null,
  rejected             smallint    not null,
  issue_codes          text[]      not null default '{}',
  history_turns        smallint    not null
);
create index if not exists coach_calls_created on public.coach_calls (created_at desc);
create index if not exists coach_calls_user_created on public.coach_calls (user_id, created_at desc);

alter table public.coach_calls enable row level security;
drop policy if exists "own rows: read" on public.coach_calls;
create policy "own rows: read" on public.coach_calls
  for select to authenticated using (user_id = (select auth.uid()));
-- No insert/update/delete policies: rows come only from finish_coach_call.

-- Counts one question for the signed-in user. Returns how many are left today (negative: over the limit) and, when
-- within the limit, the ticket that finish_coach_call closes. The day follows Brazil's time zone.
drop function if exists public.consume_coach_quota(integer);
create function public.consume_coach_quota(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  used integer;
  ticket uuid;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- A ticket left open for a day belongs to an answer that never finished; it can no longer be closed.
  delete from public.coach_tickets where user_id = uid and created_at < now() - interval '1 day';
  -- A question over the limit is not counted, so a later refund always frees a question.
  insert into public.coach_usage as u (user_id, day, calls)
  values (uid, today, 1)
  on conflict (user_id, day) do update set calls = u.calls + 1 where u.calls < p_limit
  returning calls into used;
  if used is null or used > p_limit then
    return jsonb_build_object('left', -1, 'ticket', null);
  end if;
  insert into public.coach_tickets (user_id, day, refund_cap) values (uid, today, greatest(p_limit, 0))
  returning id into ticket;
  return jsonb_build_object('left', p_limit - used, 'ticket', ticket);
end;
$$;

revoke all on function public.consume_coach_quota(integer) from public, anon;
grant execute on function public.consume_coach_quota(integer) to authenticated;

-- Closes one ticket of the signed-in user: records the question and, if the answer failed, gives it back (at most
-- the daily limit of refunds a day). An unknown, foreign or already closed ticket records nothing.
drop function if exists public.log_coach_call(jsonb);
create or replace function public.finish_coach_call(p_ticket uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  tk public.coach_tickets%rowtype;
  clamp_ms constant integer := 3600000;
  clamp_in constant integer := 2000000;
  clamp_out constant integer := 200000;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.coach_tickets where id = p_ticket and user_id = uid returning * into tk;
  if not found then
    return;
  end if;
  insert into public.coach_calls (user_id, provider, model, prompt_version, status, duration_ms, attempts, input_tokens,
    output_tokens, cached_input_tokens, reasoning_tokens, proposals, rejected, issue_codes, history_turns)
  values (
    uid,
    left(coalesce(p ->> 'provider', ''), 40),
    left(coalesce(p ->> 'model', ''), 80),
    left(coalesce(p ->> 'prompt_version', ''), 40),
    left(coalesce(p ->> 'status', ''), 40),
    least(greatest(coalesce((p ->> 'duration_ms')::integer, 0), 0), clamp_ms),
    least(greatest(coalesce((p ->> 'attempts')::integer, 0), 0), 2),
    least(greatest(coalesce((p ->> 'input_tokens')::integer, 0), 0), clamp_in),
    least(greatest(coalesce((p ->> 'output_tokens')::integer, 0), 0), clamp_out),
    least(greatest(coalesce((p ->> 'cached_input_tokens')::integer, 0), 0), clamp_in),
    least(greatest(coalesce((p ->> 'reasoning_tokens')::integer, 0), 0), clamp_out),
    least(greatest(coalesce((p ->> 'proposals')::integer, 0), 0), 3),
    least(greatest(coalesce((p ->> 'rejected')::integer, 0), 0), 3),
    coalesce((select array_agg(left(c, 40)) from (select jsonb_array_elements_text(p -> 'issue_codes') as c limit 40) codes), '{}'),
    least(greatest(coalesce((p ->> 'history_turns')::integer, 0), 0), 100)
  );
  if coalesce(p ->> 'status', '') <> 'ok' then
    update public.coach_usage
    set calls = greatest(calls - 1, 0), refunds = refunds + 1
    where user_id = uid and day = tk.day and refunds < tk.refund_cap;
  end if;
end;
$$;

revoke all on function public.finish_coach_call(uuid, jsonb) from public, anon;
grant execute on function public.finish_coach_call(uuid, jsonb) to authenticated;

create table if not exists public.coach_model_prices (
  provider                   text    not null,
  model                      text    not null,
  input_usd_per_mtok         numeric not null,
  cached_input_usd_per_mtok  numeric not null,
  output_usd_per_mtok        numeric not null,
  primary key (provider, model)
);
alter table public.coach_model_prices enable row level security;
-- No policies: only the owner (SQL editor / table editor) reads and writes prices.

create or replace view public.coach_daily_stats with (security_invoker = true) as
select
  (c.created_at at time zone 'America/Sao_Paulo')::date as day,
  c.provider,
  c.model,
  count(*)                                           as questions,
  count(distinct c.user_id)                          as users,
  count(*) filter (where c.status <> 'ok')           as failures,
  count(*) filter (where c.attempts > 1)             as retried,
  round(avg(c.duration_ms))                          as avg_duration_ms,
  sum(c.input_tokens)                                as input_tokens,
  sum(c.cached_input_tokens)                         as cached_input_tokens,
  sum(c.output_tokens)                               as output_tokens,
  round(sum(((c.input_tokens - c.cached_input_tokens) * pr.input_usd_per_mtok + c.cached_input_tokens * pr.cached_input_usd_per_mtok + c.output_tokens * pr.output_usd_per_mtok) / 1000000), 4) as cost_usd
from public.coach_calls c
left join public.coach_model_prices pr on pr.provider = c.provider and pr.model = c.model
group by 1, 2, 3;

create or replace view public.coach_guardrail_issues with (security_invoker = true) as
select c.provider, c.model, code, count(*) as occurrences
from public.coach_calls c, unnest(c.issue_codes) as code
group by 1, 2, 3;

create or replace view public.coach_suggestion_outcomes with (security_invoker = true) as
select
  coalesce(r.data -> 'model' ->> 'provider', 'unknown') as source,
  coalesce(r.data -> 'model' ->> 'model', 'unknown')    as model,
  r.kind,
  count(*)                                       as suggestions,
  count(*) filter (where r.status = 'applied')    as applied,
  count(*) filter (where r.status = 'rejected')   as dismissed,
  count(*) filter (where r.status = 'proposed')   as open,
  count(*) filter (where r.status = 'superseded') as replaced,
  round(100.0 * count(*) filter (where r.status = 'applied') / nullif(count(*) filter (where r.status in ('applied', 'rejected')), 0), 1) as applied_pct
from public.recommendations r
where not r.deleted and r.data is not null
group by 1, 2, 3;

create or replace view public.coach_dismiss_notes with (security_invoker = true) as
select r.created_at, coalesce(r.data -> 'model' ->> 'provider', 'unknown') as source, r.kind, r.data ->> 'title' as title, r.data ->> 'feedback' as note
from public.recommendations r
where not r.deleted and r.status = 'rejected' and coalesce(r.data ->> 'feedback', '') <> '';

revoke all on public.coach_daily_stats, public.coach_guardrail_issues, public.coach_suggestion_outcomes, public.coach_dismiss_notes from anon, authenticated;
