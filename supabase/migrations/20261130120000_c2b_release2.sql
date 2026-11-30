-- Cryp2bus cabinet, release 2: beneficiaries, quotes, fee settings (4-eyes), invoices, notifications outbox.

-- ---------- notifications outbox (sent by edge function c2b-notify when email is configured) ----------
create table public.c2b_notifications (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  audience text not null check (audience in ('client', 'admins')),
  to_email text not null,
  template text not null,
  subject text not null,
  body text not null,
  company_id uuid,
  entity_id uuid,
  status text not null default 'queued' check (status in ('queued', 'sent', 'logged', 'failed')),
  processed_at timestamptz,
  error text
);
alter table public.c2b_notifications enable row level security;
create index c2b_notifications_queued_idx on public.c2b_notifications (status, id);

create or replace function public.c2b_notify(p_audience text, p_company uuid, p_template text, p_subject text, p_body text, p_entity uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_audience = 'client' then
    insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
    select 'client', c.owner_email, p_template, p_subject, p_body, p_company, p_entity
      from public.c2b_companies c where c.id = p_company and c.owner_email <> '';
  else
    insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
    select 'admins', a.email, p_template, p_subject, p_body, p_company, p_entity from public.c2b_admins a;
  end if;
end $$;

-- ---------- fee settings with 4-eyes changes ----------
create table public.c2b_fee_settings (
  id int primary key default 1 check (id = 1),
  min_fee_pct numeric(6, 3) not null default 0.5 check (min_fee_pct >= 0 and min_fee_pct <= 10),
  default_fee_pct numeric(6, 3) not null default 0.5 check (default_fee_pct >= 0 and default_fee_pct <= 10),
  default_spread_pct numeric(6, 3) not null default 0 check (default_spread_pct >= 0 and default_spread_pct <= 10),
  quote_validity_minutes int not null default 30 check (quote_validity_minutes between 1 and 1440),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  check (default_fee_pct >= min_fee_pct)
);
insert into public.c2b_fee_settings (id) values (1);
alter table public.c2b_fee_settings enable row level security;

create table public.c2b_fee_changes (
  id uuid primary key default gen_random_uuid(),
  min_fee_pct numeric(6, 3) not null check (min_fee_pct >= 0 and min_fee_pct <= 10),
  default_fee_pct numeric(6, 3) not null check (default_fee_pct >= 0 and default_fee_pct <= 10),
  default_spread_pct numeric(6, 3) not null check (default_spread_pct >= 0 and default_spread_pct <= 10),
  quote_validity_minutes int not null check (quote_validity_minutes between 1 and 1440),
  reason text not null check (char_length(reason) between 5 and 500),
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected', 'withdrawn')),
  proposed_by uuid not null references auth.users(id),
  proposed_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  check (default_fee_pct >= min_fee_pct)
);
alter table public.c2b_fee_changes enable row level security;
create unique index c2b_fee_changes_one_pending on public.c2b_fee_changes ((true)) where status = 'pending';

create policy c2b_fee_settings_select on public.c2b_fee_settings for select to authenticated using (true);
create policy c2b_fee_changes_select on public.c2b_fee_changes for select to authenticated using (public.c2b_is_admin());
create policy c2b_notifications_select on public.c2b_notifications for select to authenticated using (public.c2b_is_admin());

create or replace function public.c2b_admin_propose_fees(p_min numeric, p_default numeric, p_spread numeric, p_validity int, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.c2b_require_admin();
  if p_default < p_min then raise exception 'Default fee cannot be below the minimum fee'; end if;
  if exists (select 1 from public.c2b_fee_changes where status = 'pending') then raise exception 'Another fee change is waiting for approval'; end if;
  insert into public.c2b_fee_changes (min_fee_pct, default_fee_pct, default_spread_pct, quote_validity_minutes, reason, proposed_by)
  values (p_min, p_default, p_spread, p_validity, trim(coalesce(p_reason, '')), auth.uid()) returning id into v_id;
  perform public.c2b_audit('fees.proposed', 'fee_change', v_id, null,
    jsonb_build_object('min_fee_pct', p_min, 'default_fee_pct', p_default, 'default_spread_pct', p_spread, 'quote_validity_minutes', p_validity, 'reason', p_reason));
  perform public.c2b_notify('admins', null, 'fees.proposed', 'Fee change waiting for approval',
    'A fee settings change was proposed and needs a second admin. Open Back office → Fees.', v_id);
  return v_id;
end $$;

create or replace function public.c2b_admin_decide_fees(p_change uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.c2b_fee_changes;
begin
  perform public.c2b_require_admin();
  select * into f from public.c2b_fee_changes where id = p_change for update;
  if f.id is null or f.status <> 'pending' then raise exception 'Nothing to decide'; end if;
  if not p_approve and f.proposed_by = auth.uid() then
    update public.c2b_fee_changes set status = 'withdrawn', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform public.c2b_audit('fees.withdrawn', 'fee_change', f.id, null);
    return;
  end if;
  if f.proposed_by = auth.uid() then raise exception 'A second admin must approve this change' using errcode = '42501'; end if;
  if p_approve then
    update public.c2b_fee_settings set min_fee_pct = f.min_fee_pct, default_fee_pct = f.default_fee_pct, default_spread_pct = f.default_spread_pct,
           quote_validity_minutes = f.quote_validity_minutes, updated_by = auth.uid(), updated_at = now() where id = 1;
    update public.c2b_fee_changes set status = 'applied', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform public.c2b_audit('fees.applied', 'fee_change', f.id, null, to_jsonb(f) - 'id');
  else
    update public.c2b_fee_changes set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform public.c2b_audit('fees.rejected', 'fee_change', f.id, null);
  end if;
end $$;

-- ---------- beneficiaries (wallets / IBANs) ----------
create or replace function public.c2b_iban_valid(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare s text := upper(regexp_replace(coalesce(p, ''), '\s', '', 'g')); r text; ch text; c text; rem int := 0;
begin
  if s !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' then return false; end if;
  r := substr(s, 5) || substr(s, 1, 4);
  for i in 1..length(r) loop
    ch := substr(r, i, 1);
    c := case when ch ~ '[A-Z]' then (ascii(ch) - 55)::text else ch end;
    for j in 1..length(c) loop rem := (rem * 10 + substr(c, j, 1)::int) % 97; end loop;
  end loop;
  return rem = 1;
end $$;

create table public.c2b_beneficiaries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  kind text not null check (kind in ('wallet', 'iban')),
  label text not null check (char_length(label) between 2 and 80),
  holder_name text not null check (char_length(holder_name) between 2 and 200),
  is_own boolean not null default true,
  network text not null default '' check (char_length(network) <= 40),
  address text not null default '' check (char_length(address) <= 200),
  iban text not null default '' check (char_length(iban) <= 34),
  bic text not null default '' check (char_length(bic) <= 11),
  bank_name text not null default '' check (char_length(bank_name) <= 120),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'archived')),
  review_reason text check (char_length(review_reason) <= 1000),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check ((kind = 'wallet' and char_length(address) >= 20 and network <> '') or (kind = 'iban' and public.c2b_iban_valid(iban)))
);
alter table public.c2b_beneficiaries enable row level security;
create index c2b_beneficiaries_company_idx on public.c2b_beneficiaries (company_id, status);

create policy c2b_beneficiaries_select on public.c2b_beneficiaries for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());
-- No insert/update/delete policies: details can never be edited. A change means a new beneficiary and a new review.

