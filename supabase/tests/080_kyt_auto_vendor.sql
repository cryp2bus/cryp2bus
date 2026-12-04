-- KYT automatic triggers with a real vendor: jobs queued, checker blocked until the worker stores a result.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', 'a1000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'kyt-client@example.test', '', now(), now(), now(), '{}', '{}');
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('a1c00000-0000-0000-0000-000000000001', 'KYT Client GmbH', 'a1000000-0000-0000-0000-00000000000a', 'kyt-client@example.test', 'approved');
update public.c2b_feature_flags set enabled = true where key = 'kyt_screening';

-- mock provider: screening recorded directly, no job
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, network, address)
values ('a1b00000-0000-0000-0000-000000000001', 'a1c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-00000000000a', 'wallet', 'W1', 'KYT Client GmbH', 'Ethereum (ERC-20)', '0xmockclear000000000000000000000000000001');
do $$ begin
  if (select count(*) from public.c2b_screenings where subject_id = 'a1b00000-0000-0000-0000-000000000001' and provider = 'mock') <> 1 then raise exception 'FAIL: mock screening'; end if;
  if exists (select 1 from c2b_private.kyt_jobs) then raise exception 'FAIL: job for mock'; end if;
end $$;

-- real provider configured in the database
update public.c2b_provider_settings set provider = 'chainalysis', mode = 'sandbox' where kind = 'kyt';
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, network, address)
values ('a1b00000-0000-0000-0000-000000000002', 'a1c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-00000000000a', 'wallet', 'W2', 'KYT Client GmbH', 'Ethereum (ERC-20)', '0xvendor00000000000000000000000000000002');
do $$ declare v_job bigint; v_screening uuid; begin
  select id into v_job from c2b_private.kyt_jobs where subject_id = 'a1b00000-0000-0000-0000-000000000002' and status = 'queued';
  if v_job is null then raise exception 'FAIL: no job queued for vendor'; end if;
  if exists (select 1 from public.c2b_screenings where subject_id = 'a1b00000-0000-0000-0000-000000000002') then raise exception 'FAIL: result invented'; end if;
  if not c2b_private.c2b_screening_blocks('beneficiary', 'a1b00000-0000-0000-0000-000000000002') then raise exception 'FAIL: checker not held while pending'; end if;

  -- worker claims and completes
  perform 1 from public.c2b_kyt_jobs_claim(10) c where c.id = v_job and c.status = 'processing';
  v_screening := public.c2b_kyt_job_complete(v_job, 'chainalysis', 12, 'low', 'clear', '{}', 'ca-ref-1');
  if (select provider from public.c2b_screenings where id = v_screening) <> 'chainalysis' then raise exception 'FAIL: provider stored'; end if;
  if c2b_private.c2b_screening_blocks('beneficiary', 'a1b00000-0000-0000-0000-000000000002') then raise exception 'FAIL: clear result still blocks'; end if;
  if (select status from c2b_private.kyt_jobs where id = v_job) <> 'done' then raise exception 'FAIL: job not done'; end if;
end $$;

-- vendor failure keeps the checker blocked
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, network, address)
values ('a1b00000-0000-0000-0000-000000000003', 'a1c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-00000000000a', 'wallet', 'W3', 'KYT Client GmbH', 'Ethereum (ERC-20)', '0xvendor00000000000000000000000000000003');
do $$ declare v_job bigint; begin
  select id into v_job from c2b_private.kyt_jobs where subject_id = 'a1b00000-0000-0000-0000-000000000003';
  perform public.c2b_kyt_job_fail(v_job, 'vendor timeout');
  if not c2b_private.c2b_screening_blocks('beneficiary', 'a1b00000-0000-0000-0000-000000000003') then raise exception 'FAIL: failed job must block'; end if;
  raise notice 'ok: kyt auto vendor';
end $$;
