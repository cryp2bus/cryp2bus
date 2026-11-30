import { useMarketData, formatPrice, formatChange } from "@/lib/useMarketData";

const PAIRS = ["BTC/EUR", "BTC/USD", "ETH/EUR", "ETH/USD", "SOL/USD", "XRP/USD", "USDT/USD", "USDC/USD"];

/** Public third-party reference prices. Not a quote, not an offer, not Cryp2bus execution prices. */
export default function LiquidityBoard() {
  const { data } = useMarketData(90000);
  const pairs = (data?.pairs || []).filter((p) => PAIRS.includes(p.pair));
  const rows = PAIRS.map((name) => pairs.find((p) => p.pair === name)).filter(Boolean);

  return (
    <div className="glass rounded-2xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 p-4 border-b border-border">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Market reference prices</span>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">Reference only</span>
      </div>
      {rows.length === 0 ? (
        <div className="p-12 text-center text-sm text-muted-foreground">Market data temporarily unavailable.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground border-b border-border">
                <th className="px-4 py-3 font-medium">Pair</th>
                <th className="px-4 py-3 font-medium text-right">Price</th>
                <th className="px-4 py-3 font-medium text-right">24h</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.pair} className="border-b border-border/50">
                  <td className="px-4 py-2.5 font-mono font-medium">{p.pair}</td>
                  <td className="px-4 py-2.5 font-mono text-right">{formatPrice(p.price)}</td>
                  <td className={`px-4 py-2.5 font-mono text-right ${p.change_24h >= 0 ? "text-success" : "text-destructive"}`}>
                    {formatChange(p.change_24h)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="px-4 py-3 text-[11px] text-muted-foreground border-t border-border">
        Public market data from third-party sources (Binance, CoinGecko), shown for information only. These are not
        Cryp2bus prices, quotes or offers. Your price is confirmed only in a quote after onboarding.
      </p>
    </div>
  );
}
