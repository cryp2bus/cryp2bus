import { Link } from "react-router-dom";
import PageHeader from "@/components/site/PageHeader";
import { ShieldCheck, FileCheck2, Search, Eye, Users, Wallet } from "lucide-react";
import { COMPANY, OPERATOR_STATEMENT } from "@/lib/company";

const SECTIONS = [
  { icon: FileCheck2, title: "Business Verification (KYB)", desc: "Every company is verified before any transaction: registration, ownership and control structure, and the purpose of the business relationship." },
  { icon: Users, title: "Directors & Beneficial Owners", desc: "Directors and ultimate beneficial owners are identified and verified." },
  { icon: Search, title: "AML Checks", desc: "A risk-based approach under the Czech AML Act, with enhanced due diligence where the risk is higher." },
  { icon: ShieldCheck, title: "Sanctions Screening", desc: "Customers, directors and beneficial owners are screened against sanctions lists and adverse media." },
  { icon: Eye, title: "Transaction Review", desc: "Transactions are considered against the customer's business and payment patterns." },
  { icon: Wallet, title: "Source of Funds", desc: "Where necessary, we ask about the source and origin of funds and may refuse a relationship if information cannot be verified." }
];

export default function Security() {
  return (
    <>
      <PageHeader eyebrow="Compliance" title="Compliance & Onboarding" subtitle="How we check companies before providing any service." />
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16">
        <div className="glass rounded-2xl p-6 mb-8 text-sm text-muted-foreground leading-relaxed">
          <p className="font-medium text-foreground mb-2">Who operates Cryp2bus</p>
          <p>
            {OPERATOR_STATEMENT} Registered address: {COMPANY.address}. Registered with the {COMPANY.courtRegistry}.{" "}
            <Link to="/legal/imprint" className="text-electric hover:underline">Legal notice</Link>
          </p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {SECTIONS.map((s) => (
            <div key={s.title} className="glass rounded-2xl p-6">
              <div className="h-11 w-11 rounded-xl bg-electric/10 border border-electric/20 flex items-center justify-center mb-4">
                <s.icon className="h-5 w-5 text-electric" />
              </div>
              <h3 className="font-display text-base font-semibold mb-2">{s.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{s.desc}</p>
            </div>
          ))}
        </div>
        <div className="mt-10 glass rounded-2xl p-6 text-sm text-muted-foreground">
          Cryp2bus does not help anyone get around banking AML/KYC checks, sanctions, currency controls or exchange
          restrictions. See our{" "}
          <Link to="/legal/aml" className="text-electric hover:underline">AML Policy</Link> and{" "}
          <Link to="/legal/restricted" className="text-electric hover:underline">Restricted Countries</Link>.
        </div>
      </div>
    </>
  );
}
