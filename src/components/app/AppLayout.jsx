import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { ArrowLeftRight, BarChart3, Coins, Inbox, LifeBuoy, Store, Building2, ClipboardCheck, History, LayoutDashboard, LogOut, Mail, Menu, MessageSquareWarning, Percent, Receipt, ShieldCheck, Users, Wallet, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AppFooter, AppLogo, Loading } from '@/components/app/AppChrome';
import { useAppAuth } from '@/components/app/AppAuth';
import { cn } from '@/lib/utils';
import { useFeatureFlag } from '@/lib/c2b/marketplace';

const CLIENT_NAV = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/app/company', label: 'Company & KYB', icon: Building2 },
  { to: '/app/beneficiaries', label: 'Wallets & accounts', icon: Wallet },
  { to: '/app/requests', label: 'Requests', icon: ArrowLeftRight },
  { to: '/app/history', label: 'History', icon: Receipt },
  { to: '/app/team', label: 'Team', icon: Users },
  { to: '/app/support', label: 'Support', icon: LifeBuoy },
  { to: '/app/security', label: 'Security', icon: ShieldCheck },
];

const CLIENT_MARKET_NAV = { to: '/app/market', label: 'Marketplace', icon: Store };
const ADMIN_MARKET_NAV = { to: '/app/admin/market', label: 'Marketplace queue', icon: Store };

/** Marketplace entries appear only while the marketplace_enabled flag is on. */
function withMarket(nav, item, on) {
  if (!on) return nav;
  const i = nav.findIndex((n) => n.to.endsWith('/requests'));
  return [...nav.slice(0, i + 1), item, ...nav.slice(i + 1)];
}

const ADMIN_NAV = [
  { to: '/app/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/app/admin/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/app/admin/commission', label: 'Commission', icon: Coins },
  { to: '/app/admin/leads', label: 'Leads', icon: Inbox },
  { to: '/app/admin/companies', label: 'Companies / KYB', icon: ClipboardCheck },
  { to: '/app/admin/compliance', label: 'Compliance checks', icon: ShieldCheck },
  { to: '/app/admin/beneficiaries', label: 'Wallets & IBANs', icon: Wallet },
  { to: '/app/admin/requests', label: 'Requests', icon: ArrowLeftRight },
  { to: '/app/admin/disputes', label: 'Disputes', icon: MessageSquareWarning },
  { to: '/app/admin/support', label: 'Support', icon: LifeBuoy },
  { to: '/app/admin/history', label: 'History & CSV', icon: Receipt },
  { to: '/app/admin/fees', label: 'Fees', icon: Percent },
  { to: '/app/admin/emails', label: 'Emails', icon: Mail },
  { to: '/app/admin/audit', label: 'Audit log', icon: History },
  { to: '/app/admin/security', label: 'Security', icon: ShieldCheck },
];

function FullScreenLoading() {
  return <div className="min-h-screen flex items-center justify-center"><Loading /></div>;
}

