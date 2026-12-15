-- TEST demo leads (synthetic, reserved *.test domains) so Leads, Analytics and the lead → first deal funnel
-- have a realistic picture. Leads of the demo companies are linked to them; dates are relative to the company dates.
-- Runs after test_demo.sql (which removes *-demo.test leads first). Idempotent on its own as well.
delete from cryp2bus.leads where email in (
  'treasury@nordlicht-demo.test', 'finance@rotterdam-freight-demo.test', 'cfo@lumiere-demo.test', 'office@alpine-demo.test',
  'trade@gulf-links-demo.test', 'payments@baltic-amber-demo.test', 'ops@iberia-solar-demo.test', 'info@danube-logistics-demo.test',
  'cfo@helvetia-watch-demo.test', 'hello@nordic-games-demo.test');

insert into cryp2bus.leads (created_at, status, company, country, name, email, interest, monthly_volume, asset, side, message,
  privacy_notice_ack, b2b_confirmed, source, form, project, utm_source, utm_medium, utm_campaign, raw, company_id)
select coalesce(c.submitted_at, c.created_at, now()) - v.before, v.status, v.company, v.country, v.name, v.email, v.interest, v.volume, v.asset, v.side,
       v.message, true, true, 'demo', 'apply-v3', 'cryp2bus', v.src, v.med, v.camp, '{"demo": true}'::jsonb, c.id
from (values
  ('treasury@nordlicht-demo.test', 'Nordlicht Demo Handels GmbH', 'DE', 'Demo Treasury', 'active', 'Supplier payments in USDT', '€250k–1m', 'USDT', 'buy',
   'We pay Asian suppliers and want to settle in USDT.', 'linkedin', 'paid', 'b2b-payments', interval '6 days', 'd1000000-0000-4000-8000-000000000001'),
  ('finance@rotterdam-freight-demo.test', 'Rotterdam Demo Freight Partners BV', 'NL', 'Demo Finance', 'active', 'OTC desk', '€1m+', 'USDC', 'sell',
   'Regular conversion of USDC revenue to EUR.', 'google', 'cpc', 'otc-desk', interval '4 days', 'd1000000-0000-4000-8000-000000000002'),
  ('cfo@lumiere-demo.test', 'Atelier Demo Lumiere SARL', 'FR', 'Demo CFO', 'kyb', 'Supplier payments', '€50k–250k', 'USDT', 'buy',
   'Paying a supplier in Hong Kong.', 'linkedin', 'paid', 'b2b-payments', interval '3 days', 'd1000000-0000-4000-8000-000000000003'),
  ('office@alpine-demo.test', 'Alpine Demo Components GmbH', 'AT', 'Demo Office', 'kyb', 'OTC desk', '€50k–250k', 'BTC', 'sell',
   'Selling BTC received from a customer.', '', '', '', interval '2 days', 'd1000000-0000-4000-8000-000000000004'),
  ('trade@gulf-links-demo.test', 'Gulf Demo Trade Links FZE', 'AE', 'Demo Trade', 'rejected', 'OTC desk', '€1m+', 'USDT', 'buy',
   'Large regular volumes.', 'facebook', 'paid', 'cryptobus', interval '5 days', 'd1000000-0000-4000-8000-000000000005')
) v(email, company, country, name, status, interest, volume, asset, side, message, src, med, camp, before, cid)
left join public.c2b_companies c on c.id = v.cid::uuid;

insert into cryp2bus.leads (created_at, status, company, country, name, email, interest, monthly_volume, asset, side, message,
  privacy_notice_ack, b2b_confirmed, source, form, project, utm_source, utm_medium, utm_campaign, raw)
select now() - v.ago, v.status, v.company, v.country, v.name, v.email, v.interest, v.volume, v.asset, v.side, v.message,
       true, true, 'demo', 'apply-v3', 'cryp2bus', nullif(v.src, ''), nullif(v.med, ''), nullif(v.camp, ''), '{"demo": true}'::jsonb
from (values
  ('payments@baltic-amber-demo.test', 'Baltic Demo Amber UAB', 'LT', 'Demo Payments', 'new', 'Supplier payments', '€50k–250k', 'USDT', 'buy',
   'Need to pay a supplier in China next week.', 'linkedin', 'paid', 'b2b-payments', interval '5 hours'),
  ('ops@iberia-solar-demo.test', 'Iberia Demo Solar SL', 'ES', 'Demo Ops', 'new', 'OTC desk', '€250k–1m', 'USDC', 'buy',
   'Looking for a regulated OTC counterparty.', 'google', 'cpc', 'otc-desk', interval '2 days 3 hours'),
  ('info@danube-logistics-demo.test', 'Danube Demo Logistics Kft', 'HU', 'Demo Info', 'contacted', 'Supplier payments', '€50k–250k', 'USDT', 'sell',
   'Customers pay us in USDT.', 'facebook', 'paid', 'cryptobus', interval '6 days'),
  ('cfo@helvetia-watch-demo.test', 'Helvetia Demo Watch AG', 'CH', 'Demo CFO', 'invited', 'OTC desk', '€1m+', 'BTC', 'sell',
   'Treasury diversification.', '', '', '', interval '11 days'),
  ('hello@nordic-games-demo.test', 'Nordic Demo Games AB', 'SE', 'Demo Hello', 'rejected', 'Other', 'under €50k', 'ETH', 'buy',
   'Consumer purchase.', 'facebook', 'paid', 'cryptobus', interval '17 days')
) v(email, company, country, name, status, interest, volume, asset, side, message, src, med, camp, ago);
