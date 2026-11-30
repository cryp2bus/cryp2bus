-- Admin allowlist: when a listed email confirms its account it becomes an admin (MFA is still required for admin rights).
create table if not exists public.c2b_admin_allowlist (
  email text primary key check (email = lower(email)),
  added_at timestamptz not null default now()
);
alter table public.c2b_admin_allowlist enable row level security;
revoke all on public.c2b_admin_allowlist from anon, authenticated;

create or replace function public.c2b_grant_allowlisted_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null and new.email is not null
     and exists (select 1 from public.c2b_admin_allowlist a where a.email = lower(new.email)) then
    insert into public.c2b_admins (user_id, email) values (new.id, lower(new.email)) on conflict (user_id) do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.c2b_grant_allowlisted_admin() from public, anon, authenticated;

drop trigger if exists c2b_grant_allowlisted_admin on auth.users;
create trigger c2b_grant_allowlisted_admin after insert or update of email_confirmed_at, email on auth.users
  for each row execute function public.c2b_grant_allowlisted_admin();
