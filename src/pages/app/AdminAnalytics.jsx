import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SelectInput } from '@/components/demo/Fields';
import { Card, FormError, Loading, PageHeading } from '@/components/app/AppChrome';
import { must, useLoad } from '@/components/app/AppAuth';
import { ADMIN_REQUEST_STATUS, COMPANY_STATUS } from '@/lib/c2b/config';
import { errorText, supabase } from '@/lib/c2b/supabase';
import { LEAD_STATUS } from '@/pages/app/AdminLeads';
import { SUPPORT_STATUS } from '@/pages/app/Support';

// Back office → Analytics: one staff-only RPC (c2b_admin_analytics) summarises leads, onboarding,
// desk requests, marketplace trades and support. Charts are plain CSS bars (no chart library).
const TRADE_STATUS = {
  pending_deposit: 'Awaiting deposit', funded: 'Funded', payment_reported: 'Payment reported', completed: 'Completed',
  disputed: 'Disputed', cancelled: 'Cancelled', expired: 'Expired',
};
const LEAD_ORDER = ['new', 'contacted', 'invited', 'kyb', 'active', 'rejected'];
const COMPANY_ORDER = ['draft', 'submitted', 'approved', 'rejected'];
const nf = new Intl.NumberFormat('en-GB');
const money = (n, cur = 'EUR') => new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(Number(n) || 0);

