-- Checkout and gateway state (#60; D110, D134; docs/specs/pro.md 3.4, 3.5 and 3.9).
--
-- * One-time purchases: the annual plan is 12 months paid once, not a renewing subscription. `subscriptions.kind` tells
--   them apart and their access always ends at `current_period_end`.
-- * `begin_checkout` (signed in): may this person buy, and at what price. The price never comes from the app.
-- * `billing_customer`, `billing_link_customer`, `apply_billing_event`: only for `billing_server`, a role that can run
--   these three functions and read or write nothing else. The billing server signs in with a JWT carrying that role.
--
-- Safe to run again.

alter table public.subscriptions add column if not exists kind text not null default 'recurring'
  check (kind in ('recurring', 'one_time'));
-- When the billing server read this state from the gateway: an older read never overwrites a newer one.
alter table public.subscriptions add column if not exists synced_at timestamptz;

-- 1) Effective plan (0015): access that does not renew ends with its period, whatever the gateway says or forgets to say.
create or replace function public.effective_entitlement(p_user uuid)
returns table (
  plan_code             text,
  status                text,
  source                text,
  current_period_end    timestamptz,
  cancel_at_period_end  boolean,
  "interval"            text,
  founder               boolean,
  subscription_id       uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select s.plan_code, s.status, s.provider as source, s.current_period_end,
           s.cancel_at_period_end or s.kind = 'one_time' as cancel_at_period_end,
           s.interval, s.founder, s.id as subscription_id, 0 as rank
    from public.subscriptions s
    where s.user_id = p_user
      and (s.status in ('trialing', 'active') and s.kind = 'recurring' and not s.cancel_at_period_end
           or s.status in ('trialing', 'active', 'canceled') and s.current_period_end > now())
    union all
    select g.plan_code, case when g.reason = 'trial' then 'trialing' else 'granted' end, g.reason, g.expires_at, false,
           null, false, null, 1
    from public.entitlement_grants g
    where g.user_id = p_user
      and g.revoked_at is null
      and (g.expires_at is null or g.expires_at > now())
  )
  select c.plan_code, c.status, c.source, c.current_period_end, c.cancel_at_period_end, c.interval, c.founder,
         c.subscription_id
  from candidates c
  order by c.rank, c.current_period_end desc nulls first
  limit 1
$$;

revoke all on function public.effective_entitlement(uuid) from public, anon, authenticated;

-- 2) May the signed-in person buy? ------------------------------------------------------------------------------------
-- Refused (P0001): `pro_unavailable` while the flag is off for them; `already_subscribed` with a renewing subscription,
-- or with paid time left, except to buy the next year in the last 30 days. Grants and the trial do not block a purchase.
create or replace function public.begin_checkout(p_interval text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  paid_until timestamptz;
  price integer;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not public.flag_on('pro', uid) then
    raise exception 'pro_unavailable' using errcode = 'P0001';
  end if;
  select (p.prices ->> p_interval)::integer into price from public.plans p where p.code = 'pro' and p.active;
  if price is null then
    raise exception 'invalid_interval' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.subscriptions s
             where s.user_id = uid and s.kind = 'recurring' and not s.cancel_at_period_end
               and s.status in ('trialing', 'active', 'past_due')) then
    raise exception 'already_subscribed' using errcode = 'P0001';
  end if;
  select max(s.current_period_end) into paid_until
  from public.subscriptions s
  where s.user_id = uid and s.status in ('trialing', 'active', 'canceled');
  if paid_until > now() and (p_interval <> 'year' or paid_until > now() + interval '30 days') then
    raise exception 'already_subscribed' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'user_id', uid,
    'email', (select u.email from auth.users u where u.id = uid),
    'plan', 'pro',
    'interval', p_interval,
    'price_cents', price
  );
end;
$$;

revoke all on function public.begin_checkout(text) from public, anon;
grant execute on function public.begin_checkout(text) to authenticated;

-- 3) The billing server's role ----------------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'billing_server') then
    create role billing_server nologin noinherit;
  end if;
  -- PostgREST signs in as `authenticator` and switches to the role in the token.
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    grant billing_server to authenticator;
  end if;
end;
$$;
grant usage on schema public to billing_server;

create or replace function public.billing_customer(p_user uuid, p_provider text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.provider_customer_id from public.billing_customers c where c.user_id = p_user and c.provider = p_provider
$$;

-- Links the person to their gateway customer and returns the linked one: of two concurrent checkouts, the first wins.
create or replace function public.billing_link_customer(p_user uuid, p_provider text, p_customer_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.billing_customers (user_id, provider, provider_customer_id)
  values (p_user, p_provider, p_customer_id)
  on conflict (user_id, provider) do nothing;
  return (select c.provider_customer_id from public.billing_customers c where c.user_id = p_user and c.provider = p_provider);
end;
$$;

-- Records a gateway event once and stores the subscription state read from the gateway because of it. Answers
-- `processed`, `duplicate`, `ignored` (no subscription in the event), `stale` (a newer read is already stored) or
-- `failed` (unknown customer, or a subscription that belongs to someone else; may be sent again).
--
-- p_subscription: { customer_id, subscription_id, kind, plan, interval, price_cents, status, fetched_at,
--   and for `recurring`: current_period_start, current_period_end, cancel_at_period_end; for `one_time`: paid_at }.
-- The period of a one-time purchase is decided here, once: it starts when paid, or when the time already paid ends.
-- billing_events outlives a deleted account, so it keeps the state without the customer id, never the gateway's raw
-- payload (name, CPF, e-mail).
create or replace function public.apply_billing_event(
  p_provider text, p_event_id text, p_event_type text, p_subscription jsonb
)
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
  event_status text;
  existing public.subscriptions%rowtype;
  starts timestamptz;
  ends timestamptz;
  outcome text := 'processed';
  problem text;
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
    if sub_id is null or fetched is null then
      raise exception 'subscription_id and fetched_at are required' using errcode = '22023';
    end if;
    select c.user_id into owner
    from public.billing_customers c
    where c.provider = p_provider and c.provider_customer_id = p_subscription ->> 'customer_id';
    if owner is null then
      outcome := 'failed';
      problem := 'unknown_customer';
    else
      -- Per person, not per subscription: the start of a one-time period depends on the person's other purchases.
      perform pg_advisory_xact_lock(hashtextextended('billing:' || owner::text, 0));
      select * into existing from public.subscriptions s
      where s.provider = p_provider and s.provider_subscription_id = sub_id;
      if existing.user_id <> owner then
        outcome := 'failed';
        problem := 'customer_mismatch';
      elsif existing.synced_at > fetched then
        outcome := 'stale';
      else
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
      end if;
    end if;
  end if;

  update public.billing_events e
  set processing_status = case outcome when 'stale' then 'processed' else outcome end,
      processed_at = case when outcome = 'failed' then null else now() end,
      error = problem
  where e.provider = p_provider and e.provider_event_id = p_event_id;
  return outcome;
end;
$$;

revoke all on function public.billing_customer(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.billing_link_customer(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.apply_billing_event(text, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.billing_customer(uuid, text) to billing_server;
grant execute on function public.billing_link_customer(uuid, text, text) to billing_server;
grant execute on function public.apply_billing_event(text, text, text, jsonb) to billing_server;
