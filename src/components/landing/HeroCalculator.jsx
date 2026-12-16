import { useMemo, useState } from "react";
import { parseDecimal } from "@/lib/c2b/numbers";
import { ArrowRight, Calculator, FileText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMarketData, formatPrice } from "@/lib/useMarketData";
import { useLeadModal } from "@/components/LeadModal";

const FIAT = ["EUR", "USD", "GBP", "CHF"];
const CRYPTO = ["BTC", "ETH", "USDT", "USDC"];

export default function HeroCalculator() {
  const { data } = useMarketData(90000);
  const { openLeadModal } = useLeadModal();
  const [mode, setMode] = useState("crypto");
  const [payCurrency, setPayCurrency] = useState("EUR");
  const [asset, setAsset] = useState("BTC");
  const [payText, setPayText] = useState("50000");
  const parsed = parseDecimal(payText);
  const payAmount = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  const negative = Number.isFinite(parsed) && parsed < 0;
  const [invoice, setInvoice] = useState({ amount: "", currency: "EUR", country: "", pay: "EUR", method: "Bank Transfer (SEPA/SWIFT)" });
  const setInv = (k) => (e) => setInvoice((v) => ({ ...v, [k]: e.target.value }));

  const pairs = data?.pairs || [];
  const isLive = Boolean(pairs.length);

  const rate = useMemo(() => {
    const direct = pairs.find((p) => p.pair === `${asset}/${payCurrency}`);
    if (direct) return { value: direct.price, unit: payCurrency, note: `Market reference ${asset}/${payCurrency}` };
    const usd = pairs.find((p) => p.pair === `${asset}/USD`);
    if (usd) return { value: usd.price, unit: "USD", note: `Indicative · USD reference, not converted to ${payCurrency}` };
    return null;
  }, [pairs, asset, payCurrency]);

  const feeRate = 0.005;
  const received = rate ? (payAmount * (1 - feeRate)) / rate.value : null;

  return (
    <div className="glass rounded-2xl p-5 sm:p-6 w-full max-w-md">
      <div className="grid grid-cols-2 gap-2 p-1 bg-secondary/60 rounded-xl mb-5">
        <button onClick={() => setMode("crypto")}
          className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-colors ${mode === "crypto" ? "bg-electric text-graphite" : "text-muted-foreground"}`}>
          <Calculator className="h-4 w-4" /> I Need Crypto
        </button>
        <button onClick={() => setMode("invoice")}
          className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-colors ${mode === "invoice" ? "bg-electric text-graphite" : "text-muted-foreground"}`}>
          <FileText className="h-4 w-4" /> I Need to Pay an Invoice
        </button>
      </div>

      {mode === "crypto" ? (
        <div className="space-y-4">
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">You Pay</label>
            <div className="flex gap-2">
              <input type="text" inputMode="decimal" value={payText} onChange={(e) => setPayText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                  e.preventDefault();
                  const base = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
                  const next = e.key === "ArrowUp" ? Math.floor(base) + 1 : Math.max(0, Math.ceil(base) - 1);
                  setPayText(String(next));
                }}
                aria-invalid={negative || undefined}
                className="flex-1 bg-background border border-border rounded-lg px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-electric" />
              <select value={payCurrency} onChange={(e) => setPayCurrency(e.target.value)}
                className="bg-background border border-border rounded-lg px-3 py-2.5 text-sm font-medium focus:outline-none">
                {FIAT.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">You Receive</label>
            <select value={asset} onChange={(e) => setAsset(e.target.value)}
              className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm font-medium focus:outline-none">
              {CRYPTO.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="space-y-2 pt-2 border-t border-border">
            {negative ? <p className="text-xs text-destructive" role="alert">Enter an amount greater than zero.</p> : null}
            <Row label="Reference rate" value={rate ? `${formatPrice(rate.value)} ${rate.unit}` : "—"} note={rate?.note} />
            <Row label="Service fee (from)" value="0.5%" />
            <div className="flex items-center justify-between pt-2">
              <span className="text-sm text-muted-foreground">Illustrative estimate</span>
              <span className="font-mono text-lg font-semibold text-electric">{received != null ? (received > 0 && received < 0.000001 ? `< 0.000001 ${asset}` : `${received.toFixed(6)} ${asset}`) : "—"}</span>
            </div>
          </div>
          <Button onClick={() => openLeadModal({ source: "calculator-quote", interest: "buy-sell" })} className="w-full bg-electric hover:bg-electric/90 text-graphite font-semibold">Apply to get a quote <ArrowRight className="h-4 w-4 ml-1" /></Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Field label="Invoice Amount"><input type="text" inputMode="decimal" placeholder="0.00" value={invoice.amount} onChange={setInv("amount")} className="flex-1 bg-background border border-border rounded-lg px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-electric" /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Invoice Currency"><select value={invoice.currency} onChange={setInv("currency")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none">{FIAT.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Beneficiary Country"><input value={invoice.country} onChange={setInv("country")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none" placeholder="Germany" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Payment Currency"><select value={invoice.pay} onChange={setInv("pay")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none">{["EUR", "USD", "GBP", "CHF", "USDT", "USDC"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Settlement Method"><select value={invoice.method} onChange={setInv("method")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none"><option>Bank Transfer (SEPA/SWIFT)</option><option>Crypto Settlement</option><option>Hybrid</option></select></Field>
          </div>
          <Button onClick={() => {
            const parts = [
              invoice.amount.trim() ? `Invoice amount: ${invoice.amount.trim()} ${invoice.currency}` : null,
              invoice.country.trim() ? `Beneficiary country: ${invoice.country.trim()}` : null,
              `Payment currency: ${invoice.pay}`,
              `Settlement method: ${invoice.method}`,
            ].filter(Boolean);
            openLeadModal({ source: "calculator-invoice", interest: "invoice", message: parts.join("\n") });
          }} className="w-full bg-electric hover:bg-electric/90 text-graphite font-semibold">Apply for invoice settlement <ArrowRight className="h-4 w-4 ml-1" /></Button>
        </div>
      )}

      <div className="mt-4 flex items-start gap-2 text-[11px] leading-snug text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 text-success shrink-0 mt-px" />
        {isLive
          ? "Illustration only, based on public market data. Not a quote or offer. Final rate, fees and network costs are confirmed in a quote after onboarding."
          : "Market data temporarily unavailable."}
      </div>
    </div>
  );
}

function Row({ label, value, note }) {
  return (
    <div className="flex items-center justify-between">
      <div>
        <span className="text-sm text-muted-foreground">{label}</span>
        {note && <span className="block text-[10px] text-muted-foreground/70">{note}</span>}
      </div>
      <span className="font-mono text-sm">{value}</span>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <label className="text-xs text-muted-foreground mb-1.5 block">{label}</label>
      {children}
    </div>
  );
}