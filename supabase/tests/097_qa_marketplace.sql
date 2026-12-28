-- QA wave 1 marketplace: V02 (seller payout account owner in seller_instructions) and
-- V09 (buyer reads order ref/asset of own offers after the order is closed to buyers).
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2', 'email', (select email from auth.users where id = p_id))::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('c3000000-0000-0000-0000-00000000000c', 'qa-seller@example.test'),
  ('c4000000-0000-0000-0000-00000000000d', 'qa-buyer@example.test'),
  ('c5000000-0000-0000-0000-00000000000e', 'qa-outsider@example.test')
) u(id, email);
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('5e110000-0000-0000-0000-0000000000c1', 'QA Seller GmbH', 'c3000000-0000-0000-0000-00000000000c', 'qa-seller@example.test', 'approved'),
  ('b0700000-0000-0000-0000-0000000000c2', 'QA Buyer BV', 'c4000000-0000-0000-0000-00000000000d', 'qa-buyer@example.test', 'approved'),
  ('00700000-0000-0000-0000-0000000000c3', 'QA Outsider SA', 'c5000000-0000-0000-0000-00000000000e', 'qa-outsider@example.test', 'approved');
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, is_own, network, address, iban, status) values
  ('5e11b000-0000-0000-0000-0000000000c1', '5e110000-0000-0000-0000-0000000000c1', 'c3000000-0000-0000-0000-00000000000c', 'iban', 'Supplier EUR', 'Demo Parts Ltd', false, '', '', 'DE89370400440532013000', 'approved'),
  ('5e11b000-0000-0000-0000-0000000000c4', '5e110000-0000-0000-0000-0000000000c1', 'c3000000-0000-0000-0000-00000000000c', 'iban', 'Treasury EUR', 'QA Seller GmbH', true, '', '', 'GB82WEST12345698765432', 'approved'),
  ('b07b0000-0000-0000-0000-0000000000c2', 'b0700000-0000-0000-0000-0000000000c2', 'c4000000-0000-0000-0000-00000000000d', 'wallet', 'Buyer BTC', 'QA Buyer BV', true, 'Bitcoin', 'bc1qqabuyertestwallet00000000000000000', '', 'approved');
insert into public.c2b_settlement_wallets (asset, network, address, label) values ('BTC', 'Bitcoin', 'bc1qoperatorsettlementwallet0000000000', 'Operator BTC')
on conflict do nothing;
update public.c2b_feature_flags set enabled = true where key = 'marketplace_enabled';

