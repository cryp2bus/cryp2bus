import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, TextInput } from '@/components/demo/Fields';
import { Badge, Card, FormError, Notice } from '@/components/app/AppChrome';
import { errorText, supabase } from '@/lib/c2b/supabase';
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

async function invokeCompliance(body) {
  const { data, error } = await supabase.functions.invoke('c2b-compliance', { body });
  if (error) {
    let msg = error.message;
    try { const ctx = await error.context?.json?.(); if (ctx?.error) msg = ctx.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}


export function KybProviderCard({ company, cases, onDone }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const kase = cases?.[0];

  const run = async (label, body) => {
    setError('');
    setPending(label);
    try {
      await invokeCompliance(body);
      onDone?.();
    } catch (e) {
      setError(errorText(e));
    }
    setPending('');
  };

  return (
    <Card title="KYB provider check">
      <FormError message={error} />
      {!kase ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            No provider case yet. A case opens automatically when the company submits, while the “kyb_provider_checks” switch is on.
          </p>
          {company.status === 'submitted' ? (
            <Button size="sm" variant="outline" disabled={Boolean(pending)} onClick={() => run('open', { action: 'kyb_open', company_id: company.id })}>
              {pending === 'open' ? 'Opening…' : 'Open provider case'}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3" data-testid="kyb-case">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Provider</span><span className="font-medium">{kase.provider}</span>
            <Badge meta={KYB_CASE_STATUS[kase.status]} />
            <span className="text-muted-foreground">Verdict</span>
            {kase.provider_verdict ? <Badge meta={KYB_VERDICT[kase.provider_verdict]} /> : <span className="text-xs text-muted-foreground">not received</span>}
          </div>
          <dl className="grid gap-2 text-xs sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Applicant id</dt><dd className="break-all font-mono">{kase.applicant_id}</dd></div>
            <div><dt className="text-muted-foreground">Provider updated</dt><dd>{kase.provider_updated_at ? formatDate(kase.provider_updated_at) : '—'}</dd></div>
            {kase.reject_labels?.length ? <div><dt className="text-muted-foreground">Reject labels</dt><dd>{kase.reject_labels.join(', ')}</dd></div> : null}
            {kase.decision ? <div><dt className="text-muted-foreground">Compliance decision</dt><dd>{kase.decision} · {formatDate(kase.decided_at)}</dd></div> : null}
          </dl>
          {kase.provider_verdict === 'red' ? <Notice tone="red">The provider returned RED. Review the documents before approving.</Notice> : null}
          {kase.provider === 'mock' && kase.status !== 'decided' ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border p-3">
              <span className="text-xs text-muted-foreground">Sandbox simulator (mock provider): send a signed provider webhook</span>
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
      await invokeCompliance({ action: 'kyt_screen', subject_type: subjectType, subject_id: subjectId });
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
        <Button size="sm" variant="outline" disabled={pending} onClick={rescreen}>Re-screen</Button>
        {latest && !latest.decision && latest.result !== 'clear' ? (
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
