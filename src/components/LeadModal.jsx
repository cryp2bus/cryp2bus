import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import LeadForm from '@/components/lead/LeadForm';

const LeadModalContext = createContext();

const INTEREST_BY_SOURCE = [
  [/otc/, 'otc'],
  [/invoice/, 'invoice'],
  [/contact/, 'other'],
];

export function LeadModalProvider({ children }) {
  const [state, setState] = useState(null);
  const returnFocus = useRef(null);
  const openLeadModal = (opts = {}) => {
    // V36: a control that is removed when the modal opens (e.g. Contact in the mobile menu) names the element to return focus to.
    returnFocus.current = opts.returnFocus && typeof opts.returnFocus.focus === 'function' ? opts.returnFocus : null;
    const source = opts.source || 'website';
    const interest =
      opts.interest || INTEREST_BY_SOURCE.find(([re]) => re.test(source))?.[1] || 'buy-sell';
    setState({
      source,
      title: opts.title || null,
      message: opts.message || '',
      summary: Array.isArray(opts.summary) ? opts.summary : null,
      extra: opts.extra || {},
      interest,
    });
  };
  const closeLeadModal = () => setState(null);
  return (
    <LeadModalContext.Provider value={{ openLeadModal, closeLeadModal }}>
      {children}
      {state && <LeadModal {...state} returnFocus={returnFocus} onClose={closeLeadModal} />}
    </LeadModalContext.Provider>
  );
}

export function useLeadModal() {
  return useContext(LeadModalContext);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function LeadModal({ onClose, source, title, message, extra, interest, summary, returnFocus }) {
  const dialog = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    const first = dialog.current?.querySelector('input:not([type="hidden"]), select, textarea');
    (first || dialog.current)?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { onClose(); return; }
      if (e.key !== 'Tab' || !dialog.current) return;
      const items = [...dialog.current.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      if (e.shiftKey && idx <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && (idx === items.length - 1 || idx === -1)) { e.preventDefault(); items[0].focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const target = returnFocus?.current;
      if (target && target.isConnected && target.offsetParent !== null) target.focus();
      else if (opener && opener.isConnected && typeof opener.focus === 'function' && opener !== document.body) opener.focus();
      else {
        const menu = [...document.querySelectorAll('button[aria-label="Menu"]')].find((b) => b.offsetParent !== null);
        menu?.focus();
      }
      if (returnFocus) returnFocus.current = null;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title || 'Apply for our services now'}
        className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl border border-border bg-card p-5 sm:p-7"
      >
        <button type="button" onClick={onClose} aria-label="Close" className="absolute top-3 right-3 p-1.5 text-muted-foreground hover:text-foreground">
          <X className="h-5 w-5" />
        </button>
        <h2 className="font-display text-xl font-bold pr-8">{title || 'Apply for our services now'}</h2>
        <p className="text-sm text-muted-foreground mt-1 mb-5">
          Leave your contact details, and our team will get back to you shortly.
        </p>
        {summary?.length ? (
          <dl className="mb-5 grid gap-x-4 gap-y-1 rounded-lg border border-border bg-secondary/30 p-3 text-sm sm:grid-cols-[auto_1fr]" data-testid="lead-summary">
            {summary.map(([k, v]) => (
              <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words sm:text-right">{v}</dd></div>
            ))}
          </dl>
        ) : null}
        <LeadForm source={source} defaultInterest={interest} initialMessage={message} extra={extra} />
      </div>
    </div>
  );
}
