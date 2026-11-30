-- Cryp2bus client cabinet + back office, release 1.
-- Lives in the shared project for now; every object is prefixed c2b_ so it can be
-- moved to a dedicated EU project unchanged.

-- ---------- helpers ----------
create table public.c2b_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now()
);
alter table public.c2b_admins enable row level security;

create or replace function public.c2b_is_admin_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_admins a where a.user_id = auth.uid());
$$;

-- Admin rights only with a second factor (aal2).
create or replace function public.c2b_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.c2b_is_admin_member() and coalesce(auth.jwt()->>'aal', '') = 'aal2';
$$;

-- If a user enrolled MFA, data is only visible in an aal2 session.
create or replace function public.c2b_aal_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified');
$$;

create table public.c2b_audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_email text,
  actor_role text not null,
  action text not null,
  entity text not null,
  entity_id uuid,
  company_id uuid,
  details jsonb not null default '{}'::jsonb
);
alter table public.c2b_audit_log enable row level security;
create index c2b_audit_log_company_idx on public.c2b_audit_log (company_id, at desc);

create or replace function public.c2b_audit(p_action text, p_entity text, p_entity_id uuid, p_company uuid, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.c2b_audit_log (actor_id, actor_email, actor_role, action, entity, entity_id, company_id, details)
  values (auth.uid(), auth.jwt()->>'email',
          case when public.c2b_is_admin_member() then 'admin' else 'client' end,
          p_action, p_entity, p_entity_id, p_company, coalesce(p_details, '{}'::jsonb));
$$;

-- ---------- companies (KYB) ----------
create table public.c2b_companies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique default auth.uid() references auth.users(id) on delete cascade,
  owner_email text not null default '',
  legal_name text not null check (char_length(legal_name) between 2 and 200),
  registration_number text not null default '' check (char_length(registration_number) <= 64),
  country text not null default '' check (char_length(country) <= 64),
  registered_address text not null default '' check (char_length(registered_address) <= 400),
  business_type text not null default '' check (char_length(business_type) <= 100),
  monthly_volume text not null default '' check (char_length(monthly_volume) <= 100),
  contact_name text not null default '' check (char_length(contact_name) <= 120),
  contact_phone text not null default '' check (char_length(contact_phone) <= 40),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected')),
  review_reason text check (char_length(review_reason) <= 2000),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.c2b_companies enable row level security;

-- Clients may only edit profile fields, and only while draft or rejected.
-- Security invoker on purpose: current_user is 'authenticated' for direct client writes
-- and the function owner when called from the security definer RPCs below.
create or replace function public.c2b_companies_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.owner_id := auth.uid();
      new.owner_email := coalesce(auth.jwt()->>'email', '');
      new.status := 'draft';
      new.review_reason := null; new.reviewed_by := null; new.reviewed_at := null; new.submitted_at := null;
    else
      if old.status not in ('draft', 'rejected') then
        raise exception 'Company profile is locked while under review or approved' using errcode = '42501';
      end if;
      new.id := old.id; new.owner_id := old.owner_id; new.owner_email := old.owner_email;
      new.status := old.status; new.review_reason := old.review_reason; new.reviewed_by := old.reviewed_by;
      new.reviewed_at := old.reviewed_at; new.submitted_at := old.submitted_at; new.created_at := old.created_at;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger c2b_companies_guard before insert or update on public.c2b_companies
for each row execute function public.c2b_companies_guard();

create or replace function public.c2b_owns_company(p_company text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_companies c where c.id::text = p_company and c.owner_id = auth.uid());
$$;

create or replace function public.c2b_company_editable(p_company text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_companies c
                 where c.id::text = p_company and c.owner_id = auth.uid() and c.status in ('draft', 'rejected'));
$$;

create policy c2b_companies_select on public.c2b_companies for select to authenticated
  using ((owner_id = auth.uid() and public.c2b_aal_ok()) or public.c2b_is_admin());
create policy c2b_companies_insert on public.c2b_companies for insert to authenticated
  with check (owner_id = auth.uid() and public.c2b_aal_ok());
create policy c2b_companies_update on public.c2b_companies for update to authenticated
  using (owner_id = auth.uid() and public.c2b_aal_ok()) with check (owner_id = auth.uid());

-- ---------- KYB documents ----------
create table public.c2b_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  doc_type text not null check (doc_type in ('incorporation', 'articles', 'address', 'directors', 'ownership', 'identity', 'funds', 'other')),
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) <= 200),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  mime_type text not null check (mime_type in ('application/pdf', 'image/png', 'image/jpeg')),
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  check (storage_path like company_id::text || '/%')
);
alter table public.c2b_documents enable row level security;
create index c2b_documents_company_idx on public.c2b_documents (company_id);

create policy c2b_documents_select on public.c2b_documents for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());
create policy c2b_documents_insert on public.c2b_documents for insert to authenticated
  with check (public.c2b_company_editable(company_id::text) and uploaded_by = auth.uid() and public.c2b_aal_ok());
create policy c2b_documents_delete on public.c2b_documents for delete to authenticated
  using (public.c2b_company_editable(company_id::text) and public.c2b_aal_ok());

