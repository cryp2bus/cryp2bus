const ITEMS = [
  {
    title: 'Worldwide',
    text: 'Fast and easy account opening for businesses worldwide.',
  },
  {
    title: 'What you can do',
    text: 'Buy and sell crypto, pay invoices, request an OTC exchange quote, or build a crypto settlement model for your company.',
  },
  {
    title: 'For companies',
    text: 'Cryp2bus is built for corporate workflows — buying and selling crypto, settling invoices and larger OTC trades.',
  },
];

export default function WhoCanApplySection() {
  return (
    <section className="py-20 border-t border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-2">Markets</div>
          <h2 className="font-display text-3xl sm:text-4xl font-bold break-words">
            Built for businesses worldwide
          </h2>
          <p className="mt-4 text-sm text-muted-foreground">
            Cryp2bus delivers cryptocurrency to the business world, making payments faster, more
            cost-effective, and more flexible.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {ITEMS.map((i) => (
            <div key={i.title} className="glass min-w-0 rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold mb-2">{i.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{i.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
