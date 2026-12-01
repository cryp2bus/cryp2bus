import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { isValidEmail, isValidName, isValidPhone, VALIDATION_MESSAGES } from '@/lib/formValidation';
import { submitLead } from '@/lib/submitLead';
import { trackMetaLead } from '@/lib/metaPixel';
import { COMPANY } from '@/lib/company';

export const PRIORITY_COUNTRIES = [
  'Germany',
  'Italy',
  'France',
  'Netherlands',
  'Belgium',
  'Austria',
  'United Kingdom',
  'United Arab Emirates',
];

export const EEA_COUNTRIES = [
  'Austria', 'Belgium', 'Bulgaria', 'Croatia', 'Cyprus', 'Czech Republic', 'Denmark', 'Estonia',
  'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland', 'Italy', 'Latvia',
  'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Netherlands', 'Norway', 'Poland',
  'Portugal', 'Romania', 'Slovakia', 'Slovenia', 'Spain', 'Sweden',
];

const OTHER_EEA_COUNTRIES = EEA_COUNTRIES.filter((c) => !PRIORITY_COUNTRIES.includes(c));

export const INTERESTS = [
  ['buy-sell', 'Buy or sell crypto'],
  ['invoice', 'Pay invoices'],
  ['otc', 'OTC Exchange (Large trades)'],
  ['strategy', 'Crypto strategy for my business'],
  ['other', 'Something else'],
];

export const CONTACT_CHANNELS = [
  ['whatsapp', 'WhatsApp'],
  ['telegram', 'Telegram'],
  ['signal', 'Signal'],
  ['email', 'Email'],
  ['phone', 'Phone call'],
];

const HANDLE_REQUIRED = new Set(['whatsapp', 'telegram', 'signal']);

const HANDLE_LABELS = {
  whatsapp: 'WhatsApp number or username',
  telegram: 'Telegram username',
  signal: 'Signal number or username',
};

const VOLUMES = ['', 'Under €50,000', '€50,000 – €250,000', '€250,000 – €1,000,000', 'Over €1,000,000'];

const input =
  'w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-electric';

function Field({ label, required, error, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-xs font-medium text-muted-foreground mb-1.5">
        {label}
        {required ? <span className="text-destructive"> *</span> : <span className="text-muted-foreground/60"> (optional)</span>}
      </span>
      {children}
      {error && <span className="block text-xs text-destructive mt-1">{error}</span>}
    </label>
  );
}

/**
 * Business application form. Used inline (/apply, home) and inside the lead modal.
 * Collects only what the team needs for a first call. No data leaves the browser
 * until the visitor submits; a hidden honeypot field filters simple bots.
 */
