-- Preferred contact channel and handle for website leads (WhatsApp / Telegram / Signal / Email / Phone call).
alter table cryp2bus.leads add column if not exists contact_channel text;
alter table cryp2bus.leads add column if not exists contact_handle text;