/** Signed in, second factor done when required, and the right area for the role. */
export function RequireArea({ area }) {
  const auth = useAppAuth();
  const location = useLocation();
  const market = useFeatureFlag('marketplace_enabled');
  if (auth.loading) return <FullScreenLoading />;
  if (!auth.user) return <Navigate to={`/app/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (auth.mfa.needsChallenge || auth.mfa.mustEnroll) return <Navigate to="/app/mfa" replace />;
  if (area === 'admin' && !auth.isAdmin) return <Navigate to="/app" replace />;
  if (area === 'client' && auth.isAdmin) return <Navigate to="/app/admin" replace />;
  const nav = area === 'admin' ? withMarket(ADMIN_NAV, ADMIN_MARKET_NAV, market) : withMarket(CLIENT_NAV, CLIENT_MARKET_NAV, market);
  return <AppLayout nav={nav} admin={area === 'admin'} />;
}

const IDLE_ADMIN_MS = 15 * 60 * 1000;
const IDLE_CLIENT_MS = 60 * 60 * 1000;
export const IDLE_FLAG = 'c2b_idle_signout';

/** Signs out after a period without input (shorter for the back office). Shared across tabs via localStorage. */
function useIdleSignOut(limit, signOut) {
  useEffect(() => {
    const key = 'c2b_last_activity';
    let last = 0;
    const mark = () => {
      const now = Date.now();
      if (now - last > 5000) { last = now; try { localStorage.setItem(key, String(now)); } catch { /* ignore */ } }
    };
    mark();
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const timer = setInterval(() => {
      let seen = last;
      try { seen = Math.max(seen, Number(localStorage.getItem(key)) || 0); } catch { /* ignore */ }
      if (Date.now() - seen > limit) {
        try { sessionStorage.setItem(IDLE_FLAG, '1'); } catch { /* ignore */ }
        signOut();
      }
    }, 30000);
    return () => { clearInterval(timer); events.forEach((e) => window.removeEventListener(e, mark)); };
  }, [limit, signOut]);
}

function AppLayout({ nav, admin }) {
  const { user, signOut } = useAppAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const menuButton = useRef(null);
  const drawer = useRef(null);
  const sidebarRef = useRef(null);
  const wasOpen = useRef(false);
  useEffect(() => setOpen(false), [pathname]);
  // Leaving the company or support page discards in-memory edits. Idle sign-out goes to sign-in, so keep the flags for that screen.
  useEffect(() => {
    if (pathname.startsWith('/app/login') || pathname.startsWith('/app/signin')) return;
    try {
      if (!pathname.startsWith('/app/company')) sessionStorage.removeItem('c2b_unsaved_company');
      if (!pathname.includes('/support')) sessionStorage.removeItem('c2b_unsaved_support_reply');
    } catch { /* ignore */ }
  }, [pathname]);
  const drawerItems = () => (drawer.current ? [...drawer.current.querySelectorAll('a[href], button:not([disabled])')].filter((el) => el.offsetParent !== null) : []);
  // V25: move focus into the opened menu and keep Tab inside it; Escape closes it and returns focus to the menu button.
  useEffect(() => {
    if (!open) {
      if (wasOpen.current) { wasOpen.current = false; if (menuButton.current && menuButton.current.offsetParent !== null) menuButton.current.focus(); }
      return undefined;
    }
    wasOpen.current = true;
    const t = setTimeout(() => {
      const items = drawerItems();
      const active = items.find((el) => el.getAttribute('aria-current') === 'page');
      (active || items[0])?.focus();
    }, 0);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); return; }
      if (e.key !== 'Tab') return;
      const items = [menuButton.current, ...drawerItems()].filter((el) => el && el.offsetParent !== null);
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      if (e.shiftKey && idx <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && (idx === items.length - 1 || idx === -1)) { e.preventDefault(); items[0].focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [open]);
  // V25: when the cabinet switches to the wide layout with the menu open, move focus to the same link in the sidebar.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => {
      if (!e.matches || !open) return;
      const focused = document.activeElement;
      const href = focused?.getAttribute?.('href');
      setOpen(false);
      wasOpen.current = false;
      setTimeout(() => {
        const links = sidebarRef.current ? [...sidebarRef.current.querySelectorAll('a[href]')] : [];
        const same = href ? links.find((a) => a.getAttribute('href') === href) : null;
        (same || links.find((a) => a.getAttribute('aria-current') === 'page') || links[0])?.focus();
      }, 0);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [open]);
  useIdleSignOut(admin ? IDLE_ADMIN_MS : IDLE_CLIENT_MS, signOut);

  const sidebar = (
    <div className="flex h-full flex-col gap-5">
      <AppLogo to={admin ? '/app/admin' : '/app'} />
      <div className="rounded-xl border border-border bg-background/40 px-3 py-3">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-electric">{admin ? 'Back office' : 'Business cabinet'}</p>
        <p className="mt-1 truncate text-sm text-muted-foreground">{user.email}</p>
      </div>
      <nav className="space-y-1">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                isActive ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground',
              )
            }
          >
            <Icon className="h-4 w-4 shrink-0" />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto space-y-3">
        <Button type="button" variant="ghost" className="w-full justify-start" onClick={signOut}>
          <LogOut className="h-4 w-4" />
          Sign out
        </Button>
        <Link to="/" className="block px-3 text-xs text-muted-foreground hover:text-foreground">Back to the website</Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <aside ref={sidebarRef} className="hidden lg:flex lg:flex-col lg:h-screen lg:sticky lg:top-[var(--c2b-test-banner-h,0px)] border-r border-border bg-card/70 px-4 py-5 overflow-y-auto">
        {sidebar}
      </aside>
      {open ? (
        <div className="lg:hidden fixed inset-0 z-50">
          <button type="button" className="absolute inset-0 bg-black/60" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div ref={drawer} role="dialog" aria-modal="true" aria-label="Menu" className="relative h-full w-[min(100%,300px)] bg-card border-r border-border px-4 py-5 overflow-y-auto">{sidebar}</div>
        </div>
      ) : null}
      <div className="min-w-0">
        <header className="sticky top-[var(--c2b-test-banner-h,0px)] z-30 flex items-center gap-3 border-b border-border bg-background/80 px-4 py-3 backdrop-blur lg:hidden">
          <button ref={menuButton} type="button" className="rounded-md p-2" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <AppLogo to={admin ? '/app/admin' : '/app'} />
          <span className="ml-auto rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{admin ? 'Back office' : 'Cabinet'}</span>
        </header>
        <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
        <AppFooter />
      </div>
    </div>
  );
}
