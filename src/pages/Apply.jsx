import { ShieldCheck, Building2, FileCheck2 } from 'lucide-react';
import LeadForm from '@/components/lead/LeadForm';

const POINTS = [
  { icon: Building2, text: 'For companies registered in the EU/EEA. No retail customers.' },
  { icon: FileCheck2, text: 'We review your application and contact you by email.' },
  { icon: ShieldCheck, text: 'Services start only after KYB checks and a signed agreement.' },
];

export default function Apply() {
  return (
    <section className="relative">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-10 sm:py-16 grid lg:grid-cols-5 gap-8 lg:gap-12">
        <div className="lg:col-span-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-2">Business application</div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">Apply for a Cryp2bus business account</h1>
          <p className="mt-4 text-muted-foreground">
            Buy and sell crypto for your company, settle supplier invoices or request an OTC quote.
            Tell us what you need, and our team will get back to you.
          </p>
          <ul className="mt-6 space-y-3">
            {POINTS.map((p) => (
              <li key={p.text} className="flex items-start gap-3 text-sm text-muted-foreground">
                <p.icon className="h-4 w-4 text-electric shrink-0 mt-0.5" />
                {p.text}
              </li>
            ))}
          </ul>
        </div>
        <div id="apply" className="lg:col-span-3 glass rounded-2xl p-5 sm:p-7">
          <LeadForm source="apply-page" />
        </div>
      </div>
    </section>
  );
}
