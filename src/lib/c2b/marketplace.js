import { useEffect, useState } from 'react';
import { supabase } from '@/lib/c2b/supabase';

export const MP_BUCKET = 'mp-evidence';
export const MP_MAX_FILE = 10 * 1024 * 1024;
export const MP_MIME = ['application/pdf', 'image/png', 'image/jpeg'];

let flagCache = null;
/** Feature flag from the database (marketplace_enabled). false while loading or on error. */
export function useFeatureFlag(key = 'marketplace_enabled') {
  const [on, setOn] = useState(flagCache?.[key] ?? false);
  useEffect(() => {
    let active = true;
    supabase.rpc('c2b_feature_enabled', { p_key: key }).then(({ data }) => {
      flagCache = { ...(flagCache || {}), [key]: Boolean(data) };
      if (active) setOn(Boolean(data));
    });
    return () => { active = false; };
  }, [key]);
  return on;
}

export const ORDER_STATUS = {
  published: { label: 'Published', tone: 'blue' },
  matched: { label: 'Matched', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  expired: { label: 'Expired', tone: 'muted' },
};
export const OFFER_STATUS = {
  pending: { label: 'Pending', tone: 'amber' },
  accepted: { label: 'Accepted', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'muted' },
  withdrawn: { label: 'Withdrawn', tone: 'muted' },
  expired: { label: 'Expired', tone: 'muted' },
};
export const TRADE_STATUS = {
  activated: { label: 'Waiting for seller deposit', tone: 'amber' },
  escrow_funded: { label: 'Deposit confirmed · buyer pays', tone: 'blue' },
  payment_reported: { label: 'Payment reported', tone: 'blue' },
  payment_confirmed: { label: 'Payment confirmed · release pending', tone: 'blue' },
  release_prepared: { label: 'Release recorded · 2nd check', tone: 'blue' },
  disputed: { label: 'Dispute', tone: 'red' },
  completed: { label: 'Completed', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  expired: { label: 'Expired', tone: 'muted' },
};
export const MOVEMENT_STATUS = {
  prepared: { label: 'Waiting for checker', tone: 'amber' },
  confirmed: { label: 'Confirmed', tone: 'green' },
  voided: { label: 'Voided', tone: 'muted' },
};
export const CASE_STATUS = {
  open: { label: 'Case open', tone: 'amber' },
  resolution_proposed: { label: 'Decision pending (2nd staff)', tone: 'blue' },
  resolved: { label: 'Decided', tone: 'green' },
};
export const CASE_OUTCOMES = {
  release_to_buyer: 'Release the crypto to the buyer',
  refund_to_seller: 'Refund the deposit to the seller',
  cancel_unfunded: 'Cancel (no deposit was confirmed)',
};
export const MOVEMENT_PURPOSE = { escrow_in: 'Seller deposit received', release: 'Release to buyer', refund: 'Refund to seller' };

export function dueIn(ts) {
  const ms = new Date(ts).getTime() - Date.now();
  if (ms <= 0) return 'overdue';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h >= 48 ? `${Math.floor(h / 24)} days` : `${h}h ${m}m`;
}

export function safeFileName(name) {
  return name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-120) || 'file';
}
