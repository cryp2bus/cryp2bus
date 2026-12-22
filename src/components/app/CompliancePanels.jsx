import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, TextInput } from '@/components/demo/Fields';
import { Badge, Card, FormError, Notice } from '@/components/app/AppChrome';
import { errorText, supabase } from '@/lib/c2b/supabase';
import { staffCan, useStaffRoles } from '@/lib/c2b/staffRoles';
import { formatDate } from '@/lib/c2b/config';

// Back-office panels for provider checks (ADR 0006): KYB provider case and KYT screenings.
// Visible to staff only (RLS). Provider verdicts are advisory; the compliance decision stays human.

export const KYB_CASE_STATUS = {
  created: { label: 'Applicant created', tone: 'muted' },
  pending: { label: 'Provider review pending', tone: 'amber' },
  completed: { label: 'Provider review completed', tone: 'blue' },
  on_hold: { label: 'Provider: on hold', tone: 'amber' },
  decided: { label: 'Decided by compliance', tone: 'muted' },
};
export const KYB_VERDICT = {
  green: { label: 'GREEN', tone: 'green' },
  red: { label: 'RED', tone: 'red' },
  retry: { label: 'RETRY (resubmission)', tone: 'amber' },
};
export const SCREENING_RESULT = {
  clear: { label: 'Clear', tone: 'green' },
  review: { label: 'Review', tone: 'amber' },
  blocked: { label: 'Blocked', tone: 'red' },
};