-- Private bucket, EU region (project is eu-central-1). Signed URLs only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('c2b-kyb', 'c2b-kyb', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg']);

create policy c2b_kyb_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'c2b-kyb' and public.c2b_company_editable((storage.foldername(name))[1]) and public.c2b_aal_ok());
create policy c2b_kyb_select on storage.objects for select to authenticated
  using (bucket_id = 'c2b-kyb' and ((public.c2b_owns_company((storage.foldername(name))[1]) and public.c2b_aal_ok()) or public.c2b_is_admin()));
create policy c2b_kyb_delete on storage.objects for delete to authenticated
  using (bucket_id = 'c2b-kyb' and public.c2b_company_editable((storage.foldername(name))[1]) and public.c2b_aal_ok());

-- ---------- deal / payment requests ----------
create table public.c2b_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('C2B-' || upper(substr(md5(gen_random_uuid()::text), 1, 8))),
  company_id uuid not null references public.c2b_companies(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  kind text not null check (kind in ('buy', 'sell', 'payment')),
  asset text not null check (asset in ('BTC', 'ETH', 'USDT', 'USDC')),
  fiat text not null check (fiat in ('EUR', 'USD', 'GBP', 'CHF')),
  amount numeric(30, 8) not null check (amount > 0),
  amount_unit text not null check (amount_unit in ('asset', 'fiat')),
  destination text not null check (char_length(destination) between 5 and 200),
  network text not null default '' check (char_length(network) <= 40),
  beneficiary text not null default '' check (char_length(beneficiary) <= 200),
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'awaiting_confirmation', 'executed', 'rejected', 'cancelled')),
  tx_reference text check (char_length(tx_reference) <= 200),
  execution_note text check (char_length(execution_note) <= 1000),
  prepared_by uuid references auth.users(id),
  prepared_at timestamptz,
  confirmed_by uuid references auth.users(id),
  confirmed_at timestamptz,
  reject_reason text check (char_length(reject_reason) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.c2b_requests enable row level security;
create index c2b_requests_company_idx on public.c2b_requests (company_id, created_at desc);
create index c2b_requests_status_idx on public.c2b_requests (status, created_at desc);

create policy c2b_requests_select on public.c2b_requests for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());
-- No insert/update policies: all writes go through the functions below.

create policy c2b_admins_select on public.c2b_admins for select to authenticated
  using (user_id = auth.uid() or public.c2b_is_admin());
create policy c2b_audit_select on public.c2b_audit_log for select to authenticated
  using (public.c2b_is_admin());

-- ---------- client actions ----------
create or replace function public.c2b_submit_company() returns void
language plpgsql security definer set search_path = '' as $$
declare c public.c2b_companies;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into c from public.c2b_companies where owner_id = auth.uid() for update;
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
  perform public.c2b_audit('company.submitted', 'company', c.id, c.id);
end $$;

create or replace function public.c2b_create_request(
  p_kind text, p_asset text, p_fiat text, p_amount numeric, p_amount_unit text,
  p_destination text, p_network text default '', p_beneficiary text default '', p_note text default ''
) returns public.c2b_requests
language plpgsql security definer set search_path = '' as $$
declare c public.c2b_companies; r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into c from public.c2b_companies where owner_id = auth.uid();
  if c.id is null or c.status <> 'approved' then
    raise exception 'Company must be approved before requests can be made' using errcode = '42501';
  end if;
  insert into public.c2b_requests (company_id, created_by, kind, asset, fiat, amount, amount_unit, destination, network, beneficiary, note)
  values (c.id, auth.uid(), p_kind, p_asset, p_fiat, p_amount, p_amount_unit, trim(p_destination),
          trim(coalesce(p_network, '')), trim(coalesce(p_beneficiary, '')), trim(coalesce(p_note, '')))
  returning * into r;
  perform public.c2b_audit('request.created', 'request', r.id, c.id,
    jsonb_build_object('ref', r.ref, 'kind', r.kind, 'asset', r.asset, 'fiat', r.fiat, 'amount', r.amount, 'unit', r.amount_unit));
  return r;
end $$;

create or replace function public.c2b_cancel_request(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null or not public.c2b_owns_company(r.company_id::text) then raise exception 'Request not found'; end if;
  if r.status <> 'pending' then raise exception 'Only pending requests can be cancelled'; end if;
  update public.c2b_requests set status = 'cancelled', updated_at = now() where id = r.id;
  perform public.c2b_audit('request.cancelled', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref));
end $$;

-- ---------- admin actions (aal2 required, never on own company) ----------
create or replace function public.c2b_require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.c2b_is_admin() then
    raise exception 'Admin with second factor required' using errcode = '42501';
  end if;
end $$;

