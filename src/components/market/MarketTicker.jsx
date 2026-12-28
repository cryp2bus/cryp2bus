import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useMarketData, formatPrice, formatChange } from "@/lib/useMarketData";

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

function timeUtc(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
}

export default function MarketTicker() {
  const { data, loading } = useMarketData(90000);
  const pairs = data?.pairs || [];
  const hasPairs = pairs.length > 0;
  const isIndicative = data?.source === "indicative";
  const isLive = (data?.source === "binance" || data?.source === "coingecko") && hasPairs;

  const items = hasPairs ? pairs : [];
  // V44: the moving ticker can be paused, and reduced motion turns automatic movement off.
  const [paused, setPaused] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const still = paused || reducedMotion;

  return (
    <div className="border-y border-border bg-card/40 overflow-hidden">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 flex items-center gap-3 sm:gap-4 h-11 sm:h-12">
        <div className="flex items-center gap-2 shrink-0 pr-3 sm:pr-4 border-r border-border">
          <span className="relative flex h-2 w-2">
            <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${isLive ? "animate-ping bg-success" : "bg-muted-foreground"}`}></span>
            <span className={`relative inline-flex rounded-full h-2 w-2 ${isLive ? "bg-success" : "bg-muted-foreground"}`}></span>
          </span>
          <span className="text-[10px] sm:text-xs font-semibold tracking-wider">{isLive ? "LIVE" : isIndicative ? "INDICATIVE" : "OFFLINE"}</span>
        </div>

        <div className={`relative flex-1 ${still ? "overflow-x-auto" : "overflow-hidden"}`} data-testid="ticker-viewport" data-paused={still ? "yes" : "no"}>
          {loading && !data ? (
            <div className="text-xs text-muted-foreground">Loading market data…</div>
          ) : hasPairs ? (
            <div className={`flex gap-8 whitespace-nowrap ${still ? "" : "marquee-track"}`}>
              {(still ? items : [...items, ...items]).map((p, i) => (
                <div key={i} className="flex items-center gap-2 text-sm">
                  <span className="font-mono font-medium text-foreground">{p.pair}</span>
                  <span className="font-mono text-muted-foreground">{formatPrice(p.price)}</span>
                  <span className={`font-mono text-xs ${p.change_24h >= 0 ? "text-success" : "text-destructive"}`}>
                    {formatChange(p.change_24h)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">Market data temporarily unavailable</div>
          )}
        </div>

        {hasPairs && !reducedMotion ? (
          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            aria-pressed={paused}
            aria-label={paused ? "Resume the price ticker" : "Pause the price ticker"}
            title={paused ? "Resume the price ticker" : "Pause the price ticker"}
            data-testid="ticker-pause"
            className="shrink-0 rounded-md border border-border p-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
        ) : null}
        <div className="hidden md:block shrink-0 pl-4 border-l border-border text-xs text-muted-foreground font-mono">
          Last updated: {timeUtc(data?.updated_at)}
        </div>
      </div>
    </div>
  );
}