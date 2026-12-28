/**
 * Current step of a marketplace trade, shared by the trade room header and the
 * "What to do now" block, so both always give the same instruction (QA V01).
 *
 * Input: the trade row, the viewer's side ('seller' | 'buyer'), whether a case
 * (dispute) is still open, and the trade movements visible to the viewer.
 * Output: { key, text } where text is the instruction for the current state.
 */
const CLOSED = {
  completed: 'This trade is completed. No further payment or deposit is needed.',
  cancelled: 'This trade was cancelled. Do not send any payment or deposit for it.',
  expired: 'This trade expired. Do not send any payment or deposit for it.',
};
const DISPUTE = 'A dispute is open. Do not send any further payment or deposit unless our team asks you to. Follow the case below.';

export function depositPrepared(movements) {
  return (movements ?? []).some((m) => m && m.purpose === 'escrow_in' && m.status === 'prepared');
}

export function tradeStep({ trade, side, caseOpen = false, movements = [] }) {
  const status = trade?.status;
  if (CLOSED[status]) return { key: status, text: CLOSED[status] };
  if (status === 'disputed' || caseOpen) return { key: 'dispute', text: DISPUTE };
  const seller = side === 'seller';
  if (status === 'activated') {
    if (seller) {
      return depositPrepared(movements)
        ? { key: 'seller_deposit_prepared', text: 'Your deposit is recorded and is waiting for our team to confirm it. Do not send it again.' }
        : { key: 'seller_deposit', text: 'Deposit the crypto to the Cryp2bus settlement wallet shown below.' };
    }
    return { key: 'buyer_wait_deposit', text: 'Wait: the seller deposit is not confirmed yet. Do not pay before it is.' };
  }
  if (status === 'escrow_funded') {
    return seller
      ? { key: 'seller_wait_payment', text: 'Your deposit is confirmed. Wait for the buyer to pay.' }
      : { key: 'buyer_pay', text: 'The deposit is confirmed. Pay by bank transfer using the details below.' };
  }
  if (status === 'payment_reported') {
    return seller
      ? { key: 'seller_check_payment', text: 'The buyer reports that the payment was sent. Check your account and confirm when the money has arrived.' }
      : { key: 'buyer_wait_confirmation', text: 'Your payment is reported. Waiting for the seller to confirm it.' };
  }
  if (status === 'payment_confirmed' || status === 'release_prepared') {
    return seller
      ? { key: 'seller_release_pending', text: 'The payment is confirmed. Our team releases the crypto. No action is needed from you.' }
      : { key: 'buyer_release_pending', text: 'Payment confirmed. Our team releases the crypto to your wallet.' };
  }
  return { key: 'unknown', text: 'Follow the status of this trade. Do not send any payment or deposit unless the instructions below ask for it.' };
}

/**
 * Where the seller receives the fiat (QA V02). seller_instructions written before
 * holder_name / is_own were stored get a neutral wording, never "your account".
 */
export function sellerReceiveAccount(si) {
  const label = si?.receive_account ? `“${si.receive_account}”` : '';
  const holder = typeof si?.holder_name === 'string' ? si.holder_name.trim() : '';
  if (si && si.is_own === true) return `your account ${label}`.trim();
  if (si && si.is_own === false) return `the account of ${holder || 'a third party'} (third party)${label ? ` ${label}` : ''}`;
  return `the account ${label}`.trim();
}

/** "Offers I made" line: never prints undefined when the linked order is not readable (QA V09). */
export function offerSummary(offer, formatAmount) {
  const order = offer?.mp_orders ?? null;
  const ref = offer?.order_ref ?? order?.ref ?? null;
  const asset = offer?.order_asset ?? order?.asset ?? null;
  const amount = asset ? formatAmount(offer.amount, asset) : Number(offer?.amount).toLocaleString('en-GB', { maximumFractionDigits: 8 });
  const parts = [ref ?? `Offer ${String(offer?.id ?? '').slice(0, 8)}`, amount];
  if (!ref || !asset) parts.push('order details unavailable');
  return parts;
}
