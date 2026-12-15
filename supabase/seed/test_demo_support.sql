-- TEST only: demo support requests for the client cabinet and the back office (idempotent, fixed ids).
-- Run after test_demo.sql (scripts/test-env/seed.sh refuses the PROD ref).
do $$
declare
  u_nord uuid := (select id from auth.users where email = 'owner@nordlicht-demo.test');
  u_nord_tr uuid := (select id from auth.users where email = 'trader@nordlicht-demo.test');
  u_rot uuid := (select id from auth.users where email = 'owner@rotterdam-freight-demo.test');
  u_lum uuid := (select id from auth.users where email = 'owner@lumiere-demo.test');
  u_ops uuid := (select id from auth.users where email = 'staff-ops@demo.cryp2bus.test');
  u_comp uuid := (select id from auth.users where email = 'staff-compliance@demo.cryp2bus.test');
  r_nord uuid := (select id from public.c2b_requests where ref = 'C2B-DEMO004');
  r_rot uuid := (select id from public.c2b_requests where company_id = 'd1000000-0000-4000-8000-000000000002' and status = 'executed' order by created_at desc limit 1);
begin
  if u_nord is null or u_ops is null then raise notice 'demo users missing, skipped'; return; end if;

  insert into public.c2b_support_tickets (id, company_id, created_by, created_by_email, topic, subject, request_id, status, last_side, last_message_at, resolved_at, resolved_by, created_at, updated_at)
  values ('d5000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', u_nord_tr, 'trader@nordlicht-demo.test', 'account',
          'Add a second trader to our account', null, 'resolved', 'operator', now() - interval '5 days 20 hours', now() - interval '5 days 18 hours', u_ops,
          now() - interval '6 days', now() - interval '5 days 18 hours')
  on conflict (id) do nothing;
  insert into public.c2b_support_messages (id, ticket_id, company_id, author_id, author_email, side, body, created_at) values
    ('d5100000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', u_nord_tr, 'trader@nordlicht-demo.test', 'client',
     'Hello, our finance manager also needs to place requests. How do we add her to the company account?', now() - interval '6 days'),
    ('d5100000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', u_ops, 'staff-ops@demo.cryp2bus.test', 'operator',
     'Hello! The company admin can invite her in the cabinet: Team → Invite a colleague, role "Trader". She gets an email, signs up with that address and sets up the second factor. Viewers can read but not place requests.', now() - interval '5 days 20 hours')
  on conflict (id) do nothing;

  if r_nord is not null then
    insert into public.c2b_support_tickets (id, company_id, created_by, created_by_email, topic, subject, request_id, status, last_side, last_message_at, created_at, updated_at)
    values ('d5000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', u_nord, 'owner@nordlicht-demo.test', 'request',
            'When will C2B-DEMO004 be executed?', r_nord, 'in_progress', 'operator', now() - interval '20 hours', now() - interval '1 day 4 hours', now() - interval '20 hours')
    on conflict (id) do nothing;
    insert into public.c2b_support_messages (id, ticket_id, company_id, author_id, author_email, side, body, created_at) values
      ('d5100000-0000-4000-8000-000000000003', 'd5000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', u_nord, 'owner@nordlicht-demo.test', 'client',
       'We accepted the quote yesterday and sent the EUR transfer this morning. When can we expect the USDT on our wallet?', now() - interval '1 day 4 hours'),
      ('d5100000-0000-4000-8000-000000000004', 'd5000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', u_ops, 'staff-ops@demo.cryp2bus.test', 'operator',
       'Thank you. We see the transfer as incoming; once it is credited, the execution goes to a second approver and the USDT is sent the same business day. We will post the transaction hash here.', now() - interval '20 hours')
    on conflict (id) do nothing;
  end if;

  if u_lum is not null then
    insert into public.c2b_support_tickets (id, company_id, created_by, created_by_email, topic, subject, request_id, status, last_side, last_message_at, created_at, updated_at)
    values ('d5000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000003', u_lum, 'owner@lumiere-demo.test', 'kyb',
            'Is anything missing in our verification?', null, 'in_progress', 'client', now() - interval '6 hours', now() - interval '2 days', now() - interval '6 hours')
    on conflict (id) do nothing;
    insert into public.c2b_support_messages (id, ticket_id, company_id, author_id, author_email, side, body, created_at) values
      ('d5100000-0000-4000-8000-000000000005', 'd5000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000003', u_lum, 'owner@lumiere-demo.test', 'client',
       'We submitted the company profile and documents on Monday. Do you need anything else from us?', now() - interval '2 days'),
      ('d5100000-0000-4000-8000-000000000006', 'd5000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000003', u_comp, 'staff-compliance@demo.cryp2bus.test', 'operator',
       'Thank you, the review is in progress. Please upload a proof of address of the company not older than three months (utility bill or bank statement).', now() - interval '1 day'),
      ('d5100000-0000-4000-8000-000000000007', 'd5000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000003', u_lum, 'owner@lumiere-demo.test', 'client',
       'Uploaded the bank statement for November. Please confirm it is fine.', now() - interval '6 hours')
    on conflict (id) do nothing;
  end if;

  if u_rot is not null then
    insert into public.c2b_support_tickets (id, company_id, created_by, created_by_email, topic, subject, request_id, status, last_side, last_message_at, created_at, updated_at)
    values ('d5000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000002', u_rot, 'owner@rotterdam-freight-demo.test', 'payment',
            'Bank reference for our EUR payout', r_rot, 'new', 'client', now() - interval '3 hours', now() - interval '3 hours', now() - interval '3 hours')
    on conflict (id) do nothing;
    insert into public.c2b_support_messages (id, ticket_id, company_id, author_id, author_email, side, body, created_at) values
      ('d5100000-0000-4000-8000-000000000008', 'd5000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000002', u_rot, 'owner@rotterdam-freight-demo.test', 'client',
       'Our accounting needs the bank reference of the EUR payout for the reconciliation. Could you send it?', now() - interval '3 hours')
    on conflict (id) do nothing;
  end if;
end $$;
select ref, status, subject from public.c2b_support_tickets where id::text like 'd5000000-%' order by created_at;
