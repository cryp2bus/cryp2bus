-- Cryp2bus release 3: company teams and roles, deal messages and disputes (two-admin resolution),
-- reference market rates, GDPR retention and data export, hardening (private schema, rate limits).

-- ---------- private schema for internal helpers (not reachable through the Data API) ----------
create schema if not exists c2b_private;
revoke all on schema c2b_private from public, anon, authenticated;

alter function public.c2b_require_admin() set schema c2b_private;
alter function public.c2b_request_mode(public.c2b_requests) set schema c2b_private;
alter function public.c2b_companies_guard() set schema c2b_private;
alter function public.c2b_payment_unit_guard() set schema c2b_private;
alter function public.c2b_grant_allowlisted_admin() set schema c2b_private;
drop function public.c2b_audit(text, text, uuid, uuid, jsonb);
drop function public.c2b_notify(text, uuid, text, text, text, uuid);

create or replace function c2b_private.c2b_audit(p_action text, p_entity text, p_entity_id uuid, p_company uuid, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.c2b_audit_log (actor_id, actor_email, actor_role, action, entity, entity_id, company_id, details)
  values (auth.uid(), auth.jwt()->>'email',
          case when auth.uid() is null then 'system' when public.c2b_is_admin_member() then 'admin' else 'client' end,
          p_action, p_entity, p_entity_id, p_company, coalesce(p_details, '{}'::jsonb));
$$;

-- Rate limits for write actions (per user, sliding window).
create table c2b_private.rate_hits (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  action text not null,
  at timestamptz not null default now()
);
create index rate_hits_lookup on c2b_private.rate_hits (user_id, action, at desc);

create or replace function c2b_private.c2b_hit(p_action text, p_max int, p_window interval) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  if (select count(*) from c2b_private.rate_hits h
       where h.user_id = auth.uid() and h.action = p_action and h.at > now() - p_window) >= p_max then
    raise exception 'Too many attempts. Try again later (rate limit)' using errcode = '54000';
  end if;
  insert into c2b_private.rate_hits (user_id, action) values (auth.uid(), p_action);
end $$;

-- ---------- company members and roles ----------
create table public.c2b_members (
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'trader', 'viewer')),
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
alter table public.c2b_members enable row level security;
insert into public.c2b_members (company_id, user_id, email, role, added_by, created_at)
select c.id, c.owner_id, lower(c.owner_email), 'admin', c.owner_id, c.created_at from public.c2b_companies c
on conflict do nothing;

create or replace function c2b_private.c2b_company_owner_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.c2b_members (company_id, user_id, email, role, added_by)
  values (new.id, new.owner_id, lower(new.owner_email), 'admin', new.owner_id) on conflict do nothing;
  return new;
end $$;
create trigger c2b_company_owner_member after insert on public.c2b_companies
  for each row execute function c2b_private.c2b_company_owner_member();

create or replace function c2b_private.c2b_my_company_for(p_roles text[]) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_company uuid; v_role text;
begin
  select m.company_id, m.role into v_company, v_role from public.c2b_members m where m.user_id = auth.uid();
  if v_company is null then raise exception 'Company profile not found'; end if;
  if not (v_role = any (p_roles)) then
    raise exception 'Your role in the company does not allow this action' using errcode = '42501';
  end if;
  return v_company;
end $$;

-- Membership (any role) replaces ownership for read access.
create or replace function public.c2b_owns_company(p_company text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_members m where m.company_id::text = p_company and m.user_id = auth.uid());
$$;

create or replace function public.c2b_member_can(p_company uuid, p_roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_members m where m.company_id = p_company and m.user_id = auth.uid() and m.role = any (p_roles));
$$;

create or replace function public.c2b_has_company() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_members m where m.user_id = auth.uid())
      or exists (select 1 from public.c2b_companies c where c.owner_id = auth.uid());
$$;

create or replace function public.c2b_company_editable(p_company text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_members m join public.c2b_companies c on c.id = m.company_id
                 where c.id::text = p_company and m.user_id = auth.uid() and m.role = 'admin' and c.status in ('draft', 'rejected'));
$$;

create or replace function public.c2b_company_approved(p_company text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_members m join public.c2b_companies c on c.id = m.company_id
                 where c.id::text = p_company and m.user_id = auth.uid() and m.role in ('admin', 'trader') and c.status = 'approved');
$$;

drop policy c2b_companies_select on public.c2b_companies;
drop policy c2b_companies_insert on public.c2b_companies;
drop policy c2b_companies_update on public.c2b_companies;
create policy c2b_companies_select on public.c2b_companies for select to authenticated
  using (((owner_id = auth.uid() or public.c2b_owns_company(id::text)) and public.c2b_aal_ok()) or public.c2b_is_admin());
create policy c2b_companies_insert on public.c2b_companies for insert to authenticated
  with check (owner_id = auth.uid() and public.c2b_aal_ok() and not public.c2b_has_company());
create policy c2b_companies_update on public.c2b_companies for update to authenticated
  using (public.c2b_member_can(id, array['admin']) and public.c2b_aal_ok()) with check (public.c2b_member_can(id, array['admin']));

create policy c2b_members_select on public.c2b_members for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());

