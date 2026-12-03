-- Synthetic demo data for the TEST project only (never PROD). Fictional companies with "Demo" in the name,
-- reserved .test e-mail domains (c2b-notify never e-mails them). Users are created first through the
-- Auth admin API (see docs/architecture/TEST_ENVIRONMENT.md); this script looks them up by e-mail.
-- Safe to re-run: it removes previous demo rows first.
do $$
begin
  if current_setting('c2b.allow_demo_seed', true) is distinct from 'yes' then
    raise exception 'Refusing to seed: run with set c2b.allow_demo_seed = yes (TEST only)';
  end if;
end $$;

create temp table demo_u on commit drop as
select email, id from auth.users where email like '%@demo.cryp2bus.test' or email like '%-demo.test';

-- cleanup (cascade from companies)
delete from public.mp_messages where trade_id in (select id from public.mp_trades where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %'));
delete from public.mp_case_evidence where trade_id in (select id from public.mp_trades where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %'));
delete from public.mp_cases where trade_id in (select id from public.mp_trades where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %'));
delete from public.mp_movements where trade_id in (select id from public.mp_trades where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %'));
delete from public.c2b_state_events where entity like 'mp\_%' and entity_id in (
  select id from public.mp_trades where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %')
  union all select id from public.mp_orders where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %')
  union all select f.id from public.mp_offers f join public.mp_orders o on o.id = f.order_id where o.seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %'));
delete from public.mp_trades where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %');
delete from public.mp_offers where order_id in (select id from public.mp_orders where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %'));
delete from public.mp_orders where seller_company_id in (select id from public.c2b_companies where legal_name like '% Demo %');
delete from public.c2b_state_events where company_id in (select id from public.c2b_companies where legal_name like '% Demo %' or legal_name like 'Demo %');
delete from public.c2b_disputes where company_id in (select id from public.c2b_companies where legal_name like '% Demo %' or legal_name like 'Demo %');
delete from public.c2b_requests where company_id in (select id from public.c2b_companies where legal_name like '% Demo %' or legal_name like 'Demo %');
delete from public.c2b_companies where legal_name like '% Demo %' or legal_name like 'Demo %';
delete from public.c2b_staff_roles where user_id in (select id from demo_u where email like '%@demo.cryp2bus.test');
delete from public.c2b_admins where user_id in (select id from demo_u where email like '%@demo.cryp2bus.test');
delete from cryp2bus.leads where email like '%-demo.test' or email like '%@example.test';

-- staff: two full admins (four-eyes), one ops, one compliance
insert into public.c2b_admins (user_id, email) select id, email from demo_u where email like 'staff-%@demo.cryp2bus.test';
delete from public.c2b_staff_roles where user_id = (select id from demo_u where email = 'staff-ops@demo.cryp2bus.test') and role <> 'ops';
delete from public.c2b_staff_roles where user_id = (select id from demo_u where email = 'staff-compliance@demo.cryp2bus.test') and role <> 'compliance';

-- companies
insert into public.c2b_companies (id, legal_name, registration_number, country, registered_address, business_type, monthly_volume,
  contact_name, contact_phone, owner_id, owner_email, status, submitted_at, reviewed_at, reviewed_by, review_reason)
select v.id::uuid, v.name, v.reg, v.country, v.addr, v.btype, v.vol, v.contact, '+49 30 0000 0000',
       u.id, u.email, v.status,
       case when v.status <> 'draft' then now() - interval '9 days' end,
       case when v.status in ('approved', 'rejected') then now() - interval '7 days' end,
       case when v.status in ('approved', 'rejected') then (select id from demo_u where email = 'staff-compliance@demo.cryp2bus.test') end,
       case when v.status = 'rejected' then 'Demo: proof of address older than 3 months. Upload a recent document and resubmit.' end
from (values
  ('d1000000-0000-4000-8000-000000000001', 'Nordlicht Demo Handels GmbH', 'HRB 000001-DEMO', 'Germany', 'Demo-Strasse 1, 10115 Berlin', 'Wholesale electronics', 'EUR 500k–1m', 'Demo Owner Nordlicht', 'owner@nordlicht-demo.test', 'approved'),
  ('d1000000-0000-4000-8000-000000000002', 'Rotterdam Demo Freight Partners BV', 'KVK 00000002', 'Netherlands', 'Demokade 2, 3011 Rotterdam', 'Logistics', 'EUR 1m+', 'Demo Owner Rotterdam', 'owner@rotterdam-freight-demo.test', 'approved'),
  ('d1000000-0000-4000-8000-000000000003', 'Atelier Demo Lumiere SARL', 'RCS 000 000 003', 'France', '3 Rue de la Demo, 75002 Paris', 'Design studio', 'EUR 100k–500k', 'Demo Owner Lumiere', 'owner@lumiere-demo.test', 'submitted'),
  ('d1000000-0000-4000-8000-000000000004', 'Alpine Demo Components GmbH', 'FN 000004d', 'Austria', 'Demogasse 4, 1010 Wien', 'Industrial parts', 'EUR 100k–500k', 'Demo Owner Alpine', 'owner@alpine-demo.test', 'draft'),
  ('d1000000-0000-4000-8000-000000000005', 'Gulf Demo Trade Links FZE', 'FZE-000005', 'United Arab Emirates', 'Demo Tower 5, Dubai', 'Commodity trading', 'EUR 1m+', 'Demo Owner Gulf', 'owner@gulf-links-demo.test', 'rejected')
) v(id, name, reg, country, addr, btype, vol, contact, email, status)
join demo_u u on u.email = v.email;

-- extra team members of Nordlicht
insert into public.c2b_members (company_id, user_id, email, role, added_by)
select 'd1000000-0000-4000-8000-000000000001', id, email, case when email like 'trader@%' then 'trader' else 'viewer' end,
       (select id from demo_u where email = 'owner@nordlicht-demo.test')
from demo_u where email in ('trader@nordlicht-demo.test', 'viewer@nordlicht-demo.test');

-- beneficiaries (example IBANs with valid checksums; fake wallet strings)
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, is_own, network, address, iban, bic, bank_name, status, reviewed_at, reviewed_by)
select v.id::uuid, v.company::uuid, (select id from demo_u where email = v.creator), v.kind, v.label, v.holder, v.own, v.network, v.address, v.iban, v.bic, v.bank, v.status,
       case when v.status <> 'pending' then now() - interval '6 days' end,
       case when v.status <> 'pending' then (select id from demo_u where email = 'staff-compliance@demo.cryp2bus.test') end
from (values
  ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'owner@nordlicht-demo.test', 'wallet', 'Treasury BTC wallet', 'Nordlicht Demo Handels GmbH', true, 'Bitcoin', 'bc1qdemo0nordlicht0treasury0wallet0000000', '', '', '', 'approved'),
  ('d2000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', 'owner@nordlicht-demo.test', 'iban', 'Supplier: Demo Parts Ltd', 'Demo Parts Ltd', false, '', '', 'DE89370400440532013000', 'COBADEFFXXX', 'Demo Bank', 'approved'),
  ('d2000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000001', 'trader@nordlicht-demo.test', 'wallet', 'USDT payout wallet', 'Nordlicht Demo Handels GmbH', true, 'Ethereum (ERC-20)', '0xDEMO000000000000000000000000000000000001', '', '', '', 'pending'),
  ('d2000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000002', 'owner@rotterdam-freight-demo.test', 'iban', 'Operating account', 'Rotterdam Demo Freight Partners BV', true, '', '', 'NL91ABNA0417164300', 'ABNANL2A', 'Demo Bank NL', 'approved'),
  ('d2000000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000002', 'owner@rotterdam-freight-demo.test', 'wallet', 'USDC treasury', 'Rotterdam Demo Freight Partners BV', true, 'Ethereum (ERC-20)', '0xDEMO000000000000000000000000000000000002', '', '', '', 'approved')
) v(id, company, creator, kind, label, holder, own, network, address, iban, bic, bank, status);

-- reference rates (demo values)
insert into public.c2b_rates (asset, fiat, price, source, fetched_at) values
  ('BTC', 'EUR', 82000, 'demo', now()), ('BTC', 'USD', 89000, 'demo', now()),
  ('ETH', 'EUR', 3100, 'demo', now()), ('ETH', 'USD', 3360, 'demo', now()),
  ('USDT', 'EUR', 0.92, 'demo', now()), ('USDC', 'EUR', 0.92, 'demo', now())
on conflict (asset, fiat) do update set price = excluded.price, source = excluded.source, fetched_at = excluded.fetched_at;

-- personal tariff for Rotterdam (applied through four-eyes)
insert into public.c2b_fee_schedule_changes (company_id, desk_fee_pct, seller_fee_pct, buyer_fee_pct, reason, status, proposed_by, proposed_at, decided_by, decided_at)
values ('d1000000-0000-4000-8000-000000000002', 0.6, 0.55, 0.55, 'Demo: volume client, quarterly review', 'applied',
        (select id from demo_u where email = 'staff-admin-1@demo.cryp2bus.test'), now() - interval '5 days',
        (select id from demo_u where email = 'staff-admin-2@demo.cryp2bus.test'), now() - interval '4 days');
insert into public.c2b_fee_schedules (company_id, desk_fee_pct, seller_fee_pct, buyer_fee_pct, note, updated_by)
values ('d1000000-0000-4000-8000-000000000002', 0.6, 0.55, 0.55, 'Demo: volume client, quarterly review',
        (select id from demo_u where email = 'staff-admin-2@demo.cryp2bus.test'));

-- desk requests in every status. Inserted as pending, then moved along the allowed path (state events are written).
create temp table demo_r (n int, company uuid, creator text, kind text, asset text, fiat text, amount numeric, unit text, dest text, network text,
  beneficiary uuid, rate numeric, final text, age interval) on commit drop;
insert into demo_r values
  (1, 'd1000000-0000-4000-8000-000000000001', 'trader@nordlicht-demo.test', 'buy', 'BTC', 'EUR', 0.5, 'asset', 'bc1qdemo0nordlicht0treasury0wallet0000000', 'Bitcoin', 'd2000000-0000-4000-8000-000000000001', 82000, 'executed', '6 days'),
  (2, 'd1000000-0000-4000-8000-000000000001', 'trader@nordlicht-demo.test', 'payment', 'USDT', 'EUR', 18500, 'fiat', 'DE89370400440532013000', '', 'd2000000-0000-4000-8000-000000000002', 0.92, 'executed', '4 days'),
  (3, 'd1000000-0000-4000-8000-000000000001', 'owner@nordlicht-demo.test', 'sell', 'ETH', 'EUR', 12, 'asset', 'DE89370400440532013000', '', null, 3100, 'awaiting_confirmation', '1 day'),
  (4, 'd1000000-0000-4000-8000-000000000001', 'trader@nordlicht-demo.test', 'buy', 'USDT', 'EUR', 50000, 'fiat', '0xDEMO000000000000000000000000000000000001', 'Ethereum (ERC-20)', null, 0.92, 'accepted', '5 hours'),
  (5, 'd1000000-0000-4000-8000-000000000001', 'trader@nordlicht-demo.test', 'buy', 'BTC', 'EUR', 1.25, 'asset', 'bc1qdemo0nordlicht0treasury0wallet0000000', 'Bitcoin', 'd2000000-0000-4000-8000-000000000001', 82000, 'quoted', '20 minutes'),
  (6, 'd1000000-0000-4000-8000-000000000001', 'owner@nordlicht-demo.test', 'buy', 'ETH', 'EUR', 25000, 'fiat', '0xDEMO000000000000000000000000000000000001', 'Ethereum (ERC-20)', null, null, 'pending', '10 minutes'),
  (7, 'd1000000-0000-4000-8000-000000000002', 'owner@rotterdam-freight-demo.test', 'sell', 'USDC', 'EUR', 120000, 'asset', 'NL91ABNA0417164300', '', 'd2000000-0000-4000-8000-000000000004', 0.92, 'executed', '3 days'),
  (8, 'd1000000-0000-4000-8000-000000000002', 'owner@rotterdam-freight-demo.test', 'buy', 'BTC', 'EUR', 2, 'asset', 'bc1qdemo0rotterdam0wallet0000000000000000', 'Bitcoin', null, 82000, 'rejected', '2 days'),
  (9, 'd1000000-0000-4000-8000-000000000002', 'owner@rotterdam-freight-demo.test', 'buy', 'USDC', 'EUR', 30000, 'fiat', '0xDEMO000000000000000000000000000000000002', 'Ethereum (ERC-20)', 'd2000000-0000-4000-8000-000000000005', null, 'cancelled', '2 days'),
  (10, 'd1000000-0000-4000-8000-000000000002', 'owner@rotterdam-freight-demo.test', 'sell', 'BTC', 'EUR', 0.75, 'asset', 'NL91ABNA0417164300', '', 'd2000000-0000-4000-8000-000000000004', 82000, 'quoted', '15 minutes');

do $$
declare r record; v_id uuid; q record; v_ops uuid; v_chk uuid; v_fee numeric; v_mode text;
begin
  select id into v_ops from auth.users where email = 'staff-ops@demo.cryp2bus.test';
  select id into v_chk from auth.users where email = 'staff-admin-2@demo.cryp2bus.test';
  for r in select * from demo_r order by n loop
    insert into public.c2b_requests (company_id, created_by, kind, asset, fiat, amount, amount_unit, destination, network, beneficiary_id, note, ref, created_at, updated_at)
    values (r.company, (select id from auth.users where email = r.creator), r.kind, r.asset, r.fiat, r.amount, r.unit, r.dest, r.network, r.beneficiary,
            'Demo request #' || r.n, 'C2B-DEMO' || lpad(r.n::text, 3, '0'), now() - r.age, now() - r.age)
    returning id into v_id;
    if r.final = 'pending' then continue; end if;
    if r.final = 'cancelled' then
      update public.c2b_requests set status = 'cancelled', cancel_reason = 'client' where id = v_id; continue;
    end if;
    v_fee := (select coalesce(desk_fee_pct, 0.5) from public.c2b_fee_schedules where company_id = r.company);
    v_fee := coalesce(v_fee, 0.5);
    v_mode := case when r.kind = 'payment' then 'payout' else r.kind end;
    select * into q from public.c2b_quote_numbers(v_mode, r.amount, r.unit, r.rate, v_fee, 0.2);
    update public.c2b_requests set status = 'quoted', quote_rate = r.rate, quote_fee_pct = v_fee, quote_spread_pct = 0.2,
      quote_price = q.price, quote_asset_amount = q.asset_amount, quote_fiat_amount = q.fiat_amount, quote_fee_amount = q.fee_amount,
      quote_total_fiat = q.total_fiat, quote_valid_until = case when r.final = 'quoted' then now() + interval '25 minutes' else now() - r.age + interval '30 minutes' end,
      quoted_by = v_ops, quoted_at = now() - r.age + interval '2 minutes'
    where id = v_id;
    if r.final = 'quoted' then continue; end if;
    if r.final = 'rejected' then
      update public.c2b_requests set status = 'rejected', reject_reason = 'Demo: source of funds document requested before execution' where id = v_id; continue;
    end if;
    update public.c2b_requests set status = 'accepted', accepted_at = now() - r.age + interval '5 minutes' where id = v_id;
    if r.final = 'accepted' then continue; end if;
    update public.c2b_requests set status = 'awaiting_confirmation', tx_reference = 'DEMO-TX-' || lpad(r.n::text, 4, '0'),
      execution_note = 'Demo execution', prepared_by = v_ops, prepared_at = now() - r.age + interval '30 minutes' where id = v_id;
    if r.final = 'awaiting_confirmation' then continue; end if;
    update public.c2b_requests set status = 'executed', confirmed_by = v_chk, confirmed_at = now() - r.age + interval '45 minutes' where id = v_id;
  end loop;
end $$;

-- a deal chat and an open dispute on an executed request
insert into public.c2b_messages (request_id, company_id, author_id, author_email, side, body, created_at)
select r.id, r.company_id, u.id, u.email, m.side, m.body, now() - interval '3 days' + m.off
from public.c2b_requests r
cross join (values
  ('client', 'trader@nordlicht-demo.test', 'Hello, please confirm the USDT payout reached the supplier.', interval '0 minutes'),
  ('operator', 'staff-ops@demo.cryp2bus.test', 'The bank transfer was sent, reference DEMO-TX-0002. It usually arrives within one business day.', interval '20 minutes'),
  ('client', 'trader@nordlicht-demo.test', 'The supplier says the amount is 12 EUR short. Opening a dispute.', interval '1 day')
) m(side, email, body, off)
join demo_u u on u.email = m.email
where r.ref = 'C2B-DEMO002';
insert into public.c2b_disputes (request_id, company_id, opened_by, opened_by_email, reason, status, created_at, updated_at)
select r.id, r.company_id, u.id, u.email, 'Demo: supplier received 12 EUR less than the invoice amount (bank charges?).', 'open', now() - interval '2 days', now() - interval '2 days'
from public.c2b_requests r join demo_u u on u.email = 'trader@nordlicht-demo.test' where r.ref = 'C2B-DEMO002';

-- landing leads
insert into cryp2bus.leads (company, country, name, email, phone, interest, monthly_volume, asset, side, message, privacy_notice_ack, b2b_confirmed,
  source, form, project, contact_channel, contact_handle, raw, status, created_at)
values
  ('Demo Solar Imports SRL', 'Italy', 'Demo Lead One', 'lead1@solar-demo.test', '+39 000 000 0001', 'Supplier invoice payments', 'EUR 100k–500k', 'USDT', 'buy', 'Demo: we pay suppliers in Asia monthly.', true, true, 'demo', 'apply-v3', 'cryp2bus', 'whatsapp', '+39 000 000 0001', '{"demo":true}', 'new', now() - interval '3 hours'),
  ('Demo Brussels Media SA', 'Belgium', 'Demo Lead Two', 'lead2@brussels-demo.test', '+32 000 00 00 02', 'OTC', 'EUR 1m+', 'BTC', 'sell', 'Demo: treasury diversification.', true, true, 'demo', 'apply-v3', 'cryp2bus', 'telegram', '@demo_lead_two', '{"demo":true}', 'contacted', now() - interval '1 day'),
  ('Demo London Analytics Ltd', 'United Kingdom', 'Demo Lead Three', 'lead3@london-demo.test', '+44 0000 000003', 'Buy and sell crypto', 'EUR 500k–1m', 'ETH', 'buy', 'Demo: quarterly purchases.', true, true, 'demo', 'apply-v3', 'cryp2bus', 'email', null, '{"demo":true}', 'invited', now() - interval '2 days');

-- ---------- marketplace (only when the flag is on, i.e. TEST) ----------
insert into public.c2b_settlement_wallets (asset, network, address, label) values
  ('BTC', 'Bitcoin', 'bc1qdemo0operator0settlement0btc000000000', 'Demo operator BTC'),
  ('USDT', 'Ethereum (ERC-20)', '0xDEMO0OPERATOR0SETTLEMENT0USDT0000000001', 'Demo operator USDT'),
  ('ETH', 'Ethereum (ERC-20)', '0xDEMO0OPERATOR0SETTLEMENT0ETH00000000002', 'Demo operator ETH')
on conflict do nothing;

create function pg_temp.act(p_email text) returns void language sql as $f$
  select set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = p_email), 'role', 'authenticated',
    'aal', 'aal2', 'email', p_email)::text, true);
$f$;

do $$
declare o1 uuid; o2 uuid; o3 uuid; o4 uuid; o5 uuid; f1 uuid; f2 uuid; f3 uuid; f5 uuid; t1 uuid; t2 uuid; t3 uuid; m uuid; c uuid;
begin
  if not public.c2b_feature_enabled('marketplace_enabled') then raise notice 'marketplace flag off: skipped'; return; end if;
  perform pg_temp.act('trader@nordlicht-demo.test');
  o1 := public.mp_create_order('BTC', 'Bitcoin', 0.75, 'EUR', 81950, 'd2000000-0000-4000-8000-000000000002', null, 24, 72, 'Demo: treasury rebalancing');
  o2 := public.mp_create_order('USDT', 'Ethereum (ERC-20)', 25000, 'EUR', 0.921, 'd2000000-0000-4000-8000-000000000002', null, 12, 48, 'Demo: supplier settlement');
  o3 := public.mp_create_order('BTC', 'Bitcoin', 0.2, 'EUR', 82100, 'd2000000-0000-4000-8000-000000000002', null, 24, 72, 'Demo: small lot');
  o4 := public.mp_create_order('ETH', 'Ethereum (ERC-20)', 5, 'EUR', 3095, 'd2000000-0000-4000-8000-000000000002', null, 24, 72, 'Demo: ETH lot');
  perform pg_temp.act('owner@rotterdam-freight-demo.test');
  f1 := public.mp_place_offer(o1, 'd2000000-0000-4000-8000-000000000005', 24, 'Demo: ready to pay today');
  f2 := public.mp_place_offer(o3, 'd2000000-0000-4000-8000-000000000005', 24, '');
  f3 := public.mp_place_offer(o2, 'd2000000-0000-4000-8000-000000000005', 24, 'Demo: pending offer');
  perform pg_temp.act('trader@nordlicht-demo.test');
  t1 := public.mp_activate_trade(f1);
  t2 := public.mp_activate_trade(f2);
  -- trade 1: funded and paid, waiting for seller confirmation
  perform pg_temp.act('staff-ops@demo.cryp2bus.test');
  m := public.mp_admin_prepare_movement(t1, 'escrow_in', 'demo-btc-deposit-0001', 'Demo deposit seen on chain');
  perform pg_temp.act('staff-compliance@demo.cryp2bus.test');
  perform public.mp_admin_confirm_movement(m, true);
  perform pg_temp.act('owner@rotterdam-freight-demo.test');
  perform public.mp_report_payment(t1, 'SEPA-DEMO-000123');
  -- trade 2: completed end to end
  perform pg_temp.act('staff-ops@demo.cryp2bus.test');
  m := public.mp_admin_prepare_movement(t2, 'escrow_in', 'demo-btc-deposit-0002', '');
  perform pg_temp.act('staff-compliance@demo.cryp2bus.test');
  perform public.mp_admin_confirm_movement(m, true);
  perform pg_temp.act('owner@rotterdam-freight-demo.test');
  perform public.mp_report_payment(t2, 'SEPA-DEMO-000124');
  perform pg_temp.act('trader@nordlicht-demo.test');
  perform public.mp_confirm_payment(t2);
  perform pg_temp.act('staff-ops@demo.cryp2bus.test');
  m := public.mp_admin_prepare_movement(t2, 'release', 'demo-btc-release-0002', '');
  perform pg_temp.act('staff-admin-2@demo.cryp2bus.test');
  perform public.mp_admin_confirm_movement(m, true);
  -- chat on trade 1
  perform pg_temp.act('owner@rotterdam-freight-demo.test');
  perform public.mp_post_trade_message(t1, 'Demo: transfer sent this morning, reference SEPA-DEMO-000123.');
  perform pg_temp.act('trader@nordlicht-demo.test');
  perform public.mp_post_trade_message(t1, 'Demo: thanks, we will confirm as soon as it is on our statement.');
  -- trade 3: disputed before the deposit, case open with evidence
  perform pg_temp.act('trader@nordlicht-demo.test');
  o5 := public.mp_create_order('BTC', 'Bitcoin', 0.1, 'EUR', 82000, 'd2000000-0000-4000-8000-000000000002', null, 24, 72, 'Demo: disputed lot');
  perform pg_temp.act('owner@rotterdam-freight-demo.test');
  f5 := public.mp_place_offer(o5, 'd2000000-0000-4000-8000-000000000005', 24, '');
  perform pg_temp.act('trader@nordlicht-demo.test');
  t3 := public.mp_activate_trade(f5);
  perform pg_temp.act('owner@rotterdam-freight-demo.test');
  perform public.mp_open_trade_dispute(t3, 'Demo: the seller asked us to pay before the deposit was confirmed.');
  select id into c from public.mp_cases where trade_id = t3;
  perform public.mp_add_evidence(c, 'Demo: the chat message asking for early payment.', null);
  perform set_config('request.jwt.claims', '', true);
end $$;
