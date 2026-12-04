-- Phase 5b: staff RPC used by the c2b-compliance edge function to store a normalised KYT result
-- produced by a provider adapter (mock or real). Staff role compliance/admin required in the database.
create or replace function public.c2b_service_record_screening(
  p_subject_type text, p_subject_id uuid, p_company uuid, p_check_type text,
  p_address text, p_tx text, p_asset text, p_network text,
  p_provider text, p_risk_score int, p_risk_level text, p_result text, p_categories text[], p_external_ref text
) returns public.c2b_screenings
language plpgsql security definer set search_path = '' as $$
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  if p_provider not in ('mock', 'chainalysis', 'elliptic') then raise exception 'Unknown provider'; end if;
  return c2b_private.c2b_record_screening(p_subject_type, p_subject_id, p_company, p_check_type, p_address, p_tx, p_asset, p_network,
    p_provider, p_risk_score, p_risk_level, p_result, p_categories, p_external_ref);
end $$;
revoke execute on function public.c2b_service_record_screening(text, uuid, uuid, text, text, text, text, text, text, int, text, text, text[], text) from public, anon;
grant execute on function public.c2b_service_record_screening(text, uuid, uuid, text, text, text, text, text, text, int, text, text, text[], text) to authenticated;
