-- Newer Supabase projects no longer grant table access to service_role by default.
-- The c2b-notify edge function (service role) reads and updates the outbox only.
grant select, update on public.c2b_notifications to service_role;