async function complianceAction(body) {
  const { data, error, response } = await supabase.functions.invoke('c2b-compliance', { body });
  if (error) {
    let message = '';
    try { message = (await response?.clone().json())?.error ?? ''; } catch { /* ignore */ }
    throw new Error(message || errorText(error));
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export function KybProviderCard({ company, cases, onDone }) {
  const roles = useStaffRoles();
  const canCompliance = staffCan(roles, ['compliance', 'admin']);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [provider, setProvider] = useState(null);
  const kase = cases?.[0];

  useEffect(() => {
    let alive = true;
    if (!canCompliance) return undefined;
    complianceAction({ action: 'status' }).then((s) => { if (alive) setProvider(s); }).catch(() => {});
    return () => { alive = false; };
  }, [canCompliance]);

  const sumsubActive = provider?.kyb_provider === 'sumsub';
  const linked = kase?.provider === 'sumsub' && !String(kase?.applicant_id ?? '').startsWith('sumsub-pending-');

  const run = async (label, body) => {
    setError('');
    setPending(label);
    try {
      if (body.action === 'kyb_simulate') {
        if (kase?.provider === 'sumsub') {
          await complianceAction(body);
          // The verdict arrives through the signed Sumsub webhook a few seconds later.
          for (let i = 0; i < 6; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            onDone?.();
          }
        } else {
          const { error: err } = await supabase.rpc('c2b_admin_kyb_simulate', { p_company: body.company_id, p_outcome: body.outcome });
          if (err) throw err;
        }
      } else if (body.action === 'kyb_open' && sumsubActive) {
        await complianceAction(body);
      } else if (body.action === 'kyb_refresh') {
        await complianceAction(body);
      } else {
        const { error: err } = await supabase.rpc('c2b_admin_kyb_open_case', { p_company: body.company_id });
        if (err) throw err;
      }
      onDone?.();
    } catch (e) {
      setError(errorText(e));
    }
    setPending('');
  };

  const showMockSim = canCompliance && kase?.provider === 'mock' && kase.status !== 'decided';
  const showSandboxSim = canCompliance && linked && provider?.sandbox_simulator && kase.status !== 'decided';

  return (
    <Card title="KYB provider check">
      <FormError message={error} />
      {!kase ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            No provider case yet. A case opens automatically when the company submits, while the “kyb_provider_checks” switch is on.
          </p>
          {company.status === 'submitted' && canCompliance ? (
            <Button size="sm" variant="outline" disabled={Boolean(pending)} onClick={() => run('open', { action: 'kyb_open', company_id: company.id })}>
              {pending === 'open' ? 'Opening…' : 'Open provider case'}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3" data-testid="kyb-case">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Provider</span><span className="font-medium" data-testid="kyb-provider">{kase.provider}</span>
            {kase.provider === 'sumsub' && provider?.sandbox_simulator ? <Badge meta={{ label: 'Sumsub Sandbox', tone: 'blue' }} /> : null}
            <Badge meta={KYB_CASE_STATUS[kase.status]} />
            <span className="text-muted-foreground">Verdict</span>
            {kase.provider_verdict ? <Badge meta={KYB_VERDICT[kase.provider_verdict]} /> : <span className="text-xs text-muted-foreground">not received</span>}
          </div>
          <dl className="grid gap-2 text-xs sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Applicant id</dt><dd className="break-all font-mono" data-testid="kyb-applicant">{kase.applicant_id}</dd></div>
            <div><dt className="text-muted-foreground">Provider updated</dt><dd>{kase.provider_updated_at ? formatDate(kase.provider_updated_at) : '—'}</dd></div>
            {kase.level_name && kase.provider === 'sumsub' ? <div><dt className="text-muted-foreground">Level</dt><dd>{kase.level_name}</dd></div> : null}
            {kase.reject_labels?.length ? <div><dt className="text-muted-foreground">Reject labels</dt><dd>{kase.reject_labels.join(', ')}</dd></div> : null}
            {kase.decision ? <div><dt className="text-muted-foreground">Compliance decision</dt><dd>{kase.decision} · {formatDate(kase.decided_at)}</dd></div> : null}
          </dl>
          {kase.provider_verdict === 'red' ? <Notice tone="red">The provider returned RED. Review the documents before approving.</Notice> : null}
          {canCompliance && sumsubActive && !linked && kase.status !== 'decided' ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" disabled={Boolean(pending)} data-testid="kyb-sumsub-create"
                onClick={() => run('open', { action: 'kyb_open', company_id: company.id })}>
                {pending === 'open' ? 'Creating…' : 'Create Sumsub applicant'}
              </Button>
              <span className="text-xs text-muted-foreground">Creates the applicant in Sumsub and links it to this case.</span>
            </div>
          ) : null}
          {canCompliance && linked ? (
            <Button size="sm" variant="outline" disabled={Boolean(pending)} data-testid="kyb-refresh"
              onClick={() => run('refresh', { action: 'kyb_refresh', company_id: company.id })}>
              {pending === 'refresh' ? 'Refreshing…' : 'Refresh from Sumsub'}
            </Button>
          ) : null}
          {showMockSim || showSandboxSim ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border p-3">
              <span className="text-xs text-muted-foreground">
                {showSandboxSim
                  ? 'Sumsub Sandbox (TEST only): ask Sumsub for a test verdict; the signed Sumsub webhook updates this case'
                  : 'Sandbox simulator (mock provider, TEST only): provider webhook result'}
              </span>
              {['green', 'retry', 'red'].map((o) => (
                <Button key={o} size="sm" variant="outline" disabled={Boolean(pending)} data-testid={`kyb-sim-${o}`}
                  onClick={() => run(o, { action: 'kyb_simulate', company_id: company.id, outcome: o })}>
                  {pending === o ? 'Sending…' : o.toUpperCase()}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}

export function screeningBlocks(rows) {
  const latest = rows?.[0];
  return Boolean(latest && ['review', 'blocked'].includes(latest.result) && latest.decision !== 'cleared');
}

export function ScreeningPanel({ subjectType, subjectId, rows, onDone, title = 'KYT screening' }) {
  const roles = useStaffRoles();
  const canCompliance = staffCan(roles, ['compliance', 'admin']);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const latest = rows?.[0];
  const blocks = screeningBlocks(rows);

  const decide = async (decision) => {
    setError('');
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_admin_decide_screening', { p_screening: latest.id, p_decision: decision, p_note: note.trim() });
    setPending(false);
    if (err) return setError(errorText(err));
    setNote('');
    onDone?.();
  };
  const rescreen = async () => {
    setError('');
    setPending(true);
    try {
      const { error: err } = await supabase.rpc('c2b_admin_rescreen', { p_subject_type: subjectType, p_subject_id: subjectId });
      if (err) throw err;
      onDone?.();
    } catch (e) {
      setError(errorText(e));
    }
    setPending(false);
  };

  return (
    <div className="mt-3 rounded-lg border border-border p-3 text-sm" data-testid={`screening-${subjectType}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{title}</span>
        {latest ? <Badge meta={SCREENING_RESULT[latest.result]} /> : <Badge meta={{ label: 'Not screened', tone: 'muted' }} />}
      </div>
      {latest ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {latest.provider} · {latest.check_type} · risk score {latest.risk_score}/100 ({latest.risk_level})
          {latest.categories?.length ? ` · ${latest.categories.join(', ')}` : ''} · {formatDate(latest.created_at)}
          {latest.external_ref ? ` · ref ${latest.external_ref}` : ''}
        </p>
      ) : null}
      {latest?.decision ? (
        <p className="mt-1 text-xs">Compliance decision: <b>{latest.decision === 'cleared' ? 'cleared' : 'block confirmed'}</b> · {latest.decision_note} · {formatDate(latest.decided_at)}</p>
      ) : null}
      {blocks ? <Notice tone="amber">Screening hit: confirmation stays blocked until compliance records a screening decision.</Notice> : null}
      <FormError message={error} />
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {canCompliance ? <Button size="sm" variant="outline" disabled={pending} onClick={rescreen}>Re-screen</Button> : null}
        {canCompliance && latest && !latest.decision && latest.result !== 'clear' ? (
          <>
            <Field id={`scr-note-${latest.id}`} label="Decision note"><TextInput id={`scr-note-${latest.id}`} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <Button size="sm" disabled={pending || note.trim().length < 5} onClick={() => decide('cleared')}>Clear screening</Button>
            <Button size="sm" variant="outline" disabled={pending || note.trim().length < 5} onClick={() => decide('confirmed_block')}>Confirm block</Button>
          </>
        ) : null}
      </div>
      {rows?.length > 1 ? <p className="mt-2 text-xs text-muted-foreground">{rows.length - 1} earlier screening(s) in history.</p> : null}
    </div>
  );
}