create or replace function public.c2b_admin_review_company(p_company uuid, p_decision text, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.c2b_companies;
begin
  perform public.c2b_require_admin();
  select * into c from public.c2b_companies where id = p_company for update;
  if c.id is null then raise exception 'Company not found'; end if;
  if c.owner_id = auth.uid() then raise exception 'You cannot review your own company' using errcode = '42501'; end if;
  if c.status <> 'submitted' then raise exception 'Only submitted applications can be reviewed'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected'; end if;
  if p_decision = 'rejected' and char_length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give the client a reason (at least 5 characters)';
  end if;
  update public.c2b_companies
     set status = p_decision, review_reason = nullif(trim(coalesce(p_reason, '')), ''),
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = c.id;
  perform public.c2b_audit('company.' || p_decision, 'company', c.id, c.id, jsonb_build_object('reason', p_reason));
end $$;

create or replace function public.c2b_admin_open_document(p_document uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare d public.c2b_documents;
begin
  perform public.c2b_require_admin();
  select * into d from public.c2b_documents where id = p_document;
  if d.id is null then raise exception 'Document not found'; end if;
  perform public.c2b_audit('document.viewed', 'document', d.id, d.company_id, jsonb_build_object('type', d.doc_type, 'file', d.file_name));
  return d.storage_path;
end $$;

-- Step 1 of 4-eyes: first admin records the manual transaction.
create or replace function public.c2b_admin_prepare_execution(p_request uuid, p_tx_reference text, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  perform public.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if r.status <> 'pending' then raise exception 'Only pending requests can be marked as executed'; end if;
  if char_length(trim(coalesce(p_tx_reference, ''))) < 4 then raise exception 'Enter the transaction hash or bank reference'; end if;
  update public.c2b_requests
     set status = 'awaiting_confirmation', tx_reference = trim(p_tx_reference), execution_note = nullif(trim(coalesce(p_note, '')), ''),
         prepared_by = auth.uid(), prepared_at = now(), updated_at = now()
   where id = r.id;
  perform public.c2b_audit('request.execution_recorded', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'tx_reference', trim(p_tx_reference)));
end $$;

-- Step 2 of 4-eyes: a different admin confirms, or sends it back.
create or replace function public.c2b_admin_confirm_execution(p_request uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  perform public.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'awaiting_confirmation' then raise exception 'Nothing to confirm'; end if;
  if r.prepared_by = auth.uid() then raise exception 'A second admin must confirm this execution' using errcode = '42501'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if p_approve then
    update public.c2b_requests set status = 'executed', confirmed_by = auth.uid(), confirmed_at = now(), updated_at = now() where id = r.id;
    perform public.c2b_audit('request.executed', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'tx_reference', r.tx_reference, 'prepared_by', r.prepared_by));
  else
    if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why the execution is sent back'; end if;
    update public.c2b_requests set status = 'pending', tx_reference = null, execution_note = null,
           prepared_by = null, prepared_at = null, updated_at = now() where id = r.id;
    perform public.c2b_audit('request.execution_returned', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'reason', p_reason, 'tx_reference', r.tx_reference));
  end if;
end $$;

create or replace function public.c2b_admin_reject_request(p_request uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  perform public.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if r.status <> 'pending' then raise exception 'Only pending requests can be rejected'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the client a reason (at least 5 characters)'; end if;
  update public.c2b_requests set status = 'rejected', reject_reason = trim(p_reason), updated_at = now() where id = r.id;
  perform public.c2b_audit('request.rejected', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'reason', p_reason));
end $$;

-- ---------- privileges ----------
revoke all on public.c2b_admins, public.c2b_audit_log, public.c2b_companies, public.c2b_documents, public.c2b_requests from anon, public;
revoke all on public.c2b_admins, public.c2b_audit_log, public.c2b_companies, public.c2b_documents, public.c2b_requests from authenticated;
grant select on public.c2b_admins, public.c2b_audit_log, public.c2b_requests to authenticated;
grant select, insert, update on public.c2b_companies to authenticated;
grant select, insert, delete on public.c2b_documents to authenticated;

revoke execute on function public.c2b_audit(text, text, uuid, uuid, jsonb), public.c2b_companies_guard(), public.c2b_require_admin() from public, anon, authenticated;
revoke execute on function public.c2b_is_admin(), public.c2b_is_admin_member(), public.c2b_aal_ok(), public.c2b_owns_company(text), public.c2b_company_editable(text),
  public.c2b_submit_company(), public.c2b_create_request(text, text, text, numeric, text, text, text, text, text), public.c2b_cancel_request(uuid),
  public.c2b_admin_review_company(uuid, text, text), public.c2b_admin_open_document(uuid), public.c2b_admin_prepare_execution(uuid, text, text),
  public.c2b_admin_confirm_execution(uuid, boolean, text), public.c2b_admin_reject_request(uuid, text) from public, anon;
grant execute on function public.c2b_is_admin(), public.c2b_is_admin_member(), public.c2b_aal_ok(), public.c2b_owns_company(text), public.c2b_company_editable(text),
  public.c2b_submit_company(), public.c2b_create_request(text, text, text, numeric, text, text, text, text, text), public.c2b_cancel_request(uuid),
  public.c2b_admin_review_company(uuid, text, text), public.c2b_admin_open_document(uuid), public.c2b_admin_prepare_execution(uuid, text, text),
  public.c2b_admin_confirm_execution(uuid, boolean, text), public.c2b_admin_reject_request(uuid, text) to authenticated;
