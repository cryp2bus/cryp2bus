-- Phase 4: marketplace disputes (two-person resolution), evidence, trade chat.
create function pg_temp.as_user(p_id uuid) returns void language sql security definer as $$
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
  ('c1000000-0000-0000-0000-00000000000a', 'p4-ops@example.test'),
  ('c2000000-0000-0000-0000-00000000000b', 'p4-comp1@example.test'),
  ('c3000000-0000-0000-0000-00000000000c', 'p4-comp2@example.test'),
  ('c4000000-0000-0000-0000-00000000000d', 'p4-seller@example.test'),
  ('c5000000-0000-0000-0000-00000000000e', 'p4-buyer@example.test'),
  ('c6000000-0000-0000-0000-00000000000f', 'p4-outsider@example.test')
) u(id, email);
insert into public.c2b_admins (user_id, email) values ('c1000000-0000-0000-0000-00000000000a', 'p4-ops@example.test'),
  ('c2000000-0000-0000-0000-00000000000b', 'p4-comp1@example.test'), ('c3000000-0000-0000-0000-00000000000c', 'p4-comp2@example.test');
delete from public.c2b_staff_roles where user_id = 'c1000000-0000-0000-0000-00000000000a' and role <> 'ops';
delete from public.c2b_staff_roles where user_id in ('c2000000-0000-0000-0000-00000000000b', 'c3000000-0000-0000-0000-00000000000c') and role <> 'compliance';
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('5e120000-0000-0000-0000-000000000001', 'P4 Seller GmbH', 'c4000000-0000-0000-0000-00000000000d', 'p4-seller@example.test', 'approved'),
  ('b0720000-0000-0000-0000-000000000002', 'P4 Buyer BV', 'c5000000-0000-0000-0000-00000000000e', 'p4-buyer@example.test', 'approved'),
  ('00720000-0000-0000-0000-000000000003', 'P4 Outsider SA', 'c6000000-0000-0000-0000-00000000000f', 'p4-outsider@example.test', 'approved');
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, is_own, network, address, iban, status) values
  ('5e12b000-0000-0000-0000-000000000001', '5e120000-0000-0000-0000-000000000001', 'c4000000-0000-0000-0000-00000000000d', 'iban', 'Seller EUR', 'P4 Seller GmbH', true, '', '', 'DE89370400440532013000', 'approved'),
  ('b072b000-0000-0000-0000-000000000002', 'b0720000-0000-0000-0000-000000000002', 'c5000000-0000-0000-0000-00000000000e', 'wallet', 'Buyer BTC', 'P4 Buyer BV', true, 'Bitcoin', 'bc1qp4buyertestwallet00000000000000000', '', 'approved');
insert into public.c2b_settlement_wallets (asset, network, address, label) values ('BTC', 'Bitcoin', 'bc1qoperatorsettlementwallet0000000000', 'Operator BTC')
on conflict do nothing;
update public.c2b_feature_flags set enabled = true where key = 'marketplace_enabled';
create function pg_temp.new_trade() returns uuid language plpgsql as $$
declare v_order uuid; v_offer uuid;
begin
  perform pg_temp.as_user('c4000000-0000-0000-0000-00000000000d');
  v_order := public.mp_create_order('BTC', 'Bitcoin', 0.2, 'EUR', 80000, '5e12b000-0000-0000-0000-000000000001', null, 24, 72, '');
  perform pg_temp.as_user('c5000000-0000-0000-0000-00000000000e');
  v_offer := public.mp_place_offer(v_order, 'b072b000-0000-0000-0000-000000000002', 24, '');
  perform pg_temp.as_user('c4000000-0000-0000-0000-00000000000d');
  return public.mp_activate_trade(v_offer);
