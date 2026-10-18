-- Prompt-cache writes in the coach metrics (D67).
--
-- The coach server now caches the training context and the request (Anthropic `cache_control`; OpenAI caches on its
-- own). Providers bill tokens written to the cache above the normal input price (Anthropic 1.25x for the 5-minute
-- cache; some OpenAI models list a cache-write price too), so each call also records how many input tokens were
-- written, and prices get an optional cache-write column. Empty means the provider does not charge extra: those
-- tokens are billed as normal input. `coach_daily_stats` is recreated with the new column and cost.
-- Run once in the Supabase SQL editor, after 0007, before deploying the coach server that sends the new field
-- (an older server keeps working: the field defaults to 0). Safe to run again.

alter table public.coach_calls add column if not exists cache_write_input_tokens integer not null default 0;
alter table public.coach_model_prices add column if not exists cache_write_usd_per_mtok numeric;

-- Same as 0007 plus `cache_write_input_tokens`. Cache reads and writes are parts of the input, never more than it.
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
  input_n integer;
  cached_n integer;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.coach_tickets where id = p_ticket and user_id = uid returning * into tk;
  if not found then
    return;
  end if;
  input_n := least(greatest(coalesce((p ->> 'input_tokens')::integer, 0), 0), clamp_in);
  cached_n := least(greatest(coalesce((p ->> 'cached_input_tokens')::integer, 0), 0), input_n);
  insert into public.coach_calls (user_id, provider, model, prompt_version, status, duration_ms, attempts, input_tokens,
    output_tokens, cached_input_tokens, cache_write_input_tokens, reasoning_tokens, proposals, rejected, issue_codes, history_turns)
  values (
    uid,
    left(coalesce(p ->> 'provider', ''), 40),
    left(coalesce(p ->> 'model', ''), 80),
    left(coalesce(p ->> 'prompt_version', ''), 40),
    left(coalesce(p ->> 'status', ''), 40),
    least(greatest(coalesce((p ->> 'duration_ms')::integer, 0), 0), clamp_ms),
    least(greatest(coalesce((p ->> 'attempts')::integer, 0), 0), 2),
    input_n,
    least(greatest(coalesce((p ->> 'output_tokens')::integer, 0), 0), clamp_out),
    cached_n,
    least(greatest(coalesce((p ->> 'cache_write_input_tokens')::integer, 0), 0), input_n - cached_n),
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

-- Dropped and recreated (not "or replace") because a column is added in the middle.
drop view if exists public.coach_daily_stats;
create view public.coach_daily_stats with (security_invoker = true) as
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
  sum(c.cache_write_input_tokens)                    as cache_write_input_tokens,
  sum(c.output_tokens)                               as output_tokens,
  round(sum((
      (c.input_tokens - c.cached_input_tokens - c.cache_write_input_tokens) * pr.input_usd_per_mtok
    + c.cached_input_tokens * pr.cached_input_usd_per_mtok
    + c.cache_write_input_tokens * coalesce(pr.cache_write_usd_per_mtok, pr.input_usd_per_mtok)
    + c.output_tokens * pr.output_usd_per_mtok
  ) / 1000000), 4)                                   as cost_usd
from public.coach_calls c
left join public.coach_model_prices pr on pr.provider = c.provider and pr.model = c.model
group by 1, 2, 3;

revoke all on public.coach_daily_stats from anon, authenticated;
