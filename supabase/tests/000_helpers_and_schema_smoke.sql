-- Smoke test of the existing schema (releases 1-3): every c2b_ table has RLS on,
-- c2b_private is not reachable by API roles. Runs inside a rolled-back transaction.
do $$
declare n int;
begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'public' and c.relkind = 'r' and c.relname like 'c2b\_%' and not c.relrowsecurity;
  if n > 0 then raise exception 'FAIL: % public c2b_ tables without RLS', n; end if;
  if has_schema_privilege('anon', 'c2b_private', 'USAGE') or has_schema_privilege('authenticated', 'c2b_private', 'USAGE') then
    raise exception 'FAIL: c2b_private is reachable by API roles';
  end if;
  if not exists (select 1 from pg_class where relname = 'leads' and relnamespace = 'cryp2bus'::regnamespace) then
    raise exception 'FAIL: cryp2bus.leads missing';
  end if;
  raise notice 'ok: schema smoke';
end $$;
