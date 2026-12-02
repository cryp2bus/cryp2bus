-- Lead form notifications: queue a row in the existing outbox after each successful
-- cryp2bus.leads insert. Recipients come from the C2B_LEAD_NOTIFY_TO function secret
-- (not from c2b_admins). Adding reply_to so the operator can answer the applicant.

alter table public.c2b_notifications
  add column if not exists reply_to text;

alter table public.c2b_notifications
  drop constraint if exists c2b_notifications_audience_check;
alter table public.c2b_notifications
  add constraint c2b_notifications_audience_check
  check (audience in ('client', 'admins', 'invite', 'ops'));

create or replace function c2b_private.enqueue_lead_notification(
  p_to_email text,
  p_reply_to text,
  p_subject text,
  p_body text
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_to text := lower(trim(coalesce(p_to_email, '')));
  v_reply text := lower(trim(coalesce(p_reply_to, '')));
  v_subject text := trim(both from regexp_replace(coalesce(p_subject, ''), E'[\n\r]+', ' ', 'g'));
  v_body text := trim(coalesce(p_body, ''));
begin
  if v_to !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_to) > 200 then
    raise exception 'invalid notify recipient';
  end if;
  if v_reply is null or v_reply = '' or v_reply !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_reply) > 200 then
    v_reply := null;
  end if;
  if v_subject = '' then
    v_subject := 'New Cryp2bus application';
  elsif char_length(v_subject) > 200 then
    v_subject := left(v_subject, 200);
  end if;
  if char_length(v_body) > 20000 then
    v_body := left(v_body, 20000);
  end if;
  insert into public.c2b_notifications (audience, to_email, reply_to, template, subject, body)
  values ('ops', v_to, v_reply, 'lead.new', v_subject, v_body)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function c2b_private.enqueue_lead_notification(text, text, text, text) from public, anon, authenticated;
grant execute on function c2b_private.enqueue_lead_notification(text, text, text, text) to postgres, service_role;

grant usage on schema c2b_private to service_role;
