import { formatUtms, getUtms, hasUtms } from '@/lib/utm';
import { normalizePhone } from '@/lib/formValidation';

// Cryp2bus-only lead intake (Supabase edge function -> private table). Not a secret.
const DEFAULT_WEBHOOK =
  'https://kcctcxoqtairukyjxblm.supabase.co/functions/v1/cryp2bus-lead';

export class LeadRejected extends Error {}

export async function submitLead({
  name,
  email,
  captchaToken = '',
  phone,
  company = '',
  message = '',
  source,
  consent = true,
  extra = {},
}) {
  const env = import.meta.env || {};
  const webhookUrl = env.VITE_LEADS_WEBHOOK_URL || DEFAULT_WEBHOOK;
  if (!webhookUrl) {
    throw new Error('VITE_LEADS_WEBHOOK_URL is not configured');
  }

  const page =
    typeof window !== 'undefined'
      ? `${window.location.hostname}${window.location.pathname}`
      : 'cryp2bus.com';

  const utms = getUtms();
  const utmTag = formatUtms(utms);

  const detailParts = [
    page,
    company?.trim() && `company: ${company.trim()}`,
    message?.trim() && `message: ${message.trim()}`,
    ...Object.entries(extra)
      .filter(([, v]) => v != null && String(v).trim() !== '')
      .map(([k, v]) => `${k}: ${String(v).trim()}`),
    utmTag,
  ].filter(Boolean);

  const payload = {
    name: name?.trim() ?? '',
    email: email?.trim() ?? '',
    phone: phone ? normalizePhone(phone) : '',
    consent,
    project: env.VITE_PROJECT_NAME || 'cryp2bus',
    source: source || detailParts.join(' | '),
    timestamp: new Date().toISOString(),
    ...(company?.trim() ? { company: company.trim() } : {}),
    ...(message?.trim() ? { message: message.trim() } : {}),
    ...extra,
    ...(hasUtms(utms) ? utms : {}),
    ...(captchaToken ? { captcha_token: captchaToken } : {}),
  };

  // Readable POST. Any answer that does not confirm acceptance is an error shown to the visitor (QA V62):
  // HTTP errors (including 5xx, with or without a JSON body) and network failures. There is no automatic
  // retry, so a rejected request is never sent twice and never reported as received.
  let response;
  try {
    response = await fetch(webhookUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new LeadRejected('We could not send your request. Check your connection and try again.');
  }
  const text = await response.text().catch(() => '');
  let data = null;
  try { data = JSON.parse(text); } catch { data = null; }
  if (data && data.result === 'error') {
    const messages = {
      captcha: 'Please complete the anti-bot check and try again.',
      rate_limited: 'Too many applications from this connection. Please try again later.',
    };
    throw new LeadRejected(messages[data.error] || 'We could not send your application.');
  }
  if (!response.ok) {
    if (response.status === 429) throw new LeadRejected('Too many applications from this connection. Please try again later.');
    if (response.status >= 500) throw new LeadRejected('Our server could not accept your request right now. Your details are kept in the form: please try again in a minute.');
    throw new LeadRejected('We could not send your application.');
  }
  if (data && data.result && data.result !== 'ok') throw new LeadRejected('We could not send your application.');
  return true;
}
