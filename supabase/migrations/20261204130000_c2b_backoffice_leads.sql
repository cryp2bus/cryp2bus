-- Back office "Leads" (website applications from cryp2bus.leads, private schema).
-- Sales pipeline: new -> contacted -> invited -> kyb -> active, any open stage -> rejected, rejected -> new (reopen).
-- Every status change is checked against public.c2b_state_transitions (entity 'lead') and recorded in
-- public.c2b_state_events by the existing status guard. Staff notes and the assignee live in the private
-- schema next to the leads. All access goes through staff RPCs (ops / compliance / admin, second factor).
-- "Invite to cabinet": queues an invitation e-mail through the existing outbox (c2b_notifications,
-- audience 'invite'); on TEST the outbox is log-only (C2B_EMAIL_MODE=log), nothing is sent.
-- When the invited e-mail registers and opens a company profile, the lead moves on automatically
-- (invited -> kyb, and -> active when compliance approves the KYB).

-- ======================================================================
-- 1. Lead columns, status list, transition table
-- ======================================================================
alter table cryp2bus.leads
  add column if not exists assigned_to uuid references auth.users(id) on delete set null,
  add column if not exists assigned_at timestamptz,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists invited_at timestamptz,
  add column if not exists invite_count int not null default 0,
  add column if not exists company_id uuid references public.c2b_companies(id) on delete set null;

update cryp2bus.leads set status = 'new' where status is null or status not in ('new', 'contacted', 'invited', 'kyb', 'active', 'rejected');
alter table cryp2bus.leads alter column status set default 'new';
alter table cryp2bus.leads alter column status set not null;
alter table cryp2bus.leads drop constraint if exists leads_status_check;
alter table cryp2bus.leads add constraint leads_status_check check (status in ('new', 'contacted', 'invited', 'kyb', 'active', 'rejected'));
create index if not exists leads_status_created_idx on cryp2bus.leads (status, created_at desc);
create index if not exists leads_email_lower_idx on cryp2bus.leads (lower(email));

insert into public.c2b_state_transitions (entity, from_status, to_status, actor_kinds, description) values
  ('lead', 'new', 'contacted', '{ops,compliance,admin}', 'Staff contacted the applicant'),
  ('lead', 'new', 'invited', '{ops,compliance,admin}', 'Invitation to the cabinet sent'),
  ('lead', 'new', 'rejected', '{ops,compliance,admin}', 'Lead closed'),
  ('lead', 'contacted', 'invited', '{ops,compliance,admin}', 'Invitation to the cabinet sent'),
  ('lead', 'contacted', 'kyb', '{ops,compliance,admin,system}', 'Applicant started KYB'),
  ('lead', 'contacted', 'rejected', '{ops,compliance,admin}', 'Lead closed'),
  ('lead', 'invited', 'kyb', '{ops,compliance,admin,system}', 'Applicant registered and started KYB'),
  ('lead', 'invited', 'active', '{ops,compliance,admin,system}', 'KYB approved'),
  ('lead', 'invited', 'contacted', '{ops,compliance,admin}', 'Back to contacted'),
  ('lead', 'invited', 'rejected', '{ops,compliance,admin}', 'Lead closed'),
  ('lead', 'kyb', 'active', '{ops,compliance,admin,system}', 'KYB approved, client active'),
  ('lead', 'kyb', 'rejected', '{ops,compliance,admin}', 'Lead closed'),
  ('lead', 'active', 'rejected', '{ops,compliance,admin}', 'Client offboarded'),
  ('lead', 'rejected', 'new', '{ops,compliance,admin}', 'Lead reopened')
on conflict do nothing;

create trigger cryp2bus_leads_status_guard before update of status on cryp2bus.leads
  for each row execute function c2b_private.c2b_status_guard('lead');

create or replace function c2b_private.c2b_lead_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger cryp2bus_leads_touch before update on cryp2bus.leads
  for each row execute function c2b_private.c2b_lead_touch();

