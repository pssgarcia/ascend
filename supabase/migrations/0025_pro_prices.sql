-- Ascend Pro prices (D138): R$ 19,90 a month and R$ 139,90 a year. Subscriptions already bought keep their own
-- price_cents; begin_checkout and my_entitlement read the new prices from here.
update public.plans set prices = prices || '{"month": 1990, "year": 13990}' where code = 'pro';
