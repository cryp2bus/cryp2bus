import { Button } from '@/components/ui/button';
import PageHeader from '@/components/site/PageHeader';
import LiquidityBoard from '@/components/market/LiquidityBoard';
import { ArrowRight } from 'lucide-react';
import { useLeadModal } from '@/components/LeadModal';

export default function Exchange() {
  const { openLeadModal } = useLeadModal();

  return (
    <>
      <PageHeader
        eyebrow="Exchange"
        title="Buy and Sell Crypto for Your Business"
        subtitle="After onboarding, request a quote for major assets such as BTC, ETH, USDT and USDC and receive crypto to your company's wallet address. Transactions are executed manually by our operations team."
      />
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16 space-y-16">
        <LiquidityBoard />
        <div className="glass rounded-2xl p-8 text-center">
          <h2 className="font-display text-2xl font-bold mb-3 break-words">Ready to start?</h2>
          <p className="text-muted-foreground mb-6 max-w-md mx-auto">
            Apply for a business account, complete KYB and sign the agreement. Then request your first quote.
          </p>
          <Button
            size="lg"
            className="max-w-full h-auto min-h-10 whitespace-normal px-4 sm:px-8 py-2 bg-electric text-graphite font-semibold"
            onClick={() =>
              openLeadModal({ source: 'exchange-apply' })
            }
          >
            Apply for a business account <ArrowRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      </div>
    </>
  );
}