end $$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
-- ---------- 2. dispute before funding -> cancel_unfunded (two people) ----------
do $$
declare v_trade uuid; v_case uuid;
begin
  v_trade := pg_temp.new_trade();
  perform pg_temp.as_user('c5000000-0000-0000-0000-00000000000e');
  perform public.mp_open_trade_dispute(v_trade, 'Seller never deposited the crypto');
  select id into v_case from public.mp_cases where trade_id = v_trade;
  if v_case is null then raise exception 'FAIL: case created'; end if;
  perform public.mp_post_trade_message(v_trade, 'Hello, any news?');
  perform public.mp_add_evidence(v_case, 'Screenshot of the agreement', null);
  perform pg_temp.as_user('c6000000-0000-0000-0000-00000000000f');
  if (select count(*) from public.mp_cases where id = v_case) <> 0 then raise exception 'FAIL: outsider sees case'; end if;
  if (select count(*) from public.mp_messages where trade_id = v_trade) <> 0 then raise exception 'FAIL: outsider sees chat'; end if;
  perform pg_temp.expect_error(format('select public.mp_post_trade_message(%L, %L)', v_trade, 'spam'), '42501');
  perform pg_temp.expect_error(format('select public.mp_add_evidence(%L, %L)', v_case, 'fake evidence'), '42501');
  perform pg_temp.as_user('c1000000-0000-0000-0000-00000000000a'); -- ops cannot decide disputes
  perform pg_temp.expect_error(format('select public.mp_admin_propose_case_resolution(%L, %L, %L)', v_case, 'cancel_unfunded', 'No deposit, cancel'), '42501');
  perform public.mp_post_trade_message(v_trade, 'We are looking into it');
  perform pg_temp.as_user('c2000000-0000-0000-0000-00000000000b');
  perform pg_temp.expect_error(format('select public.mp_admin_propose_case_resolution(%L, %L, %L)', v_case, 'refund_to_seller', 'Refund the seller now'), 'P0001');
  perform public.mp_admin_propose_case_resolution(v_case, 'cancel_unfunded', 'No deposit arrived, cancel');
  perform pg_temp.expect_error(format('select public.mp_admin_decide_case_resolution(%L, true)', v_case), '42501'); -- same person
  perform pg_temp.as_user('c3000000-0000-0000-0000-00000000000c');
  perform public.mp_admin_decide_case_resolution(v_case, true);
  if pg_temp.status(v_trade) <> 'cancelled' then raise exception 'FAIL: unfunded trade cancelled, got %', pg_temp.status(v_trade); end if;
  perform pg_temp.as_user('c5000000-0000-0000-0000-00000000000e');
  if (select count(*) from public.mp_messages where trade_id = v_trade and author_side = 'operator') <> 1 then raise exception 'FAIL: party sees operator message'; end if;
  if (select status from public.mp_cases where id = v_case) <> 'resolved' then raise exception 'FAIL: case resolved'; end if;
  perform pg_temp.expect_error(format('select public.mp_add_evidence(%L, %L)', v_case, 'too late now'), 'P0001');
  raise notice 'ok: unfunded dispute';
end $$;

-- ---------- 3. dispute after funding -> release_to_buyer, then movement maker-checker -> completed ----------
do $$
declare v_trade uuid; v_case uuid; v_mv uuid;
begin
  v_trade := pg_temp.new_trade();
  perform pg_temp.as_user('c1000000-0000-0000-0000-00000000000a');
  v_mv := public.mp_admin_prepare_movement(v_trade, 'escrow_in', 'btc-tx-dep-p4-01', '');
  perform pg_temp.as_user('c2000000-0000-0000-0000-00000000000b');
  perform public.mp_admin_confirm_movement(v_mv, true);
  perform pg_temp.as_user('c5000000-0000-0000-0000-00000000000e');
  perform public.mp_report_payment(v_trade, 'SEPA-P4-0001');
  perform pg_temp.as_user('c4000000-0000-0000-0000-00000000000d');
  perform public.mp_open_trade_dispute(v_trade, 'Payment has not arrived on our account');
  select id into v_case from public.mp_cases where trade_id = v_trade;
  perform pg_temp.as_user('c1000000-0000-0000-0000-00000000000a');
  perform pg_temp.expect_error(format('select public.mp_admin_prepare_movement(%L, %L, %L)', v_trade, 'release', 'btc-tx-rel-early'), 'P0001'); -- not resolved
  perform pg_temp.as_user('c2000000-0000-0000-0000-00000000000b');
  perform pg_temp.expect_error(format('select public.mp_admin_propose_case_resolution(%L, %L, %L)', v_case, 'cancel_unfunded', 'Cancel it please'), 'P0001');
  perform public.mp_admin_propose_case_resolution(v_case, 'release_to_buyer', 'Bank statement shows the payment');
  perform pg_temp.as_user('c3000000-0000-0000-0000-00000000000c');
  perform public.mp_admin_decide_case_resolution(v_case, false, 'Need the statement');
  if (select status from public.mp_cases where id = v_case) <> 'open' then raise exception 'FAIL: sent back'; end if;
  perform public.mp_admin_propose_case_resolution(v_case, 'release_to_buyer', 'Bank statement confirms the payment');
  perform pg_temp.as_user('c2000000-0000-0000-0000-00000000000b');
  perform public.mp_admin_decide_case_resolution(v_case, true);
  if pg_temp.status(v_trade) <> 'disputed' then raise exception 'FAIL: still disputed until the release'; end if;
  perform pg_temp.as_user('c1000000-0000-0000-0000-00000000000a');
  perform pg_temp.expect_error(format('select public.mp_admin_prepare_movement(%L, %L, %L)', v_trade, 'refund', 'btc-tx-ref-wrong'), 'P0001');
  v_mv := public.mp_admin_prepare_movement(v_trade, 'release', 'btc-tx-rel-p4-01', '');
  perform pg_temp.expect_error(format('select public.mp_admin_confirm_movement(%L, true)', v_mv), '42501');
  perform pg_temp.as_user('c3000000-0000-0000-0000-00000000000c');
  perform public.mp_admin_confirm_movement(v_mv, true);
  if pg_temp.status(v_trade) <> 'completed' then raise exception 'FAIL: completed after release, got %', pg_temp.status(v_trade); end if;
  raise notice 'ok: funded dispute released';
end $$;
reset role;