function Kpi({ label, value, hint, testId, to }) {
  const body = (
    <div className="glass h-full rounded-2xl p-4" data-testid={testId}>
      <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
  return to ? <Link to={to} className="block hover:opacity-90">{body}</Link> : body;
}

/** Horizontal bars: items = [{ key, label, n, extra }]. */
function Bars({ items, testId, empty = 'No data for the period.' }) {
  const max = Math.max(1, ...items.map((i) => i.n));
  if (!items.some((i) => i.n)) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-2" data-testid={testId}>
      {items.map((i) => (
        <li key={i.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm" data-testid={testId ? testId + '-' + i.key : undefined}>
          <span className="truncate text-muted-foreground" title={i.label}>{i.label}</span>
          <span className="h-2.5 rounded-full bg-secondary/60">
            <span className="block h-2.5 rounded-full bg-electric" style={{ width: Math.max(2, (i.n / max) * 100) + '%' }} />
          </span>
          <span className="whitespace-nowrap text-right tabular-nums"><b className="font-semibold">{nf.format(i.n)}</b>{i.extra ? <span className="ml-2 text-xs text-muted-foreground">{i.extra}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

/** Vertical bars for the daily lead series. */
function DailyChart({ daily }) {
  const max = Math.max(1, ...daily.map((d) => d.n));
  const total = daily.reduce((a, d) => a + d.n, 0);
  return (
    <div data-testid="analytics-daily">
      <div className="flex h-36 items-end gap-[3px]" role="img" aria-label={'Leads per day, ' + total + ' in total'}>
        {daily.map((d) => (
          <div key={d.day} className="group relative flex h-full flex-1 items-end" title={d.day + ': ' + d.n}>
            <div className={d.n ? 'w-full rounded-t bg-electric' : 'w-full rounded-t bg-secondary/60'} style={{ height: d.n ? Math.max(6, (d.n / max) * 100) + '%' : '3px' }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
        <span>{daily[0]?.day}</span><span>max {max} per day</span><span>{daily[daily.length - 1]?.day}</span>
      </div>
    </div>
  );
}

const hrs = (h) => (h === null || h === undefined ? '—' : Number(h) < 48 ? nf.format(h) + ' h' : nf.format(Math.round((Number(h) / 24) * 10) / 10) + ' d');
const dys = (d) => (d === null || d === undefined ? '—' : nf.format(d) + ' d');
const share = (a, b) => (Number(b) ? Math.round((Number(a) / Number(b)) * 100) + '%' : '—');
const sinceHours = (ts) => (ts ? (Date.now() - new Date(ts).getTime()) / 3600000 : null);

/** Lead → signed up → KYB submitted → approved → first executed deal, plus onboarding and support response times. */
function FunnelSla({ days, period }) {
  const f = useLoad(async () => must(await supabase.rpc('c2b_admin_funnel_sla', { p_days: days })), [days]);
  if (f.error) return <Card><FormError message={errorText(f.error)} /></Card>;
  if (!f.data) return <Card><Loading /></Card>;
  const fu = f.data.funnel;
  const s = f.data.support;
  const k = f.data.kyb_review;
  const steps = [
    { key: 'leads', label: 'Leads', n: Number(fu.leads) },
    { key: 'signed_up', label: 'Signed up', n: Number(fu.signed_up) },
    { key: 'kyb_submitted', label: 'KYB submitted', n: Number(fu.kyb_submitted) },
    { key: 'kyb_approved', label: 'KYB approved', n: Number(fu.kyb_approved) },
    { key: 'first_deal', label: 'First deal executed', n: Number(fu.first_deal) },
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="analytics-funnel-sla">
      <Card title={'Funnel: lead → first deal · ' + period}>
        <Bars testId="analytics-funnel" items={steps.map((x, i) => ({ ...x, extra: i ? share(x.n, fu.leads) : '' }))} empty="No leads in the period." />
        <p className="mt-3 text-xs text-muted-foreground">
          Leads received in the period and how far each got (via the company linked to the lead). Lead → first deal: <b>{share(fu.first_deal, fu.leads)}</b>
          {fu.rejected ? ' · ' + nf.format(fu.rejected) + ' rejected' : ''}.
        </p>
      </Card>
      <Card title="Speed (SLA)">
        <div className="grid grid-cols-2 gap-3">
          <Kpi testId="sla-onboard" label="Lead → KYB approved" value={dys(fu.median_days_to_approved)} hint="median" />
          <Kpi testId="sla-first-deal" label="Lead → first deal" value={dys(fu.median_days_to_first_deal)} hint="median" />
          <Kpi testId="sla-kyb-review" label="KYB review" value={hrs(k.median_hours)} hint={'median, submit → decision · ' + nf.format(k.reviewed) + ' reviewed'} />
          <Kpi testId="sla-support-first" label="Support first reply" value={hrs(s.median_first_reply_hours)}
            hint={'median · ' + share(s.within_24h, s.created) + ' within 24 h · ' + nf.format(s.answered) + '/' + nf.format(s.created) + ' answered'} />
          <Kpi testId="sla-support-open" label="Open support requests" value={nf.format(s.open)} hint={s.open ? 'median age ' + hrs(s.open_median_age_hours) + ' · oldest ' + hrs(Math.round(sinceHours(s.open_oldest))) : 'none open'} to="/app/admin/support" />
          <Kpi testId="sla-support-waiting" label="Waiting for our reply" value={nf.format(s.waiting)} hint={s.waiting ? 'oldest ' + hrs(Math.round(sinceHours(s.waiting_oldest))) : 'nobody waiting'} to="/app/admin/support" />
        </div>
      </Card>
    </div>
  );
}

export default function AdminAnalytics() {
  const [days, setDays] = useState(30);
  const a = useLoad(async () => must(await supabase.rpc('c2b_admin_analytics', { p_days: days })), [days]);
  const v = a.data;
  const period = days === 7 ? 'last 7 days' : days === 30 ? 'last 30 days' : 'last ' + days + ' days';

  let content = <Card><Loading /></Card>;
  if (a.error) content = <Card><FormError message={errorText(a.error)} /></Card>;
  else if (v) {
    const leadsBy = v.leads.by_status ?? {};
    const comp = v.companies.by_status ?? {};
    const deals = v.deals.by_status ?? [];
    const executed = Object.entries(v.deals.executed_volume ?? {});
    const market = Object.entries(v.market.by_status ?? {});
    const s = v.support;
    content = (
      <div className="space-y-6" data-testid="analytics-page">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi testId="kpi-leads-7" label="Leads · 7 days" value={nf.format(v.leads.last_7)} hint={nf.format(v.leads.last_30) + ' in 30 days'} to="/app/admin/leads" />
          <Kpi testId="kpi-companies" label="Companies approved" value={nf.format(comp.approved ?? 0)} hint={nf.format(comp.submitted ?? 0) + ' under review · ' + nf.format(v.companies.new_period) + ' new in period'} to="/app/admin/companies" />
          <Kpi testId="kpi-volume" label="Executed volume" value={executed.length ? executed.map(([cur, n]) => money(n, cur)).join(' · ') : money(0)} hint={nf.format(v.deals.total) + ' requests in ' + period} to="/app/admin/requests" />
          <Kpi testId="kpi-support" label="Support · open" value={nf.format((s.new ?? 0) + (s.in_progress ?? 0))} hint={nf.format(s.awaiting_reply) + ' waiting for our reply'} to="/app/admin/support" />
        </div>

        <FunnelSla days={days} period={period} />

        <Card title={'Leads per day · ' + period}>
          <DailyChart daily={v.leads.daily ?? []} />
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Leads by stage">
            <Bars testId="analytics-leads-status" items={LEAD_ORDER.map((k) => ({ key: k, label: LEAD_STATUS[k]?.label ?? k, n: Number(leadsBy[k] ?? 0) }))} />
            <p className="mt-3 text-xs text-muted-foreground">{nf.format(v.leads.period)} leads received in the {period}.</p>
          </Card>
          <Card title="Leads by source (utm_source)">
            <Bars testId="analytics-leads-source" items={(v.leads.by_source ?? []).map((x) => ({ key: x.source, label: x.source, n: Number(x.n) }))} />
          </Card>
          <Card title="Companies by onboarding stage">
            <Bars testId="analytics-companies" empty="No companies yet."
              items={[...COMPANY_ORDER, ...Object.keys(comp).filter((k) => !COMPANY_ORDER.includes(k))].map((k) => ({ key: k, label: COMPANY_STATUS[k]?.label ?? k, n: Number(comp[k] ?? 0) }))} />
            <p className="mt-3 text-xs text-muted-foreground">All companies in the cabinet, current status.</p>
          </Card>
          <Card title={'Deal and payment requests · ' + period}>
            <Bars testId="analytics-deals" items={deals.map((x) => ({ key: x.status, label: ADMIN_REQUEST_STATUS[x.status]?.label ?? x.status, n: Number(x.n), extra: Number(x.volume) ? money(x.volume) : '' }))} />
            <p className="mt-3 text-xs text-muted-foreground">Volume in EUR equivalent from the quote (or the requested fiat amount).</p>
          </Card>
          {market.length ? (
            <Card title={'Marketplace trades · ' + period}>
              <Bars testId="analytics-market" items={market.map(([k, n]) => ({ key: k, label: TRADE_STATUS[k] ?? k, n: Number(n) }))} />
            </Card>
          ) : null}
          <Card title="Support requests">
            <Bars testId="analytics-support" empty="No support requests yet." items={[
              { key: 'new', label: SUPPORT_STATUS.new.label, n: Number(s.new ?? 0) },
              { key: 'in_progress', label: SUPPORT_STATUS.in_progress.label, n: Number(s.in_progress ?? 0) },
              { key: 'resolved_period', label: 'Resolved in period', n: Number(s.resolved_period ?? 0) },
            ]} />
            <p className="mt-3 text-xs text-muted-foreground">{nf.format(s.created_period)} opened in the {period}.</p>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeading title="Analytics" subtitle="Leads, onboarding, deals and support at a glance. Figures come straight from the database."
        action={(
          <SelectInput id="analytics-days" aria-label="Analytics period" className="w-40" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </SelectInput>
        )} />
      {content}
    </>
  );
}
