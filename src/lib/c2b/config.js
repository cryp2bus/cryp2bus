export const COMPANY_STATUS = {
  none: { label: 'Not started', tone: 'muted', summary: 'Add the company profile to start onboarding.' },
  draft: { label: 'Onboarding', tone: 'amber', summary: 'Complete the company profile and upload the documents, then submit for review.' },
  submitted: { label: 'Under review', tone: 'blue', summary: 'Our compliance team is reviewing the application. We may ask for more information by email.' },
  approved: { label: 'Approved', tone: 'green', summary: 'The company is approved. You can send deal and payment requests.' },
  rejected: { label: 'Changes needed', tone: 'red', summary: 'The application needs changes. See the reviewer comment, update the details and submit again.' },
};

export const REQUEST_STATUS = {
  pending: { label: 'Pending', tone: 'amber' },
  awaiting_confirmation: { label: 'Processing', tone: 'blue' },
  executed: { label: 'Executed', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

export const ADMIN_REQUEST_STATUS = {
  ...REQUEST_STATUS,
  awaiting_confirmation: { label: 'Needs 2nd admin', tone: 'blue' },
};

export const REQUEST_KINDS = {
  buy: { label: 'Buy crypto', destination: 'Receiving wallet address', destinationHint: 'Your company wallet that will receive the crypto.' },
  sell: { label: 'Sell crypto', destination: 'Company IBAN for the payout', destinationHint: 'An account in the name of your company.' },
  payment: { label: 'Pay a supplier', destination: 'Beneficiary wallet address or IBAN', destinationHint: 'Where the payment should be sent.' },
};

export const ASSETS = ['USDT', 'USDC', 'BTC', 'ETH'];
export const FIAT = ['EUR', 'USD', 'CHF', 'GBP'];
export const NETWORKS = ['Ethereum (ERC-20)', 'Tron (TRC-20)', 'Bitcoin', 'Polygon', 'Solana', 'Other'];

export const KYB_DOCUMENTS = [
  { id: 'incorporation', label: 'Certificate of incorporation', hint: 'Or an equivalent official company extract.' },
  { id: 'articles', label: 'Articles of association', hint: 'Current constitutional documents.' },
  { id: 'address', label: 'Proof of registered address', hint: 'Issued within the last 3 months.' },
  { id: 'directors', label: 'Register of directors', hint: 'Official extract listing the directors.' },
  { id: 'ownership', label: 'UBO and ownership structure', hint: 'Chart or register of beneficial owners.' },
  { id: 'identity', label: 'Identity documents', hint: 'Passport or national ID for each director and beneficial owner.' },
  { id: 'funds', label: 'Source of funds', hint: 'Recent corporate bank statement or equivalent.' },
  { id: 'other', label: 'Other documents', hint: 'Optional. Anything else that supports the application.', optional: true },
];

export const REQUIRED_DOC_IDS = KYB_DOCUMENTS.filter((d) => !d.optional).map((d) => d.id);

export function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatAmount(request) {
  const unit = request.amount_unit === 'asset' ? request.asset : request.fiat;
  const n = Number(request.amount);
  return `${n.toLocaleString('en-GB', { maximumFractionDigits: 8 })} ${unit}`;
}

export function pairLabel(request) {
  if (request.kind === 'sell') return `${request.asset} → ${request.fiat}`;
  return `${request.fiat} → ${request.asset}`;
}
