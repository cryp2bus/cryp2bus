import { Zap, FileText, Globe, Landmark } from 'lucide-react';
import LeadForm from '@/components/lead/LeadForm';

const OFFERS = [
  {
    icon: Zap,
    text: 'Fast and easy account opening for businesses across Europe, the UK and the UAE.',
  },
  {
    icon: FileText,
    text: "Cryptocurrency sales through payment of invoices in accordance with your company's line of business.",
  },
  {
    icon: Globe,
    text: 'Paying your invoices worldwide in any currency using your crypto balance.',
  },
  {
    icon: Landmark,
    text: 'Building sustainable financial settlement models using crypto, in accordance with your objectives and applicable laws.',
  },
];

export default function Apply() {
  return (
    <section className="relative">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
        <div className="max-w-3xl">
          <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-2">
            Business application
          </div>
          <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight leading-[1.15]">
            Apply for Cryp2bus corporate services for buying and exchanging cryptocurrencies!
          </h1>
          <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed">
            Buy and sell cryptocurrency for your company and business, pay invoices, or simply
            request an over-the-counter exchange quote. Tell us what you need and how you plan to
            use cryptocurrency in your business model, and our team will contact you immediately.
          </p>
        </div>

        <div className="mt-8">
          <h2 className="font-display text-xl sm:text-2xl font-semibold">Cryp2bus offers:</h2>
          <ul className="mt-4 grid sm:grid-cols-2 gap-3">
            {OFFERS.map((p) => (
              <li key={p.text} className="flex items-start gap-3 glass rounded-xl p-4 text-sm text-muted-foreground leading-relaxed">
                <p.icon className="h-4 w-4 text-electric shrink-0 mt-0.5" />
                {p.text}
              </li>
            ))}
          </ul>
          <p className="mt-6 max-w-3xl text-sm sm:text-base text-muted-foreground leading-relaxed">
            At Cryp2bus, we deliver cryptocurrency to the business world, making payments faster,
            more cost-effective, and more flexible.
          </p>
        </div>

        <div id="apply" className="mt-10 glass rounded-2xl p-5 sm:p-7">
          <h2 className="font-display text-2xl sm:text-3xl font-bold mb-6">Apply for our services now</h2>
          <LeadForm source="apply-page" />
        </div>
      </div>
    </section>
  );
}
