import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, TextInput } from '@/components/demo/Fields';
import { AuthFrame, FormError, Notice } from '@/components/app/AppChrome';
import { useAppAuth } from '@/components/app/AppAuth';
import { appUrl, errorText, supabase } from '@/lib/c2b/supabase';
import Turnstile, { CAPTCHA_ENABLED } from '@/components/security/Turnstile';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function passwordProblem(password) {
  if (password.length < 12) return 'Use at least 12 characters.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'Use upper and lower case letters and a number.';
  }
  return '';
}

export function homePath(auth) {
  if (!auth.user) return '/app/login';
  if (auth.mfa.needsChallenge || auth.mfa.mustEnroll) return '/app/mfa';
  return auth.isAdmin ? '/app/admin' : '/app';
}

export function Login() {
  const auth = useAppAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const captcha = useRef(null);
  const [idle] = useState(() => {
    try { const v = sessionStorage.getItem('c2b_idle_signout'); sessionStorage.removeItem('c2b_idle_signout'); return Boolean(v); } catch { return false; }
  });
  const [unsavedCompany] = useState(() => {
    try { const v = sessionStorage.getItem('c2b_unsaved_company'); sessionStorage.removeItem('c2b_unsaved_company'); return Boolean(v); } catch { return false; }
  });
  const [unsavedReply] = useState(() => {
    try { const v = sessionStorage.getItem('c2b_unsaved_support_reply'); sessionStorage.removeItem('c2b_unsaved_support_reply'); return Boolean(v); } catch { return false; }
  });
  if (auth.user && !auth.loading) return <Navigate to={homePath(auth)} replace />;

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!EMAIL_RE.test(email.trim()) || !password) return setError('Enter your work email and password.');
    setPending(true);
    const { error: err } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
      ...(captchaToken ? { options: { captchaToken } } : {}),
    });
    setPending(false);
    captcha.current?.reset();
    if (err) setError(errorText(err));
  };

  return (
    <AuthFrame
      title="Sign in"
      subtitle="Sign in to the Cryp2bus business cabinet."
      footer={<p>New company or invited by a colleague? <Link className="text-electric hover:underline" to="/app/signup">Create an account</Link></p>}
    >
      <form className="space-y-4" noValidate onSubmit={submit}>
        {idle ? <p className="rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">You were signed out after a period of inactivity.</p> : null}
        {idle && unsavedCompany ? <p className="rounded-xl border border-amber-500/40 px-4 py-3 text-sm text-muted-foreground" data-testid="idle-unsaved-company">Unsaved changes to the company profile were not saved. After you sign in, open Company &amp; KYB and enter them again.</p> : null}
        {idle && unsavedReply ? <p className="rounded-xl border border-amber-500/40 px-4 py-3 text-sm text-muted-foreground" data-testid="idle-unsaved-reply">Your unsent support reply was not saved. After you sign in, open Support and write the reply again.</p> : null}
        <FormError message={error} />
        <Field id="email" label="Work email">
          <TextInput id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field id="password" label="Password">
          <TextInput id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="text-sm"><Link className="text-electric hover:underline" to="/app/forgot-password">Forgot password</Link></div>
        <Turnstile ref={captcha} action="login" onToken={setCaptchaToken} />
        <Button type="submit" className="h-10 w-full font-semibold" disabled={pending || (CAPTCHA_ENABLED && !captchaToken)}>{pending ? 'Signing in…' : 'Sign in'}</Button>
      </form>
    </AuthFrame>
  );
}