-- ---------- seller publishes two orders: third-party account and own account ----------
select pg_temp.as_user('c3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$
declare v uuid;
begin
  v := public.mp_create_order('BTC', 'Bitcoin', 0.5, 'EUR', 82000, '5e11b000-0000-0000-0000-0000000000c1', null, 24, 72, 'third party');
  perform set_config('t.order_tp', v::text, true);
  v := public.mp_create_order('BTC', 'Bitcoin', 0.4, 'EUR', 82000, '5e11b000-0000-0000-0000-0000000000c4', null, 24, 72, 'own');
  perform set_config('t.order_own', v::text, true);
  v := public.mp_create_order('BTC', 'Bitcoin', 0.3, 'EUR', 82000, '5e11b000-0000-0000-0000-0000000000c4', null, 24, 72, 'to cancel');
  perform set_config('t.order_cancel', v::text, true);
end $$;
reset role;

-- ---------- buyer offers on all three ----------
select pg_temp.as_user('c4000000-0000-0000-0000-00000000000d');
set local role authenticated;
do $$
begin
  perform set_config('t.offer_tp', public.mp_place_offer(current_setting('t.order_tp')::uuid, 'b07b0000-0000-0000-0000-0000000000c2', 24, '')::text, true);
  perform set_config('t.offer_own', public.mp_place_offer(current_setting('t.order_own')::uuid, 'b07b0000-0000-0000-0000-0000000000c2', 24, '')::text, true);
  perform set_config('t.offer_cancel', public.mp_place_offer(current_setting('t.order_cancel')::uuid, 'b07b0000-0000-0000-0000-0000000000c2', 24, '')::text, true);
end $$;
reset role;

-- ---------- seller accepts two offers and cancels the third order ----------
select pg_temp.as_user('c3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$
begin
  perform set_config('t.trade_tp', public.mp_activate_trade(current_setting('t.offer_tp')::uuid)::text, true);
  perform set_config('t.trade_own', public.mp_activate_trade(current_setting('t.offer_own')::uuid)::text, true);
  perform public.mp_cancel_order(current_setting('t.order_cancel')::uuid);
end $$;
reset role;

-- ---------- V02 ----------
do $$
declare si jsonb;
begin
  select seller_instructions into si from public.mp_trades where id = current_setting('t.trade_tp')::uuid;
  if si->>'holder_name' is distinct from 'Demo Parts Ltd' or (si->>'is_own')::boolean is distinct from false then
    raise exception 'FAIL V02: third-party account not recorded: %', si;
  end if;
  if si->>'receive_account' is distinct from 'Supplier EUR' then raise exception 'FAIL V02: label lost: %', si; end if;
  select seller_instructions into si from public.mp_trades where id = current_setting('t.trade_own')::uuid;
  if si->>'holder_name' is distinct from 'QA Seller GmbH' or (si->>'is_own')::boolean is distinct from true then
    raise exception 'FAIL V02: own account not recorded: %', si;
  end if;
  raise notice 'ok: V02 holder_name / is_own stored';
end $$;

select set_config('t.ref_cancel', (select ref from public.mp_orders where id = current_setting('t.order_cancel')::uuid), true);
-- ---------- V09 ----------
select pg_temp.as_user('c4000000-0000-0000-0000-00000000000d');
set local role authenticated;
do $$
declare n int; r record;
begin
  -- the cancelled order is hidden from the buyer by RLS, which is what produced "undefined"
  if exists (select 1 from public.mp_orders where id = current_setting('t.order_cancel')::uuid) then
    raise exception 'FAIL V09 setup: buyer should not read the cancelled order';
  end if;
  select count(*) into n from public.mp_offers f left join public.mp_orders o on o.id = f.order_id
   where f.id = current_setting('t.offer_cancel')::uuid and o.id is null;
  if n <> 1 then raise exception 'FAIL V09 setup: embedded order should be null'; end if;

  select count(*) into n from public.mp_my_offers();
  if n <> 3 then raise exception 'FAIL V09: buyer should see 3 own offers, got %', n; end if;
  select * into r from public.mp_my_offers() where id = current_setting('t.offer_cancel')::uuid;
  if r.order_ref is null or r.order_asset is distinct from 'BTC' then
    raise exception 'FAIL V09: ref/asset missing for offer on cancelled order: % %', r.order_ref, r.order_asset;
  end if;
  if r.order_ref is distinct from current_setting('t.ref_cancel') then
    raise exception 'FAIL V09: wrong ref';
  end if;
  if exists (select 1 from public.mp_my_offers() where order_ref is null or order_asset is null) then
    raise exception 'FAIL V09: some offer lacks ref/asset';
  end if;
  raise notice 'ok: V09 buyer sees ref and asset of offers on closed orders';
end $$;
reset role;

-- outsider and seller see none of the buyer's offers
select pg_temp.as_user('c5000000-0000-0000-0000-00000000000e');
set local role authenticated;
do $$
begin
  if exists (select 1 from public.mp_my_offers()) then raise exception 'FAIL V09: outsider sees offers'; end if;
end $$;
reset role;
select pg_temp.as_user('c3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$
begin
  if exists (select 1 from public.mp_my_offers()) then raise exception 'FAIL V09: seller sees offers made by others'; end if;
  raise notice 'ok: V09 isolation';
end $$;
reset role;
set local role anon;
do $$
begin
  begin
    perform * from public.mp_my_offers();
    raise exception 'FAIL V09: anon can execute mp_my_offers';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
