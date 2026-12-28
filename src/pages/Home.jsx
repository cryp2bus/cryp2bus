import HeroSection from "@/components/landing/HeroSection";
import MarketTicker from "@/components/market/MarketTicker";
import LiquidityBoard from "@/components/market/LiquidityBoard";
import HowItWorksSection from "@/components/landing/HowItWorksSection";
import WhyCryp2busSection from "@/components/landing/WhyCryp2busSection";
import WhoCanApplySection from "@/components/landing/WhoCanApplySection";
import CtaSection from "@/components/landing/CtaSection";

export default function Home() {
  return (
    <>
      <HeroSection />
      <MarketTicker />
      <HowItWorksSection />
      <WhyCryp2busSection />
      <WhoCanApplySection />
      <section className="py-20 border-t border-border">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-2">Markets</div>
            <h2 className="font-display text-3xl sm:text-4xl font-bold break-words">Market Reference Prices</h2>
            <p className="mt-3 text-sm text-muted-foreground">Public market data for orientation. Your price is confirmed in a quote after onboarding.</p>
          </div>
          <LiquidityBoard />
        </div>
      </section>
      <CtaSection />
    </>
  );
}
