-- Life of a subscription (#62; D115-D117, D134, D135; docs/specs/pro.md 3.4): tolerance for a late payment, cancelling,
-- the 7-day refund, the annual bonus and the founder price.
--
-- Safe to run again.

-- Days of Pro kept after a renewal payment fails.
alter table public.plans add column if not exists past_due_days integer not null default 0 check (past_due_days >= 0);
update public.plans set past_due_days = 7 where code = 'pro';
-- Annual purchases paid before this moment are founder ones. Null: no founder period. Set at launch, with a published date.
alter table public.plans add column if not exists founder_until timestamptz;

-- First payment of the subscription or purchase: the 7 days of the right of withdrawal count from it.
alter table public.subscriptions add column if not exists paid_at timestamptz;
alter table public.subscriptions add column if not exists past_due_since timestamptz;

-- 1) Effective plan (0020), plus the tolerance: a late subscription gives access until it runs out, and that is the end shown.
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
    select s.plan_code, s.status, s.provider as source,
           case when s.status = 'past_due' then s.past_due_since + make_interval(days => p.past_due_days) else s.current_period_end end
             as current_period_end,
           s.cancel_at_period_end or s.kind = 'one_time' as cancel_at_period_end,
           s.interval, s.founder, s.id as subscription_id, 0 as rank
    from public.subscriptions s join public.plans p on p.code = s.plan_code
    where s.user_id = p_user
      and (s.status in ('trialing', 'active') and s.kind = 'recurring' and not s.cancel_at_period_end
           or s.status in ('trialing', 'active', 'canceled') and s.current_period_end > now()
           or s.status = 'past_due' and s.past_due_since + make_interval(days => p.past_due_days) > now())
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

-- 2) May the signed-in person buy (0020), now at the founder price when it is theirs.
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
  founder_price integer;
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
  if p_interval = 'year' then
    -- The founder price holds while each year is bought before the current one ends.
    select min(s.price_cents) into founder_price
    from public.subscriptions s
    where s.user_id = uid and s.founder and s.status = 'active' and s.current_period_end > now();
    price := least(price, founder_price);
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

-- 3) What the signed-in person may cancel -----------------------------------------------------------------------------
-- p_refund false: the renewing subscription, or `nothing_to_cancel`. True: the latest purchase paid in the last 7 days
-- (right of withdrawal, D117), or `not_refundable`. It changes nothing: the billing server acts at the gateway.
create or replace function public.begin_cancel(p_refund boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  found_sub jsonb;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select jsonb_build_object('provider', s.provider, 'subscription_id', s.provider_subscription_id) into found_sub
  from public.subscriptions s
  where s.user_id = uid
    and case when p_refund
          then s.status in ('active', 'canceled') and s.paid_at > now() - interval '7 days'
          else s.kind = 'recurring' and not s.cancel_at_period_end and s.status in ('trialing', 'active', 'past_due') end
  order by s.paid_at desc nulls last
  limit 1;
  if found_sub is null then
    raise exception '%', case when p_refund then 'not_refundable' else 'nothing_to_cancel' end using errcode = 'P0001';
  end if;
  return found_sub;
end;
$$;

revoke all on function public.begin_cancel(boolean) from public, anon;
grant execute on function public.begin_cancel(boolean) to authenticated;

-- 4) Storing a gateway state (0021), plus the first payment, the founder flag, the tolerance and the bonus.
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
  new_status text := p_subscription ->> 'status';
  paid timestamptz;
  is_founder boolean;
  late_since timestamptz;
  stored_id uuid;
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
    -- A gateway that cancels at once may drop the period: what was paid for stands.
    if starts is null then
      starts := existing.current_period_start;
    end if;
    ends := coalesce((p_subscription ->> 'current_period_end')::timestamptz, existing.current_period_end);
  elsif existing.current_period_end is not null then
    starts := existing.current_period_start;
    ends := existing.current_period_end;
  elsif new_status = 'active' then
    starts := (p_subscription ->> 'paid_at')::timestamptz;
    if starts is null then
      raise exception 'paid_at is required for a paid one-time purchase' using errcode = '22023';
    end if;
    select greatest(starts, max(s.current_period_end)) into starts
    from public.subscriptions s
    where s.user_id = owner and s.status in ('trialing', 'active', 'canceled');
    ends := starts + case p_subscription ->> 'interval' when 'year' then interval '1 year' else interval '1 month' end;
  end if;

  paid := existing.paid_at;
  is_founder := coalesce(existing.founder, false);
  if paid is null and new_status = 'active' then
    paid := coalesce((p_subscription ->> 'paid_at')::timestamptz, starts, fetched);
    is_founder := one_time and (
      coalesce(paid < (select p.founder_until from public.plans p where p.code = p_subscription ->> 'plan'), false)
      or exists (select 1 from public.subscriptions s
                 where s.user_id = owner and s.founder and s.status = 'active' and s.current_period_end >= paid));
  end if;
  -- The tolerance is for someone who has paid before: a card refused on the first charge gives nothing.
  if new_status = 'past_due' and paid is not null then
    late_since := coalesce(existing.past_due_since, fetched);
  end if;

  insert into public.subscriptions as s (user_id, provider, provider_subscription_id, kind, plan_code, interval,
    price_cents, status, current_period_start, current_period_end, cancel_at_period_end, synced_at, paid_at, founder, past_due_since)
  values (owner, p_provider, sub_id, p_subscription ->> 'kind', p_subscription ->> 'plan',
    p_subscription ->> 'interval', (p_subscription ->> 'price_cents')::integer, new_status,
    starts, ends, one_time or coalesce((p_subscription ->> 'cancel_at_period_end')::boolean, false), fetched,
    paid, is_founder, late_since)
  on conflict (provider, provider_subscription_id) do update set
    status = excluded.status,
    price_cents = excluded.price_cents,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end,
    synced_at = excluded.synced_at,
    paid_at = excluded.paid_at,
    founder = excluded.founder,
    past_due_since = excluded.past_due_since,
    updated_at = now()
  returning s.id into stored_id;

  -- Annual bonus (D116): once per purchase, gone with a refund.
  if new_status = 'refunded' then
    delete from public.coach_bonus_credits b where b.subscription_id = stored_id;
  elsif new_status = 'active' and p_subscription ->> 'interval' = 'year' then
    insert into public.coach_bonus_credits (user_id, subscription_id, period_start, granted, expires_at)
    select owner, stored_id, starts, (p.limits ->> 'annual_bonus_coach')::integer, ends
    from public.plans p
    where p.code = p_subscription ->> 'plan' and (p.limits ->> 'annual_bonus_coach')::integer > 0
    on conflict (subscription_id, period_start) do nothing;
  end if;
  return 'processed';
end;
$$;

revoke all on function public.billing_store_state(text, jsonb) from public, anon, authenticated, service_role;
