import PageHeader from '@/components/site/PageHeader';
import LeadForm from '@/components/lead/LeadForm';

export default function Otc() {
  return (
    <>
      <PageHeader
        eyebrow="OTC"
        title="Cryp2bus OTC"
        subtitle="For larger crypto trades by companies. Onboarded clients receive an individual quote; new clients apply first and complete KYB."
      />
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-16">
        <div className="glass rounded-2xl p-5 sm:p-8">
          <h2 className="font-display text-xl font-bold mb-5">Request an OTC quote</h2>
          <LeadForm source="otc-quote" defaultInterest="otc" />
        </div>
      </div>
    </>
  );
}
