import { createContext, useContext, useEffect, useState } from 'react';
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
  const openLeadModal = (opts = {}) => {
    const source = opts.source || 'website';
    const interest =
      opts.interest || INTEREST_BY_SOURCE.find(([re]) => re.test(source))?.[1] || 'buy-sell';
    setState({
      source,
      title: opts.title || null,
      message: opts.message || '',
      extra: opts.extra || {},
      interest,
    });
  };
  const closeLeadModal = () => setState(null);
  return (
    <LeadModalContext.Provider value={{ openLeadModal, closeLeadModal }}>
      {children}
      {state && <LeadModal {...state} onClose={closeLeadModal} />}
    </LeadModalContext.Provider>
  );
}

export function useLeadModal() {
  return useContext(LeadModalContext);
}

function LeadModal({ onClose, source, title, message, extra, interest }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title || 'Apply for a business account'}
        className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl border border-border bg-card p-5 sm:p-7"
      >
        <button type="button" onClick={onClose} aria-label="Close" className="absolute top-3 right-3 p-1.5 text-muted-foreground hover:text-foreground">
          <X className="h-5 w-5" />
        </button>
        <h2 className="font-display text-xl font-bold pr-8">{title || 'Apply for a business account'}</h2>
        <p className="text-sm text-muted-foreground mt-1 mb-5">
          For companies only. Tell us about your business and we will get back to you by email.
        </p>
        <LeadForm source={source} defaultInterest={interest} initialMessage={message} extra={extra} compact />
      </div>
    </div>
  );
}