export function Signup() {
  const auth = useAppAuth();
  const [form, setForm] = useState({ email: '', password: '', confirm: '', terms: false });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const captcha = useRef(null);
  const [checked, setChecked] = useState(false);
  // V84: after a rotation or keyboard resize, bring the focused password field and its requirements back into view.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    let timer = 0;
    const keepVisible = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const el = document.activeElement;
        if (!el || !(el instanceof HTMLInputElement) || el.type !== 'password') return;
        const top = vv.offsetTop;
        const bottom = vv.offsetTop + vv.height;
        const rect = el.getBoundingClientRect();
        const hint = el.closest('div')?.parentElement?.querySelector('p');
        const hintBottom = hint ? hint.getBoundingClientRect().bottom : rect.bottom;
        if (rect.top < top + 8 || rect.bottom > bottom - 8 || hintBottom > bottom - 8) {
          const start = window.scrollY;
          const selStart = el.selectionStart; const selEnd = el.selectionEnd;
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          if (hint && hint.getBoundingClientRect().bottom > bottom - 8) window.scrollBy(0, hint.getBoundingClientRect().bottom - bottom + 16);
          if (document.activeElement !== el) el.focus({ preventScroll: true });
          try { if (selStart !== null) el.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
          void start;
        }
      }, 150);
    };
    vv.addEventListener('resize', keepVisible);
    window.addEventListener('orientationchange', keepVisible);
    return () => { clearTimeout(timer); vv.removeEventListener('resize', keepVisible); window.removeEventListener('orientationchange', keepVisible); };
  }, []);
  if (auth.user && !auth.loading) return <Navigate to={homePath(auth)} replace />;

  const set = (key) => (e) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
    // V74: after the first check, compare the passwords again on every change of either field.
    if (checked && (key === 'password' || key === 'confirm')) {
      const password = key === 'password' ? value : form.password;
      const confirm = key === 'confirm' ? value : form.confirm;
      setErrors((x) => ({ ...x, confirm: password === confirm ? undefined : (x.confirm || 'The passwords do not match.') }));
    }
    if (errors[key] && key !== 'confirm' && key !== 'password') setErrors((x) => ({ ...x, [key]: undefined }));
  };
  const submit = async (event) => {
    setChecked(true);
    event.preventDefault();
    const next = {};
    if (!EMAIL_RE.test(form.email.trim())) next.email = 'Enter a valid work email.';
    const pw = passwordProblem(form.password);
    if (pw) next.password = pw;
    if (form.confirm !== form.password) next.confirm = 'The passwords do not match.';
    if (!form.terms) next.terms = 'Accept the Terms and confirm you have read the Privacy Notice.';
    setErrors(next);
    setError('');
    if (Object.keys(next).length) return;
    setPending(true);
    const { data, error: err } = await supabase.auth.signUp({
      email: form.email.trim(),
      password: form.password,
      options: {
        emailRedirectTo: appUrl('/app/login'),
        data: { terms_accepted_at: new Date().toISOString() },
        ...(captchaToken ? { captchaToken } : {}),
      },
    });
    setPending(false);
    captcha.current?.reset();
    if (err) return setError(errorText(err));
    if (data.session) return; // auto-confirm projects sign in straight away
    setSent(true);
  };

  if (sent) {
    return (
      <AuthFrame title="Check your email" subtitle={`We sent a confirmation link to ${form.email.trim()}. Open it to activate the account, then sign in.`}>
        <Button asChild className="h-10 w-full"><Link to="/app/login">Go to sign in</Link></Button>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame
      title="Create account"
      subtitle="Open a business account. After email confirmation you complete the company profile (KYB)."
      footer={<p>Already registered? <Link className="text-electric hover:underline" to="/app/login">Sign in</Link></p>}
    >
      <form className="space-y-4" noValidate onSubmit={submit}>
        <FormError message={error} />
        <Field id="email" label="Work email" error={errors.email}>
          <TextInput id="email" type="email" autoComplete="email" value={form.email} error={errors.email} onChange={set('email')} />
        </Field>
        <Field id="password" label="Password" hint="At least 12 characters with upper and lower case letters and a number." error={errors.password}>
          <TextInput id="password" type="password" autoComplete="new-password" value={form.password} error={errors.password} onChange={set('password')} />
        </Field>
        <Field id="confirm" label="Repeat password" error={errors.confirm}>
          <TextInput id="confirm" type="password" autoComplete="new-password" value={form.confirm} error={errors.confirm} onChange={set('confirm')} />
        </Field>
        <div className="space-y-1">
          <label className="flex items-start gap-3 text-sm leading-relaxed">
            <Checkbox className="mt-0.5" checked={form.terms} aria-describedby={errors.terms ? 'terms-error' : undefined} aria-invalid={errors.terms ? true : undefined}
              onCheckedChange={(v) => {
                setForm((f) => ({ ...f, terms: v === true }));
                // V73: ticking the box clears the consent error at once; other errors stay.
                if (v === true) setErrors((x) => ({ ...x, terms: undefined }));
              }} />
            <span>
              I act on behalf of a company, accept the <Link className="text-electric hover:underline" to="/legal/terms" target="_blank">Terms of Use</Link> and
              have read the <Link className="text-electric hover:underline" to="/legal/privacy" target="_blank">Privacy Notice</Link>.
            </span>
          </label>
          {errors.terms ? <p id="terms-error" className="text-sm text-destructive" role="alert">{errors.terms}</p> : null}
        </div>
        <Turnstile ref={captcha} action="signup" onToken={setCaptchaToken} />
        <Button type="submit" className="h-10 w-full font-semibold" disabled={pending || (CAPTCHA_ENABLED && !captchaToken)}>{pending ? 'Creating…' : 'Create account'}</Button>
      </form>
    </AuthFrame>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (!EMAIL_RE.test(email.trim())) return setError('Enter a valid work email.');
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: appUrl('/app/reset-password'),
      ...(captchaToken ? { captchaToken } : {}),
    });
    if (err && !/rate limit/i.test(err.message)) return setError(errorText(err));
    setDone(true);
  };
  return (
    <AuthFrame title="Reset password" subtitle="We will email you a link to set a new password.">
      {done ? (
        <Notice>If an account exists for this email, a reset link is on its way.</Notice>
      ) : (
        <form className="space-y-4" noValidate onSubmit={submit}>
          <FormError message={error} />
          <Field id="email" label="Work email">
            <TextInput id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Turnstile action="reset" onToken={setCaptchaToken} />
          <Button type="submit" className="h-10 w-full" disabled={CAPTCHA_ENABLED && !captchaToken}>Send link</Button>
        </form>
      )}
      <p className="mt-4 text-sm"><Link className="text-electric hover:underline" to="/app/login">Back to sign in</Link></p>
    </AuthFrame>
  );
}

