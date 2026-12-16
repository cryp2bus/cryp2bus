import { createClient } from '@supabase/supabase-js';

// Public project URL and publishable key. Not secrets: access is enforced by RLS.
const URL = import.meta.env.VITE_C2B_SUPABASE_URL || 'https://kcctcxoqtairukyjxblm.supabase.co';
const KEY = import.meta.env.VITE_C2B_SUPABASE_KEY || 'sb_publishable_Z5f_Rlb8UoQearftVJJVzQ_p-JXrrDy';

export const supabase = createClient(URL, KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'c2b-app-auth' },
});

export const KYB_BUCKET = 'c2b-kyb';
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME = ['application/pdf', 'image/png', 'image/jpeg'];

/** Turn Supabase / Postgres errors into short client-facing text. */
export function errorText(error) {
  if (!error) return '';
  const message = error.message || String(error);
  if (/Invalid login credentials/i.test(message)) return 'The email or password is not correct.';
  if (/Email not confirmed/i.test(message)) return 'Confirm your email first. Check your inbox for the link.';
  if (/row-level security|permission denied|42501/i.test(message)) return 'You do not have permission for this action.';
  if (/rate limit/i.test(message)) {
    const at = message.match(/after (\d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}) UTC/);
    if (at) {
      const when = new Date(`${at[1]} UTC`);
      if (!Number.isNaN(when.getTime())) return `Too many attempts. You can try again after ${when.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} (your local time).`;
    }
    return 'Too many attempts. Wait a few minutes and try again.';
  }
  return message.replace(/^.*?:\s(?=[A-Z])/, '');
}

export function appUrl(path) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${window.location.origin}${base}${path}`;
}

export const INVOICE_BUCKET = 'c2b-invoices';

/** Ask the notification function to process the email outbox. Fire and forget. */
export function kickNotify() {
  supabase.functions.invoke('c2b-notify', { body: {} }).catch(() => {});
}

export function validIban(value) {
  const s = value.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const r = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of r) {
    const c = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of c) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}
