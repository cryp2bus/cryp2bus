import { Link } from 'react-router-dom';
import { CONTACT_EMAIL, LEGAL } from '@/lib/demo/config';
import { cn } from '@/lib/utils';
import { usePageTitle } from '@/components/demo/DemoChrome';

export { DemoNoIndex as AppNoIndex, PageHeading, FormError, usePageTitle } from '@/components/demo/DemoChrome';

export function AppLogo({ to = '/app' }) {
  return (
    <Link to={to} className="flex items-center gap-2.5 min-w-0">
      <span className="relative h-8 w-8 rounded-lg bg-gradient-to-br from-electric to-teal flex items-center justify-center shrink-0">
        <span className="absolute inset-0.5 rounded-md bg-graphite flex items-center justify-center font-display font-bold text-sm text-electric">
          C
        </span>
      </span>
      <span className="font-display text-lg font-bold tracking-tight truncate">Cryp2bus</span>
    </Link>
  );
}

export function AppFooter() {
  return (
    <footer className="px-4 py-6 text-center text-xs text-muted-foreground space-y-2">
      <p className="flex flex-wrap justify-center gap-x-3 gap-y-1">
        <a className="text-electric hover:underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
        <Link className="hover:text-foreground" to="/legal/privacy">Privacy</Link>
        <Link className="hover:text-foreground" to="/legal/terms">Terms</Link>
        <Link className="hover:text-foreground" to="/legal/risk">Risks</Link>
      </p>
      <p className="mx-auto max-w-3xl leading-relaxed">{LEGAL.disclosure}</p>
    </footer>
  );
}

const TONES = {
  muted: 'border-border text-muted-foreground',
  amber: 'border-amber-400/40 bg-amber-400/10 text-amber-200',
  blue: 'border-electric/40 bg-electric/10 text-electric',
  green: 'border-success/40 bg-success/10 text-success',
  red: 'border-destructive/40 bg-destructive/10 text-destructive',
};

export function Badge({ meta, className }) {
  const m = meta || { label: '—', tone: 'muted' };
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium', TONES[m.tone], className)}>
      {m.label}
    </span>
  );
}

export function Card({ title, action, children, className }) {
  return (
    <section className={cn('glass rounded-2xl p-5 sm:p-6', className)}>
      {title || action ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title ? <h2 className="font-display text-lg font-semibold">{title}</h2> : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Notice({ tone = 'blue', children }) {
  return <div className={cn('rounded-xl border px-4 py-3 text-sm leading-relaxed', TONES[tone])}>{children}</div>;
}

export function Loading({ label = 'Loading…' }) {
  return <p className="py-6 text-sm text-muted-foreground">{label}</p>;
}

export function DetailList({ items }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words text-sm">{value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AuthFrame({ title, subtitle, children, footer }) {
  usePageTitle(title);
  return (
    <div className="min-h-screen flex flex-col">
      <header className="h-16 px-4 sm:px-6 flex items-center justify-between gap-3">
        <AppLogo to="/app/login" />
        <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">Website</Link>
      </header>
      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-electric">Client cabinet</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{subtitle}</p> : null}
          <div className="glass min-w-0 rounded-2xl p-4 sm:p-8 mt-6">{children}</div>
          {footer ? <div className="mt-5 text-sm text-muted-foreground">{footer}</div> : null}
        </div>
      </main>
      <AppFooter />
    </div>
  );
}