create table public.c2b_invites (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  company_name text not null,
  email text not null check (email = lower(email) and char_length(email) between 5 and 200),
  role text not null check (role in ('admin', 'trader', 'viewer')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked', 'expired')),
  invited_by uuid references auth.users(id) on delete set null,
  invited_by_email text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  decided_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null
);
alter table public.c2b_invites enable row level security;
create unique index c2b_invites_one_pending on public.c2b_invites (company_id, email) where status = 'pending';
create index c2b_invites_email on public.c2b_invites (email) where status = 'pending';
create policy c2b_invites_select on public.c2b_invites for select to authenticated
  using ((public.c2b_member_can(company_id, array['admin']) and public.c2b_aal_ok())
      or (status = 'pending' and email = lower(coalesce(auth.jwt()->>'email', '')))
      or public.c2b_is_admin());

alter table public.c2b_notifications drop constraint c2b_notifications_audience_check;
alter table public.c2b_notifications add constraint c2b_notifications_audience_check check (audience in ('client', 'admins', 'invite'));

-- Client emails go to every member of the company except the person who acted.
create or replace function c2b_private.c2b_notify(p_audience text, p_company uuid, p_template text, p_subject text, p_body text, p_entity uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_audience = 'client' then
    insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
    select 'client', m.email, p_template, p_subject, p_body, p_company, p_entity
      from public.c2b_members m where m.company_id = p_company and m.email <> '' and m.user_id is distinct from auth.uid();
  else
    insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
    select 'admins', a.email, p_template, p_subject, p_body, p_company, p_entity from public.c2b_admins a
     where a.user_id is distinct from auth.uid();
  end if;
end $$;

create or replace function public.c2b_invite_member(p_email text, p_role text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_company uuid; c public.c2b_companies; v_email text := lower(trim(coalesce(p_email, ''))); v_id uuid;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  v_company := c2b_private.c2b_my_company_for(array['admin']);
  perform c2b_private.c2b_hit('invite', 20, interval '1 day');
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_email) > 200 then raise exception 'Enter a valid email address'; end if;
  if p_role is null or p_role not in ('admin', 'trader', 'viewer') then raise exception 'Choose a role'; end if;
  if exists (select 1 from public.c2b_members m where m.company_id = v_company and m.email = v_email) then
    raise exception 'This person is already a member';
  end if;
  if exists (select 1 from public.c2b_invites i where i.company_id = v_company and i.email = v_email and i.status = 'pending') then
    raise exception 'An invitation to this email is already pending';
  end if;
  if (select count(*) from public.c2b_members m where m.company_id = v_company)
     + (select count(*) from public.c2b_invites i where i.company_id = v_company and i.status = 'pending') >= 25 then
    raise exception 'A company can have up to 25 members';
  end if;
  select * into c from public.c2b_companies where id = v_company;
  insert into public.c2b_invites (company_id, company_name, email, role, invited_by, invited_by_email)
  values (v_company, c.legal_name, v_email, p_role, auth.uid(), coalesce(auth.jwt()->>'email', ''))
  returning id into v_id;
  insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
  values ('invite', v_email, 'member.invited', 'You are invited to join ' || c.legal_name || ' on Cryp2bus',
    coalesce(auth.jwt()->>'email', 'A colleague') || ' invited you to the ' || c.legal_name || ' business account on Cryp2bus as '
    || p_role || '. Create an account with this email address at https://cryp2bus.com/app/signup (or sign in), then accept the invitation in the cabinet. The invitation expires in 7 days.',
    v_company, v_id);
  perform c2b_private.c2b_audit('member.invited', 'invite', v_id, v_company, jsonb_build_object('email', v_email, 'role', p_role));
  return v_id;
end $$;

create or replace function public.c2b_revoke_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.c2b_invites;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into i from public.c2b_invites where id = p_invite for update;
  if i.id is null or not public.c2b_member_can(i.company_id, array['admin']) then raise exception 'Invitation not found' using errcode = '42501'; end if;
  if i.status <> 'pending' then raise exception 'This invitation is no longer pending'; end if;
  update public.c2b_invites set status = 'revoked', decided_at = now() where id = i.id;
  perform c2b_private.c2b_audit('member.invite_revoked', 'invite', i.id, i.company_id, jsonb_build_object('email', i.email));
end $$;

create or replace function public.c2b_accept_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.c2b_invites;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into i from public.c2b_invites where id = p_invite for update;
  if i.id is null or i.email <> lower(coalesce(auth.jwt()->>'email', '')) then raise exception 'Invitation not found' using errcode = '42501'; end if;
  if i.status <> 'pending' or i.expires_at < now() then raise exception 'This invitation is no longer valid. Ask for a new one.'; end if;
  if exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is null) then raise exception 'Confirm your email first'; end if;
  if public.c2b_is_admin_member() then raise exception 'Back-office accounts cannot join client companies' using errcode = '42501'; end if;
  if public.c2b_has_company() then raise exception 'This account already belongs to a company. Use a separate account for each company.'; end if;
  insert into public.c2b_members (company_id, user_id, email, role, added_by) values (i.company_id, auth.uid(), i.email, i.role, i.invited_by);
  update public.c2b_invites set status = 'accepted', decided_at = now(), accepted_by = auth.uid() where id = i.id;
  perform c2b_private.c2b_audit('member.joined', 'member', auth.uid(), i.company_id, jsonb_build_object('email', i.email, 'role', i.role));
  perform c2b_private.c2b_notify('client', i.company_id, 'member.joined', 'New team member: ' || i.email,
    i.email || ' accepted the invitation and joined as ' || i.role || '. Manage the team in the cabinet under Team.', auth.uid());
end $$;

create or replace function public.c2b_decline_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.c2b_invites;
begin
  select * into i from public.c2b_invites where id = p_invite for update;
  if i.id is null or i.email <> lower(coalesce(auth.jwt()->>'email', '')) then raise exception 'Invitation not found' using errcode = '42501'; end if;
  if i.status <> 'pending' then return; end if;
  update public.c2b_invites set status = 'declined', decided_at = now() where id = i.id;
  perform c2b_private.c2b_audit('member.invite_declined', 'invite', i.id, i.company_id, jsonb_build_object('email', i.email));
end $$;

create or replace function public.c2b_set_member_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_company uuid; m public.c2b_members;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  v_company := c2b_private.c2b_my_company_for(array['admin']);
  select * into m from public.c2b_members where company_id = v_company and user_id = p_user for update;
  if m.user_id is null then raise exception 'Member not found'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own role' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('admin', 'trader', 'viewer') then raise exception 'Choose a role'; end if;
  if p_role <> 'admin' and exists (select 1 from public.c2b_companies c where c.id = v_company and c.owner_id = p_user) then
    raise exception 'The person who opened the account always stays an admin' using errcode = '42501';
  end if;
  if m.role = p_role then return; end if;
  update public.c2b_members set role = p_role where company_id = v_company and user_id = p_user;
  perform c2b_private.c2b_audit('member.role_changed', 'member', p_user, v_company, jsonb_build_object('email', m.email, 'from', m.role, 'to', p_role));
end $$;

create or replace function public.c2b_remove_member(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.c2b_members; v_owner boolean;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into m from public.c2b_members where user_id = p_user for update;
  if m.user_id is null then raise exception 'Member not found' using errcode = '42501'; end if;
  v_owner := exists (select 1 from public.c2b_companies c where c.id = m.company_id and c.owner_id = p_user);
  if p_user = auth.uid() then
    if v_owner then raise exception 'The person who opened the account cannot leave it' using errcode = '42501'; end if;
  else
    if not public.c2b_member_can(m.company_id, array['admin']) then raise exception 'Member not found' using errcode = '42501'; end if;
    if v_owner then raise exception 'The person who opened the account cannot be removed' using errcode = '42501'; end if;
  end if;
  delete from public.c2b_members where user_id = p_user;
  perform c2b_private.c2b_audit(case when p_user = auth.uid() then 'member.left' else 'member.removed' end, 'member', p_user, m.company_id,
    jsonb_build_object('email', m.email, 'role', m.role));
end $$;

-- ---------- messages and disputes per deal ----------
alter table public.c2b_requests add column cancel_reason text check (char_length(cancel_reason) <= 200);

create table public.c2b_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.c2b_requests(id) on delete cascade,
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_email text not null default '',
  side text not null check (side in ('client', 'operator')),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
alter table public.c2b_messages enable row level security;
create index c2b_messages_request_idx on public.c2b_messages (request_id, created_at);
create policy c2b_messages_select on public.c2b_messages for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());

create or replace function public.c2b_post_message(p_request uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests; v_side text; v_body text := trim(coalesce(p_body, '')); v_id uuid;
begin
  select * into r from public.c2b_requests where id = p_request;
  if r.id is null then raise exception 'Request not found' using errcode = '42501'; end if;
  if public.c2b_is_admin() and not public.c2b_owns_company(r.company_id::text) then
    v_side := 'operator';
  elsif public.c2b_member_can(r.company_id, array['admin', 'trader']) and public.c2b_aal_ok() then
    v_side := 'client';
  else
    raise exception 'Request not found' using errcode = '42501';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 4000 then raise exception 'Write a message (up to 4000 characters)'; end if;
  perform c2b_private.c2b_hit('message', 30, interval '1 hour');
  insert into public.c2b_messages (request_id, company_id, author_id, author_email, side, body)
  values (r.id, r.company_id, auth.uid(), coalesce(auth.jwt()->>'email', ''), v_side, v_body) returning id into v_id;
  if v_side = 'client' then
    perform c2b_private.c2b_notify('admins', r.company_id, 'message.client', 'New message on ' || r.ref,
      'The client wrote about ' || r.ref || '. Open Back office → Requests → ' || r.ref || '.', r.id);
  else
    perform c2b_private.c2b_notify('client', r.company_id, 'message.operator', 'New message about ' || r.ref,
      'Our team replied about request ' || r.ref || '. Open the cabinet to read it.', r.id);
  end if;
  return v_id;
end $$;

create table public.c2b_disputes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.c2b_requests(id) on delete cascade,
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  opened_by uuid references auth.users(id) on delete set null,
  opened_by_email text not null default '',
  reason text not null check (char_length(reason) between 10 and 4000),
  status text not null default 'open' check (status in ('open', 'resolution_proposed', 'resolved', 'withdrawn')),
  proposed_outcome text check (proposed_outcome in ('client_favour', 'no_error')),
  proposed_note text check (char_length(proposed_note) <= 4000),
  proposed_by uuid references auth.users(id) on delete set null,
  proposed_at timestamptz,
  outcome text check (outcome in ('client_favour', 'no_error')),
  resolution_note text check (char_length(resolution_note) <= 4000),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.c2b_disputes enable row level security;
create unique index c2b_disputes_one_active on public.c2b_disputes (request_id) where status in ('open', 'resolution_proposed');
create policy c2b_disputes_select on public.c2b_disputes for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());

create or replace function public.c2b_open_dispute(p_request uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests; v_id uuid; v_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null or not public.c2b_member_can(r.company_id, array['admin', 'trader']) then raise exception 'Request not found' using errcode = '42501'; end if;
  if not (r.status in ('accepted', 'awaiting_confirmation') or (r.status = 'executed' and coalesce(r.confirmed_at, r.updated_at) > now() - interval '90 days')) then
    raise exception 'A dispute can be opened for accepted deals and for executed deals within 90 days';
  end if;
  if char_length(v_reason) < 10 then raise exception 'Describe the problem (at least 10 characters)'; end if;
  if exists (select 1 from public.c2b_disputes d where d.request_id = r.id and d.status in ('open', 'resolution_proposed')) then
    raise exception 'A dispute for this request is already open';
  end if;
  perform c2b_private.c2b_hit('dispute', 5, interval '1 day');
  insert into public.c2b_disputes (request_id, company_id, opened_by, opened_by_email, reason)
  values (r.id, r.company_id, auth.uid(), coalesce(auth.jwt()->>'email', ''), left(v_reason, 4000)) returning id into v_id;
  perform c2b_private.c2b_audit('dispute.opened', 'dispute', v_id, r.company_id, jsonb_build_object('ref', r.ref));
  perform c2b_private.c2b_notify('admins', r.company_id, 'dispute.opened', 'Dispute opened: ' || r.ref,
    'The client opened a dispute about ' || r.ref || '. Resolution needs two admins. Open Back office → Disputes.', v_id);
  return v_id;
end $$;

create or replace function public.c2b_withdraw_dispute(p_dispute uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.c2b_disputes;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into d from public.c2b_disputes where id = p_dispute for update;
  if d.id is null or not public.c2b_member_can(d.company_id, array['admin', 'trader']) then raise exception 'Dispute not found' using errcode = '42501'; end if;
  if d.status not in ('open', 'resolution_proposed') then raise exception 'This dispute is already closed'; end if;
  update public.c2b_disputes set status = 'withdrawn', updated_at = now() where id = d.id;
  perform c2b_private.c2b_audit('dispute.withdrawn', 'dispute', d.id, d.company_id);
  perform c2b_private.c2b_notify('admins', d.company_id, 'dispute.withdrawn', 'Dispute withdrawn', 'The client withdrew a dispute.', d.id);
end $$;

create or replace function public.c2b_admin_propose_resolution(p_dispute uuid, p_outcome text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.c2b_disputes;
begin
  perform c2b_private.c2b_require_admin();
  select * into d from public.c2b_disputes where id = p_dispute for update;
  if d.id is null then raise exception 'Dispute not found'; end if;
  if public.c2b_owns_company(d.company_id::text) then raise exception 'You cannot handle your own company''s dispute' using errcode = '42501'; end if;
  if d.status <> 'open' then raise exception 'Only open disputes can get a proposed resolution'; end if;
  if p_outcome is null or p_outcome not in ('client_favour', 'no_error') then raise exception 'Choose the outcome'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 10 then raise exception 'Explain the resolution (at least 10 characters)'; end if;
  update public.c2b_disputes set status = 'resolution_proposed', proposed_outcome = p_outcome, proposed_note = trim(p_note),
         proposed_by = auth.uid(), proposed_at = now(), updated_at = now() where id = d.id;
  perform c2b_private.c2b_audit('dispute.resolution_proposed', 'dispute', d.id, d.company_id, jsonb_build_object('outcome', p_outcome));
  perform c2b_private.c2b_notify('admins', d.company_id, 'dispute.resolution_proposed', 'Second admin needed: dispute resolution',
    'A resolution was proposed and needs approval by a different admin. Open Back office → Disputes.', d.id);
end $$;

create or replace function public.c2b_admin_decide_resolution(p_dispute uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.c2b_disputes; r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into d from public.c2b_disputes where id = p_dispute for update;
  if d.id is null then raise exception 'Dispute not found'; end if;
  if public.c2b_owns_company(d.company_id::text) then raise exception 'You cannot handle your own company''s dispute' using errcode = '42501'; end if;
  if d.status <> 'resolution_proposed' then raise exception 'There is no proposed resolution'; end if;
  select * into r from public.c2b_requests where id = d.request_id;
  if p_approve then
    if d.proposed_by = auth.uid() then raise exception 'A second admin must approve the resolution' using errcode = '42501'; end if;
    update public.c2b_disputes set status = 'resolved', outcome = d.proposed_outcome, resolution_note = d.proposed_note,
           resolved_by = auth.uid(), resolved_at = now(), updated_at = now() where id = d.id;
    perform c2b_private.c2b_audit('dispute.resolved', 'dispute', d.id, d.company_id,
      jsonb_build_object('ref', r.ref, 'outcome', d.proposed_outcome, 'proposed_by', d.proposed_by));
    perform c2b_private.c2b_notify('client', d.company_id, 'dispute.resolved', 'Dispute resolved: ' || r.ref,
      'Your dispute about ' || r.ref || ' is resolved. Open the cabinet to read the decision.', d.id);
  else
    if d.proposed_by <> auth.uid() and char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why the proposal is sent back'; end if;
    update public.c2b_disputes set status = 'open', proposed_outcome = null, proposed_note = null, proposed_by = null, proposed_at = null,
           updated_at = now() where id = d.id;
    perform c2b_private.c2b_audit(case when d.proposed_by = auth.uid() then 'dispute.proposal_withdrawn' else 'dispute.proposal_returned' end,
      'dispute', d.id, d.company_id, jsonb_build_object('ref', r.ref, 'reason', p_reason));
  end if;
end $$;

-- ---------- reference market rates (public data: Kraken mid prices, ECB reference FX) ----------
create table public.c2b_rates (
  asset text not null,
  fiat text not null,
  price numeric(24, 8) not null check (price > 0),
  source text not null,
  fetched_at timestamptz not null default now(),
  primary key (asset, fiat)
);
alter table public.c2b_rates enable row level security;
create policy c2b_rates_select on public.c2b_rates for select to authenticated using (true);

-- ---------- GDPR: retention and data export ----------
create table c2b_private.storage_purge (
  id bigint generated always as identity primary key,
  bucket text not null,
  path text not null,
  queued_at timestamptz not null default now(),
  attempts int not null default 0,
  last_error text,
  unique (bucket, path)
);
create table c2b_private.retention_runs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  details jsonb not null
);

create or replace function c2b_private.c2b_purge_company(p_company uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into c2b_private.storage_purge (bucket, path)
  select o.bucket_id, o.name from storage.objects o
   where o.bucket_id in ('c2b-kyb', 'c2b-invoices') and o.name like p_company::text || '/%'
  on conflict do nothing;
  delete from public.c2b_companies where id = p_company;
end $$;

create or replace function c2b_private.c2b_retention_run() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb := '{}'::jsonb; n int; rec record;
begin
  -- 1. Unfinished requests close automatically: no quote within 30 days, or a quote expired 7+ days ago.
  n := 0;
  for rec in
    update public.c2b_requests set status = 'cancelled', cancel_reason = 'expired', updated_at = now()
     where (status = 'pending' and created_at < now() - interval '30 days')
        or (status = 'quoted' and quote_valid_until < now() - interval '7 days')
    returning id, company_id, ref
  loop
    n := n + 1;
    perform c2b_private.c2b_audit('request.expired', 'request', rec.id, rec.company_id, jsonb_build_object('ref', rec.ref));
    perform c2b_private.c2b_notify('client', rec.company_id, 'request.expired', 'Request ' || rec.ref || ' was closed',
      'The request had no activity and was closed automatically. Send a new request from the cabinet when you are ready.', rec.id);
  end loop;
  v := v || jsonb_build_object('requests_expired', n);

  -- 2. Cancelled requests are deleted 180 days after closing (invoice files too).
  insert into c2b_private.storage_purge (bucket, path)
  select 'c2b-invoices', r.invoice_path from public.c2b_requests r
   where r.status = 'cancelled' and r.updated_at < now() - interval '180 days' and r.invoice_path is not null
  on conflict do nothing;
  delete from public.c2b_requests where status = 'cancelled' and updated_at < now() - interval '180 days';
  get diagnostics n = row_count; v := v || jsonb_build_object('cancelled_requests_deleted', n);

  -- 3. Onboarding never finished: draft companies with no activity for 180 days.
  n := 0;
  for rec in
    select c.id from public.c2b_companies c
     where c.status = 'draft'
       and greatest(c.updated_at, coalesce((select max(d.created_at) from public.c2b_documents d where d.company_id = c.id), c.updated_at)) < now() - interval '180 days'
       and not exists (select 1 from public.c2b_requests r where r.company_id = c.id)
  loop
    perform c2b_private.c2b_purge_company(rec.id); n := n + 1;
  end loop;
  v := v || jsonb_build_object('draft_companies_deleted', n);

  -- 4. AML record keeping ends: executed / rejected deals and rejected applications older than 5 years.
  insert into c2b_private.storage_purge (bucket, path)
  select 'c2b-invoices', r.invoice_path from public.c2b_requests r
   where r.status in ('executed', 'rejected') and r.updated_at < now() - interval '5 years' and r.invoice_path is not null
  on conflict do nothing;
  delete from public.c2b_requests where status in ('executed', 'rejected') and updated_at < now() - interval '5 years';
  get diagnostics n = row_count; v := v || jsonb_build_object('old_deals_deleted', n);
  n := 0;
  for rec in
    select c.id from public.c2b_companies c
     where c.status = 'rejected' and c.updated_at < now() - interval '5 years'
       and not exists (select 1 from public.c2b_requests r where r.company_id = c.id)
  loop
    perform c2b_private.c2b_purge_company(rec.id); n := n + 1;
  end loop;
  v := v || jsonb_build_object('rejected_companies_deleted', n);
  delete from public.c2b_audit_log where at < now() - interval '5 years';
  get diagnostics n = row_count; v := v || jsonb_build_object('audit_entries_deleted', n);

  -- 5. Housekeeping.
  update public.c2b_invites set status = 'expired', decided_at = now() where status = 'pending' and expires_at < now();
  get diagnostics n = row_count; v := v || jsonb_build_object('invites_expired', n);
  delete from public.c2b_invites where status <> 'pending' and created_at < now() - interval '90 days';
  delete from public.c2b_notifications where status <> 'queued' and created_at < now() - interval '90 days';
  get diagnostics n = row_count; v := v || jsonb_build_object('emails_deleted', n);
  delete from c2b_private.rate_hits where at < now() - interval '2 days';
  delete from c2b_private.retention_runs where at < now() - interval '1 year';

  insert into c2b_private.retention_runs (details) values (v);
  perform c2b_private.c2b_audit('retention.run', 'system', null, null, v);
  return v;
end $$;

create or replace function c2b_private.c2b_company_export(p_company uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'format', 'cryp2bus-company-export/1',
    'exported_at', now(),
    'company', (select to_jsonb(c) - 'reviewed_by' - 'owner_id' from public.c2b_companies c where c.id = p_company),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('email', m.email, 'role', m.role, 'joined_at', m.created_at) order by m.created_at), '[]'::jsonb)
                  from public.c2b_members m where m.company_id = p_company),
    'invitations', (select coalesce(jsonb_agg(jsonb_build_object('email', i.email, 'role', i.role, 'status', i.status, 'invited_by', i.invited_by_email,
                    'created_at', i.created_at) order by i.created_at), '[]'::jsonb) from public.c2b_invites i where i.company_id = p_company),
    'kyb_documents', (select coalesce(jsonb_agg(jsonb_build_object('type', d.doc_type, 'file_name', d.file_name, 'size_bytes', d.size_bytes,
                      'uploaded_at', d.created_at) order by d.created_at), '[]'::jsonb) from public.c2b_documents d where d.company_id = p_company),
    'beneficiaries', (select coalesce(jsonb_agg(to_jsonb(b) - 'reviewed_by' - 'created_by' - 'company_id' order by b.created_at), '[]'::jsonb)
                      from public.c2b_beneficiaries b where b.company_id = p_company),
    'requests', (select coalesce(jsonb_agg(to_jsonb(r) - 'created_by' - 'prepared_by' - 'confirmed_by' - 'quoted_by' - 'company_id' order by r.created_at), '[]'::jsonb)
                 from public.c2b_requests r where r.company_id = p_company),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('request', r.ref, 'from', case when m.side = 'client' then m.author_email else 'Cryp2bus team' end,
                 'body', m.body, 'at', m.created_at) order by m.created_at), '[]'::jsonb)
                 from public.c2b_messages m join public.c2b_requests r on r.id = m.request_id where m.company_id = p_company),
    'disputes', (select coalesce(jsonb_agg(jsonb_build_object('request', r.ref, 'opened_by', d.opened_by_email, 'reason', d.reason, 'status', d.status,
                 'outcome', d.outcome, 'resolution', d.resolution_note, 'opened_at', d.created_at, 'resolved_at', d.resolved_at) order by d.created_at), '[]'::jsonb)
                 from public.c2b_disputes d join public.c2b_requests r on r.id = d.request_id where d.company_id = p_company),
    'activity', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action,
                 'by', case when a.actor_role = 'client' then a.actor_email when a.actor_role = 'system' then 'system' else 'Cryp2bus team' end) order by a.at), '[]'::jsonb)
                 from public.c2b_audit_log a where a.company_id = p_company)
  );
