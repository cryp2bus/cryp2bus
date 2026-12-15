-- Support requests: client opens and replies for own company only; staff replies and changes status; analytics is staff-only.
create function pg_temp.as_user(p_id uuid, p_aal text default 'aal2') returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', p_aal, 'email', (select email from auth.users where id = p_id))::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values ('f9000000-0000-0000-0000-00000000000a', 'sp-ops@example.test'),
             ('f9000000-0000-0000-0000-00000000000b', 'sp-client@example.test'),
             ('f9000000-0000-0000-0000-00000000000c', 'sp-other@example.test')) u(id, email);
insert into public.c2b_admins (user_id, email) values ('f9000000-0000-0000-0000-00000000000a', 'sp-ops@example.test');
delete from public.c2b_staff_roles where user_id = 'f9000000-0000-0000-0000-00000000000a' and role <> 'ops';
insert into public.c2b_staff_roles (user_id, role) values ('f9000000-0000-0000-0000-00000000000a', 'ops') on conflict do nothing;
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('f9c00000-0000-0000-0000-000000000001', 'SP Client GmbH', 'f9000000-0000-0000-0000-00000000000b', 'sp-client@example.test', 'approved'),
  ('f9c00000-0000-0000-0000-000000000002', 'SP Other GmbH', 'f9000000-0000-0000-0000-00000000000c', 'sp-other@example.test', 'approved');
insert into public.c2b_requests (id, company_id, created_by, kind, asset, fiat, amount, amount_unit, destination, ref) values
  ('f9e00000-0000-0000-0000-000000000001', 'f9c00000-0000-0000-0000-000000000002', 'f9000000-0000-0000-0000-00000000000c', 'buy', 'USDT', 'EUR', 1000, 'fiat', 'bc1qexampleexampleexampleexample0000', 'SP-OTHER-1');

set local role authenticated;
select pg_temp.as_user('f9000000-0000-0000-0000-00000000000b');
do $$ declare v uuid; n int; begin
  -- another company's deal cannot be linked
  begin
    perform public.c2b_support_create('request', 'About a deal', 'Hello', 'f9e00000-0000-0000-0000-000000000001');
    raise exception 'FAIL: linked a foreign request';
  exception when insufficient_privilege then null; end;
  begin
    perform public.c2b_support_create('bogus', 'Subject', 'Hello');
    raise exception 'FAIL: bad topic accepted';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  v := public.c2b_support_create('payment', 'Where is my payout?', 'Please check the payout from yesterday.');
  select count(*) into n from public.c2b_support_tickets where id = v and status = 'new' and ref like 'SUP-%';
  if n <> 1 then raise exception 'FAIL: ticket not created'; end if;
  select count(*) into n from public.c2b_support_messages where ticket_id = v;
  if n <> 1 then raise exception 'FAIL: first message missing'; end if;
  -- direct writes are not allowed
  begin
    update public.c2b_support_tickets set status = 'resolved' where id = v;
    raise exception 'FAIL: client updated the ticket directly';
  exception when insufficient_privilege then null; end;
  begin
    perform public.c2b_admin_support_set_status(v, 'resolved');
    raise exception 'FAIL: client changed status';
  exception when insufficient_privilege then null; end;
  begin
    perform public.c2b_admin_analytics(30);
    raise exception 'FAIL: client read analytics';
  exception when insufficient_privilege then null; end;
  perform set_config('c2b.sp_ticket', v::text, true);
end $$;

select pg_temp.as_user('f9000000-0000-0000-0000-00000000000c');
do $$ declare n int; v uuid := current_setting('c2b.sp_ticket')::uuid; begin
  select count(*) into n from public.c2b_support_tickets where id = v;
  if n <> 0 then raise exception 'FAIL: other company sees the ticket'; end if;
  select count(*) into n from public.c2b_support_messages where ticket_id = v;
  if n <> 0 then raise exception 'FAIL: other company sees messages'; end if;
  begin
    perform public.c2b_support_reply(v, 'hi');
    raise exception 'FAIL: other company replied';
  exception when insufficient_privilege then null; end;
end $$;

select pg_temp.as_user('f9000000-0000-0000-0000-00000000000a');
do $$ declare n int; s text; v uuid := current_setting('c2b.sp_ticket')::uuid; a jsonb; begin
  select count(*) into n from public.c2b_support_tickets where id = v;
  if n <> 1 then raise exception 'FAIL: staff cannot see the ticket'; end if;
  perform public.c2b_support_reply(v, 'We are checking it.');
  select status into s from public.c2b_support_tickets where id = v;
  if s <> 'in_progress' then raise exception 'FAIL: staff reply did not move to in_progress (%)', s; end if;
  select count(*) into n from public.c2b_notifications where entity_id = v and template = 'support.operator' and to_email = 'sp-client@example.test';
  if n <> 1 then raise exception 'FAIL: client notification not queued'; end if;
  perform public.c2b_admin_support_set_status(v, 'resolved');
  select status into s from public.c2b_support_tickets where id = v;
  if s <> 'resolved' then raise exception 'FAIL: not resolved'; end if;
  a := public.c2b_admin_analytics(7);
  if (a->'support'->>'created_period')::int < 1 or (a->'support'->>'resolved_period')::int < 1 then raise exception 'FAIL: analytics support %', a->'support'; end if;
  if jsonb_array_length(a->'leads'->'daily') <> 7 then raise exception 'FAIL: daily series %', a->'leads'->'daily'; end if;
  if a->'companies'->'by_status' is null or a->'deals'->'by_status' is null then raise exception 'FAIL: analytics shape %', a; end if;
end $$;

select pg_temp.as_user('f9000000-0000-0000-0000-00000000000b');
do $$ declare s text; v uuid := current_setting('c2b.sp_ticket')::uuid; begin
  perform public.c2b_support_reply(v, 'Still not received.');
  select status into s from public.c2b_support_tickets where id = v;
  if s <> 'new' then raise exception 'FAIL: client reply did not reopen (%)', s; end if;
end $$;
reset role;
