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
  const webhookUrl = import.meta.env.VITE_LEADS_WEBHOOK_URL || DEFAULT_WEBHOOK;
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
    project: import.meta.env.VITE_PROJECT_NAME || 'cryp2bus',
    source: source || detailParts.join(' | '),
    timestamp: new Date().toISOString(),
    ...(company?.trim() ? { company: company.trim() } : {}),
    ...(message?.trim() ? { message: message.trim() } : {}),
    ...extra,
    ...(hasUtms(utms) ? utms : {}),
    ...(captchaToken ? { captcha_token: captchaToken } : {}),
  };

  // Readable POST. Server rejections (captcha, rate limit, validation) are reported to the visitor;
  // only network failures fall back to the opaque no-cors POST kept for compatibility.
  let response = null;
  try {
    response = await fetch(webhookUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
  } catch {
    response = null;
  }
  if (response) {
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = null; }
    if (response.ok && (!data || !data.result || data.result === 'ok')) return true;
    if (data && data.result === 'error') {
      const messages = {
        captcha: 'Please complete the anti-bot check and try again.',
        rate_limited: 'Too many applications from this connection. Please try again later.',
      };
      throw new LeadRejected(messages[data.error] || 'We could not send your application.');
    }
    if ([400, 403, 413, 429].includes(response.status)) throw new LeadRejected('We could not send your application.');
  }

  await fetch(webhookUrl, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });

  return true;
}
