-- Sumsub: link an inbound provider event to the company's open KYB case by externalUserId when the
-- case does not carry the real Sumsub applicant id yet (the applicantCreated webhook can arrive
-- before c2b-compliance stores the applicant id, or the case was opened earlier by the mock flow).
-- Only cases whose company id equals externalUserId and whose applicant id is still a placeholder
-- (or a mock applicant) are linked. Service role / postgres only, as before.

create or replace function c2b_private.c2b_kyb_apply_provider_event(
  p_provider text, p_event_id text, p_applicant_id text, p_status text, p_verdict text,
  p_labels text[] default '{}', p_payload jsonb default '{}'::jsonb, p_signature_ok boolean default true
) returns text
language plpgsql security definer set search_path = '' as $$
declare k public.c2b_kyb_cases; v_rows int; v_ext text;
begin
  insert into c2b_private.provider_events (provider, event_id, kind, payload, signature_ok)
  values (p_provider, p_event_id, 'kyb', coalesce(p_payload, '{}'::jsonb), p_signature_ok)
  on conflict (provider, event_id) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return 'duplicate'; end if;
  if p_status not in ('created', 'pending', 'completed', 'on_hold') then raise exception 'Unknown provider status %', p_status; end if;
  if p_verdict is not null and p_verdict not in ('green', 'red', 'retry') then raise exception 'Unknown verdict %', p_verdict; end if;
  select * into k from public.c2b_kyb_cases where provider = p_provider and applicant_id = p_applicant_id for update;
  if k.id is null and p_provider = 'sumsub' then
    v_ext := coalesce(p_payload ->> 'externalUserId', '');
    if v_ext ~ '^[0-9a-fA-F-]{36}$' then
      select * into k from public.c2b_kyb_cases
       where company_id = v_ext::uuid and external_user_id = v_ext and status <> 'decided'
         and (provider = 'mock' or applicant_id like 'sumsub-pending-%')
       order by created_at desc limit 1 for update;
      if k.id is not null then
        update public.c2b_kyb_cases set provider = 'sumsub', applicant_id = p_applicant_id, updated_at = now() where id = k.id;
        perform c2b_private.c2b_audit('kyb_case.sumsub_linked', 'kyb_case', k.id, k.company_id,
          jsonb_build_object('provider', 'sumsub', 'applicant_id', p_applicant_id, 'event_id', p_event_id));
      end if;
    end if;
  end if;
  if k.id is null then
    update c2b_private.provider_events set processed_at = now(), result = 'unknown_applicant' where provider = p_provider and event_id = p_event_id;
    return 'unknown_applicant';
  end if;
  update public.c2b_kyb_cases
     set status = case when status = 'decided' then status else p_status end,
         provider_verdict = coalesce(p_verdict, provider_verdict),
         reject_labels = coalesce(p_labels, '{}'),
         risk_level = case coalesce(p_verdict, provider_verdict) when 'green' then 'low' when 'retry' then 'medium' when 'red' then 'high' end,
         provider_updated_at = now(), updated_at = now()
   where id = k.id;
  update c2b_private.provider_events set processed_at = now(), result = 'applied' where provider = p_provider and event_id = p_event_id;
  perform c2b_private.c2b_audit('kyb_case.provider_update', 'kyb_case', k.id, k.company_id,
    jsonb_build_object('provider', p_provider, 'event_id', p_event_id, 'status', p_status, 'verdict', p_verdict));
  return 'applied';
end $$;
revoke execute on function c2b_private.c2b_kyb_apply_provider_event(text, text, text, text, text, text[], jsonb, boolean) from public, anon, authenticated;
grant execute on function c2b_private.c2b_kyb_apply_provider_event(text, text, text, text, text, text[], jsonb, boolean) to service_role;
