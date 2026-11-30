import { createClient } from '@supabase/supabase-js';

// Public project URL and publishable key. Not secrets: access is enforced by RLS.
const URL = import.meta.env.VITE_C2B_SUPABASE_URL || 'https://kdfplyggihegpxokxhxi.supabase.co';
const KEY = import.meta.env.VITE_C2B_SUPABASE_KEY || 'sb_publishable_WeWkb6jW33GqHhMWB7oM1A_lcGbT1Z9';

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
  if (/rate limit/i.test(message)) return 'Too many attempts. Wait a few minutes and try again.';
  return message.replace(/^.*?:\s(?=[A-Z])/, '');
}

export function appUrl(path) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${window.location.origin}${base}${path}`;
}
