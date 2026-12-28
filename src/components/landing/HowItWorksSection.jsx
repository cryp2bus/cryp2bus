import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ArrowRight, Upload, FileCheck2, Wallet, ShieldCheck, Banknote, FileDown } from "lucide-react";

const BUY_STEPS = [
  { icon: Banknote, text: "Apply online for a business account" },
  { icon: ShieldCheck, text: "Complete KYB for the company, its directors and beneficial owners" },
  { icon: FileCheck2, text: "Sign the client agreement" },
  { icon: Wallet, text: "Request a quote for the asset and amount you need" },
  { icon: Banknote, text: "Accept the quote and transfer funds" },
  { icon: FileCheck2, text: "Our operations team executes the transaction manually; it shows as pending until it is done" },
  { icon: Wallet, text: "Receive crypto to the wallet address your company provided" }
];

const INVOICE_STEPS = [
  { icon: Banknote, text: "Apply online and complete KYB" },
  { icon: Upload, text: "Send us the commercial invoice and beneficiary details" },
  { icon: ShieldCheck, text: "We check the payer, beneficiary, invoice and purpose of payment" },
  { icon: FileCheck2, text: "Receive a quote with the settlement method and all costs" },
  { icon: Banknote, text: "Fund the transaction" },
  { icon: FileDown, text: "Our operations team executes the payment manually and confirms when it is done" }
];

export default function HowItWorksSection() {
  return (
    <section className="py-20 border-t border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <div className="text-xs font-semibold uppercase tracking-wider text-electric mb-2">How It Works</div>
          <h2 className="font-display text-3xl sm:text-4xl font-bold break-words">Corporate Crypto Without the Complexity</h2>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <FlowCard title="Buy or Sell Crypto" steps={BUY_STEPS} cta="Learn more" to="/exchange" accent="electric" />
          <FlowCard title="Pay an Invoice" steps={INVOICE_STEPS} cta="Learn more" to="/invoice-payments" accent="teal" />
        </div>
      </div>
    </section>
  );
}

function FlowCard({ title, steps, cta, to, accent }) {
  const dot = accent === "electric" ? "bg-electric" : "bg-teal";
  return (
    <div className="glass min-w-0 rounded-2xl p-6 sm:p-8">
      <h3 className="font-display text-xl font-bold mb-6">{title}</h3>
      <ol className="space-y-4 mb-8">
        {steps.map((s, i) => (
          <li key={i} className="flex items-start gap-3">
            <div className="flex flex-col items-center">
              <div className={`h-7 w-7 rounded-full ${dot} text-graphite flex items-center justify-center text-xs font-bold shrink-0`}>{i + 1}</div>
              {i < steps.length - 1 && <div className="w-px flex-1 bg-border mt-1 min-h-[20px]" />}
            </div>
            <span className="text-sm text-muted-foreground pt-1">{s.text}</span>
          </li>
        ))}
      </ol>
      <Button asChild variant="outline" className="h-auto min-h-9 w-full whitespace-normal"><Link to={to}>{cta} <ArrowRight className="h-4 w-4 ml-1" /></Link></Button>
    </div>
  );
}