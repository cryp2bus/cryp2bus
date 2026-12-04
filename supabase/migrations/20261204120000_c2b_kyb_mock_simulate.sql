-- Phase 5c: TEST sandbox simulator as a staff RPC (no edge-to-edge HTTP hop).
-- Only when the KYB provider is 'mock' and the project marks itself as TEST in Vault secret
-- 'c2b_environment' = 'test'. PROD never has this secret, so the simulator refuses there.
create or replace function public.c2b_admin_kyb_simulate(p_company uuid, p_outcome text) returns text
language plpgsql security definer set search_path = '' as $$
declare k public.c2b_kyb_cases; v_env text; v_status text; v_verdict text; v_labels text[];
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  select decrypted_secret into v_env from vault.decrypted_secrets where name = 'c2b_environment';
  if coalesce(v_env, '') <> 'test' then
    raise exception 'The provider simulator is available only on TEST' using errcode = '42501';
  end if;
  if p_outcome not in ('green', 'red', 'retry') then raise exception 'Outcome must be green, red or retry'; end if;
  select * into k from public.c2b_kyb_cases where company_id = p_company order by created_at desc limit 1;
  if k.id is null then raise exception 'No provider case for this company'; end if;
  if k.provider <> 'mock' then raise exception 'Simulation is available only with the mock provider'; end if;
  v_status := 'completed';
  v_verdict := p_outcome;
  v_labels := case p_outcome when 'red' then array['COMPANY_NOT_FOUND'] when 'retry' then array['DOCUMENT_PAGE_MISSING'] else '{}' end;
  return c2b_private.c2b_kyb_apply_provider_event('mock', 'sim-' || gen_random_uuid()::text, k.applicant_id, v_status, v_verdict, v_labels,
    jsonb_build_object('type', 'applicantReviewed', 'reviewStatus', 'completed', 'sandboxMode', true, 'simulated_by_staff', true), true);
end $$;
revoke execute on function public.c2b_admin_kyb_simulate(uuid, text) from public, anon;
grant execute on function public.c2b_admin_kyb_simulate(uuid, text) to authenticated;
