-- Notification polish: readable amounts, the acting admin is not notified about their own action.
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

create or replace function public.c2b_notify(p_audience text, p_company uuid, p_template text, p_subject text, p_body text, p_entity uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_audience = 'client' then
    insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
    select 'client', c.owner_email, p_template, p_subject, p_body, p_company, p_entity
      from public.c2b_companies c where c.id = p_company and c.owner_email <> '';
  else
    insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
    select 'admins', a.email, p_template, p_subject, p_body, p_company, p_entity from public.c2b_admins a
     where a.user_id is distinct from auth.uid();
  end if;
end $$;
