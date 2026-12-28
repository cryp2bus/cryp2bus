import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { isValidEmail, isValidPhone } from '@/lib/formValidation';
import { LeadRejected, submitLead } from '@/lib/submitLead';
import Turnstile, { CAPTCHA_ENABLED } from '@/components/security/Turnstile';
import { trackMetaLead } from '@/lib/metaPixel';
import { COMPANY } from '@/lib/company';

const input =
  'w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-electric';

// WhatsApp / Telegram contact: a phone number with country code or a username (@name, 5-32 chars).
export function isValidMessenger(value) {
  const v = String(value ?? '').trim();
  if (!v) return true;
  if (/^@?[A-Za-z][A-Za-z0-9_]{4,31}$/.test(v)) return true;
  if (/^(https?:\/\/)?(t\.me|wa\.me)\/[A-Za-z0-9_+]{3,32}$/i.test(v)) return true;
  return /^[+\d][\d\s().-]*$/.test(v) && isValidPhone(v);
}

let fieldSeq = 0;
function Field({ label, required, error, children }) {
  const id = `lead-field-${++fieldSeq}-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const child = children && typeof children === 'object' && children.props
    ? { ...children, props: { ...children.props, id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? `${id}-error` : undefined } }
    : children;
  return (
    <div className="block">
      <label htmlFor={id} className="block text-xs font-medium text-muted-foreground mb-1.5">
        {label}
        {required ? <span className="text-destructive"> *</span> : <span className="text-muted-foreground/60"> (optional)</span>}
      </label>
      {child}
      {error && <span id={`${id}-error`} className="block text-xs text-destructive mt-1">{error}</span>}
    </div>
  );
}

/**
 * Contact form for the landing page, /apply, /otc and the lead modal.
 * Asks only for contact details: E-mail (required), Phone and WhatsApp or Telegram (optional).
 * A hidden honeypot field filters simple bots; the anti-bot check runs when configured.
 */
export default function LeadForm({ source = 'website', defaultInterest = '', initialMessage = '', extra = {} }) {
  const [form, setForm] = useState({ email: '', phone: '', messenger: '', website_url: '' });
  const [privacyAck, setPrivacyAck] = useState(false);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState('idle');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaMsg, setCaptchaMsg] = useState('');
  const [captchaExpired, setCaptchaExpired] = useState(false);
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const formRef = useRef(null);
  const captcha = useRef(null); // idle | sending | done | error
  const doneRef = useRef(null);

  useEffect(() => {
    if (status === 'done') doneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [status]);

  const set = (k) => (e) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [k]: value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };

  const validate = () => {
    const e = {};
    if (!isValidEmail(form.email)) e.email = 'Enter a valid e-mail, e.g. name@company.com';
    if (form.phone.trim() && !isValidPhone(form.phone)) e.phone = 'Enter a valid phone number with country code';
    if (!isValidMessenger(form.messenger)) e.messenger = 'Enter a phone number with country code or a username, e.g. @company';
    if (!privacyAck) e.privacy = 'Please confirm to continue';
    return e;
  };

  const onSubmit = async (ev) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      setTimeout(() => {
        const el = formRef.current?.querySelector('[aria-invalid="true"]');
        if (el) el.focus();
      }, 0);
      return;
    }

    // Honeypot: real visitors never see this field.
    if (form.website_url) {
      setStatus('done');
      return;
    }

    const messenger = form.messenger.trim();
    setStatus('sending');
    try {
      await submitLead({
        name: '',
        email: form.email,
        phone: form.phone,
        company: '',
        message: initialMessage,
        source,
        consent: true,
        captchaToken,
        extra: {
          ...extra,
          form: 'contact-v4',
          ...(defaultInterest ? { interest: defaultInterest } : {}),
          ...(messenger ? { contact_handle: messenger } : {}),
          privacy_notice_ack: 'yes',
          b2b_confirmed: 'yes',
          marketing_consent: 'no',
        },
      });
      trackMetaLead(defaultInterest === 'otc' ? { content_name: 'otc-quote' } : undefined);
      setStatus('done');
    } catch (err) {
      console.error('Lead submission error:', err);
      captcha.current?.reset();
      setCaptchaMsg(err instanceof LeadRejected ? err.message : '');
      setStatus('error');
    }
  };

  if (status === 'done') {
    return (
      <div ref={doneRef} className="text-center py-6" role="status">
        <CheckCircle2 className="h-12 w-12 text-success mx-auto mb-4" />
        <h3 className="font-display text-xl font-bold mb-2">Request received</h3>
        <p className="text-sm text-muted-foreground max-w-sm mx-auto">
          Thank you. Our team will contact you shortly.
        </p>
      </div>
    );
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-4 max-w-xl mx-auto" data-testid="lead-form">
      <Field label="E-mail" required error={errors.email}>
        <input className={input} type="email" inputMode="email" value={form.email} onChange={set('email')} autoComplete="email" placeholder="name@company.com" />
      </Field>
      <Field label="Phone" error={errors.phone}>
        <input className={input} type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="+49 30 1234567" />
      </Field>
      <Field label="WhatsApp or Telegram" error={errors.messenger}>
        <input className={input} type="text" value={form.messenger} onChange={set('messenger')} autoComplete="off" placeholder="+49 30 1234567 or @username" />
      </Field>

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
          {errors.privacy && <span className="block text-xs text-destructive mt-1" role="alert">{errors.privacy}</span>}
        </span>
      </label>

      <Turnstile ref={captcha} action="lead" onToken={(t) => { setCaptchaToken(t); if (t) setCaptchaExpired(false); }} onExpired={() => setCaptchaExpired(true)} onFailed={setCaptchaFailed} />
      {CAPTCHA_ENABLED && !captchaToken && status !== 'sending' ? (
        <p className="text-xs text-muted-foreground" role="status" data-testid="captcha-wait">
          {captchaFailed ? 'The anti-bot check did not load. Check your connection or disable blockers for this site, then reload the page to try again. ' : captchaExpired ? 'The anti-bot check expired. ' : 'Waiting for the anti-bot check to finish. '}
          {captchaExpired ? (
            <button type="button" className="text-electric underline" onClick={() => { captcha.current?.reset(); setCaptchaExpired(false); }}>Run the check again</button>
          ) : captchaFailed ? null : 'The submit button turns on when it is done.'}
        </p>
      ) : null}

      {status === 'error' && (
        <p className="text-sm text-destructive" role="alert">
          {captchaMsg || <>We could not send your request. Please try again or email {COMPANY.email}.</>}
        </p>
      )}

      <button
        type="submit"
        disabled={status === 'sending' || (CAPTCHA_ENABLED && !captchaToken)}
        className="w-full inline-flex items-center justify-center rounded-lg bg-electric hover:bg-electric/90 text-graphite font-semibold py-3 text-sm disabled:opacity-60"
      >
        {status === 'sending' ? (
          <>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending…
          </>
        ) : (
          'Send contact details'
        )}
      </button>
    </form>
  );
}
