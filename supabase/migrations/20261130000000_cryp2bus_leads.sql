-- Website leads: private schema, not exposed through the Data API. Written only by the cryp2bus-lead edge function.
create schema if not exists cryp2bus;
revoke all on schema cryp2bus from public, anon, authenticated;
create table if not exists cryp2bus.leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'new',
  company text, country text, name text, email text, phone text, interest text, monthly_volume text,
  asset text, side text, message text,
  privacy_notice_ack boolean not null default false,
  b2b_confirmed boolean not null default false,
  marketing_consent boolean not null default false,
  source text, form text, project text,
  utm_source text, utm_medium text, utm_campaign text, utm_content text, utm_term text, fbclid text, gclid text,
  raw jsonb not null
);
alter table cryp2bus.leads enable row level security;
revoke all on cryp2bus.leads from public, anon, authenticated;
