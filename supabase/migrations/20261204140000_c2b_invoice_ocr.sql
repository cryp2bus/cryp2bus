-- Invoice OCR adapter (ADR 0006 style: provider-agnostic, mock first).
-- The client uploads an invoice (PDF / PNG / JPG) in the request form; the edge function c2b-invoice-ocr
-- reads it through one adapter (_shared/invoice_ocr.ts: mock = local PDF text layer, azure = Azure AI
-- Document Intelligence prebuilt invoice) and stores the normalised suggestion here. The client reviews
-- the suggestion and confirms; nothing is submitted automatically.
-- Feature flag 'invoice_ocr': OFF by default (PROD unchanged). Switched on only in TEST (by SQL, outside migrations).

insert into public.c2b_feature_flags (key, enabled, description) values
  ('invoice_ocr', false, 'Read uploaded invoices and suggest amount, currency, beneficiary, IBAN / wallet in the request form. Off by default.')
on conflict (key) do nothing;


create table public.c2b_invoice_extractions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  created_by uuid default auth.uid(),
  invoice_path text not null check (char_length(invoice_path) between 3 and 300),
  provider text not null check (provider in ('mock', 'azure')),
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index c2b_invoice_extractions_company_idx on public.c2b_invoice_extractions (company_id, created_at desc);
alter table public.c2b_invoice_extractions enable row level security;
create policy c2b_invoice_extractions_read on public.c2b_invoice_extractions for select to authenticated
  using ((public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()) or public.c2b_is_admin());
revoke all on public.c2b_invoice_extractions from public, anon, authenticated;
grant select on public.c2b_invoice_extractions to authenticated;

-- Start: flag on, caller is a member of the company that owns the storage folder, rate limit.
create or replace function public.c2b_invoice_ocr_start(p_path text, p_provider text default 'mock') returns public.c2b_invoice_extractions
language plpgsql security definer set search_path = '' as $$
declare v_company uuid; v_folder text := (storage.foldername(p_path))[1]; e public.c2b_invoice_extractions;
begin
  if not public.c2b_feature_enabled('invoice_ocr') then
    raise exception 'Invoice reading is not available' using errcode = '42501';
  end if;
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  if v_folder is null or v_folder !~ '^[0-9a-f-]{36}$' then raise exception 'Invoice file not found' using errcode = '42501'; end if;
  v_company := v_folder::uuid;
  if not public.c2b_owns_company(v_company::text) then raise exception 'Invoice file not found' using errcode = '42501'; end if;
  if p_provider not in ('mock', 'azure') then raise exception 'Unknown provider'; end if;
  perform c2b_private.c2b_hit('invoice_ocr', 30, interval '1 hour');
  insert into public.c2b_invoice_extractions (company_id, invoice_path, provider) values (v_company, p_path, p_provider) returning * into e;
  return e;
end $$;

create or replace function public.c2b_invoice_ocr_finish(p_id uuid, p_status text, p_result jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.c2b_invoice_extractions;
begin
  select * into e from public.c2b_invoice_extractions where id = p_id for update;
  if e.id is null or e.created_by is distinct from auth.uid() then raise exception 'Extraction not found' using errcode = '42501'; end if;
  if p_status not in ('done', 'failed') then raise exception 'Bad status'; end if;
  update public.c2b_invoice_extractions
     set status = p_status, finished_at = now(),
         result = jsonb_strip_nulls(jsonb_build_object(
           'provider', p_result->>'provider', 'invoice_number', left(p_result->>'invoiceNumber', 80), 'invoice_date', left(p_result->>'invoiceDate', 10),
           'amount', left(p_result->>'amount', 40), 'currency', left(p_result->>'currency', 10), 'beneficiary', left(p_result->>'beneficiary', 200),
           'iban', left(p_result->>'iban', 40), 'bic', left(p_result->>'bic', 20), 'wallet', left(p_result->>'wallet', 120),
           'confidence', p_result->>'confidence', 'note', left(p_result->>'note', 300), 'error', left(p_result->>'error', 200)))
   where id = e.id;
end $$;

revoke execute on function public.c2b_invoice_ocr_start(text, text), public.c2b_invoice_ocr_finish(uuid, text, jsonb) from public, anon;
grant execute on function public.c2b_invoice_ocr_start(text, text), public.c2b_invoice_ocr_finish(uuid, text, jsonb) to authenticated;