export default function LeadForm({ source = 'website', defaultInterest = 'buy-sell', initialMessage = '', extra = {}, compact = false }) {
  const [form, setForm] = useState({
    company: '',
    country: '',
    name: '',
    email: '',
    phone: '',
    contact_channel: '',
    contact_handle: '',
    interest: defaultInterest,
    volume: '',
    asset: 'BTC',
    side: 'buy',
    message: initialMessage,
    website_url: '',
  });
  const [privacyAck, setPrivacyAck] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState('idle'); // idle | sending | done | error
  const doneRef = useRef(null);

  useEffect(() => {
    if (status === 'done') doneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [status]);

  const set = (k) => (e) => {
    const value = e.target.value;
    setForm((f) => ({
      ...f,
      [k]: value,
      ...(k === 'contact_channel' && !HANDLE_REQUIRED.has(value) ? { contact_handle: '' } : {}),
    }));
    if (errors[k] || (k === 'contact_channel' && errors.contact_handle)) {
      setErrors((x) => ({ ...x, [k]: undefined, ...(k === 'contact_channel' ? { contact_handle: undefined } : {}) }));
    }
  };

  const validate = () => {
    const e = {};
    if ((form.company || '').trim().length < 2) e.company = VALIDATION_MESSAGES.company;
    if (!form.country) e.country = 'Select the country where the company is registered';
    if (!isValidName(form.name)) e.name = VALIDATION_MESSAGES.name;
    if (!isValidEmail(form.email)) e.email = VALIDATION_MESSAGES.email;
    if (!isValidPhone(form.phone)) e.phone = VALIDATION_MESSAGES.phone;
    if (!form.contact_channel) e.contact_channel = VALIDATION_MESSAGES.contact_channel;
    if (HANDLE_REQUIRED.has(form.contact_channel) && (form.contact_handle || '').trim().length < 2) {
      e.contact_handle = VALIDATION_MESSAGES.contact_handle;
    }
    if (!privacyAck) e.privacy = 'Please confirm to continue';
    return e;
  };

  const onSubmit = async (ev) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return;

    // Honeypot: real visitors never see this field.
    if (form.website_url) {
      setStatus('done');
      return;
    }

    setStatus('sending');
    try {
      await submitLead({
        name: form.name,
        email: form.email,
        phone: form.phone,
        company: form.company,
        message: form.message,
        source,
        consent: true,
        extra: {
          ...extra,
          form: 'apply-v3',
          country: form.country,
          interest: form.interest,
          monthly_volume: form.volume,
          contact_channel: form.contact_channel,
          ...(HANDLE_REQUIRED.has(form.contact_channel)
            ? { contact_handle: form.contact_handle.trim() }
            : {}),
          ...(form.interest === 'otc' ? { asset: form.asset, side: form.side } : {}),
          privacy_notice_ack: 'yes',
          b2b_confirmed: 'yes',
          marketing_consent: marketing ? 'yes' : 'no',
        },
      });
      trackMetaLead(form.interest === 'otc' ? { content_name: 'otc-quote' } : undefined);
      setStatus('done');
    } catch (err) {
      console.error('Lead submission error:', err);
      setStatus('error');
    }
  };

  if (status === 'done') {
    return (
      <div ref={doneRef} className="text-center py-6" role="status">
        <CheckCircle2 className="h-12 w-12 text-success mx-auto mb-4" />
        <h3 className="font-display text-xl font-bold mb-2">Application received</h3>
        <p className="text-sm text-muted-foreground max-w-sm mx-auto">
          Thank you. Our team will contact you immediately.
        </p>
      </div>
    );
  }

  const needsHandle = HANDLE_REQUIRED.has(form.contact_channel);

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <div className={`grid gap-4 ${compact ? '' : 'sm:grid-cols-2'}`}>
        <Field label="Company name" required error={errors.company}>
          <input className={input} value={form.company} onChange={set('company')} autoComplete="organization" placeholder="Acme GmbH" />
        </Field>
        <Field label="Country of registration" required error={errors.country}>
          <select className={input} value={form.country} onChange={set('country')}>
            <option value="">Select…</option>
            <optgroup label="Primary markets">
              {PRIORITY_COUNTRIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </optgroup>
            <optgroup label="Other EU / EEA">
              {OTHER_EEA_COUNTRIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </optgroup>
            <option value="Other">Other country</option>
          </select>
        </Field>
        <Field label="Your name" required error={errors.name}>
          <input className={input} value={form.name} onChange={set('name')} autoComplete="name" placeholder="Jane Smith" />
        </Field>
        <Field label="Work email" required error={errors.email}>
          <input className={input} type="email" value={form.email} onChange={set('email')} autoComplete="email" placeholder="jane@company.com" />
        </Field>
        <Field label="Phone" required error={errors.phone}>
          <input className={input} type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="+49 30 1234567" />
        </Field>
        <Field label="Preferred contact channel" required error={errors.contact_channel}>
          <select className={input} value={form.contact_channel} onChange={set('contact_channel')}>
            <option value="">Select…</option>
            {CONTACT_CHANNELS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {needsHandle && (
          <Field
            label={HANDLE_LABELS[form.contact_channel]}
            required
            error={errors.contact_handle}
            className={compact ? '' : 'sm:col-span-2'}
          >
            <input
              className={input}
              value={form.contact_handle}
              onChange={set('contact_handle')}
              autoComplete="off"
              placeholder={form.contact_channel === 'telegram' ? '@company' : '+49 30 1234567'}
            />
          </Field>
        )}
        <Field label="What do you need?" required>
          <select className={input} value={form.interest} onChange={set('interest')}>
            {INTERESTS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {form.interest === 'otc' && (
          <>
            <Field label="Asset">
              <select className={input} value={form.asset} onChange={set('asset')}>
                {['BTC', 'ETH', 'USDT', 'USDC', 'SOL', 'XRP', 'Other'].map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </Field>
            <Field label="Buy or sell">
              <select className={input} value={form.side} onChange={set('side')}>
                <option value="buy">Buy</option>
                <option value="sell">Sell</option>
              </select>
            </Field>
          </>
        )}
        <Field label="Expected monthly volume">
          <select className={input} value={form.volume} onChange={set('volume')}>
            {VOLUMES.map((v) => (
              <option key={v} value={v}>
                {v || 'Select…'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Message" className={compact ? '' : 'sm:col-span-2'}>
          <textarea className={`${input} resize-y`} rows={3} value={form.message} onChange={set('message')} placeholder="Briefly describe your use case" />
        </Field>
      </div>

      {/* Honeypot */}
      <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={form.website_url} onChange={set('website_url')} />
        </label>
      </div>

      <label className="flex items-start gap-2.5 text-sm text-muted-foreground cursor-pointer">
        <input type="checkbox" className="mt-1 shrink-0" checked={privacyAck} onChange={(e) => setPrivacyAck(e.target.checked)} />
        <span>
          I am applying on behalf of a business and have read the{' '}
          <Link to="/legal/privacy" target="_blank" className="text-electric hover:underline">
            Privacy Notice
          </Link>
          .<span className="text-destructive"> *</span>
          {errors.privacy && <span className="block text-xs text-destructive mt-1">{errors.privacy}</span>}
        </span>
      </label>
      <label className="flex items-start gap-2.5 text-sm text-muted-foreground cursor-pointer">
        <input type="checkbox" className="mt-1 shrink-0" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
        <span>Send me occasional product updates by email (optional, unsubscribe at any time).</span>
      </label>

      {status === 'error' && (
        <p className="text-sm text-destructive" role="alert">
          We could not send your application. Please try again or email {COMPANY.email}.
        </p>
      )}

      <button
        type="submit"
        disabled={status === 'sending'}
        className="w-full inline-flex items-center justify-center rounded-lg bg-electric hover:bg-electric/90 text-graphite font-semibold py-3 text-sm disabled:opacity-60"
      >
        {status === 'sending' ? (
          <>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending…
          </>
        ) : (
          'Submit application'
        )}
      </button>
    </form>
  );
}
