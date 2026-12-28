import { useEffect, useMemo, useRef, useState } from "react";
import { inspectAmount, recognizedText, stepCents, nbspUnit } from "@/lib/c2b/numbers";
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
  const [invoice, setInvoice] = useState({ amount: "", currency: "EUR", country: "", pay: "EUR", method: "Bank Transfer (SEPA/SWIFT)" });
  // V06 / V12 / V13: classify the typed amount; parseDecimal itself is unchanged.
  const payInfo = inspectAmount(payText);
  const payAmount = payInfo.status === "ok" ? payInfo.value : 0;
  const negative = payInfo.status === "negative";
  const [payBlurred, setPayBlurred] = useState(false);
  const payError = payInfo.status === "multiple" ? "Enter one amount only."
    : negative ? "Enter an amount greater than zero."
    : payInfo.status === "invalid" ? "Enter the amount using digits, with a dot or comma for decimals."
    : payInfo.status === "incomplete" && payBlurred ? "The amount is incomplete. Add the digits after the decimal separator."
    : "";
  const payBlocked = Boolean(payError) || payInfo.status === "incomplete";
  const recognized = ["ok", "zero"].includes(payInfo.status) ? recognizedText(payInfo.value) : "";
  // V15: invoice amount validation before the contact form opens.
  const invoiceRef = useRef(null);
  const [invoiceBlurred, setInvoiceBlurred] = useState(false);
  const [invoiceTried, setInvoiceTried] = useState(false);
  const invInfo = inspectAmount(invoice.amount);
  const invoiceError = !invoice.amount.trim() ? (invoiceTried ? "Enter the invoice amount." : "")
    : invInfo.status === "multiple" ? "Enter one amount only."
    : invInfo.status === "negative" || invInfo.status === "zero" ? "Enter an amount greater than zero."
    : invInfo.status === "invalid" ? "Enter the amount using digits, with a dot or comma for decimals."
    : invInfo.status === "incomplete" && (invoiceBlurred || invoiceTried) ? "The amount is incomplete. Add the digits after the decimal separator."
    : "";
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
  const received = rate && !payBlocked ? (payAmount * (1 - feeRate)) / rate.value : null;
  // V70: announce the new estimate once the input has paused, without moving focus.
  const estimateText = received != null ? (received > 0 && received < 0.000001 ? `less than 0.000001 ${asset}` : `${received.toFixed(6)} ${asset}`) : "";
  const [estimateAnnouncement, setEstimateAnnouncement] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setEstimateAnnouncement(estimateText ? `Illustrative estimate: ${estimateText}` : ""), 800);
    return () => clearTimeout(t);
  }, [estimateText]);

  return (
    <div className="glass min-w-0 rounded-2xl p-3 sm:p-6 w-full max-w-md [container-type:inline-size]">
      <div className="flex flex-wrap gap-2 p-1 bg-secondary/60 rounded-xl mb-5">
        <button type="button" aria-pressed={mode === "crypto"} onClick={() => setMode("crypto")}
          className={`flex flex-1 basis-36 items-center justify-center gap-2 px-2 py-2.5 text-center rounded-lg text-sm font-medium transition-colors ${mode === "crypto" ? "bg-electric text-graphite" : "text-muted-foreground"}`}>
          <Calculator className="h-4 w-4" /> I Need Crypto
        </button>
        <button type="button" aria-pressed={mode === "invoice"} onClick={() => setMode("invoice")}
          className={`flex flex-1 basis-36 items-center justify-center gap-2 px-2 py-2.5 text-center rounded-lg text-sm font-medium transition-colors ${mode === "invoice" ? "bg-electric text-graphite" : "text-muted-foreground"}`}>
          <FileText className="h-4 w-4" /> I Need to Pay an Invoice
        </button>
      </div>

      {mode === "crypto" ? (
        <div className="space-y-4">
          <div>
            <label htmlFor="calc-pay-amount" className="text-xs text-muted-foreground mb-1.5 block">You Pay</label>
            <div className="flex flex-wrap gap-2">
              <input id="calc-pay-amount" type="text" inputMode="decimal" aria-label="You Pay: Amount" value={payText}
                onChange={(e) => { setPayText(e.target.value); setPayBlurred(false); }}
                onBlur={() => setPayBlurred(true)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                  e.preventDefault();
                  // V14: arrows step by one cent and keep the cents.
                  const base = ["ok", "zero"].includes(payInfo.status) ? payInfo.value : 0;
                  setPayText(stepCents(base, e.key === "ArrowUp" ? 1 : -1));
                }}
                aria-invalid={payError ? true : undefined}
                aria-describedby="calc-pay-hint"
                className="min-w-[6ch] flex-1 basis-24 bg-background border border-border rounded-lg px-3 py-2.5 text-base font-mono focus:outline-none focus:ring-2 focus:ring-electric" />
              <select aria-label="You Pay: Currency" value={payCurrency} onChange={(e) => setPayCurrency(e.target.value)}
                className="bg-background border border-border rounded-lg px-3 py-2.5 text-base font-medium focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric">
                {FIAT.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div id="calc-pay-hint" className="mt-1.5 space-y-0.5 text-xs">
              {payError ? <p className="text-destructive" role="alert" data-testid="calc-pay-error">{payError}</p> : null}
              {recognized ? (
                <p className="text-muted-foreground" data-testid="calc-recognized">
                  Recognized: <span className="whitespace-nowrap font-mono">{recognized}&nbsp;{payCurrency}</span>
                  {payInfo.ambiguous ? <span className="text-amber-500" data-testid="calc-ambiguous"> · The comma is read as a decimal separator, so this is {recognized} {payCurrency}, not {payText.trim().replace(/,/g, "")} {payCurrency}. Remove the comma to enter thousands.</span> : null}
                </p>
              ) : null}
              <p className="text-muted-foreground">Arrow keys change the amount by 0.01.</p>
            </div>
          </div>
          <div>
            <label htmlFor="calc-receive-asset" className="text-xs text-muted-foreground mb-1.5 block">You Receive</label>
            <select id="calc-receive-asset" value={asset} onChange={(e) => setAsset(e.target.value)}
              className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-base font-medium focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric">
              {CRYPTO.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="space-y-2 pt-2 border-t border-border">
            <Row label="Reference rate" value={rate ? `${formatPrice(rate.value)} ${rate.unit}` : "—"} note={rate?.note} />
            <Row label="Service fee (from)" value="0.5%" />
            <div className="flex flex-wrap items-center justify-between gap-x-3 pt-2">
              <span className="text-sm text-muted-foreground">Illustrative estimate</span>
              <span className="max-w-full font-mono text-lg font-semibold text-electric [font-size:min(1.125rem,11cqi)] [overflow-wrap:anywhere]">{received != null ? (received > 0 && received < 0.000001 ? `< 0.000001\u00a0${asset}` : `${received.toFixed(6)}\u00a0${asset}`) : "—"}</span>
            <span className="sr-only" role="status" aria-live="polite" data-testid="calc-estimate-status">{estimateAnnouncement}</span>
            </div>
          </div>
          <Button onClick={() => openLeadModal({ source: "calculator-quote", interest: "buy-sell", summary: [
              ["Goal", "Buy crypto"],
              ["You pay", payInfo.status === "ok" ? `${recognizedText(payInfo.value)} ${payCurrency}` : "—"],
              ["You receive", asset],
              ["Illustrative estimate", received != null && received > 0 ? (received < 0.000001 ? `< 0.000001 ${asset}` : `${received.toFixed(6)} ${asset}`) : "—"],
            ] })} className="h-auto min-h-9 w-full whitespace-normal py-2 bg-electric hover:bg-electric/90 text-graphite font-semibold">Apply to get a quote <ArrowRight className="h-4 w-4 ml-1" /></Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Field id="calc-invoice-amount" label="Invoice Amount">
            <input ref={invoiceRef} id="calc-invoice-amount" type="text" inputMode="decimal" placeholder="0.00" value={invoice.amount}
              onChange={(e) => { setInv("amount")(e); setInvoiceBlurred(false); }}
              onBlur={() => setInvoiceBlurred(true)}
              aria-invalid={invoiceError ? true : undefined}
              aria-describedby={invoiceError ? "calc-invoice-amount-error" : undefined}
              className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-base font-mono focus:outline-none focus:ring-2 focus:ring-electric" />
            {invoiceError ? <p id="calc-invoice-amount-error" className="mt-1 text-xs text-destructive" role="alert" data-testid="calc-invoice-error">{invoiceError}</p> : null}
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field id="calc-invoice-currency" label="Invoice Currency"><select id="calc-invoice-currency" value={invoice.currency} onChange={setInv("currency")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-electric">{FIAT.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field id="calc-invoice-country" label="Beneficiary Country"><input id="calc-invoice-country" value={invoice.country} onChange={setInv("country")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-electric" placeholder="Germany" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field id="calc-invoice-pay" label="Payment Currency"><select id="calc-invoice-pay" value={invoice.pay} onChange={setInv("pay")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-electric">{["EUR", "USD", "GBP", "CHF", "USDT", "USDC"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            </div>
          {/* V34: the settlement method gets its own full-width row so the chosen name is readable. */}
          <Field id="calc-invoice-method" label="Settlement Method"><select id="calc-invoice-method" value={invoice.method} onChange={setInv("method")} className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-electric"><option>Bank Transfer (SEPA/SWIFT)</option><option>Crypto Settlement</option><option>Hybrid</option></select></Field>
          <Button onClick={() => {
            setInvoiceTried(true);
            const info = inspectAmount(invoice.amount);
            if (!invoice.amount.trim() || info.status !== "ok") { invoiceRef.current?.focus(); return; }
            const parts = [
              invoice.amount.trim() ? `Invoice amount: ${invoice.amount.trim()} ${invoice.currency}` : null,
              invoice.country.trim() ? `Beneficiary country: ${invoice.country.trim()}` : null,
              `Payment currency: ${invoice.pay}`,
              `Settlement method: ${invoice.method}`,
            ].filter(Boolean);
            openLeadModal({ source: "calculator-invoice", interest: "invoice", message: parts.join("\n"), summary: [
              ["Goal", "Pay a supplier invoice"],
              ["Invoice amount", `${recognizedText(info.value)} ${invoice.currency}`],
              ["Beneficiary country", invoice.country.trim() || "—"],
              ["Payment currency", invoice.pay],
              ["Settlement method", invoice.method],
            ] });
          }} className="h-auto min-h-9 w-full whitespace-normal py-2 bg-electric hover:bg-electric/90 text-graphite font-semibold">Apply for invoice settlement <ArrowRight className="h-4 w-4 ml-1" /></Button>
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
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <span className="text-sm text-muted-foreground">{label}</span>
        {note && <span className="block text-[10px] text-muted-foreground">{note}</span>}
      </div>
      <span className="max-w-full font-mono text-sm [font-size:min(0.875rem,10cqi)] [overflow-wrap:anywhere]">{nbspUnit(value)}</span>
    </div>
  );
}

function Field({ id, label, children }) {
  return (
    <div>
      <label htmlFor={id} className="text-xs text-muted-foreground mb-1.5 block">{label}</label>
      {children}
    </div>
  );
}