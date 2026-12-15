-- TEST only (never a migration, never on PROD): removes synthetic e2e / QA data so the back office,
-- the lists and Analytics show the demo set. Matches accounts on reserved test domains only:
-- e2e-*@example.test (Playwright runs) and *@example.invalid (manual QA), older than p_hours.
-- Refuses unless Vault c2b_environment = 'test'. Callable by service_role only (e2e setup/teardown,
-- scripts/test-env/cleanup-e2e.sh). The audit trail of the demo companies is not touched.
create or replace function public.c2b_test_cleanup(p_hours int default 6, p_dry_run boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_env text;
  v_cut timestamptz := now() - make_interval(hours => greatest(coalesce(p_hours, 6), 0));
  v jsonb;
  u uuid;
  v_users int := 0;
  v_users_kept int := 0;
begin
  select decrypted_secret into v_env from vault.decrypted_secrets where name = 'c2b_environment';
  if coalesce(v_env, '') <> 'test' then raise exception 'c2b_test_cleanup runs on TEST only' using errcode = '42501'; end if;

  create temp table if not exists c2b_jc (id uuid primary key) on commit drop;
  create temp table if not exists c2b_ju (id uuid primary key) on commit drop;
  create temp table if not exists c2b_jl (id uuid primary key) on commit drop;
  create temp table if not exists c2b_jo (id uuid primary key) on commit drop;
  create temp table if not exists c2b_jf (id uuid primary key) on commit drop;
  create temp table if not exists c2b_jt (id uuid primary key) on commit drop;
  create temp table if not exists c2b_js (id uuid primary key) on commit drop;
  truncate c2b_jc, c2b_ju, c2b_jl, c2b_jo, c2b_jf, c2b_jt, c2b_js;

  insert into c2b_ju select id from auth.users
   where (email like 'e2e-%@example.test' or email like '%@example.invalid') and created_at < v_cut;
  insert into c2b_jc select id from public.c2b_companies
   where ((owner_email like 'e2e-%@example.test' or owner_email like '%@example.invalid') and created_at < v_cut)
      or owner_id in (select id from c2b_ju)
  on conflict do nothing;
  insert into c2b_jl select id from cryp2bus.leads
   where (email like 'e2e-%@example.test' or email like '%@example.invalid') and created_at < v_cut;
  insert into c2b_jo select id from public.mp_orders where seller_company_id in (select id from c2b_jc);
  insert into c2b_jf select id from public.mp_offers where buyer_company_id in (select id from c2b_jc) or order_id in (select id from c2b_jo);
  insert into c2b_jt select id from public.mp_trades
   where seller_company_id in (select id from c2b_jc) or buyer_company_id in (select id from c2b_jc)
      or order_id in (select id from c2b_jo) or offer_id in (select id from c2b_jf);
  insert into c2b_js select id from public.c2b_screenings where company_id in (select id from c2b_jc);

  v := jsonb_build_object(
    'cutoff', v_cut, 'dry_run', coalesce(p_dry_run, false),
    'companies', (select count(*) from c2b_jc),
    'companies_approved', (select count(*) from public.c2b_companies where id in (select id from c2b_jc) and status = 'approved'),
    'users', (select count(*) from c2b_ju),
    'leads', (select count(*) from c2b_jl),
    'requests', (select count(*) from public.c2b_requests where company_id in (select id from c2b_jc)),
    'support_tickets', (select count(*) from public.c2b_support_tickets where company_id in (select id from c2b_jc)),
    'market_trades', (select count(*) from c2b_jt),
    'market_orders', (select count(*) from c2b_jo),
    'screenings', (select count(*) from c2b_js),
    'notifications', (select count(*) from public.c2b_notifications
                       where company_id in (select id from c2b_jc) or to_email like 'e2e-%@example.test' or to_email like '%@example.invalid'),
    'audit_entries', (select count(*) from public.c2b_audit_log
                       where company_id in (select id from c2b_jc) or actor_id in (select id from c2b_ju)));
  if coalesce(p_dry_run, false) then return v; end if;

  delete from public.mp_movements where trade_id in (select id from c2b_jt);
  delete from public.mp_cases where trade_id in (select id from c2b_jt);
  delete from public.mp_trades where id in (select id from c2b_jt);
  delete from public.mp_offers where id in (select id from c2b_jf);
  delete from public.mp_orders where id in (select id from c2b_jo);
  delete from c2b_private.kyt_jobs where screening_id in (select id from c2b_js) or company_id in (select id from c2b_jc);
  delete from public.c2b_screenings where id in (select id from c2b_js);
  delete from public.c2b_requests where company_id in (select id from c2b_jc);
  delete from public.c2b_notifications
   where company_id in (select id from c2b_jc) or to_email like 'e2e-%@example.test' or to_email like '%@example.invalid';
  delete from public.c2b_audit_log where company_id in (select id from c2b_jc) or actor_id in (select id from c2b_ju);
  delete from public.c2b_state_events where entity_id in (select id from c2b_jl) or company_id in (select id from c2b_jc);
  update cryp2bus.leads set company_id = null where company_id in (select id from c2b_jc) and id not in (select id from c2b_jl);
  delete from cryp2bus.leads where id in (select id from c2b_jl);
  delete from public.c2b_companies where id in (select id from c2b_jc);
  delete from public.c2b_staff_roles where user_id in (select id from c2b_ju);
  delete from public.c2b_admins where user_id in (select id from c2b_ju);
  for u in select id from c2b_ju loop
    begin
      delete from auth.users where id = u;
      v_users := v_users + 1;
    exception when foreign_key_violation then
      v_users_kept := v_users_kept + 1;  -- still referenced by demo data (e.g. a test staff member reviewed it)
    end;
  end loop;
  return v || jsonb_build_object('users_deleted', v_users, 'users_kept_referenced', v_users_kept);
end $$;

revoke all on function public.c2b_test_cleanup(int, boolean) from public, anon, authenticated;
grant execute on function public.c2b_test_cleanup(int, boolean) to service_role;
