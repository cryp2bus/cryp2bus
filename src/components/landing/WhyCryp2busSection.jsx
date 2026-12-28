import { Percent, Building2, Globe2, Coins, ShieldCheck, Headset } from "lucide-react";

const CARDS = [
  { icon: Percent, title: "Clear Pricing", desc: "Service fee from 0.5%. Your fee, spread and any network costs are shown in your quote and agreement before you trade." },
  { icon: Building2, title: "Business First", desc: "Infrastructure designed specifically for corporate clients." },
  { icon: Globe2, title: "Global Settlement", desc: "Settle supplier invoices across borders, subject to compliance checks." },
  { icon: Coins, title: "Crypto Liquidity", desc: "Major assets such as BTC, ETH, USDT and USDC." },
  { icon: ShieldCheck, title: "Compliance First", desc: "KYB, identity checks of directors and beneficial owners, and sanctions screening before any transaction." },
  { icon: Headset, title: "Human Support", desc: "You talk to a person, not a chatbot." }
];

export default function WhyCryp2busSection() {
  return (
    <section className="py-20 border-t border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-2">Why Cryp2bus</div>
          <h2 className="font-display text-3xl sm:text-4xl font-bold break-words">Built for Corporate Crypto</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {CARDS.map((c) => (
            <div key={c.title} className="group glass min-w-0 rounded-2xl p-6 hover:border-electric/40 transition-colors">
              <div className="h-11 w-11 rounded-xl bg-electric/10 border border-electric/20 flex items-center justify-center mb-4 group-hover:bg-electric/20 transition-colors">
                <c.icon className="h-5 w-5 text-electric" />
              </div>
              <h3 className="font-display text-lg font-semibold mb-2">{c.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{c.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}