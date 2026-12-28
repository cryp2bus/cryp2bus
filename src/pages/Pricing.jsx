import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import PageHeader from '@/components/site/PageHeader';
import { ArrowRight } from 'lucide-react';
import { useLeadModal } from '@/components/LeadModal';

export default function Pricing() {
  const { openLeadModal } = useLeadModal();

  return (
    <>
      <PageHeader
        eyebrow="Pricing"
        title="Simple B2B Pricing"
        subtitle="A simple service fee. Every cost is shown in your quote and agreement before you trade."
      />
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="glass min-w-0 rounded-2xl p-5 sm:p-10 text-center relative overflow-hidden">
            <div className="absolute inset-0 bg-grid opacity-10" />
            <div className="relative">
              <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-3">
                Service fee from
              </div>
              <div className="font-display text-7xl font-bold">
                0.5<span className="text-3xl text-muted-foreground">%</span>
              </div>
              <p className="mt-4 text-muted-foreground">
                Per transaction. No setup fee.
              </p>
              <p className="mt-2 text-sm text-muted-foreground/80">
                The final fee depends on asset, volume and settlement method. Exchange rate spread and blockchain network or bank fees may apply and are shown in your quote.
              </p>
              <Button
                size="lg"
                className="mt-8 max-w-full h-auto min-h-10 whitespace-normal px-4 sm:px-8 py-2 bg-electric text-graphite font-semibold"
                onClick={() =>
                  openLeadModal({ source: 'pricing-apply' })
                }
              >
                Apply for a business account <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </div>
          <div className="glass min-w-0 rounded-2xl p-5 sm:p-10 flex flex-col justify-center">
            <div className="text-xs font-semibold uppercase tracking-wider text-teal mb-3">
              OTC Desk
            </div>
            <h3 className="font-display text-2xl font-bold mb-3 break-words">
              Need to execute a large transaction?
            </h3>
            <p className="text-muted-foreground mb-6">
              For larger trades, request an individual OTC quote after onboarding.
            </p>
            <Link to="/otc" className="max-w-full">
              <Button size="lg" variant="outline" className="max-w-full h-auto min-h-10 whitespace-normal px-4 sm:px-8 py-2">
                Request an OTC quote <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
