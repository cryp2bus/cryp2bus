// Scheduled maintenance for the Cryp2bus cabinet (called by pg_cron every 15 minutes).
// 1. Reference rates: Kraken public ticker (mid of bid/ask) for EUR and USD, ECB reference FX for GBP and CHF.
//    Public market data only; no personal data leaves the project.
// 2. Storage purge: deletes files queued by the retention job (c2b_private.storage_purge).
// 3. Email outbox: asks c2b-notify to drain queued messages (log-only until email secrets are live).
// Auth: shared secret header x-c2b-cron (C2B_CRON_SECRET); JWT verification is off for this function.
import postgres from "npm:postgres@3.4.5";
import { createClient } from "npm:@supabase/supabase-js@2";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const KRAKEN: Record<string, [string, string]> = {
  USDTEUR: ["USDT", "EUR"], USDCEUR: ["USDC", "EUR"], XXBTZEUR: ["BTC", "EUR"], XETHZEUR: ["ETH", "EUR"],
  USDTZUSD: ["USDT", "USD"], USDCUSD: ["USDC", "USD"], XXBTZUSD: ["BTC", "USD"], XETHZUSD: ["ETH", "USD"],
};

async function refreshRates() {
  const res = await fetch("https://api.kraken.com/0/public/Ticker?pair=USDTEUR,USDCEUR,XBTEUR,ETHEUR,USDTUSD,USDCUSD,XBTUSD,ETHUSD",
    { signal: AbortSignal.timeout(10000) });
  const data = await res.json();
  if (!res.ok || data.error?.length) throw new Error("kraken: " + (data.error?.join(",") || res.status));
  const rows: { asset: string; fiat: string; price: number; source: string }[] = [];
  for (const [key, t] of Object.entries<any>(data.result)) {
    const pair = KRAKEN[key];
    if (!pair) continue;
    const mid = (Number(t.a[0]) + Number(t.b[0])) / 2;
    if (mid > 0) rows.push({ asset: pair[0], fiat: pair[1], price: mid, source: "Kraken" });
  }
  try {
    const xml = await (await fetch("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml", { signal: AbortSignal.timeout(10000) })).text();
    const fx: Record<string, number> = {};
    for (const m of xml.matchAll(/currency='([A-Z]{3})' rate='([\d.]+)'/g)) fx[m[1]] = Number(m[2]);
    for (const cur of ["GBP", "CHF"]) {
      if (!(fx[cur] > 0)) continue;
      for (const r of rows.filter((x) => x.fiat === "EUR")) rows.push({ asset: r.asset, fiat: cur, price: r.price * fx[cur], source: "Kraken × ECB" });
    }
  } catch (e) {
    console.error("ecb", e instanceof Error ? e.message : e);
  }
  for (const r of rows) {
    await sql`insert into public.c2b_rates (asset, fiat, price, source, fetched_at)
              values (${r.asset}, ${r.fiat}, ${r.price.toFixed(8)}, ${r.source}, now())
              on conflict (asset, fiat) do update set price = excluded.price, source = excluded.source, fetched_at = excluded.fetched_at`;
  }
  return rows.length;
}

async function purgeStorage() {
  const queue = await sql`select id, bucket, path from c2b_private.storage_purge where attempts < 10 order by id limit 100`;
  if (!queue.length) return 0;
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let done = 0;
  for (const bucket of [...new Set(queue.map((q) => q.bucket as string))]) {
    const items = queue.filter((q) => q.bucket === bucket);
    const { error } = await admin.storage.from(bucket).remove(items.map((q) => q.path as string));
    const ids = items.map((q) => q.id);
    if (error) {
      await sql`update c2b_private.storage_purge set attempts = attempts + 1, last_error = ${error.message.slice(0, 300)} where id = any(${ids})`;
    } else {
      await sql`delete from c2b_private.storage_purge where id = any(${ids})`;
      done += items.length;
    }
  }
  return done;
}


async function drainNotifications() {
  const base = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const cron = Deno.env.get("C2B_CRON_SECRET") ?? "";
  if (!base || !anon) throw new Error("missing url or anon key");
  const res = await fetch(`${base}/functions/v1/c2b-notify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${anon}`,
      apikey: anon,
      "x-c2b-cron": cron,
    },
    body: "{}",
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`notify ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return text.slice(0, 300); }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (!safeEqual(req.headers.get("x-c2b-cron") ?? "", Deno.env.get("C2B_CRON_SECRET") ?? "")) return json({ error: "forbidden" }, 403);
  const out: Record<string, unknown> = {};
  try { out.rates = await refreshRates(); } catch (e) { out.rates_error = e instanceof Error ? e.message : String(e); }
  try { out.purged = await purgeStorage(); } catch (e) { out.purge_error = e instanceof Error ? e.message : String(e); }
  try { out.notify = await drainNotifications(); } catch (e) { out.notify_error = e instanceof Error ? e.message : String(e); }
  return json(out);
});
