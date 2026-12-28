import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLeadModal } from '@/components/LeadModal';
import BrandLogo from '@/components/site/BrandLogo';

const NAV = [
  { label: 'Exchange', to: '/exchange' },
  { label: 'Invoice Payments', to: '/invoice-payments' },
  { label: 'OTC', to: '/otc' },
  { label: 'Markets', to: '/markets' },
  { label: 'How It Works', to: '/how-it-works' },
  { label: 'Pricing', to: '/pricing' },
  { label: 'Compliance', to: '/security' },
  { label: 'About', to: '/about' },
  { label: 'Blog', to: '/blog' },
  { label: 'FAQ', to: '/faq' },
];

export default function SiteHeader() {
  const [open, setOpen] = useState(false);
  const menuButtons = useRef([]);
  const panelRef = useRef(null);
  const visibleMenuButton = () => menuButtons.current.find((b) => b && b.offsetParent !== null) || null;
  // V67: collapse the desktop navigation into Menu when logo, links and actions do not fit (e.g. enlarged text spacing).
  const [compact, setCompact] = useState(false);
  const rowRef = useRef(null);
  const logoRef = useRef(null);
  const navRef = useRef(null);
  const actionsRef = useRef(null);
  const navWidth = useRef(0);
  const actionsWidth = useRef(0);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return undefined;
    const measure = () => {
      const nav = navRef.current;
      const actions = actionsRef.current;
      if (nav && getComputedStyle(nav).display !== 'none' && nav.scrollWidth) navWidth.current = nav.scrollWidth;
      // The desktop actions are hidden below md; keep the last measured width.
      if (actions && getComputedStyle(actions).display !== 'none') {
        const menu = actions.querySelector('[data-menu-button]');
        const menuW = menu && getComputedStyle(menu).display !== 'none' ? menu.offsetWidth + 8 : 0;
        actionsWidth.current = actions.scrollWidth - menuW;
      }
      if (!navWidth.current) return;
      const logo = logoRef.current?.offsetWidth ?? 0;
      const needed = logo + navWidth.current + actionsWidth.current + 24;
      // Also detect children that are pushed past the right edge or squeezed below their content width.
      const rowRight = row.getBoundingClientRect().right;
      const spilling = [...row.querySelectorAll('a, button')].some((el) => el.offsetParent !== null && el.getBoundingClientRect().right > rowRight + 1);
      const squeezed = [...row.children].some((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'none');
      setCompact(needed > row.clientWidth + 1 || spilling || squeezed || row.scrollWidth > row.clientWidth + 1);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(row);
    // Text spacing changes can squeeze the logo without resizing the row.
    for (const el of row.children) ro?.observe(el);
    if (navRef.current) ro?.observe(navRef.current);
    window.addEventListener('resize', measure);
    document.fonts?.ready?.then(measure).catch(() => {});
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [compact]);
  useEffect(() => { if (compact === false && open && window.innerWidth >= 1280) setOpen(false); }, [compact]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        visibleMenuButton()?.focus();
        return;
      }
      // V25: keep Tab inside the open menu panel and its Menu button.
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = [visibleMenuButton(), ...panelRef.current.querySelectorAll('a[href], button:not([disabled])')].filter((el) => el && el.offsetParent !== null);
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      if (e.shiftKey && idx <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && (idx === items.length - 1 || idx === -1)) { e.preventDefault(); items[0].focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  // V25: move focus to the first item when the menu opens.
  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector('a[href], button:not([disabled])');
    first?.focus();
  }, [open]);
  const { pathname } = useLocation();
  // V28: "/faq/" and "/faq" are the same section.
  const current = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const isCurrent = (to) => current === to;
  const { openLeadModal } = useLeadModal();

  const openAccount = () => {
    openLeadModal({ source: 'header-apply' });
    setOpen(false);
  };

  const contact = (fromMenu = false) => {
    // V36: the mobile menu item disappears with the menu, so focus returns to the Menu button instead.
    openLeadModal({ source: 'header-contact', title: 'Contact Cryp2bus', returnFocus: fromMenu ? visibleMenuButton() : null });
    setOpen(false);
  };

  return (
    <header className="sticky top-[var(--c2b-test-banner-h,0px)] z-50 glass-strong border-b border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div ref={rowRef} className="flex h-14 sm:h-16 items-center justify-between gap-3">
          <div ref={logoRef} className="min-w-0 shrink"><BrandLogo markClassName="h-8 w-8 sm:h-9 sm:w-9" /></div>

          <nav ref={navRef} className={`${compact ? 'hidden' : 'hidden xl:flex'} items-center gap-0.5`}>
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                aria-current={isCurrent(n.to) ? 'page' : undefined}
                className={`px-2.5 py-2 text-[13px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  isCurrent(n.to)
                    ? 'text-foreground bg-secondary'
                    : 'text-muted-foreground hover:text-foreground hover:bg-secondary/60'
                }`}
              >
                {n.label}
              </Link>
            ))}
          </nav>

          <div ref={actionsRef} className="hidden md:flex items-center gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => contact(false)}
            >
              Contact
            </Button>
            <Button
              size="sm"
              className="bg-electric hover:bg-electric/90 text-graphite font-semibold glow-electric"
              onClick={openAccount}
            >
              <span className="hidden lg:inline">Apply for an account</span>
              <span className="lg:hidden">Apply</span>
            </Button>
            <button
              data-menu-button
              ref={(el) => { menuButtons.current[0] = el; }}
              className={`${compact ? '' : 'xl:hidden'} p-2 text-foreground`}
              onClick={() => setOpen(!open)}
              aria-label="Menu"
              aria-expanded={open}
              aria-controls="site-mobile-menu"
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>

          <button
            ref={(el) => { menuButtons.current[1] = el; }}
            className="md:hidden p-2 text-foreground -mr-1"
            onClick={() => setOpen(!open)}
            aria-label="Menu"
            aria-expanded={open}
            aria-controls="site-mobile-menu"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {open && (
        <div ref={panelRef} id="site-mobile-menu" className={`${compact ? '' : 'xl:hidden'} border-t border-border bg-card/95 backdrop-blur-xl max-h-[calc(100dvh-3.5rem-var(--c2b-test-banner-h,0px))] overflow-y-auto`}>
          <div className="px-4 py-4 space-y-1">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setOpen(false)}
                aria-current={isCurrent(n.to) ? 'page' : undefined}
                className={`block px-3 py-2.5 text-sm font-medium rounded-md hover:bg-secondary ${
                  isCurrent(n.to) ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {n.label}
              </Link>
            ))}
            <div className="pt-3 flex flex-col gap-2 border-t border-border mt-3 md:hidden">
              <Button variant="outline" className="w-full" onClick={() => contact(true)}>
                Contact
              </Button>
              <Button className="w-full bg-electric text-graphite font-semibold" onClick={openAccount}>
                Apply for an account
              </Button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
