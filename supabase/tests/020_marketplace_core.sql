-- Phase 3: marketplace core. Happy path, guards, parallel accept, flag off, RLS isolation.
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2', 'email', (select email from auth.users where id = p_id))::text, true);
$$;
create function pg_temp.expect_error(p_sql text, p_state text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'FAIL: % raised % (%), expected %', p_sql, sqlstate, sqlerrm, p_state;
  end;
  raise exception 'FAIL: % did not raise (expected %)', p_sql, p_state;
end $$;
create function pg_temp.eq(p_got numeric, p_want numeric, p_label text) returns void language plpgsql as $$
begin if p_got is distinct from p_want then raise exception 'FAIL %: got %, want %', p_label, p_got, p_want; end if; end $$;
create function pg_temp.status(p_trade uuid) returns text language sql security definer as $$ select status from public.mp_trades where id = p_trade $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('a1000000-0000-0000-0000-00000000000a', 'mp-maker@example.test'),
  ('a2000000-0000-0000-0000-00000000000b', 'mp-checker@example.test'),
  ('a3000000-0000-0000-0000-00000000000c', 'mp-seller@example.test'),
  ('a4000000-0000-0000-0000-00000000000d', 'mp-buyer@example.test'),
  ('a5000000-0000-0000-0000-00000000000e', 'mp-outsider@example.test')
) u(id, email);
insert into public.c2b_admins (user_id, email) values ('a1000000-0000-0000-0000-00000000000a', 'mp-maker@example.test'),
  ('a2000000-0000-0000-0000-00000000000b', 'mp-checker@example.test');
delete from public.c2b_staff_roles where user_id = 'a1000000-0000-0000-0000-00000000000a' and role <> 'ops';
delete from public.c2b_staff_roles where user_id = 'a2000000-0000-0000-0000-00000000000b' and role <> 'compliance';
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('5e110000-0000-0000-0000-000000000001', 'Seller Test GmbH', 'a3000000-0000-0000-0000-00000000000c', 'mp-seller@example.test', 'approved'),
  ('b0700000-0000-0000-0000-000000000002', 'Buyer Test BV', 'a4000000-0000-0000-0000-00000000000d', 'mp-buyer@example.test', 'approved'),
  ('00700000-0000-0000-0000-000000000003', 'Outsider Test SA', 'a5000000-0000-0000-0000-00000000000e', 'mp-outsider@example.test', 'approved');
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, is_own, network, address, iban, status) values
  ('5e11b000-0000-0000-0000-000000000001', '5e110000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-00000000000c', 'iban', 'Seller EUR', 'Seller Test GmbH', true, '', '', 'DE89370400440532013000', 'approved'),
  ('b07b0000-0000-0000-0000-000000000002', 'b0700000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-00000000000d', 'wallet', 'Buyer BTC', 'Buyer Test BV', true, 'Bitcoin', 'bc1qbuyertestwallet000000000000000000', '', 'approved'),
  ('007b0000-0000-0000-0000-000000000003', '00700000-0000-0000-0000-000000000003', 'a5000000-0000-0000-0000-00000000000e', 'wallet', 'Outsider BTC', 'Outsider Test SA', true, 'Bitcoin', 'bc1qoutsidertestwallet0000000000000000', '', 'approved');
insert into public.c2b_settlement_wallets (asset, network, address, label) values ('BTC', 'Bitcoin', 'bc1qoperatorsettlementwallet0000000000', 'Operator BTC')
on conflict do nothing;
update public.c2b_feature_flags set enabled = false where key = 'marketplace_enabled';
select set_config('t.wallet', (select address from public.c2b_settlement_wallets where asset = 'BTC' and network = 'Bitcoin' and active), true);

