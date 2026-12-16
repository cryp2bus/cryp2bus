-- QA 15 Dec 2026: server guards (migration 20261217100000).
create function pg_temp.as_user(p_id uuid) returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2',
                      'email', (select email from auth.users where id = p_id))::text, true);
$$;
create function pg_temp.expect_error(p_sql text, p_state text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'FAIL: % raised % (%), expected %', p_sql, sqlstate, sqlerrm, p_state;
  end;
  raise exception 'FAIL: % did not raise (expected %)', p_sql, p_state;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('a0000000-0000-0000-0000-0000000000a1', 'qa-staff-a@example.test'),
  ('b0000000-0000-0000-0000-0000000000b1', 'qa-staff-b@example.test'),
  ('e0000000-0000-0000-0000-0000000000e1', 'qa-client@example.test')
) u(id, email);
insert into public.c2b_admins (user_id, email) values
  ('a0000000-0000-0000-0000-0000000000a1', 'qa-staff-a@example.test'),
  ('b0000000-0000-0000-0000-0000000000b1', 'qa-staff-b@example.test');
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status, country)
values ('33333333-3333-3333-3333-333333333333', 'QA Guard GmbH', 'e0000000-0000-0000-0000-0000000000e1', 'qa-client@example.test', 'approved', 'DE');

insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, is_own, network, address, status) values
  ('33333333-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'e0000000-0000-0000-0000-0000000000e1', 'wallet', 'ETH wallet', 'QA Guard GmbH', true, 'Ethereum (ERC-20)', '0xQA00000000000000000000000000000000000001', 'approved'),
  ('33333333-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333', 'e0000000-0000-0000-0000-0000000000e1', 'wallet', 'BTC wallet', 'QA Guard GmbH', true, 'Bitcoin', 'bc1qqa000000000000000000000000000000000001', 'approved');

set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-0000000000e1');

-- wallet on Ethereum cannot receive BTC
select pg_temp.expect_error($$select public.c2b_create_request('buy', 'BTC', 'EUR', 100, 'fiat', '33333333-0000-0000-0000-000000000001')$$, '22023');
-- wallet on Bitcoin cannot receive USDT / ETH
select pg_temp.expect_error($$select public.c2b_create_request('buy', 'USDT', 'EUR', 100, 'fiat', '33333333-0000-0000-0000-000000000002')$$, '22023');
select pg_temp.expect_error($$select public.c2b_create_request('buy', 'ETH', 'EUR', 100, 'fiat', '33333333-0000-0000-0000-000000000002')$$, '22023');
-- matching wallets are accepted
do $$ declare r public.c2b_requests; begin
  r := public.c2b_create_request('buy', 'USDT', 'EUR', 100, 'fiat', '33333333-0000-0000-0000-000000000001');
  if r.status <> 'pending' then raise exception 'FAIL: matching wallet request'; end if;
  r := public.c2b_create_request('buy', 'BTC', 'EUR', 0.01, 'asset', '33333333-0000-0000-0000-000000000002');
  if r.status <> 'pending' then raise exception 'FAIL: matching BTC wallet request'; end if;
end $$;
-- amounts: zero, negative, too many decimals
select pg_temp.expect_error($$select public.c2b_create_request('buy', 'USDT', 'EUR', 0, 'fiat', '33333333-0000-0000-0000-000000000001')$$, '22023');
select pg_temp.expect_error($$select public.c2b_create_request('buy', 'USDT', 'EUR', -5, 'fiat', '33333333-0000-0000-0000-000000000001')$$, '22023');
select pg_temp.expect_error($$select public.c2b_create_request('buy', 'USDT', 'EUR', 0.0000001, 'asset', '33333333-0000-0000-0000-000000000001')$$, '22023');
select pg_temp.expect_error($$select public.c2b_create_request('buy', 'USDT', 'EUR', 0.000000001, 'asset', '33333333-0000-0000-0000-000000000001')$$, '22023');
do $$ declare r public.c2b_requests; begin
  r := public.c2b_create_request('buy', 'USDT', 'EUR', 0.001, 'fiat', '33333333-0000-0000-0000-000000000001');
  if r.amount <> 0.001 then raise exception 'FAIL: small fiat amount must be kept'; end if;
end $$;
reset role;

-- quotes: validity range and zero totals
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-0000000000a1');
do $$ declare v_id uuid; v_small uuid; begin
  select id into v_id from public.c2b_requests where company_id = '33333333-3333-3333-3333-333333333333' and asset = 'USDT' and amount = 100;
  perform pg_temp.expect_error(format($qa$select public.c2b_admin_quote_request(%L, 1.0, 0.5, 0, -1)$qa$, v_id), '22023');
  perform pg_temp.expect_error(format($qa$select public.c2b_admin_quote_request(%L, 1.0, 0.5, 0, 0)$qa$, v_id), '22023');
  perform pg_temp.expect_error(format($qa$select public.c2b_admin_quote_request(%L, 1.0, 0.5, 0, 1441)$qa$, v_id), '22023');
  perform pg_temp.expect_error(format($qa$select public.c2b_admin_quote_request(%L, 1.0, 0.2, 0, 30)$qa$, v_id), 'P0001');
  select id into v_small from public.c2b_requests where company_id = '33333333-3333-3333-3333-333333333333' and amount = 0.001;
  perform pg_temp.expect_error(format($qa$select public.c2b_admin_quote_request(%L, 1.0, 0.5, 0, 30)$qa$, v_small), '22023');
  perform public.c2b_admin_quote_request(v_id, 1.0, 0.5, 0, 30);
  if (select status from public.c2b_requests where id = v_id) <> 'quoted' then raise exception 'FAIL: valid quote'; end if;
end $$;
reset role;

-- cancelled quote cannot be accepted; expired quote cannot be accepted
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-0000000000e1');
do $$ declare v_id uuid; begin
  select id into v_id from public.c2b_requests where company_id = '33333333-3333-3333-3333-333333333333' and asset = 'USDT' and amount = 100;
  perform public.c2b_cancel_request(v_id);
  perform pg_temp.expect_error(format($qa$select public.c2b_accept_quote(%L)$qa$, v_id), 'P0001');
end $$;
do $$ declare v_id uuid; begin
  v_id := (public.c2b_create_request('buy', 'USDT', 'EUR', 200, 'fiat', '33333333-0000-0000-0000-000000000001')).id;
  perform set_config('qa.req', v_id::text, true);
end $$;
reset role;
update public.c2b_requests set status = 'quoted', quote_valid_until = now() - interval '1 minute', quote_price = 1, quote_total_fiat = 200 where id = current_setting('qa.req')::uuid;
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_error(format($qa$select public.c2b_accept_quote(%L)$qa$, current_setting('qa.req')), 'P0001');
reset role;

-- dispute holds execution
do $$ declare v_id uuid; begin
  v_id := current_setting('qa.req')::uuid;
  update public.c2b_requests set status = 'accepted', accepted_at = now(), quote_valid_until = now() + interval '1 hour' where id = v_id;
  insert into public.c2b_disputes (request_id, company_id, opened_by, opened_by_email, reason)
  values (v_id, '33333333-3333-3333-3333-333333333333', 'e0000000-0000-0000-0000-0000000000e1', 'qa-client@example.test', 'QA dispute for the hold test');
end $$;
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_error(format($qa$select public.c2b_admin_prepare_execution(%L, 'tx-qa-1234')$qa$, current_setting('qa.req')), '55000');
reset role;
update public.c2b_disputes set status = 'withdrawn' where request_id = current_setting('qa.req')::uuid;
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-0000000000a1');
select public.c2b_admin_prepare_execution(current_setting('qa.req')::uuid, 'tx-qa-1234');
reset role;
insert into public.c2b_disputes (request_id, company_id, opened_by, opened_by_email, reason)
select current_setting('qa.req')::uuid, '33333333-3333-3333-3333-333333333333', 'e0000000-0000-0000-0000-0000000000e1', 'qa-client@example.test', 'QA dispute after execution recorded';
set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_error(format($qa$select public.c2b_admin_confirm_execution(%L, true)$qa$, current_setting('qa.req')), '55000');
reset role;

-- invitation link follows the environment
do $$ begin
  if position('https://cryp2bus.com/app/signup' in pg_get_functiondef('public.c2b_invite_member(text,text)'::regprocedure)) > 0 then
    raise exception 'FAIL: invitation still hard-codes the PROD sign-up link';
  end if;
  if position('c2b_signup_url' in pg_get_functiondef('public.c2b_invite_member(text,text)'::regprocedure)) = 0 then
    raise exception 'FAIL: invitation does not use the environment sign-up link';
  end if;
end $$;

-- network helper
do $$ begin
  if c2b_private.c2b_network_ok('BTC', 'Ethereum (ERC-20)') or not c2b_private.c2b_network_ok('BTC', 'Bitcoin')
     or c2b_private.c2b_network_ok('USDT', 'Bitcoin') or not c2b_private.c2b_network_ok('USDC', 'Tron (TRC-20)') then
    raise exception 'FAIL: network compatibility';
  end if;
end $$;
