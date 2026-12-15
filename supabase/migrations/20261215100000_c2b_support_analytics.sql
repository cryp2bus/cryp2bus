-- Support requests between the client cabinet and the back office, plus a staff analytics summary.
-- Clients (any member role, second factor when enrolled) open requests for their own company and reply in a thread.
-- Staff (ops / compliance / admin with second factor) see all requests, reply and change the status.
-- All writes go through security definer functions; tables are read-only for the browser (RLS).

insert into public.c2b_rpc_roles (fn, roles, note) values
  ('c2b_admin_support_set_status', '{ops,compliance,admin}', 'Support: change request status'),
  ('c2b_admin_analytics', '{ops,compliance,admin}', 'Back office analytics summary')
on conflict (fn) do update set roles = excluded.roles, note = excluded.note;

create sequence if not exists public.c2b_support_ref_seq start 1001;

create table public.c2b_support_tickets (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('SUP-' || nextval('public.c2b_support_ref_seq')::text),
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_by_email text not null default '',
  topic text not null check (topic in ('account', 'kyb', 'request', 'payment', 'technical', 'other')),
  subject text not null check (char_length(subject) between 3 and 200),
  request_id uuid references public.c2b_requests(id) on delete set null,
  status text not null default 'new' check (status in ('new', 'in_progress', 'resolved')),
  last_side text not null default 'client' check (last_side in ('client', 'operator')),
  last_message_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.c2b_support_tickets enable row level security;
create index c2b_support_tickets_company_idx on public.c2b_support_tickets (company_id, last_message_at desc);
create index c2b_support_tickets_status_idx on public.c2b_support_tickets (status, last_message_at desc);
create policy c2b_support_tickets_select on public.c2b_support_tickets for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());

create table public.c2b_support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.c2b_support_tickets(id) on delete cascade,
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_email text not null default '',
  side text not null check (side in ('client', 'operator')),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
alter table public.c2b_support_messages enable row level security;
create index c2b_support_messages_ticket_idx on public.c2b_support_messages (ticket_id, created_at);
create policy c2b_support_messages_select on public.c2b_support_messages for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());

revoke all on public.c2b_support_tickets, public.c2b_support_messages from public, anon, authenticated;
grant select on public.c2b_support_tickets, public.c2b_support_messages to authenticated;
grant all on public.c2b_support_tickets, public.c2b_support_messages to service_role;
revoke all on sequence public.c2b_support_ref_seq from public, anon, authenticated;
grant usage, select on sequence public.c2b_support_ref_seq to service_role;