-- ======================================================================
-- 2. Staff notes (private schema, reached only through the RPCs below)
-- ======================================================================
create table if not exists cryp2bus.lead_notes (
  id bigint generated always as identity primary key,
  lead_id uuid not null references cryp2bus.leads(id) on delete cascade,
  author_id uuid,
  author_email text not null default '',
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists lead_notes_lead_idx on cryp2bus.lead_notes (lead_id, created_at);
alter table cryp2bus.lead_notes enable row level security;
revoke all on cryp2bus.lead_notes from public, anon, authenticated;

-- ======================================================================
-- 3. Automatic pipeline: the invited e-mail opens a company -> kyb; KYB approved -> active
-- ======================================================================
create or replace function c2b_private.c2b_lead_link_company() returns trigger
language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  for l in
    select id, status from cryp2bus.leads
     where lower(email) = lower(new.owner_email) and company_id is null
     order by created_at desc limit 1 for update
  loop
    update cryp2bus.leads set company_id = new.id where id = l.id;
    if l.status in ('new', 'contacted', 'invited') then
      perform set_config('c2b.transition_note', 'Applicant opened a company profile', true);
      update cryp2bus.leads set status = 'kyb' where id = l.id;
      perform set_config('c2b.transition_note', '', true);
    end if;
  end loop;
  return new;
end $$;
create trigger c2b_companies_lead_link after insert on public.c2b_companies
  for each row execute function c2b_private.c2b_lead_link_company();

create or replace function c2b_private.c2b_lead_on_company_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'approved' and old.status is distinct from new.status then
    perform set_config('c2b.transition_note', 'KYB approved', true);
    update cryp2bus.leads set status = 'active' where company_id = new.id and status in ('kyb', 'invited');
    perform set_config('c2b.transition_note', '', true);
  end if;
  return new;
end $$;
create trigger c2b_companies_lead_status after update of status on public.c2b_companies
  for each row execute function c2b_private.c2b_lead_on_company_status();

-- ======================================================================
-- 4. Staff RPCs
-- ======================================================================
-- Roles allowed to work with leads. Also listed in c2b_rpc_roles for the back-office overview.
insert into public.c2b_rpc_roles (fn, roles, note) values
  ('c2b_admin_leads_list', '{ops,compliance,admin}', 'Leads: list and filter'),
  ('c2b_admin_lead_detail', '{ops,compliance,admin}', 'Leads: one lead with notes and history'),
  ('c2b_admin_lead_set_status', '{ops,compliance,admin}', 'Leads: change status'),
  ('c2b_admin_lead_add_note', '{ops,compliance,admin}', 'Leads: staff note'),
  ('c2b_admin_lead_assign', '{ops,compliance,admin}', 'Leads: assignee'),
  ('c2b_admin_lead_invite', '{ops,compliance,admin}', 'Leads: invite to the cabinet'),
  ('c2b_admin_lead_staff', '{ops,compliance,admin}', 'Leads: staff list for assignment')
on conflict (fn) do update set roles = excluded.roles, note = excluded.note;

create or replace function c2b_private.c2b_require_leads_staff() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not c2b_private.c2b_staff_has(array['ops', 'compliance', 'admin']) then
    raise exception 'Staff role ops, compliance or admin with second factor required' using errcode = '42501';
  end if;
end $$;

-- Signup link for the environment: TEST site on TEST, cryp2bus.com otherwise.
create or replace function c2b_private.c2b_signup_url() returns text
language sql stable security definer set search_path = '' as $$
  select case when (select decrypted_secret from vault.decrypted_secrets where name = 'c2b_environment') = 'test'
    then 'https://cryp2bus.github.io/cryp2bus-test/app/signup'
    else 'https://cryp2bus.com/app/signup' end;
$$;

create or replace function public.c2b_admin_leads_list(
  p_status text default null, p_assignee text default null, p_search text default null, p_limit int default 500
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb; v_counts jsonb; v_q text := '%' || replace(replace(trim(coalesce(p_search, '')), '%', '\%'), '_', '\_') || '%';
begin
  perform c2b_private.c2b_require_leads_staff();
  select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) into v_counts
    from (select status, count(*) n from cryp2bus.leads group by status) s;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) into v_rows from (
    select l.id, l.created_at, l.updated_at, l.status, l.company, l.country, l.name, l.email, l.phone,
           l.contact_channel, l.contact_handle, l.interest, l.monthly_volume, l.asset, l.side,
           l.source, l.form, l.utm_source, l.utm_medium, l.utm_campaign,
           l.assigned_to, a.email as assigned_email, l.invited_at, l.invite_count, l.company_id,
           c.legal_name as linked_company, c.status as linked_company_status,
           (select count(*) from cryp2bus.lead_notes n where n.lead_id = l.id) as notes_count
      from cryp2bus.leads l
      left join public.c2b_admins a on a.user_id = l.assigned_to
      left join public.c2b_companies c on c.id = l.company_id
     where (p_status is null or p_status = '' or p_status = 'all' or l.status = p_status)
       and (p_assignee is null or p_assignee = '' or p_assignee = 'all'
            or (p_assignee = 'me' and l.assigned_to = auth.uid())
            or (p_assignee = 'none' and l.assigned_to is null)
            or l.assigned_to::text = p_assignee)
       and (coalesce(p_search, '') = '' or l.company ilike v_q or l.name ilike v_q or l.email ilike v_q or l.phone ilike v_q or l.country ilike v_q)
     order by l.created_at desc
     limit greatest(1, least(coalesce(p_limit, 500), 5000))
  ) x;
  return jsonb_build_object('rows', v_rows, 'counts', v_counts);