create or replace function public.c2b_add_beneficiary(p_kind text, p_label text, p_holder text, p_is_own boolean,
  p_network text default '', p_address text default '', p_iban text default '', p_bic text default '', p_bank text default '')
returns public.c2b_beneficiaries language plpgsql security definer set search_path = '' as $$
declare c public.c2b_companies; b public.c2b_beneficiaries;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into c from public.c2b_companies where owner_id = auth.uid();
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
  perform public.c2b_audit('beneficiary.added', 'beneficiary', b.id, c.id, jsonb_build_object('kind', b.kind, 'label', b.label));
  perform public.c2b_notify('admins', c.id, 'beneficiary.added', 'New beneficiary to review',
    c.legal_name || ' added a ' || case when b.kind = 'iban' then 'bank account' else 'wallet' end || ' (' || b.label || '). Open Back office → Beneficiaries.', b.id);
  return b;
end $$;

create or replace function public.c2b_archive_beneficiary(p_beneficiary uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.c2b_beneficiaries;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into b from public.c2b_beneficiaries where id = p_beneficiary for update;
  if b.id is null or not public.c2b_owns_company(b.company_id::text) then raise exception 'Beneficiary not found'; end if;
  if b.status = 'archived' then return; end if;
  update public.c2b_beneficiaries set status = 'archived' where id = b.id;
  perform public.c2b_audit('beneficiary.archived', 'beneficiary', b.id, b.company_id, jsonb_build_object('label', b.label));
end $$;

create or replace function public.c2b_admin_review_beneficiary(p_beneficiary uuid, p_decision text, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.c2b_beneficiaries;
begin
  perform public.c2b_require_admin();
  select * into b from public.c2b_beneficiaries where id = p_beneficiary for update;
  if b.id is null then raise exception 'Beneficiary not found'; end if;
  if public.c2b_owns_company(b.company_id::text) or b.created_by = auth.uid() then raise exception 'You cannot review your own beneficiary' using errcode = '42501'; end if;
  if b.status <> 'pending' then raise exception 'Only pending beneficiaries can be reviewed'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected'; end if;
  if p_decision = 'rejected' and char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the client a reason (at least 5 characters)'; end if;
  update public.c2b_beneficiaries set status = p_decision, review_reason = nullif(trim(coalesce(p_reason, '')), ''), reviewed_by = auth.uid(), reviewed_at = now() where id = b.id;
  perform public.c2b_audit('beneficiary.' || p_decision, 'beneficiary', b.id, b.company_id, jsonb_build_object('label', b.label, 'reason', p_reason));
  perform public.c2b_notify('client', b.company_id, 'beneficiary.' || p_decision,
    case when p_decision = 'approved' then 'Beneficiary approved: ' || b.label else 'Beneficiary not approved: ' || b.label end,
    case when p_decision = 'approved' then 'You can now use "' || b.label || '" in requests.' else 'Reason: ' || coalesce(p_reason, '') || '. Add corrected details as a new beneficiary.' end, b.id);
end $$;

-- ---------- invoices bucket ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('c2b-invoices', 'c2b-invoices', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg']);

create or replace function public.c2b_company_approved(p_company text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.c2b_companies c where c.id::text = p_company and c.owner_id = auth.uid() and c.status = 'approved');
$$;

create policy c2b_inv_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'c2b-invoices' and public.c2b_company_approved((storage.foldername(name))[1]) and public.c2b_aal_ok());
create policy c2b_inv_select on storage.objects for select to authenticated
  using (bucket_id = 'c2b-invoices' and ((public.c2b_owns_company((storage.foldername(name))[1]) and public.c2b_aal_ok()) or public.c2b_is_admin()));

-- ---------- requests: beneficiary, invoice, quote ----------
alter table public.c2b_requests
  add column beneficiary_id uuid references public.c2b_beneficiaries(id),
  add column invoice_path text,
  add column invoice_name text check (char_length(invoice_name) <= 200),
  add column invoice_number text not null default '' check (char_length(invoice_number) <= 80),
  add column invoice_date date,
  add column quote_rate numeric(30, 10),
  add column quote_fee_pct numeric(6, 3),
  add column quote_spread_pct numeric(6, 3),
  add column quote_price numeric(30, 10),
  add column quote_asset_amount numeric(30, 8),
  add column quote_fiat_amount numeric(30, 2),
  add column quote_fee_amount numeric(30, 2),
  add column quote_total_fiat numeric(30, 2),
  add column quote_valid_until timestamptz,
  add column quoted_by uuid references auth.users(id),
  add column quoted_at timestamptz,
  add column accepted_at timestamptz;
alter table public.c2b_requests drop constraint c2b_requests_status_check;
alter table public.c2b_requests add constraint c2b_requests_status_check
  check (status in ('pending', 'quoted', 'accepted', 'awaiting_confirmation', 'executed', 'rejected', 'cancelled'));

-- Only files not attached to a request can be removed by the client.
create policy c2b_inv_delete on storage.objects for delete to authenticated
  using (bucket_id = 'c2b-invoices' and public.c2b_owns_company((storage.foldername(name))[1]) and public.c2b_aal_ok()
         and not exists (select 1 from public.c2b_requests r where r.invoice_path = name));

drop function public.c2b_create_request(text, text, text, numeric, text, text, text, text, text);

create or replace function public.c2b_create_request(
  p_kind text, p_asset text, p_fiat text, p_amount numeric, p_amount_unit text, p_beneficiary uuid,
  p_note text default '', p_invoice_path text default null, p_invoice_name text default null,
  p_invoice_number text default '', p_invoice_date date default null
) returns public.c2b_requests
language plpgsql security definer set search_path = '' as $$
declare c public.c2b_companies; b public.c2b_beneficiaries; r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into c from public.c2b_companies where owner_id = auth.uid();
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
  perform public.c2b_audit('request.created', 'request', r.id, c.id,
    jsonb_build_object('ref', r.ref, 'kind', r.kind, 'asset', r.asset, 'fiat', r.fiat, 'amount', r.amount, 'unit', r.amount_unit, 'beneficiary', b.label));
  perform public.c2b_notify('admins', c.id, 'request.created', 'New request ' || r.ref,
    c.legal_name || ' sent ' || r.kind || ' ' || trim_scale(r.amount) || ' ' || case when r.amount_unit = 'asset' then r.asset else r.fiat end || '. Quote it in Back office → Requests.', r.id);
  return r;
end $$;

-- Quote maths shared by the quote function (and mirrored in the UI preview).
create or replace function public.c2b_quote_numbers(p_kind text, p_amount numeric, p_unit text, p_rate numeric, p_fee_pct numeric, p_spread_pct numeric,
  out price numeric, out asset_amount numeric, out fiat_amount numeric, out fee_amount numeric, out total_fiat numeric)
language plpgsql immutable set search_path = '' as $$
declare f numeric := p_fee_pct / 100; s numeric := p_spread_pct / 100;
begin
  price := case when p_kind = 'sell' then p_rate * (1 - s) else p_rate * (1 + s) end;
  if p_unit = 'asset' then
    asset_amount := p_amount;
    fiat_amount := round(p_amount * price, 2);
    fee_amount := round(fiat_amount * f, 2);
    total_fiat := case when p_kind = 'sell' then fiat_amount - fee_amount else fiat_amount + fee_amount end;
  elsif p_kind = 'sell' then
    -- client wants this much fiat before fee
    fiat_amount := round(p_amount, 2);
    asset_amount := round(p_amount / price, 8);
    fee_amount := round(fiat_amount * f, 2);
    total_fiat := fiat_amount - fee_amount;
  else
    -- client pays this much fiat in total, fee included
    total_fiat := round(p_amount, 2);
    fiat_amount := round(p_amount / (1 + f), 2);
    fee_amount := total_fiat - fiat_amount;
    asset_amount := round(fiat_amount / price, 8);
  end if;
end $$;

create or replace function public.c2b_admin_quote_request(p_request uuid, p_rate numeric, p_fee_pct numeric, p_spread_pct numeric, p_valid_minutes int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests; fs public.c2b_fee_settings; q record; v_until timestamptz;
begin
  perform public.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot quote your own company''s request' using errcode = '42501'; end if;
  if not (r.status = 'pending' or (r.status = 'quoted' and r.quote_valid_until < now())) then raise exception 'Only pending requests or expired quotes can be quoted'; end if;
  select * into fs from public.c2b_fee_settings where id = 1;
  if p_rate is null or p_rate <= 0 then raise exception 'Enter the rate'; end if;
  if p_fee_pct < fs.min_fee_pct then raise exception 'Fee is below the minimum of % percent', fs.min_fee_pct; end if;
  if p_fee_pct > 10 or p_spread_pct < 0 or p_spread_pct > 10 then raise exception 'Fee and spread must be between 0 and 10%%'; end if;
  select * into q from public.c2b_quote_numbers(r.kind, r.amount, r.amount_unit, p_rate, p_fee_pct, p_spread_pct);
  v_until := now() + make_interval(mins => coalesce(p_valid_minutes, fs.quote_validity_minutes));
  update public.c2b_requests set status = 'quoted', quote_rate = p_rate, quote_fee_pct = p_fee_pct, quote_spread_pct = p_spread_pct,
         quote_price = q.price, quote_asset_amount = q.asset_amount, quote_fiat_amount = q.fiat_amount, quote_fee_amount = q.fee_amount,
         quote_total_fiat = q.total_fiat, quote_valid_until = v_until, quoted_by = auth.uid(), quoted_at = now(), updated_at = now()
   where id = r.id;
  perform public.c2b_audit('request.quoted', 'request', r.id, r.company_id,
    jsonb_build_object('ref', r.ref, 'rate', p_rate, 'fee_pct', p_fee_pct, 'spread_pct', p_spread_pct, 'total_fiat', q.total_fiat, 'valid_until', v_until));
  perform public.c2b_notify('client', r.company_id, 'request.quoted', 'Your quote for ' || r.ref || ' is ready',
    'Open the cabinet to review and accept the quote before ' || to_char(v_until at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC.', r.id);
end $$;

create or replace function public.c2b_accept_quote(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null or not public.c2b_owns_company(r.company_id::text) then raise exception 'Request not found'; end if;
  if r.status <> 'quoted' then raise exception 'There is no quote to accept'; end if;
  if r.quote_valid_until < now() then raise exception 'The quote has expired. We will send a new one.'; end if;
  update public.c2b_requests set status = 'accepted', accepted_at = now(), updated_at = now() where id = r.id;
  perform public.c2b_audit('request.quote_accepted', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'total_fiat', r.quote_total_fiat));
  perform public.c2b_notify('admins', r.company_id, 'request.accepted', 'Quote accepted: ' || r.ref, 'The client accepted the quote. Execute the transfer and record it.', r.id);
end $$;

create or replace function public.c2b_cancel_request(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null or not public.c2b_owns_company(r.company_id::text) then raise exception 'Request not found'; end if;
  if r.status not in ('pending', 'quoted') then raise exception 'Only requests that are not accepted yet can be cancelled'; end if;
  update public.c2b_requests set status = 'cancelled', updated_at = now() where id = r.id;
  perform public.c2b_audit('request.cancelled', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref));
end $$;

create or replace function public.c2b_admin_prepare_execution(p_request uuid, p_tx_reference text, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  perform public.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if r.status <> 'accepted' then raise exception 'Only requests with an accepted quote can be executed'; end if;
  if char_length(trim(coalesce(p_tx_reference, ''))) < 4 then raise exception 'Enter the transaction hash or bank reference'; end if;
  update public.c2b_requests
     set status = 'awaiting_confirmation', tx_reference = trim(p_tx_reference), execution_note = nullif(trim(coalesce(p_note, '')), ''),
         prepared_by = auth.uid(), prepared_at = now(), updated_at = now()
   where id = r.id;
  perform public.c2b_audit('request.execution_recorded', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'tx_reference', trim(p_tx_reference)));
  perform public.c2b_notify('admins', r.company_id, 'request.awaiting_confirmation', 'Second admin needed: ' || r.ref,
    'An execution was recorded and needs confirmation by a different admin.', r.id);
end $$;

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
    perform public.c2b_notify('client', r.company_id, 'request.executed', 'Request ' || r.ref || ' executed',
      'Your request was executed. Reference: ' || r.tx_reference || '. Details are in the cabinet under History.', r.id);
  else
    if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why the execution is sent back'; end if;
    update public.c2b_requests set status = 'accepted', tx_reference = null, execution_note = null,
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
  if r.status not in ('pending', 'quoted', 'accepted') then raise exception 'This request can no longer be rejected'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the client a reason (at least 5 characters)'; end if;
  update public.c2b_requests set status = 'rejected', reject_reason = trim(p_reason), updated_at = now() where id = r.id;
  perform public.c2b_audit('request.rejected', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'reason', p_reason));
  perform public.c2b_notify('client', r.company_id, 'request.rejected', 'Request ' || r.ref || ' was not accepted', 'Reason: ' || trim(p_reason), r.id);
end $$;

create or replace function public.c2b_admin_open_invoice(p_request uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  perform public.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request;
  if r.id is null or r.invoice_path is null then raise exception 'Invoice not found'; end if;
  perform public.c2b_audit('invoice.viewed', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'file', r.invoice_name));
  return r.invoice_path;
end $$;

-- KYB submit / review: add notifications (same logic as release 1).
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
  perform public.c2b_notify('admins', c.id, 'company.submitted', 'KYB to review: ' || c.legal_name, 'A company submitted its KYB application. Open Back office → Companies.', c.id);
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
     set status = p_decision, review_reason = nullif(trim(coalesce(p_reason, '')), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = c.id;
  perform public.c2b_audit('company.' || p_decision, 'company', c.id, c.id, jsonb_build_object('reason', p_reason));
  perform public.c2b_notify('client', c.id, 'company.' || p_decision,
    case when p_decision = 'approved' then 'Your Cryp2bus account is approved' else 'Your Cryp2bus application needs changes' end,
    case when p_decision = 'approved' then 'Your company is approved. Add your wallets and bank accounts, then send requests from the cabinet.'
         else 'Reviewer comment: ' || coalesce(p_reason, '') || '. Update the application in the cabinet and submit it again.' end, c.id);
end $$;

-- ---------- privileges ----------
revoke all on public.c2b_notifications, public.c2b_fee_settings, public.c2b_fee_changes, public.c2b_beneficiaries from anon, public, authenticated;
grant select on public.c2b_notifications, public.c2b_fee_settings, public.c2b_fee_changes, public.c2b_beneficiaries to authenticated;

revoke execute on function public.c2b_notify(text, uuid, text, text, text, uuid) from public, anon, authenticated;
revoke execute on function
  public.c2b_admin_propose_fees(numeric, numeric, numeric, int, text), public.c2b_admin_decide_fees(uuid, boolean),
  public.c2b_iban_valid(text), public.c2b_add_beneficiary(text, text, text, boolean, text, text, text, text, text),
  public.c2b_archive_beneficiary(uuid), public.c2b_admin_review_beneficiary(uuid, text, text), public.c2b_company_approved(text),
  public.c2b_create_request(text, text, text, numeric, text, uuid, text, text, text, text, date),
  public.c2b_quote_numbers(text, numeric, text, numeric, numeric, numeric), public.c2b_admin_quote_request(uuid, numeric, numeric, numeric, int),
  public.c2b_accept_quote(uuid), public.c2b_admin_open_invoice(uuid)
  from public, anon;
grant execute on function
  public.c2b_admin_propose_fees(numeric, numeric, numeric, int, text), public.c2b_admin_decide_fees(uuid, boolean),
  public.c2b_iban_valid(text), public.c2b_add_beneficiary(text, text, text, boolean, text, text, text, text, text),
  public.c2b_archive_beneficiary(uuid), public.c2b_admin_review_beneficiary(uuid, text, text), public.c2b_company_approved(text),
  public.c2b_create_request(text, text, text, numeric, text, uuid, text, text, text, text, date),
  public.c2b_quote_numbers(text, numeric, text, numeric, numeric, numeric), public.c2b_admin_quote_request(uuid, numeric, numeric, numeric, int),
  public.c2b_accept_quote(uuid), public.c2b_admin_open_invoice(uuid)
  to authenticated;