$$;

create or replace function public.c2b_export_company() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_company uuid;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  v_company := c2b_private.c2b_my_company_for(array['admin']);
  perform c2b_private.c2b_hit('export', 5, interval '1 day');
  perform c2b_private.c2b_audit('company.exported', 'company', v_company, v_company);
  return c2b_private.c2b_company_export(v_company);
end $$;

create or replace function public.c2b_admin_export_company(p_company uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform c2b_private.c2b_require_admin();
  if not exists (select 1 from public.c2b_companies where id = p_company) then raise exception 'Company not found'; end if;
  perform c2b_private.c2b_hit('admin_export', 30, interval '1 day');
  perform c2b_private.c2b_audit('company.exported_by_admin', 'company', p_company, p_company);
  return c2b_private.c2b_company_export(p_company);
end $$;

create or replace function public.c2b_request_erasure(p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare v_company uuid; c public.c2b_companies;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  v_company := c2b_private.c2b_my_company_for(array['admin']);
  perform c2b_private.c2b_hit('erasure', 3, interval '1 day');
  select * into c from public.c2b_companies where id = v_company;
  perform c2b_private.c2b_audit('company.erasure_requested', 'company', v_company, v_company, jsonb_build_object('note', left(trim(coalesce(p_note, '')), 1000)));
  perform c2b_private.c2b_notify('admins', v_company, 'company.erasure_requested', 'Data deletion request: ' || c.legal_name,
    'The client asked to delete its data. Records under AML retention are kept for 5 years; delete the rest and reply within one month.', v_company);
end $$;
-- ---------- existing functions: membership roles, private helpers, rate limits (generated from the live definitions) ----------
CREATE OR REPLACE FUNCTION public.c2b_accept_quote(p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null or not public.c2b_member_can(r.company_id, array['admin', 'trader']) then raise exception 'Request not found'; end if;
  if r.status <> 'quoted' then raise exception 'There is no quote to accept'; end if;
  if r.quote_valid_until < now() then raise exception 'The quote has expired. We will send a new one.'; end if;
  update public.c2b_requests set status = 'accepted', accepted_at = now(), updated_at = now() where id = r.id;
  perform c2b_private.c2b_audit('request.quote_accepted', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'total_fiat', r.quote_total_fiat));
  perform c2b_private.c2b_notify('admins', r.company_id, 'request.accepted', 'Quote accepted: ' || r.ref, 'The client accepted the quote. Execute the transfer and record it.', r.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_add_beneficiary(p_kind text, p_label text, p_holder text, p_is_own boolean, p_network text DEFAULT ''::text, p_address text DEFAULT ''::text, p_iban text DEFAULT ''::text, p_bic text DEFAULT ''::text, p_bank text DEFAULT ''::text)
 RETURNS c2b_beneficiaries
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.c2b_companies; b public.c2b_beneficiaries;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  perform c2b_private.c2b_hit('beneficiary', 10, interval '1 day');
  select * into c from public.c2b_companies where id = c2b_private.c2b_my_company_for(array['admin']);
  if c.id is null or c.status <> 'approved' then raise exception 'Company must be approved first' using errcode = '42501'; end if;
  if (select count(*) from public.c2b_beneficiaries where company_id = c.id and status = 'pending') >= 10 then
    raise exception 'Too many beneficiaries waiting for review';
  end if;
  insert into public.c2b_beneficiaries (company_id, kind, label, holder_name, is_own, network, address, iban, bic, bank_name, created_by)
  values (c.id, p_kind, trim(p_label), trim(p_holder), coalesce(p_is_own, true),
          case when p_kind = 'wallet' then trim(coalesce(p_network, '')) else '' end,
          case when p_kind = 'wallet' then trim(coalesce(p_address, '')) else '' end,
          case when p_kind = 'iban' then upper(regexp_replace(coalesce(p_iban, ''), '\s', '', 'g')) else '' end,
          case when p_kind = 'iban' then upper(trim(coalesce(p_bic, ''))) else '' end,
          case when p_kind = 'iban' then trim(coalesce(p_bank, '')) else '' end,
          auth.uid())
  returning * into b;
  perform c2b_private.c2b_audit('beneficiary.added', 'beneficiary', b.id, c.id, jsonb_build_object('kind', b.kind, 'label', b.label));
  perform c2b_private.c2b_notify('admins', c.id, 'beneficiary.added', 'New beneficiary to review',
    c.legal_name || ' added a ' || case when b.kind = 'iban' then 'bank account' else 'wallet' end || ' (' || b.label || '). Open Back office → Beneficiaries.', b.id);
  return b;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_confirm_execution(p_request uuid, p_approve boolean, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'awaiting_confirmation' then raise exception 'Nothing to confirm'; end if;
  if r.prepared_by = auth.uid() then raise exception 'A second admin must confirm this execution' using errcode = '42501'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if p_approve then
    update public.c2b_requests set status = 'executed', confirmed_by = auth.uid(), confirmed_at = now(), updated_at = now() where id = r.id;
    perform c2b_private.c2b_audit('request.executed', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'tx_reference', r.tx_reference, 'prepared_by', r.prepared_by));
    perform c2b_private.c2b_notify('client', r.company_id, 'request.executed', 'Request ' || r.ref || ' executed',
      'Your request was executed. Reference: ' || r.tx_reference || '. Details are in the cabinet under History.', r.id);
  else
    if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why the execution is sent back'; end if;
    update public.c2b_requests set status = 'accepted', tx_reference = null, execution_note = null,
           prepared_by = null, prepared_at = null, updated_at = now() where id = r.id;
    perform c2b_private.c2b_audit('request.execution_returned', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'reason', p_reason, 'tx_reference', r.tx_reference));
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_decide_fees(p_change uuid, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f public.c2b_fee_changes;
begin
  perform c2b_private.c2b_require_admin();
  select * into f from public.c2b_fee_changes where id = p_change for update;
  if f.id is null or f.status <> 'pending' then raise exception 'Nothing to decide'; end if;
  if not p_approve and f.proposed_by = auth.uid() then
    update public.c2b_fee_changes set status = 'withdrawn', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform c2b_private.c2b_audit('fees.withdrawn', 'fee_change', f.id, null);
    return;
  end if;
  if f.proposed_by = auth.uid() then raise exception 'A second admin must approve this change' using errcode = '42501'; end if;
  if p_approve then
    update public.c2b_fee_settings set min_fee_pct = f.min_fee_pct, default_fee_pct = f.default_fee_pct, default_spread_pct = f.default_spread_pct,
           quote_validity_minutes = f.quote_validity_minutes, updated_by = auth.uid(), updated_at = now() where id = 1;
    update public.c2b_fee_changes set status = 'applied', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform c2b_private.c2b_audit('fees.applied', 'fee_change', f.id, null, to_jsonb(f) - 'id');
  else
    update public.c2b_fee_changes set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform c2b_private.c2b_audit('fees.rejected', 'fee_change', f.id, null);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_open_document(p_document uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.c2b_documents;
begin
  perform c2b_private.c2b_require_admin();
  select * into d from public.c2b_documents where id = p_document;
  if d.id is null then raise exception 'Document not found'; end if;
  perform c2b_private.c2b_audit('document.viewed', 'document', d.id, d.company_id, jsonb_build_object('type', d.doc_type, 'file', d.file_name));
  return d.storage_path;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_open_invoice(p_request uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request;
  if r.id is null or r.invoice_path is null then raise exception 'Invoice not found'; end if;
  perform c2b_private.c2b_audit('invoice.viewed', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'file', r.invoice_name));
  return r.invoice_path;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_prepare_execution(p_request uuid, p_tx_reference text, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if r.status <> 'accepted' then raise exception 'Only requests with an accepted quote can be executed'; end if;
  if char_length(trim(coalesce(p_tx_reference, ''))) < 4 then raise exception 'Enter the transaction hash or bank reference'; end if;
  update public.c2b_requests
     set status = 'awaiting_confirmation', tx_reference = trim(p_tx_reference), execution_note = nullif(trim(coalesce(p_note, '')), ''),
         prepared_by = auth.uid(), prepared_at = now(), updated_at = now()
   where id = r.id;
  perform c2b_private.c2b_audit('request.execution_recorded', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'tx_reference', trim(p_tx_reference)));
  perform c2b_private.c2b_notify('admins', r.company_id, 'request.awaiting_confirmation', 'Second admin needed: ' || r.ref,
    'An execution was recorded and needs confirmation by a different admin.', r.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_propose_fees(p_min numeric, p_default numeric, p_spread numeric, p_validity integer, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid;
begin
  perform c2b_private.c2b_require_admin();
  if p_default < p_min then raise exception 'Default fee cannot be below the minimum fee'; end if;
  if exists (select 1 from public.c2b_fee_changes where status = 'pending') then raise exception 'Another fee change is waiting for approval'; end if;
  insert into public.c2b_fee_changes (min_fee_pct, default_fee_pct, default_spread_pct, quote_validity_minutes, reason, proposed_by)
  values (p_min, p_default, p_spread, p_validity, trim(coalesce(p_reason, '')), auth.uid()) returning id into v_id;
  perform c2b_private.c2b_audit('fees.proposed', 'fee_change', v_id, null,
    jsonb_build_object('min_fee_pct', p_min, 'default_fee_pct', p_default, 'default_spread_pct', p_spread, 'quote_validity_minutes', p_validity, 'reason', p_reason));
  perform c2b_private.c2b_notify('admins', null, 'fees.proposed', 'Fee change waiting for approval',
    'A fee settings change was proposed and needs a second admin. Open Back office → Fees.', v_id);
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_quote_request(p_request uuid, p_rate numeric, p_fee_pct numeric, p_spread_pct numeric, p_valid_minutes integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests; fs public.c2b_fee_settings; q record; v_until timestamptz;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot quote your own company''s request' using errcode = '42501'; end if;
  if not (r.status = 'pending' or (r.status = 'quoted' and r.quote_valid_until < now())) then raise exception 'Only pending requests or expired quotes can be quoted'; end if;
  select * into fs from public.c2b_fee_settings where id = 1;
  if p_rate is null or p_rate <= 0 then raise exception 'Enter the rate'; end if;
  if p_fee_pct < fs.min_fee_pct then raise exception 'Fee is below the minimum of % percent', fs.min_fee_pct; end if;
  if p_fee_pct > 10 or p_spread_pct < 0 or p_spread_pct > 10 then raise exception 'Fee and spread must be between 0 and 10%%'; end if;
  select * into q from public.c2b_quote_numbers(c2b_private.c2b_request_mode(r), r.amount, r.amount_unit, p_rate, p_fee_pct, p_spread_pct);
  v_until := now() + make_interval(mins => coalesce(p_valid_minutes, fs.quote_validity_minutes));
  update public.c2b_requests set status = 'quoted', quote_rate = p_rate, quote_fee_pct = p_fee_pct, quote_spread_pct = p_spread_pct,
         quote_price = q.price, quote_asset_amount = q.asset_amount, quote_fiat_amount = q.fiat_amount, quote_fee_amount = q.fee_amount,
         quote_total_fiat = q.total_fiat, quote_valid_until = v_until, quoted_by = auth.uid(), quoted_at = now(), updated_at = now()
   where id = r.id;
  perform c2b_private.c2b_audit('request.quoted', 'request', r.id, r.company_id,
    jsonb_build_object('ref', r.ref, 'rate', p_rate, 'fee_pct', p_fee_pct, 'spread_pct', p_spread_pct, 'total_fiat', q.total_fiat, 'valid_until', v_until));
  perform c2b_private.c2b_notify('client', r.company_id, 'request.quoted', 'Your quote for ' || r.ref || ' is ready',
    'Open the cabinet to review and accept the quote before ' || to_char(v_until at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC.', r.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_reject_request(p_request uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if r.status not in ('pending', 'quoted', 'accepted') then raise exception 'This request can no longer be rejected'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the client a reason (at least 5 characters)'; end if;
  update public.c2b_requests set status = 'rejected', reject_reason = trim(p_reason), updated_at = now() where id = r.id;
  perform c2b_private.c2b_audit('request.rejected', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'reason', p_reason));
  perform c2b_private.c2b_notify('client', r.company_id, 'request.rejected', 'Request ' || r.ref || ' was not accepted', 'Reason: ' || trim(p_reason), r.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_review_beneficiary(p_beneficiary uuid, p_decision text, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.c2b_beneficiaries;
begin
  perform c2b_private.c2b_require_admin();
  select * into b from public.c2b_beneficiaries where id = p_beneficiary for update;
  if b.id is null then raise exception 'Beneficiary not found'; end if;
  if public.c2b_owns_company(b.company_id::text) or b.created_by = auth.uid() then raise exception 'You cannot review your own beneficiary' using errcode = '42501'; end if;
  if b.status <> 'pending' then raise exception 'Only pending beneficiaries can be reviewed'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected'; end if;
  if p_decision = 'rejected' and char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the client a reason (at least 5 characters)'; end if;
  update public.c2b_beneficiaries set status = p_decision, review_reason = nullif(trim(coalesce(p_reason, '')), ''), reviewed_by = auth.uid(), reviewed_at = now() where id = b.id;
  perform c2b_private.c2b_audit('beneficiary.' || p_decision, 'beneficiary', b.id, b.company_id, jsonb_build_object('label', b.label, 'reason', p_reason));
  perform c2b_private.c2b_notify('client', b.company_id, 'beneficiary.' || p_decision,
    case when p_decision = 'approved' then 'Beneficiary approved: ' || b.label else 'Beneficiary not approved: ' || b.label end,
    case when p_decision = 'approved' then 'You can now use "' || b.label || '" in requests.' else 'Reason: ' || coalesce(p_reason, '') || '. Add corrected details as a new beneficiary.' end, b.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_review_company(p_company uuid, p_decision text, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.c2b_companies;
begin
  perform c2b_private.c2b_require_admin();
  select * into c from public.c2b_companies where id = p_company for update;
  if c.id is null then raise exception 'Company not found'; end if;
  if public.c2b_owns_company(c.id::text) then raise exception 'You cannot review your own company' using errcode = '42501'; end if;
  if c.status <> 'submitted' then raise exception 'Only submitted applications can be reviewed'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected'; end if;
  if p_decision = 'rejected' and char_length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give the client a reason (at least 5 characters)';
  end if;
  update public.c2b_companies
     set status = p_decision, review_reason = nullif(trim(coalesce(p_reason, '')), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = c.id;
  perform c2b_private.c2b_audit('company.' || p_decision, 'company', c.id, c.id, jsonb_build_object('reason', p_reason));
  perform c2b_private.c2b_notify('client', c.id, 'company.' || p_decision,
    case when p_decision = 'approved' then 'Your Cryp2bus account is approved' else 'Your Cryp2bus application needs changes' end,
    case when p_decision = 'approved' then 'Your company is approved. Add your wallets and bank accounts, then send requests from the cabinet.'
         else 'Reviewer comment: ' || coalesce(p_reason, '') || '. Update the application in the cabinet and submit it again.' end, c.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_archive_beneficiary(p_beneficiary uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.c2b_beneficiaries;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into b from public.c2b_beneficiaries where id = p_beneficiary for update;
  if b.id is null or not public.c2b_member_can(b.company_id, array['admin']) then raise exception 'Beneficiary not found'; end if;
  if b.status = 'archived' then return; end if;
  update public.c2b_beneficiaries set status = 'archived' where id = b.id;
  perform c2b_private.c2b_audit('beneficiary.archived', 'beneficiary', b.id, b.company_id, jsonb_build_object('label', b.label));
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_cancel_request(p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null or not public.c2b_member_can(r.company_id, array['admin', 'trader']) then raise exception 'Request not found'; end if;
  if r.status not in ('pending', 'quoted') then raise exception 'Only requests that are not accepted yet can be cancelled'; end if;
  update public.c2b_requests set status = 'cancelled', cancel_reason = 'client', updated_at = now() where id = r.id;
  perform c2b_private.c2b_audit('request.cancelled', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref));
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_create_request(p_kind text, p_asset text, p_fiat text, p_amount numeric, p_amount_unit text, p_beneficiary uuid, p_note text DEFAULT ''::text, p_invoice_path text DEFAULT NULL::text, p_invoice_name text DEFAULT NULL::text, p_invoice_number text DEFAULT ''::text, p_invoice_date date DEFAULT NULL::date)
 RETURNS c2b_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.c2b_companies; b public.c2b_beneficiaries; r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  perform c2b_private.c2b_hit('request', 20, interval '1 hour');
  select * into c from public.c2b_companies where id = c2b_private.c2b_my_company_for(array['admin', 'trader']);
  if c.id is null or c.status <> 'approved' then raise exception 'Company must be approved before requests can be made' using errcode = '42501'; end if;
  select * into b from public.c2b_beneficiaries where id = p_beneficiary and company_id = c.id;
  if b.id is null or b.status <> 'approved' then raise exception 'Choose an approved beneficiary' using errcode = '42501'; end if;
  if p_kind = 'buy' and b.kind <> 'wallet' then raise exception 'Buying crypto needs a receiving wallet'; end if;
  if p_kind = 'sell' and b.kind <> 'iban' then raise exception 'Selling crypto needs a bank account for the payout'; end if;
  if p_kind = 'payment' then
    if p_invoice_path is null then raise exception 'Attach the invoice'; end if;
    if p_invoice_path not like c.id::text || '/%'
       or not exists (select 1 from storage.objects o where o.bucket_id = 'c2b-invoices' and o.name = p_invoice_path) then
      raise exception 'Invoice file not found';
    end if;
    if exists (select 1 from public.c2b_requests x where x.invoice_path = p_invoice_path) then raise exception 'This invoice file is already attached to a request'; end if;
  elsif p_invoice_path is not null then
    raise exception 'Invoices can only be attached to supplier payments';
  end if;
  insert into public.c2b_requests (company_id, created_by, kind, asset, fiat, amount, amount_unit, destination, network, beneficiary, note,
                                   beneficiary_id, invoice_path, invoice_name, invoice_number, invoice_date)
  values (c.id, auth.uid(), p_kind, p_asset, p_fiat, p_amount, p_amount_unit,
          case when b.kind = 'iban' then b.iban else b.address end, b.network, b.holder_name, trim(coalesce(p_note, '')),
          b.id, p_invoice_path, left(p_invoice_name, 200), trim(coalesce(p_invoice_number, '')), p_invoice_date)
  returning * into r;
  perform c2b_private.c2b_audit('request.created', 'request', r.id, c.id,
    jsonb_build_object('ref', r.ref, 'kind', r.kind, 'asset', r.asset, 'fiat', r.fiat, 'amount', r.amount, 'unit', r.amount_unit, 'beneficiary', b.label));
  perform c2b_private.c2b_notify('admins', c.id, 'request.created', 'New request ' || r.ref,
    c.legal_name || ' sent ' || r.kind || ' ' || trim_scale(r.amount) || ' ' || case when r.amount_unit = 'asset' then r.asset else r.fiat end || '. Quote it in Back office → Requests.', r.id);
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_submit_company()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.c2b_companies;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into c from public.c2b_companies where id = c2b_private.c2b_my_company_for(array['admin']) for update;
  if c.id is null then raise exception 'Company profile not found'; end if;
  if c.status not in ('draft', 'rejected') then raise exception 'Already submitted'; end if;
  if char_length(c.registration_number) < 2 or c.country = '' or char_length(c.registered_address) < 5
     or c.business_type = '' or c.monthly_volume = '' or char_length(c.contact_name) < 2 then
    raise exception 'Complete all company fields before submitting';
  end if;
  if (select count(distinct doc_type) from public.c2b_documents d
      where d.company_id = c.id and d.doc_type in ('incorporation', 'articles', 'address', 'directors', 'ownership', 'identity', 'funds')) < 7 then
    raise exception 'Upload every required document before submitting';
  end if;
  update public.c2b_companies set status = 'submitted', submitted_at = now(), review_reason = null where id = c.id;
  perform c2b_private.c2b_audit('company.submitted', 'company', c.id, c.id);
  perform c2b_private.c2b_notify('admins', c.id, 'company.submitted', 'KYB to review: ' || c.legal_name, 'A company submitted its KYB application. Open Back office → Companies.', c.id);
end $function$;

-- ---------- privileges ----------
revoke all on all functions in schema c2b_private from public, anon, authenticated;
revoke all on all tables in schema c2b_private from public, anon, authenticated;
alter default privileges in schema c2b_private revoke execute on functions from public;

revoke all on public.c2b_members, public.c2b_invites, public.c2b_messages, public.c2b_disputes, public.c2b_rates from public, anon, authenticated;
grant select on public.c2b_members, public.c2b_invites, public.c2b_messages, public.c2b_disputes, public.c2b_rates to authenticated;

revoke execute on function public.c2b_member_can(uuid, text[]), public.c2b_has_company(), public.c2b_invite_member(text, text),
  public.c2b_revoke_invite(uuid), public.c2b_accept_invite(uuid), public.c2b_decline_invite(uuid), public.c2b_set_member_role(uuid, text),
  public.c2b_remove_member(uuid), public.c2b_post_message(uuid, text), public.c2b_open_dispute(uuid, text), public.c2b_withdraw_dispute(uuid),
  public.c2b_admin_propose_resolution(uuid, text, text), public.c2b_admin_decide_resolution(uuid, boolean, text),
  public.c2b_export_company(), public.c2b_admin_export_company(uuid), public.c2b_request_erasure(text) from public, anon;
grant execute on function public.c2b_member_can(uuid, text[]), public.c2b_has_company(), public.c2b_invite_member(text, text),
  public.c2b_revoke_invite(uuid), public.c2b_accept_invite(uuid), public.c2b_decline_invite(uuid), public.c2b_set_member_role(uuid, text),
  public.c2b_remove_member(uuid), public.c2b_post_message(uuid, text), public.c2b_open_dispute(uuid, text), public.c2b_withdraw_dispute(uuid),
  public.c2b_admin_propose_resolution(uuid, text, text), public.c2b_admin_decide_resolution(uuid, boolean, text),
  public.c2b_export_company(), public.c2b_admin_export_company(uuid), public.c2b_request_erasure(text) to authenticated;

-- ---------- scheduled jobs ----------
-- Retention runs daily at 03:15 UTC. The c2b-cron edge function (rates + storage purge) runs every 15 minutes;
-- it authenticates with a shared secret kept in Vault ('c2b_cron_secret') and in the function secret C2B_CRON_SECRET.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('c2b-retention', '15 3 * * *', $$select c2b_private.c2b_retention_run()$$);
select cron.schedule('c2b-cron', '*/15 * * * *', $$select net.http_post(
  url := 'https://kcctcxoqtairukyjxblm.supabase.co/functions/v1/c2b-cron',
  headers := jsonb_build_object('Content-Type', 'application/json',
    'x-c2b-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'c2b_cron_secret')),
  body := '{}'::jsonb, timeout_milliseconds := 20000)$$);
