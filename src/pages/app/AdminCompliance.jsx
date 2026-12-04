import { Link } from 'react-router-dom';
import { Badge, Card, FormError, Loading, PageHeading } from '@/components/app/AppChrome';
import { must, useLoad } from '@/components/app/AppAuth';
import { errorText, supabase } from '@/lib/c2b/supabase';
import { COMPANY_STATUS, formatDate } from '@/lib/c2b/config';
import { KYB_CASE_STATUS, KYB_VERDICT, SCREENING_RESULT } from '@/components/app/CompliancePanels';

// Back office → Compliance checks: provider KYB cases and KYT screening hits in one queue.
export default function AdminCompliance() {
  const d = useLoad(async () => {
    const [cases, screenings, flags, providers, jobs] = await Promise.all([
      supabase.from('c2b_kyb_cases').select('*, c2b_companies(legal_name, status)').order('created_at', { ascending: false }).limit(100),
      supabase.from('c2b_screenings').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('c2b_feature_flags').select('key, enabled').in('key', ['kyb_provider_checks', 'kyt_screening']),
      supabase.from('c2b_provider_settings').select('kind, provider, mode'),
      supabase.rpc('c2b_admin_kyt_jobs'),
    ]);
    return { cases: must(cases), screenings: must(screenings), flags: must(flags), providers: must(providers), jobs: jobs.error ? [] : (jobs.data ?? []) };
  }, []);
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <FormError message={errorText(d.error)} />;
  const { cases, screenings, flags, providers, jobs } = d.data;
  const flag = Object.fromEntries(flags.map((f) => [f.key, f.enabled]));
  const prov = Object.fromEntries(providers.map((p) => [p.kind, p]));
  const hits = screenings.filter((s) => s.result !== 'clear');

  const subjectLink = (s) => {
    if (s.subject_type === 'beneficiary') return '/app/admin/beneficiaries?status=all';
    return null;
  };

  return (
    <>
      <PageHeading title="Compliance checks" subtitle="Provider KYB cases and KYT screening results. Provider verdicts are advisory; compliance decides." />
      <Card title="Providers and switches">
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          <li>KYB provider: <b>{prov.kyb?.provider ?? '—'}</b> ({prov.kyb?.mode ?? '—'}) · automatic case on submit: <b>{flag.kyb_provider_checks ? 'on' : 'off'}</b></li>
          <li>KYT provider: <b>{prov.kyt?.provider ?? '—'}</b> ({prov.kyt?.mode ?? '—'}) · automatic screening: <b>{flag.kyt_screening ? 'on' : 'off'}</b></li>
        </ul>
      </Card>
      <Card title={`KYB provider cases (${cases.length})`}>
        {!cases.length ? <p className="text-sm text-muted-foreground">No provider cases yet.</p> : (
          <ul className="divide-y divide-border" data-testid="kyb-cases">
            {cases.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <Link className="font-medium hover:text-electric" to={`/app/admin/companies/${k.company_id}`}>{k.c2b_companies?.legal_name}</Link>
                  <span className="text-xs text-muted-foreground"> · {k.provider} · {k.applicant_id} · {formatDate(k.created_at)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge meta={COMPANY_STATUS[k.c2b_companies?.status]} />
                  <Badge meta={KYB_CASE_STATUS[k.status]} />
                  {k.provider_verdict ? <Badge meta={KYB_VERDICT[k.provider_verdict]} /> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {jobs.length ? (
        <Card title={`KYT vendor jobs waiting or failed (${jobs.length})`}>
          <p className="mb-2 text-xs text-muted-foreground">Automatic screenings for a real KYT vendor. Until a job is done, confirmation of that item stays blocked.</p>
          <ul className="divide-y divide-border text-sm" data-testid="kyt-jobs">
            {jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{j.subject_type} · {j.provider} · attempts {j.attempts}{j.last_error ? <span className="text-muted-foreground"> · {j.last_error}</span> : null}</span>
                <span className="text-xs text-muted-foreground">{j.status} · {formatDate(j.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card title={`KYT screening hits (${hits.length})`}>
        {!hits.length ? <p className="text-sm text-muted-foreground">No screening hits.</p> : (
          <ul className="divide-y divide-border" data-testid="screening-hits">
            {hits.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{s.subject_type}</span>
                  <span className="break-all text-xs text-muted-foreground"> · {s.address || '—'}{s.tx_reference ? ` · tx ${s.tx_reference}` : ''} · score {s.risk_score} · {formatDate(s.created_at)}</span>
                  {subjectLink(s) ? <> · <Link className="text-xs text-electric hover:underline" to={subjectLink(s)}>open</Link></> : null}
                </span>
                <span className="flex items-center gap-2">
                  <Badge meta={SCREENING_RESULT[s.result]} />
                  {s.decision ? <span className="text-xs text-muted-foreground">{s.decision === 'cleared' ? 'cleared by compliance' : 'block confirmed'}</span> : <span className="text-xs text-amber-500">awaiting compliance</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
