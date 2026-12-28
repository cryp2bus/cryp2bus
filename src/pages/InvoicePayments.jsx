import { Button } from '@/components/ui/button';
import PageHeader from '@/components/site/PageHeader';
import { ArrowRight, Upload, FileCheck2, ShieldCheck, Banknote, FileDown } from 'lucide-react';
import { useLeadModal } from '@/components/LeadModal';

const STEPS = [
  { icon: Banknote, text: 'Apply online and complete KYB' },
  { icon: Upload, text: 'Send us the commercial invoice and beneficiary details' },
  { icon: ShieldCheck, text: 'We check the payer, beneficiary, invoice and purpose of payment' },
  { icon: FileCheck2, text: 'Receive a quote with the settlement method and all costs' },
  { icon: Banknote, text: 'Fund the transaction' },
  { icon: FileDown, text: 'Our operations team executes the payment manually and confirms when it is done' },
];

export default function InvoicePayments() {
  const { openLeadModal } = useLeadModal();

  return (
    <>
      <PageHeader
        eyebrow="Invoice Payments"
        title="Pay Your Business Invoice"
        subtitle="Once your company is onboarded, send us a supplier invoice. We run the compliance checks and quote the settlement before anything is executed."
      />
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16 space-y-16">
        <div className="grid lg:grid-cols-2 gap-8">
          <div className="glass rounded-2xl p-6">
            <h3 className="font-display text-xl font-bold mb-6">How invoice settlement works</h3>
            <ol className="space-y-4">
              {STEPS.map((s, i) => (
                <li key={i} className="flex items-start gap-3">
                  <div className="h-7 w-7 rounded-full bg-teal text-graphite flex items-center justify-center text-xs font-bold shrink-0">
                    {i + 1}
                  </div>
                  <span className="text-sm text-muted-foreground pt-1">{s.text}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="glass rounded-2xl p-6">
            <h3 className="font-display text-xl font-bold mb-6">Compliance checks include</h3>
            <ul className="space-y-3">
              {[
                'Payer verification',
                'Beneficiary verification',
                'Invoice validation',
                'Purpose of payment',
                'Jurisdiction review',
                'Sanctions exposure',
                'Transaction risk assessment',
              ].map((c) => (
                <li key={c} className="flex items-center gap-3 text-sm text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 text-success shrink-0" /> {c}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="glass rounded-2xl p-8 text-center">
          <Button
            size="lg"
            className="max-w-full h-auto min-h-10 whitespace-normal px-4 sm:px-8 py-2 bg-electric text-graphite font-semibold"
            onClick={() =>
              openLeadModal({
                source: 'invoice-apply',
                interest: 'invoice',
              })
            }
          >
            Apply for a business account <ArrowRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      </div>
    </>
  );
}