-- ---------- flag off: everything is closed ----------
select pg_temp.as_user('a3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$ begin
  perform pg_temp.expect_error($q$select public.mp_create_order('BTC', 'Bitcoin', 0.5, 'EUR', 82000, '5e11b000-0000-0000-0000-000000000001')$q$, '42501');
  raise notice 'ok: flag off blocks';
end $$;
reset role;
update public.c2b_feature_flags set enabled = true where key = 'marketplace_enabled';

-- ---------- seller publishes ----------
select pg_temp.as_user('a3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$
declare v uuid;
begin
  perform pg_temp.expect_error($q$select public.mp_create_order('BTC', 'Bitcoin', 0.123456789, 'EUR', 82000, '5e11b000-0000-0000-0000-000000000001')$q$, 'P0001');
  perform pg_temp.expect_error($q$select public.mp_create_order('EUR', 'Bitcoin', 1, 'EUR', 1, '5e11b000-0000-0000-0000-000000000001')$q$, 'P0001');
  perform pg_temp.expect_error($q$select public.mp_create_order('BTC', 'Bitcoin', 0.5, 'EUR', 82000, 'b07b0000-0000-0000-0000-000000000002')$q$, '42501');
  v := public.mp_create_order('BTC', 'Bitcoin', 0.5, 'EUR', 82000, '5e11b000-0000-0000-0000-000000000001', null, 24, 72, 'test order');
  perform set_config('t.order', v::text, true);
  perform pg_temp.expect_error(format('select public.mp_place_offer(%L, %L)', v, 'b07b0000-0000-0000-0000-000000000002'), '42501'); -- own order
  perform pg_temp.expect_error($q$insert into public.mp_orders (seller_company_id, created_by, asset, network, amount, amount_remaining, fiat, rate, payout_account_id, expires_at) values ('5e110000-0000-0000-0000-000000000001', auth.uid(), 'BTC', 'Bitcoin', 1, 1, 'EUR', 1, '5e11b000-0000-0000-0000-000000000001', now())$q$, '42501');
  raise notice 'ok: order published';
end $$;
reset role;

-- ---------- buyer and outsider offer ----------
select pg_temp.as_user('a4000000-0000-0000-0000-00000000000d');
set local role authenticated;
do $$
declare v uuid;
begin
  if (select count(*) from public.mp_orders where id = current_setting('t.order')::uuid) <> 1 then raise exception 'FAIL: buyer should see published order'; end if;
  v := public.mp_place_offer(current_setting('t.order')::uuid, 'b07b0000-0000-0000-0000-000000000002', 24, '');
  perform set_config('t.offer', v::text, true);
  perform pg_temp.expect_error(format('select public.mp_place_offer(%L, %L)', current_setting('t.order'), 'b07b0000-0000-0000-0000-000000000002'), 'P0001'); -- one pending
  perform pg_temp.expect_error(format('select public.mp_activate_trade(%L)', v), '42501'); -- buyer cannot accept
  raise notice 'ok: buyer offer';
end $$;
reset role;
select pg_temp.as_user('a5000000-0000-0000-0000-00000000000e');
set local role authenticated;
do $$ begin
  perform set_config('t.offer2', public.mp_place_offer(current_setting('t.order')::uuid, '007b0000-0000-0000-0000-000000000003', 24, '')::text, true);
  if (select count(*) from public.mp_offers where id = current_setting('t.offer')::uuid) <> 0 then raise exception 'FAIL: outsider sees buyer offer'; end if;
end $$;
reset role;

-- ---------- seller activates: atomic, fees snapshotted ----------
select pg_temp.as_user('a3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$
declare v uuid; t record;
begin
  v := public.mp_activate_trade(current_setting('t.offer')::uuid);
  perform set_config('t.trade', v::text, true);
  select * into t from public.mp_trades where id = v;
  perform pg_temp.eq(t.seller_fee, 0.0025, 'seller fee 0.5 BTC at 0.5%');
  perform pg_temp.eq(t.buyer_fee, 0.0025, 'buyer fee');
  perform pg_temp.eq(t.escrow_reserve, 0.5025, 'escrow reserve');
  perform pg_temp.eq(t.buyer_net_settlement, 0.4975, 'buyer net');
  perform pg_temp.eq(t.fiat_total, 41000.00, 'fiat total');
  if t.seller_instructions->>'deposit_address' is distinct from current_setting('t.wallet') then raise exception 'FAIL: deposit address'; end if;
  if t.buyer_instructions->>'pay_to_iban' <> 'DE89370400440532013000' then raise exception 'FAIL: pay to iban'; end if;
  -- second accept of the same order is impossible (other offer was closed, order matched)
  perform pg_temp.expect_error(format('select public.mp_activate_trade(%L)', current_setting('t.offer2')), 'P0001');
  perform pg_temp.expect_error(format('select public.mp_activate_trade(%L)', current_setting('t.offer')), 'P0001');
  -- seller cannot report the buyer's payment, and nothing can be reported before funding
  perform pg_temp.expect_error(format('select public.mp_report_payment(%L, %L)', v, 'REF-1234'), '42501');
  raise notice 'ok: activation';
end $$;
reset role;
do $$ begin
  if (select status from public.mp_orders where id = current_setting('t.order')::uuid) <> 'matched' then raise exception 'FAIL: order matched'; end if;
  if (select status from public.mp_offers where id = current_setting('t.offer2')::uuid) <> 'rejected' then raise exception 'FAIL: other offer rejected'; end if;
end $$;

select pg_temp.as_user('a4000000-0000-0000-0000-00000000000d');
set local role authenticated;
do $$ begin
  perform pg_temp.expect_error(format('select public.mp_report_payment(%L, %L)', current_setting('t.trade'), 'REF-1234'), '23514'); -- not funded yet
end $$;
reset role;

-- outsider sees nothing of the trade
select pg_temp.as_user('a5000000-0000-0000-0000-00000000000e');
set local role authenticated;
do $$ begin
  if (select count(*) from public.mp_trades) <> 0 then raise exception 'FAIL: outsider sees trades'; end if;
  if (select count(*) from public.mp_trade_events) <> 0 then raise exception 'FAIL: outsider sees trade events'; end if;
  perform pg_temp.expect_error(format('select public.mp_confirm_payment(%L)', current_setting('t.trade')), '42501');
  raise notice 'ok: isolation';
end $$;
reset role;

-- ---------- deposit: maker (ops) prepares, the maker cannot confirm, the checker (compliance) confirms ----------
select pg_temp.as_user('a1000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$ begin
  perform set_config('t.mv1', public.mp_admin_prepare_movement(current_setting('t.trade')::uuid, 'escrow_in', 'btc-tx-deposit-0001', '')::text, true);
  perform pg_temp.expect_error(format('select public.mp_admin_confirm_movement(%L, true)', current_setting('t.mv1')), '42501');
end $$;
reset role;
select pg_temp.as_user('a2000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$ begin
  perform pg_temp.expect_error(format('select public.mp_admin_prepare_movement(%L, %L, %L)', current_setting('t.trade'), 'escrow_in', 'x-0002'), '42501'); -- compliance is not a maker
  perform public.mp_admin_confirm_movement(current_setting('t.mv1')::uuid, true);
  if pg_temp.status(current_setting('t.trade')::uuid) <> 'escrow_funded' then raise exception 'FAIL: escrow_funded'; end if;
  raise notice 'ok: deposit maker-checker';
end $$;
reset role;

-- ---------- fiat leg: buyer reports, seller confirms ----------
select pg_temp.as_user('a4000000-0000-0000-0000-00000000000d');
set local role authenticated;
do $$ begin
  perform public.mp_report_payment(current_setting('t.trade')::uuid, 'SEPA-REF-778899');
  perform pg_temp.expect_error(format('select public.mp_confirm_payment(%L)', current_setting('t.trade')), '42501'); -- payer cannot confirm
end $$;
reset role;
select pg_temp.as_user('a3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$ begin
  perform public.mp_confirm_payment(current_setting('t.trade')::uuid);
end $$;
reset role;

-- ---------- release: maker prepares, checker confirms -> completed ----------
select pg_temp.as_user('a1000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$ begin
  perform set_config('t.mv2', public.mp_admin_prepare_movement(current_setting('t.trade')::uuid, 'release', 'btc-tx-release-0001', '')::text, true);
  if pg_temp.status(current_setting('t.trade')::uuid) <> 'release_prepared' then raise exception 'FAIL: release_prepared'; end if;
end $$;
reset role;
select pg_temp.as_user('a2000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$ begin
  perform public.mp_admin_confirm_movement(current_setting('t.mv2')::uuid, true);
  if pg_temp.status(current_setting('t.trade')::uuid) <> 'completed' then raise exception 'FAIL: completed'; end if;
end $$;
reset role;

do $$
declare n int;
begin
  -- terminal state immutable
  perform pg_temp.expect_error(format($q$update public.mp_trades set status = 'cancelled' where id = %L$q$, current_setting('t.trade')), '23514');
  select count(*) into n from public.c2b_state_events where entity = 'mp_trade' and entity_id = current_setting('t.trade')::uuid;
  if n <> 5 then raise exception 'FAIL: expected 5 trade events, got %', n; end if;
  if (select amount from public.mp_movements where id = current_setting('t.mv2')::uuid) <> 0.4975 then raise exception 'FAIL: release amount'; end if;
  raise notice 'ok: happy path completed with % events', n;
end $$;

-- ---------- expiry ----------
select pg_temp.as_user('a3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$ begin
  perform set_config('t.order2', public.mp_create_order('BTC', 'Bitcoin', 1, 'EUR', 80000, '5e11b000-0000-0000-0000-000000000001')::text, true);
end $$;
reset role;
select pg_temp.as_user('a4000000-0000-0000-0000-00000000000d');
set local role authenticated;
do $$ begin
  perform set_config('t.offer3', public.mp_place_offer(current_setting('t.order2')::uuid, 'b07b0000-0000-0000-0000-000000000002')::text, true);
end $$;
reset role;
update public.mp_offers set expires_at = now() - interval '1 minute' where id = current_setting('t.offer3')::uuid;
select pg_temp.as_user('a3000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$ begin
  perform pg_temp.expect_error(format('select public.mp_activate_trade(%L)', current_setting('t.offer3')), 'P0001');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$
declare r jsonb;
begin
  r := c2b_private.mp_expire_due();
  if (select status from public.mp_offers where id = current_setting('t.offer3')::uuid) <> 'expired' then raise exception 'FAIL: offer expired'; end if;
  if (select actor_kind from public.c2b_state_events where entity = 'mp_offer' and entity_id = current_setting('t.offer3')::uuid and to_status = 'expired') <> 'system' then
    raise exception 'FAIL: expiry actor';
  end if;
  raise notice 'ok: marketplace core all tests passed';
end $$;
