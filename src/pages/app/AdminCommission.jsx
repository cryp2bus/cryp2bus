import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectInput, TextInput } from '@/components/demo/Fields';
import { Card, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useLoad } from '@/components/app/AppAuth';
import { REQUEST_KINDS, downloadCsv } from '@/lib/c2b/config';
import { errorText, supabase } from '@/lib/c2b/supabase';

// Back office → Commission & turnover: one staff-only RPC (c2b_admin_commission) over executed desk requests
// (by execution date, UTC) and completed marketplace trades. Fee = stored in the accepted quote; spread = estimate.
const nf = new Intl.NumberFormat('en-GB');
const money = (n, cur = 'EUR') => new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur || 'EUR', maximumFractionDigits: 2 }).format(Number(n) || 0);
const num = (n, digits = 8) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: digits }).format(Number(n) || 0);
const iso = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n + 1); return iso(d); };
const pct = (part, whole) => (Number(whole) ? Math.round((Number(part) / Number(whole)) * 1000) / 10 + '%' : '—');

function Kpi({ label, value, hint, testId }) {
  return (
    <div className="glass h-full rounded-2xl p-4" data-testid={testId}>
      <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Table({ head, rows, testId, empty = 'No executed deals in the period.' }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className={(head.length > 5 ? "min-w-[36rem] " : "") + "w-full text-sm"} data-testid={testId}>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            {head.map((h, i) => <th key={h} className={'py-2 pr-3 font-medium' + (i ? ' text-right' : '')}>{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, j) => (
            <tr key={j}>
              {r.map((c, i) => <td key={i} className={'py-2 pr-3' + (i ? ' whitespace-nowrap text-right tabular-nums' : '')}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AdminCommission() {
  const [preset, setPreset] = useState('30');
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(iso(new Date()));
  const choose = (value) => {
    setPreset(value);
    if (value !== 'custom') { setFrom(daysAgo(Number(value))); setTo(iso(new Date())); }
  };
  const r = useLoad(async () => must(await supabase.rpc('c2b_admin_commission', { p_from: from, p_to: to })), [from, to]);
  const v = r.data;

  const exportCsv = () => {
    downloadCsv('cryp2bus-commission-' + from + '-to-' + to + '.csv',
      ['Reference', 'Executed (UTC)', 'Client', 'Type', 'Crypto', 'Currency', 'Crypto amount', 'Fiat volume', 'Fee %', 'Fee', 'Spread %', 'Spread (estimate)'],
      (v?.rows ?? []).map((x) => [x.ref, x.executed_at, x.company, REQUEST_KINDS[x.kind]?.label ?? x.kind, x.asset, x.fiat, x.asset_amount, x.volume,
        x.fee_pct, x.fee, x.spread_pct, x.spread_est]));
  };

  let content = <Card><Loading /></Card>;
  if (r.error) content = <Card><FormError message={errorText(r.error)} /></Card>;
  else if (v) {
    const totals = v.totals ?? [];
    const top = (v.by_client ?? [])[0];
    const main = totals[0];
    content = (
      <div className="space-y-6" data-testid="commission-page">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi testId="kpi-fee" label="Fees earned" value={totals.length ? totals.map((t) => money(t.fee, t.fiat)).join(' · ') : money(0)} hint="From accepted quotes (exact)" />
          <Kpi testId="kpi-turnover" label="Turnover" value={totals.length ? totals.map((t) => money(t.volume, t.fiat)).join(' · ') : money(0)} hint={nf.format(totals.reduce((a, t) => a + Number(t.deals), 0)) + ' executed deals'} />
          <Kpi testId="kpi-spread" label="Spread (estimate)" value={totals.length ? totals.map((t) => money(t.spread_est, t.fiat)).join(' · ') : money(0)} hint="Fiat volume × quoted spread %" />
          <Kpi testId="kpi-top-client" label="Top client share" value={top && main ? pct(top.volume, main.volume) : '—'} hint={top ? top.company : 'No deals in the period'} />
        </div>

        <Card title="By client">
          <Table testId="commission-by-client" head={['Client', 'Deals', 'Turnover', 'Share', 'Fee', 'Spread (est.)', 'Last deal']}
            rows={(v.by_client ?? []).map((x) => [
              <Link key="c" className="hover:text-electric" to={'/app/admin/companies/' + x.company_id}>{x.company}</Link>,
              nf.format(x.deals), money(x.volume, x.fiat), pct(x.volume, totals.find((t) => t.fiat === x.fiat)?.volume), money(x.fee, x.fiat),
              money(x.spread_est, x.fiat), String(x.last_deal).slice(0, 10)])} />
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="By asset">
            <Table testId="commission-by-asset" head={['Asset', 'Deals', 'Crypto amount', 'Turnover', 'Fee']}
              rows={(v.by_asset ?? []).map((x) => [x.asset, nf.format(x.deals), num(x.asset_amount), money(x.volume, x.fiat), money(x.fee, x.fiat)])} />
          </Card>
          <Card title={v.bucket === 'day' ? 'By day' : 'By month'}>
            <Table testId="commission-series" head={[v.bucket === 'day' ? 'Day' : 'Month', 'Deals', 'Turnover', 'Fee']}
              rows={(v.series ?? []).map((x) => [v.bucket === 'day' ? x.bucket : String(x.bucket).slice(0, 7), nf.format(x.deals), money(x.volume, x.fiat), money(x.fee, x.fiat)])} />
          </Card>
        </div>
        {(v.market ?? []).length ? (
          <Card title="Marketplace (completed trades)">
            <Table testId="commission-market" head={['Asset', 'Trades', 'Amount', 'Fiat total', 'Platform fees (in asset)']}
              rows={v.market.map((x) => [x.asset, nf.format(x.trades), num(x.amount), money(x.fiat_total, x.fiat), num(x.fee) + ' ' + x.asset])} />
          </Card>
        ) : null}
        <Notice tone="muted">
          Desk deals count on the day the second admin confirmed execution (UTC). The fee is the one stored in the quote the client accepted.
          The spread column is an estimate (fiat volume × quoted spread %); the exact spread depends on the rate actually obtained when executing.
          Figures are management information, not accounting or regulatory reports.
        </Notice>
      </div>
    );
  }

  return (
    <>
      <PageHeading title="Commission & turnover" subtitle="What the desk earned: by period, client and asset. Export the deals behind the figures as CSV."
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <SelectInput id="commission-period" aria-label="Period" className="w-40" value={preset} onChange={(e) => choose(e.target.value)}>
              <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="custom">Custom</option>
            </SelectInput>
            {preset === 'custom' ? (
              <>
                <TextInput id="commission-from" type="date" aria-label="From" className="w-40" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
                <TextInput id="commission-to" type="date" aria-label="To" className="w-40" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
              </>
            ) : null}
            <Button variant="outline" disabled={!v?.rows?.length} onClick={exportCsv} data-testid="commission-export"><Download className="h-4 w-4" />Export CSV</Button>
          </div>
        )} />
      {content}
    </>
  );
}