-- Client: open a support request (optionally about one of the company's desk requests).
create or replace function public.c2b_support_create(p_topic text, p_subject text, p_body text, p_request uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_subject text := trim(coalesce(p_subject, ''));
  v_body text := trim(coalesce(p_body, ''));
  t public.c2b_support_tickets;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  v_company := c2b_private.c2b_my_company_for(array['admin', 'trader', 'viewer']);
  if p_topic is null or p_topic not in ('account', 'kyb', 'request', 'payment', 'technical', 'other') then raise exception 'Choose a topic'; end if;
  if char_length(v_subject) < 3 or char_length(v_subject) > 200 then raise exception 'Write a short subject (3 to 200 characters)'; end if;
  if char_length(v_body) < 1 or char_length(v_body) > 4000 then raise exception 'Write a message (up to 4000 characters)'; end if;
  if p_request is not null and not exists (select 1 from public.c2b_requests r where r.id = p_request and r.company_id = v_company) then
    raise exception 'Request not found' using errcode = '42501';
  end if;
  perform c2b_private.c2b_hit('support', 10, interval '1 hour');
  insert into public.c2b_support_tickets (company_id, created_by, created_by_email, topic, subject, request_id)
  values (v_company, auth.uid(), coalesce(auth.jwt()->>'email', ''), p_topic, v_subject, p_request)
  returning * into t;
  insert into public.c2b_support_messages (ticket_id, company_id, author_id, author_email, side, body)
  values (t.id, v_company, auth.uid(), coalesce(auth.jwt()->>'email', ''), 'client', v_body);
  perform c2b_private.c2b_audit('support.create', 'support_ticket', t.id, v_company, jsonb_build_object('ref', t.ref, 'topic', p_topic));
  perform c2b_private.c2b_notify('admins', v_company, 'support.new', 'New support request ' || t.ref,
    'A client opened support request ' || t.ref || ': ' || v_subject || '. Open Back office → Support.', t.id);
  return t.id;
end $$;

-- Client or staff: reply in the thread. A staff reply moves a new request to "in progress";
-- a client reply reopens a resolved request.
create or replace function public.c2b_support_reply(p_ticket uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.c2b_support_tickets; v_side text; v_body text := trim(coalesce(p_body, '')); v_id uuid;
begin
  select * into t from public.c2b_support_tickets where id = p_ticket for update;
  if t.id is null then raise exception 'Support request not found' using errcode = '42501'; end if;
  if c2b_private.c2b_staff_has(array['ops', 'compliance', 'admin']) and not public.c2b_owns_company(t.company_id::text) then
    v_side := 'operator';
  elsif public.c2b_owns_company(t.company_id::text) and public.c2b_aal_ok() then
    v_side := 'client';
  else
    raise exception 'Support request not found' using errcode = '42501';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 4000 then raise exception 'Write a message (up to 4000 characters)'; end if;
  perform c2b_private.c2b_hit('support_message', 30, interval '1 hour');
  insert into public.c2b_support_messages (ticket_id, company_id, author_id, author_email, side, body)
  values (t.id, t.company_id, auth.uid(), coalesce(auth.jwt()->>'email', ''), v_side, v_body) returning id into v_id;
  update public.c2b_support_tickets set
    last_side = v_side, last_message_at = now(), updated_at = now(),
    status = case when v_side = 'operator' and status = 'new' then 'in_progress'
                  when v_side = 'client' and status = 'resolved' then 'new' else status end,
    resolved_at = case when v_side = 'client' and status = 'resolved' then null else resolved_at end,
    resolved_by = case when v_side = 'client' and status = 'resolved' then null else resolved_by end
  where id = t.id;
  if v_side = 'client' then
    perform c2b_private.c2b_notify('admins', t.company_id, 'support.client', 'New message on ' || t.ref,
      'The client wrote about support request ' || t.ref || '. Open Back office → Support.', t.id);
  else
    perform c2b_private.c2b_notify('client', t.company_id, 'support.operator', 'Reply to your support request ' || t.ref,
      'Our team replied to your support request ' || t.ref || '. Open the cabinet → Support to read it.', t.id);
  end if;
  return v_id;
end $$;

-- Staff: change the status (new / in progress / resolved).
create or replace function public.c2b_admin_support_set_status(p_ticket uuid, p_status text) returns text
language plpgsql security definer set search_path = '' as $$
declare t public.c2b_support_tickets;
begin
  perform c2b_private.c2b_require_staff(array['ops', 'compliance', 'admin']);
  if p_status is null or p_status not in ('new', 'in_progress', 'resolved') then raise exception 'Unknown status'; end if;
  select * into t from public.c2b_support_tickets where id = p_ticket for update;
  if t.id is null then raise exception 'Support request not found' using errcode = '42501'; end if;
  if public.c2b_owns_company(t.company_id::text) then raise exception 'Support request not found' using errcode = '42501'; end if;
  if t.status = p_status then return p_status; end if;
  update public.c2b_support_tickets set status = p_status, updated_at = now(),
    resolved_at = case when p_status = 'resolved' then now() else null end,
    resolved_by = case when p_status = 'resolved' then auth.uid() else null end
  where id = t.id;
  perform c2b_private.c2b_audit('support.status', 'support_ticket', t.id, t.company_id,
    jsonb_build_object('ref', t.ref, 'from', t.status, 'to', p_status));
  if p_status = 'resolved' then
    perform c2b_private.c2b_notify('client', t.company_id, 'support.resolved', 'Support request ' || t.ref || ' resolved',
      'We marked your support request ' || t.ref || ' as resolved. If something is still open, reply in the cabinet → Support.', t.id);
  end if;
  return p_status;
end $$;

-- Staff: analytics summary for the back office (read-only).
create or replace function public.c2b_admin_analytics(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_from timestamptz;
  v jsonb;
begin
  perform c2b_private.c2b_require_staff(array['ops', 'compliance', 'admin']);
  v_from := date_trunc('day', now()) - make_interval(days => v_days - 1);
  with l as (
    select status, created_at, coalesce(nullif(trim(utm_source), ''), '(no tag)') as src
      from cryp2bus.leads where created_at >= v_from
  ), r as (
    select status, coalesce(nullif(fiat, ''), 'EUR') as fiat,
           coalesce(quote_fiat_amount, case when amount_unit = 'fiat' then amount end, 0) as vol
      from public.c2b_requests where created_at >= v_from
  )
  select jsonb_build_object(
    'days', v_days,
    'from', v_from,
    'leads', jsonb_build_object(
      'last_7', (select count(*) from cryp2bus.leads where created_at >= now() - interval '7 days'),
      'last_30', (select count(*) from cryp2bus.leads where created_at >= now() - interval '30 days'),
      'period', (select count(*) from l),
      'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from l group by status) s), '{}'::jsonb),
      'by_source', coalesce((select jsonb_agg(jsonb_build_object('source', src, 'n', n) order by n desc, src)
                               from (select src, count(*) n from l group by src order by count(*) desc limit 8) s), '[]'::jsonb),
      'daily', (select jsonb_agg(jsonb_build_object('day', d::date, 'n', (select count(*) from l where l.created_at >= d and l.created_at < d + interval '1 day')) order by d)
                  from generate_series(v_from, date_trunc('day', now()), interval '1 day') d)),
    'companies', jsonb_build_object(
      'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.c2b_companies group by status) s), '{}'::jsonb),
      'new_period', (select count(*) from public.c2b_companies where created_at >= v_from)),
    'deals', jsonb_build_object(
      'total', (select count(*) from r),
      'by_status', coalesce((select jsonb_agg(jsonb_build_object('status', status, 'n', n, 'volume', vol) order by n desc)
                               from (select status, count(*) n, round(sum(vol), 2) vol from r group by status) s), '[]'::jsonb),
      'executed_volume', coalesce((select jsonb_object_agg(fiat, vol) from (select fiat, round(sum(vol), 2) vol from r where status = 'executed' group by fiat) s), '{}'::jsonb)),
    'market', jsonb_build_object(
      'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.mp_trades where created_at >= v_from group by status) s), '{}'::jsonb)),
    'support', jsonb_build_object(
      'new', (select count(*) from public.c2b_support_tickets where status = 'new'),
      'in_progress', (select count(*) from public.c2b_support_tickets where status = 'in_progress'),
      'awaiting_reply', (select count(*) from public.c2b_support_tickets where status <> 'resolved' and last_side = 'client'),
      'created_period', (select count(*) from public.c2b_support_tickets where created_at >= v_from),
      'resolved_period', (select count(*) from public.c2b_support_tickets where resolved_at >= v_from))
  ) into v;
  return v;
end $$;

revoke execute on function public.c2b_support_create(text, text, text, uuid), public.c2b_support_reply(uuid, text),
  public.c2b_admin_support_set_status(uuid, text), public.c2b_admin_analytics(int) from public, anon;
grant execute on function public.c2b_support_create(text, text, text, uuid), public.c2b_support_reply(uuid, text),
  public.c2b_admin_support_set_status(uuid, text), public.c2b_admin_analytics(int) to authenticated;
