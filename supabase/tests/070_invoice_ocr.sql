-- Invoice OCR: flag default off, start checks (flag, company folder), finish stores normalised result.
create function pg_temp.as_user(p_id uuid) returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2', 'email', (select email from auth.users where id = p_id))::text, true);
$$;
create function pg_temp.expect_error(p_sql text, p_state text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'FAIL: % raised % (%), expected %', p_sql, sqlstate, sqlerrm, p_state;
  end;
  raise exception 'FAIL: % did not raise (expected %)', p_sql, p_state;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

do $$ begin
  if (select enabled from public.c2b_feature_flags where key = 'invoice_ocr') is distinct from false then
    raise exception 'FAIL: invoice_ocr flag must exist and default to off';
  end if;
end $$;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values ('f1000000-0000-0000-0000-00000000000a', 'ocr-client@example.test'), ('f2000000-0000-0000-0000-00000000000b', 'ocr-other@example.test')) u(id, email);
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('f1c00000-0000-0000-0000-000000000001', 'OCR Client GmbH', 'f1000000-0000-0000-0000-00000000000a', 'ocr-client@example.test', 'approved'),
  ('f2c00000-0000-0000-0000-000000000002', 'OCR Other GmbH', 'f2000000-0000-0000-0000-00000000000b', 'ocr-other@example.test', 'approved');

set local role authenticated;
select pg_temp.as_user('f1000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select public.c2b_invoice_ocr_start('f1c00000-0000-0000-0000-000000000001/invoice-1.pdf', 'mock')$$, '42501');
reset role;
update public.c2b_feature_flags set enabled = true where key = 'invoice_ocr';
set local role authenticated;
select pg_temp.as_user('f1000000-0000-0000-0000-00000000000a');
-- another company's folder: refused
select pg_temp.expect_error($$select public.c2b_invoice_ocr_start('f2c00000-0000-0000-0000-000000000002/invoice-1.pdf', 'mock')$$, '42501');
do $$ declare e public.c2b_invoice_extractions; begin
  e := public.c2b_invoice_ocr_start('f1c00000-0000-0000-0000-000000000001/invoice-1.pdf', 'mock');
  perform public.c2b_invoice_ocr_finish(e.id, 'done', '{"provider":"mock","invoiceNumber":"INV-1","amount":"100.00","currency":"EUR","iban":"DE89370400440532013000","confidence":"high"}'::jsonb);
end $$;
reset role;
do $$ begin
  if not exists (select 1 from public.c2b_invoice_extractions where status = 'done' and result->>'invoice_number' = 'INV-1' and result->>'amount' = '100.00') then
    raise exception 'FAIL: extraction not stored';
  end if;
  raise notice 'ok: invoice ocr';
end $$;