end $$;

create or replace function public.c2b_admin_lead_detail(p_lead uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lead jsonb; v_notes jsonb; v_history jsonb; v_audit jsonb; v_allowed jsonb;
begin
  perform c2b_private.c2b_require_leads_staff();
  select to_jsonb(x) into v_lead from (
    select l.*, a.email as assigned_email, c.legal_name as linked_company, c.status as linked_company_status
      from cryp2bus.leads l
      left join public.c2b_admins a on a.user_id = l.assigned_to
      left join public.c2b_companies c on c.id = l.company_id
     where l.id = p_lead) x;
  if v_lead is null then raise exception 'Lead not found'; end if;
  v_lead := v_lead - 'raw';
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'author_email', n.author_email, 'created_at', n.created_at) order by n.created_at desc), '[]'::jsonb)
    into v_notes from cryp2bus.lead_notes n where n.lead_id = p_lead;
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'from', e.from_status, 'to', e.to_status, 'actor_kind', e.actor_kind,
           'actor_email', u.email, 'note', e.note, 'at', e.at) order by e.at desc, e.id desc), '[]'::jsonb)
    into v_history from public.c2b_state_events e left join auth.users u on u.id = e.actor_id
   where e.entity = 'lead' and e.entity_id = p_lead;
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'action', g.action, 'actor_email', g.actor_email, 'details', g.details, 'at', g.at) order by g.at desc, g.id desc), '[]'::jsonb)
    into v_audit from public.c2b_audit_log g where g.entity = 'lead' and g.entity_id = p_lead;
  select coalesce(jsonb_agg(t.to_status order by t.to_status), '[]'::jsonb) into v_allowed
    from public.c2b_state_transitions t
   where t.entity = 'lead' and t.from_status = v_lead->>'status' and t.actor_kinds && c2b_private.c2b_actor_kinds();
  return jsonb_build_object('lead', v_lead, 'notes', v_notes, 'history', v_history, 'audit', v_audit, 'allowed', v_allowed);
end $$;

