-- Daily reconciliation of gateway state (#61; D110; docs/specs/pro.md 3.5).
--
-- What `apply_billing_event` (0020) did with a subscription moves, unchanged, to the internal `billing_store_state`, so
-- a state read by the daily job is stored by the same rules without inventing a gateway event for it.
--
-- Safe to run again.

-- Internal. Answers `processed`, `stale` (a newer read is already stored), `unknown_customer` or `customer_mismatch`.
-- p_subscription: see apply_billing_event in 0020.
create or replace function public.billing_store_state(p_provider text, p_subscription jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  sub_id text := p_subscription ->> 'subscription_id';
  fetched timestamptz := (p_subscription ->> 'fetched_at')::timestamptz;
  one_time boolean := p_subscription ->> 'kind' = 'one_time';
  owner uuid;
  existing public.subscriptions%rowtype;
  starts timestamptz;
  ends timestamptz;
begin
  if sub_id is null or fetched is null then
    raise exception 'subscription_id and fetched_at are required' using errcode = '22023';
  end if;
  select c.user_id into owner
  from public.billing_customers c
  where c.provider = p_provider and c.provider_customer_id = p_subscription ->> 'customer_id';
  if owner is null then
    return 'unknown_customer';
  end if;
  -- Per person, not per subscription: the start of a one-time period depends on the person's other purchases.
  perform pg_advisory_xact_lock(hashtextextended('billing:' || owner::text, 0));
  select * into existing from public.subscriptions s
  where s.provider = p_provider and s.provider_subscription_id = sub_id;
  if existing.user_id <> owner then
    return 'customer_mismatch';
  end if;
  if existing.synced_at > fetched then
    return 'stale';
  end if;

  if not one_time then
    starts := (p_subscription ->> 'current_period_start')::timestamptz;
    ends := (p_subscription ->> 'current_period_end')::timestamptz;
  elsif existing.current_period_end is not null then
    starts := existing.current_period_start;
    ends := existing.current_period_end;
  elsif p_subscription ->> 'status' = 'active' then
    starts := (p_subscription ->> 'paid_at')::timestamptz;
    if starts is null then
      raise exception 'paid_at is required for a paid one-time purchase' using errcode = '22023';
    end if;
    select greatest(starts, max(s.current_period_end)) into starts
    from public.subscriptions s
    where s.user_id = owner and s.status in ('trialing', 'active', 'canceled');
    ends := starts + case p_subscription ->> 'interval' when 'year' then interval '1 year' else interval '1 month' end;
  end if;

  insert into public.subscriptions as s (user_id, provider, provider_subscription_id, kind, plan_code, interval,
    price_cents, status, current_period_start, current_period_end, cancel_at_period_end, synced_at)
  values (owner, p_provider, sub_id, p_subscription ->> 'kind', p_subscription ->> 'plan',
    p_subscription ->> 'interval', (p_subscription ->> 'price_cents')::integer, p_subscription ->> 'status',
    starts, ends, one_time or coalesce((p_subscription ->> 'cancel_at_period_end')::boolean, false), fetched)
  on conflict (provider, provider_subscription_id) do update set
    status = excluded.status,
    price_cents = excluded.price_cents,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end,
    synced_at = excluded.synced_at,
    updated_at = now();
  return 'processed';
end;
$$;

create or replace function public.apply_billing_event(
  p_provider text, p_event_id text, p_event_type text, p_subscription jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_status text;
  stored text;
  outcome text;
begin
  insert into public.billing_events (provider, provider_event_id, event_type, payload)
  values (p_provider, p_event_id, p_event_type, coalesce(p_subscription - 'customer_id', '{}'))
  on conflict (provider, provider_event_id) do nothing;
  select e.processing_status into event_status
  from public.billing_events e
  where e.provider = p_provider and e.provider_event_id = p_event_id
  for update;
  if event_status in ('processed', 'ignored') then
    return 'duplicate';
  end if;

  if p_subscription is null then
    outcome := 'ignored';
  else
    stored := public.billing_store_state(p_provider, p_subscription);
    outcome := case when stored in ('processed', 'stale') then stored else 'failed' end;
  end if;

  update public.billing_events e
  set processing_status = case outcome when 'stale' then 'processed' else outcome end,
      processed_at = case when outcome = 'failed' then null else now() end,
      error = case when outcome = 'failed' then stored end
  where e.provider = p_provider and e.provider_event_id = p_event_id;
  return outcome;
end;
$$;

-- Subscriptions to read again from the gateway, longest unread first: the ones that can still change and were not read
-- in the last 20 hours, and the ones a notification of the last 30 days could not store.
create or replace function public.billing_due(p_provider text, p_limit integer)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  with due as (
    select s.provider_subscription_id as id, s.synced_at as read_at
    from public.subscriptions s
    where s.provider = p_provider
      and s.status in ('pending', 'trialing', 'active', 'past_due')
      and (s.kind = 'recurring' or s.current_period_end is null or s.current_period_end > now())
      and coalesce(s.synced_at, '-infinity') < now() - interval '20 hours'
    union all
    select e.payload ->> 'subscription_id', e.received_at
    from public.billing_events e
    where e.provider = p_provider and e.processing_status = 'failed' and e.received_at > now() - interval '30 days'
      and e.payload ? 'subscription_id'
  )
  select d.id from due d group by d.id order by min(d.read_at) nulls first limit least(p_limit, 500)
$$;

-- Stores a state read by the daily job and settles the failed notifications about the same subscription.
create or replace function public.reconcile_subscription(p_provider text, p_subscription jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  stored text := public.billing_store_state(p_provider, p_subscription);
begin
  if stored in ('processed', 'stale') then
    update public.billing_events e
    set processing_status = 'processed', processed_at = now(), error = null
    where e.provider = p_provider and e.processing_status = 'failed'
      and e.payload ->> 'subscription_id' = p_subscription ->> 'subscription_id';
    return stored;
  end if;
  return 'failed';
end;
$$;

revoke all on function public.billing_store_state(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.apply_billing_event(text, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.billing_due(text, integer) from public, anon, authenticated, service_role;
revoke all on function public.reconcile_subscription(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.apply_billing_event(text, text, text, jsonb) to billing_server;
grant execute on function public.billing_due(text, integer) to billing_server;
grant execute on function public.reconcile_subscription(text, jsonb) to billing_server;