/** Error reported by Supabase in the URL fragment or query of a recovery link, e.g. otp_expired (QA V63). */
function recoveryLinkError() {
  if (typeof window === 'undefined') return '';
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(window.location.search);
  return hash.get('error_code') || query.get('error_code') || hash.get('error') || query.get('error') || '';
}

export function ResetPassword() {
  const auth = useAppAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [linkError] = useState(recoveryLinkError);
  if (linkError || (!auth.loading && !auth.user)) {
    return (
      <AuthFrame title="Link expired" subtitle="Request a new password reset link.">
        <Button asChild className="w-full"><Link to="/app/forgot-password">Request a new link</Link></Button>
      </AuthFrame>
    );
  }
  const submit = async (event) => {
    event.preventDefault();
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) return setError(errorText(err));
    auth.clearRecovery();
    navigate(homePath(auth), { replace: true });
  };
  return (
    <AuthFrame title="Set a new password">
      <form className="space-y-4" noValidate onSubmit={submit}>
        <FormError message={error} />
        <Field id="password" label="New password" hint="At least 12 characters with upper and lower case letters and a number.">
          <TextInput id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="h-10 w-full">Save password</Button>
      </form>
    </AuthFrame>
  );
}

/** TOTP enrolment: shared by the forced admin flow and the client Security page. */
export function TotpEnroll({ onDone }) {
  const [factor, setFactor] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      // Remove unfinished factors from earlier attempts.
      const { data } = await supabase.auth.mfa.listFactors();
      for (const f of data?.all ?? []) {
        if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data: enrolled, error: err } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Authenticator ${Date.now()}` });
      if (!active) return;
      if (err) setError(errorText(err));
      else setFactor(enrolled);
    })();
    return () => {
      active = false;
    };
  }, []);

  const verify = async (event) => {
    event.preventDefault();
    setPending(true);
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
    setPending(false);
    if (err) return setError('The code is not correct. Check the time on your phone and try again.');
    onDone?.();
  };

  if (!factor) return error ? <FormError message={error} /> : <p className="text-sm text-muted-foreground">Preparing…</p>;
  return (
    <form className="space-y-4" onSubmit={verify}>
      <FormError message={error} />
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Open an authenticator app (Google Authenticator, 1Password, Authy).</li>
        <li>Scan the QR code or enter the key manually.</li>
        <li>Enter the 6-digit code from the app.</li>
      </ol>
      <div className="flex justify-center rounded-xl bg-white p-3">
        <img src={factor.totp.qr_code} alt="QR code for the authenticator app" className="h-44 w-44" />
      </div>
      <p className="break-all text-center font-mono text-xs text-muted-foreground">{factor.totp.secret}</p>
      <Field id="code" label="6-digit code">
        <TextInput id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      </Field>
      <Button type="submit" className="h-10 w-full" disabled={pending || code.length !== 6}>{pending ? 'Checking…' : 'Turn on two-factor sign-in'}</Button>
    </form>
  );
}

export function Mfa() {
  const auth = useAppAuth();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  if (auth.loading) return null;
  if (!auth.user) return <Navigate to="/app/login" replace />;
  const finish = async () => {
    await auth.refresh();
    navigate(auth.isAdmin ? '/app/admin' : '/app', { replace: true });
  };

  if (auth.mfa.mustEnroll) {
    return (
      <AuthFrame title="Set up two-factor sign-in" subtitle="Back-office access requires a second factor. Set it up once on your phone.">
        <TotpEnroll onDone={finish} />
        <button type="button" className="mt-4 text-sm text-muted-foreground hover:text-foreground" onClick={auth.signOut}>Sign out</button>
      </AuthFrame>
    );
  }
  if (!auth.mfa.needsChallenge) return <Navigate to={homePath(auth)} replace />;

  const submit = async (event) => {
    event.preventDefault();
    setPending(true);
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: auth.factors[0].id, code: code.trim() });
    setPending(false);
    if (err) return setError('The code is not correct. Try the next code from the app.');
    finish();
  };
  return (
    <AuthFrame title="Two-factor sign-in" subtitle="Enter the 6-digit code from your authenticator app.">
      <form className="space-y-4" onSubmit={submit}>
        <FormError message={error} />
        <Field id="code" label="6-digit code">
          <TextInput id="code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Button type="submit" className="h-10 w-full" disabled={pending || code.length !== 6}>{pending ? 'Checking…' : 'Continue'}</Button>
      </form>
      <button type="button" className="mt-4 text-sm text-muted-foreground hover:text-foreground" onClick={auth.signOut}>Sign out</button>
    </AuthFrame>
  );
}