create or replace function public.c2b_admin_lead_set_status(p_lead uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cryp2bus.leads; v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  perform c2b_private.c2b_require_leads_staff();
  select * into l from cryp2bus.leads where id = p_lead for update;
  if l.id is null then raise exception 'Lead not found'; end if;
  if p_status is null or p_status = l.status then raise exception 'Choose a different status'; end if;
  if p_status = 'rejected' and (v_note is null or char_length(v_note) < 3) then raise exception 'Give a short reason for rejecting the lead'; end if;
  if v_note is not null then perform set_config('c2b.transition_note', left(v_note, 1000), true); end if;
  update cryp2bus.leads set status = p_status where id = l.id;  -- status guard validates the transition
  perform set_config('c2b.transition_note', '', true);
  perform c2b_private.c2b_audit('lead.status_changed', 'lead', l.id, null, jsonb_build_object('from', l.status, 'to', p_status, 'note', v_note));
  return public.c2b_admin_lead_detail(l.id);
end $$;

create or replace function public.c2b_admin_lead_add_note(p_lead uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_body text := trim(coalesce(p_body, ''));
begin
  perform c2b_private.c2b_require_leads_staff();
  if not exists (select 1 from cryp2bus.leads where id = p_lead) then raise exception 'Lead not found'; end if;
  if char_length(v_body) < 1 then raise exception 'Write a note'; end if;
  if char_length(v_body) > 4000 then raise exception 'The note is too long (4000 characters max)'; end if;
  insert into cryp2bus.lead_notes (lead_id, author_id, author_email, body)
  values (p_lead, auth.uid(), coalesce(auth.jwt()->>'email', ''), v_body);
  perform c2b_private.c2b_audit('lead.note_added', 'lead', p_lead, null, '{}'::jsonb);
  return public.c2b_admin_lead_detail(p_lead);
end $$;

create or replace function public.c2b_admin_lead_assign(p_lead uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cryp2bus.leads;
begin
  perform c2b_private.c2b_require_leads_staff();
  select * into l from cryp2bus.leads where id = p_lead for update;
  if l.id is null then raise exception 'Lead not found'; end if;
  if p_user is not null and not exists (select 1 from public.c2b_admins a where a.user_id = p_user) then
    raise exception 'The assignee must be a back-office staff member';
  end if;
  update cryp2bus.leads set assigned_to = p_user, assigned_at = case when p_user is null then null else now() end where id = l.id;
  perform c2b_private.c2b_audit('lead.assigned', 'lead', l.id, null,
    jsonb_build_object('from', l.assigned_to, 'to', p_user, 'to_email', (select email from public.c2b_admins where user_id = p_user)));
  return public.c2b_admin_lead_detail(l.id);
end $$;

create or replace function public.c2b_admin_lead_staff() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform c2b_private.c2b_require_leads_staff();
  select coalesce(jsonb_agg(jsonb_build_object('user_id', a.user_id, 'email', a.email,
           'roles', (select coalesce(jsonb_agg(s.role order by s.role), '[]'::jsonb) from public.c2b_staff_roles s where s.user_id = a.user_id)) order by a.email), '[]'::jsonb)
    into v from public.c2b_admins a;
  return v;
end $$;

-- One-click invite: status -> invited (from new/contacted), invitation e-mail queued in the outbox.
-- Re-sending to an already invited lead only queues another e-mail. p_link lets an edge function pass a
-- personal sign-in/invite link; without it the e-mail points to the cabinet sign-up page.
create or replace function public.c2b_admin_lead_invite(p_lead uuid, p_link text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cryp2bus.leads; v_email text; v_link text; v_nid bigint;
begin
  perform c2b_private.c2b_require_leads_staff();
  perform c2b_private.c2b_hit('lead_invite', 60, interval '1 hour');
  select * into l from cryp2bus.leads where id = p_lead for update;
  if l.id is null then raise exception 'Lead not found'; end if;
  v_email := lower(trim(coalesce(l.email, '')));
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_email) > 200 then raise exception 'This lead has no valid e-mail address'; end if;
  if l.status not in ('new', 'contacted', 'invited') then
    raise exception 'Only new, contacted or invited leads can be invited to the cabinet';
  end if;
  if exists (select 1 from public.c2b_admins a where lower(a.email) = v_email) then
    raise exception 'This e-mail belongs to a back-office account';
  end if;
  v_link := nullif(trim(coalesce(p_link, '')), '');
  if v_link is not null and (v_link !~ '^https://' or char_length(v_link) > 2000) then raise exception 'Invalid invitation link'; end if;
  v_link := coalesce(v_link, c2b_private.c2b_signup_url());

  if l.status in ('new', 'contacted') then
    perform set_config('c2b.transition_note', 'Invitation to the cabinet queued', true);
    update cryp2bus.leads set status = 'invited' where id = l.id;
    perform set_config('c2b.transition_note', '', true);
  end if;
  update cryp2bus.leads set invited_at = now(), invite_count = invite_count + 1 where id = l.id;

  insert into public.c2b_notifications (audience, to_email, template, subject, body, entity_id)
  values ('invite', v_email, 'lead.invited', 'Your invitation to the Cryp2bus business cabinet',
    'Hello' || coalesce(' ' || nullif(trim(l.name), ''), '') || ',' || E'\n\n'
    || 'Thank you for your interest in Cryp2bus. You are invited to open a business cabinet for'
    || coalesce(' ' || nullif(trim(l.company), ''), ' your company') || '.' || E'\n\n'
    || 'Create your account with this e-mail address: ' || v_link || E'\n\n'
    || 'After signing up you complete the company profile (KYB). Our team will review it and get back to you.',
    l.id)
  returning id into v_nid;
  perform c2b_private.c2b_audit('lead.invited', 'lead', l.id, null, jsonb_build_object('email', v_email, 'notification_id', v_nid, 'from', l.status));
  return public.c2b_admin_lead_detail(l.id) || jsonb_build_object('notification_id', v_nid);
end $$;

-- ======================================================================
-- 5. Privileges
-- ======================================================================
revoke all on all functions in schema c2b_private from public, anon, authenticated;
revoke execute on function public.c2b_admin_leads_list(text, text, text, int), public.c2b_admin_lead_detail(uuid),
  public.c2b_admin_lead_set_status(uuid, text, text), public.c2b_admin_lead_add_note(uuid, text),
  public.c2b_admin_lead_assign(uuid, uuid), public.c2b_admin_lead_staff(), public.c2b_admin_lead_invite(uuid, text) from public, anon;
grant execute on function public.c2b_admin_leads_list(text, text, text, int), public.c2b_admin_lead_detail(uuid),
  public.c2b_admin_lead_set_status(uuid, text, text), public.c2b_admin_lead_add_note(uuid, text),
  public.c2b_admin_lead_assign(uuid, uuid), public.c2b_admin_lead_staff(), public.c2b_admin_lead_invite(uuid, text) to authenticated;

-- ======================================================================
-- 6. Staff adds a lead by hand (phone call, e-mail, event). Also used by e2e fixtures on TEST.
-- ======================================================================
insert into public.c2b_rpc_roles (fn, roles, note) values
  ('c2b_admin_lead_create', '{ops,compliance,admin}', 'Leads: add a lead by hand')
on conflict (fn) do nothing;

create or replace function public.c2b_admin_lead_create(
  p_company text, p_email text, p_name text default '', p_country text default '', p_phone text default '', p_message text default ''
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text := lower(trim(coalesce(p_email, '')));
begin
  perform c2b_private.c2b_require_leads_staff();
  if char_length(trim(coalesce(p_company, ''))) < 2 then raise exception 'Enter the company name'; end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_email) > 200 then raise exception 'Enter a valid e-mail address'; end if;
  insert into cryp2bus.leads (company, email, name, country, phone, message, source, form, raw)
  values (left(trim(p_company), 200), v_email, left(trim(coalesce(p_name, '')), 200), left(trim(coalesce(p_country, '')), 100),
          left(trim(coalesce(p_phone, '')), 50), left(trim(coalesce(p_message, '')), 4000), 'back-office', 'manual',
          jsonb_build_object('created_by', auth.jwt()->>'email'))
  returning id into v_id;
  perform c2b_private.c2b_audit('lead.created', 'lead', v_id, null, jsonb_build_object('email', v_email, 'source', 'back-office'));
  return v_id;
end $$;
revoke execute on function public.c2b_admin_lead_create(text, text, text, text, text, text) from public, anon;
grant execute on function public.c2b_admin_lead_create(text, text, text, text, text, text) to authenticated;
