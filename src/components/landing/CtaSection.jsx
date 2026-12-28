import LeadForm from '@/components/lead/LeadForm';

export default function CtaSection() {
  return (
    <section id="apply" className="py-16 sm:py-20 border-t border-border scroll-mt-20">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="glass rounded-3xl p-5 sm:p-10">
          <div className="text-center max-w-2xl mx-auto mb-8">
            <h2 className="font-display text-3xl sm:text-4xl font-bold break-words">Apply for our services now</h2>
            <p className="mt-3 text-sm text-muted-foreground">
              Leave your contact details,
              and our team will get back to you shortly.
            </p>
          </div>
          <LeadForm source="home-apply" />
        </div>
      </div>
    </section>
  );
}
