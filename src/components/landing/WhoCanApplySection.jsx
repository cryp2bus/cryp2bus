import { Link } from 'react-router-dom';

const ITEMS = [
  {
    title: 'Who can apply',
    text: 'Companies registered in the EU/EEA that need crypto for legitimate business purposes. We do not serve retail customers.',
  },
  {
    title: 'What we check',
    text: 'Every company completes KYB. Directors and beneficial owners complete identity checks. We may ask about the source of funds and the purpose of transactions.',
  },
  {
    title: 'Who we cannot onboard',
    text: 'Customers residing in the United States, UK citizens, companies from high-risk third countries and sanctioned persons, as set out in our AML Policy.',
  },
];

export default function WhoCanApplySection() {
  return (
    <section className="py-20 border-t border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-2">Eligibility</div>
          <h2 className="font-display text-3xl sm:text-4xl font-bold">Built for companies, with KYB first</h2>
          <p className="mt-4 text-sm text-muted-foreground">
            Availability depends on regulatory requirements in your country and on the outcome of our checks.{' '}
            <Link to="/legal/restricted" className="text-electric hover:underline">
              Restricted countries
            </Link>
          </p>
        </div>
        <div className="grid md:grid-cols-3 gap-4">
          {ITEMS.map((i) => (
            <div key={i.title} className="glass rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold mb-2">{i.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{i.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
