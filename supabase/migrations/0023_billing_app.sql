-- What the plan screens need to know (#63; D117, D134, D135; docs/specs/pro.md 3.3): what the person may buy now and for
-- how much, until when a refund is open, an unpaid renewal, a payment still being confirmed and what the trial was used for.
--
-- Safe to run again. Only adds keys to `my_entitlement()`, so the app already installed keeps working.

-- 1) Price in cents the person would pay now for an interval; null when they may not buy it (rules of 0022).
create or replace function public.billing_offer(p_user uuid, p_interval text)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  paid_until timestamptz;
  price integer;
  founder_price integer;
begin
  select (p.prices ->> p_interval)::integer into price from public.plans p where p.code = 'pro' and p.active;
  if exists (select 1 from public.subscriptions s
             where s.user_id = p_user and s.kind = 'recurring' and not s.cancel_at_period_end
               and s.status in ('trialing', 'active', 'past_due')) then
    return null;
  end if;
  select max(s.current_period_end) into paid_until
  from public.subscriptions s
  where s.user_id = p_user and s.status in ('trialing', 'active', 'canceled');
  if paid_until > now() and (p_interval <> 'year' or paid_until > now() + interval '30 days') then
    return null;
  end if;
  if p_interval = 'year' then
    -- The founder price holds while each year is bought before the current one ends.
    select min(s.price_cents) into founder_price
    from public.subscriptions s
    where s.user_id = p_user and s.founder and s.status = 'active' and s.current_period_end > now();
    price := least(price, founder_price);
  end if;
  return price;
end;
$$;

revoke all on function public.billing_offer(uuid, text) from public, anon, authenticated;

-- 2) begin_checkout (0022) asks the same function, so the app never shows a price the checkout would not charge.
create or replace function public.begin_checkout(p_interval text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  price integer;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not public.flag_on('pro', uid) then
    raise exception 'pro_unavailable' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.plans p where p.code = 'pro' and p.active and p.prices ->> p_interval is not null) then
    raise exception 'invalid_interval' using errcode = 'P0001';
  end if;
  price := public.billing_offer(uid, p_interval);
  if price is null then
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

-- 3) my_entitlement (0016), plus `billing` and `trial`.
create or replace function public.my_entitlement()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  e record;
  p public.plans%rowtype;
  used_today integer;
  used_30d integer;
  bonus_left integer;
  kept integer;
  trial jsonb;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select * into e from public.effective_entitlement(uid);
  select * into p from public.plans where code = coalesce(e.plan_code, 'free');

  select coalesce(sum(u.calls) filter (where u.day = today), 0), coalesce(sum(u.calls), 0)
    into used_today, used_30d
  from public.coach_usage u
  where u.user_id = uid and u.day > today - 30;

  select coalesce(sum(b.granted - b.used), 0) into bonus_left
  from public.coach_bonus_credits b
  where b.user_id = uid and b.expires_at > now();

  select count(*) into kept from public.routines r where r.user_id = uid and not r.deleted;

  select jsonb_build_object(
      'ends_at', g.ends_at,
      'coach_questions', (select coalesce(sum(u.calls), 0) from public.coach_usage u
                          where u.user_id = uid
                            and u.day between (g.created_at at time zone 'America/Sao_Paulo')::date
                                          and (g.ends_at at time zone 'America/Sao_Paulo')::date))
    into trial
  from (select t.created_at, least(t.revoked_at, t.expires_at) as ends_at
        from public.entitlement_grants t where t.user_id = uid and t.reason = 'trial') g;

  return jsonb_build_object(
    'pro_available', public.flag_on('pro', uid),
    'plan', p.code,
    'status', coalesce(e.status, 'none'),
    'source', e.source,
    'current_period_end', e.current_period_end,
    'cancel_at_period_end', coalesce(e.cancel_at_period_end, false),
    'interval', e.interval,
    'founder', coalesce(e.founder, false),
    'trial_used', trial is not null,
    'trial', trial,
    'features', p.features,
    'limits', p.limits,
    'usage', jsonb_build_object(
      'coach_left_today', greatest(coalesce((p.limits ->> 'daily_coach')::integer, 0) - used_today, 0),
      'coach_left_30d', greatest(coalesce((p.limits ->> 'rolling_30d_coach')::integer, 0) - used_30d, 0),
      'coach_bonus_left', bonus_left,
      'routines', kept
    ),
    'billing', jsonb_build_object(
      'offers', jsonb_build_object('month', public.billing_offer(uid, 'month'), 'year', public.billing_offer(uid, 'year')),
      -- Null while there is no founder period, or after it.
      'founder_until', (select f.founder_until from public.plans f where f.code = 'pro' and f.founder_until > now()),
      -- Same rule as begin_cancel(true).
      'refundable_until', (select max(s.paid_at) + interval '7 days' from public.subscriptions s
                           where s.user_id = uid and s.status in ('active', 'canceled') and s.paid_at > now() - interval '7 days'),
      -- Same rule as begin_cancel(false).
      'renews', exists (select 1 from public.subscriptions s
                        where s.user_id = uid and s.kind = 'recurring' and not s.cancel_at_period_end
                          and s.status in ('trialing', 'active', 'past_due')),
      'overdue', exists (select 1 from public.subscriptions s
                         where s.user_id = uid and s.kind = 'recurring' and not s.cancel_at_period_end and s.status = 'past_due'),
      -- An unpaid Pix or card page left behind stops counting after a day.
      'pending', exists (select 1 from public.subscriptions s
                         where s.user_id = uid and s.status = 'pending' and s.created_at > now() - interval '1 day')
    )
  );
end;
$$;

revoke all on function public.my_entitlement() from public, anon;
grant execute on function public.my_entitlement() to authenticated;
