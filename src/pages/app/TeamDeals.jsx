import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Download, Send, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useAppAuth, useLoad } from '@/components/app/AppAuth';
import {
  ADMIN_REQUEST_STATUS, ASSETS, DISPUTE_OUTCOME, DISPUTE_STATUS, FIAT, REQUEST_KINDS, REQUEST_STATUS, ROLES,
  canDo, cryptoExact, downloadJson, feeText, formatAmount, formatDate, money, pairLabel, priceFmt,
} from '@/lib/c2b/config';
import { staffCan, useStaffRoles } from '@/lib/c2b/staffRoles';
import { INVOICE_BUCKET, errorText, kickNotify, supabase } from '@/lib/c2b/supabase';
import { exactSelect, exactValue } from '@/lib/c2b/exact';
import { quoteExpired, useNow } from '@/pages/app/ClientMoney';
import { cn } from '@/lib/utils';
import { ScreeningPanel } from '@/components/app/CompliancePanels';

/** Opens a private file through a short-lived signed URL (same behaviour as the request list). */
async function openSignedInvoice(path) {
  const win = window.open('', '_blank');
  if (win) win.opener = null;
  const { data, error } = await supabase.storage.from(INVOICE_BUCKET).createSignedUrl(path, 60);
  if (error) { win?.close(); throw error; }
  if (win) win.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function useMembership() {
  return useLoad(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const member = must(await supabase.from('c2b_members').select('*').eq('user_id', session.user.id).maybeSingle());
    const company = member ? must(await supabase.from('c2b_companies').select('id,legal_name,status,owner_id').eq('id', member.company_id).single()) : null;
    return { me: session.user.id, member, role: member?.role ?? null, company };
  });
}

// ---------- invitations (invitee side) ----------
export function InvitesCard({ invites, onDone }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const act = async (fn, invite) => {
    setError('');
    if (fn === 'c2b_accept_invite' && !window.confirm(`Join ${invite.company_name} as ${ROLES[invite.role].label.toLowerCase()}?`)) return;
    setPending(true);
    const { error: err } = await supabase.rpc(fn, { p_invite: invite.id });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    onDone();
  };
  return (
    <Card title="Invitations">
      <FormError message={error} />
      <ul className="divide-y divide-border">
        {invites.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 text-sm">
              <p className="font-medium">{i.company_name}</p>
              <p className="text-xs text-muted-foreground">{i.invited_by_email} invited you as {ROLES[i.role].label.toLowerCase()} · expires {formatDate(i.expires_at)}</p>
              <p className="text-xs text-muted-foreground">{ROLES[i.role].hint}</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={pending} onClick={() => act('c2b_accept_invite', i)}>Join company</Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => act('c2b_decline_invite', i)}>Decline</Button>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">One account belongs to one company. To open your own company account instead, ignore the invitation and start onboarding.</p>
    </Card>
  );
}

// ---------- team page ----------
export function ClientTeam() {
  const m = useMembership();
  const team = useLoad(async () => {
    if (!m.data?.member) return { members: [], invites: [] };
    const members = must(await supabase.from('c2b_members').select('*').eq('company_id', m.data.member.company_id).order('created_at'));
    const invites = m.data.role === 'admin'
      ? must(await supabase.from('c2b_invites').select('*').eq('company_id', m.data.member.company_id).eq('status', 'pending').order('created_at'))
      : [];
    return { members, invites };
  }, [m.data?.member?.company_id, m.data?.role]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('trader');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [pending, setPending] = useState(false);
  const navigate = useNavigate();
  if (m.loading && !m.data) return <Loading />;
  if (m.error) return <FormError message={errorText(m.error)} />;
  const { me, member, company } = m.data;
  if (!member) {
    return (
      <>
        <PageHeading title="Team" subtitle="Invite colleagues once the company profile exists." />
        <Notice tone="muted">Start onboarding first, or accept an invitation on the overview page.</Notice>
      </>
    );
  }
  const isAdmin = member.role === 'admin';
  const run = async (fn, args, confirmText) => {
    setError(''); setInfo('');
    if (confirmText && !window.confirm(confirmText)) return false;
    setPending(true);
    const { error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) { setError(errorText(err)); return false; }
    kickNotify();
    team.reload();
    return true;
  };
  const invite = async (event) => {
    event.preventDefault();
    if (!EMAIL_RE.test(email.trim())) return setError('Enter the colleague’s work email.');
    if (await run('c2b_invite_member', { p_email: email.trim(), p_role: role })) {
      setInfo(`Invitation for ${email.trim().toLowerCase()} created. They sign up with this email and accept it in the cabinet.`);
      setEmail('');
    }
  };
  const leave = async () => {
    if (await run('c2b_remove_member', { p_user: me }, `Leave ${company.legal_name}? You will lose access to its data.`)) navigate('/app');
  };
  return (
    <>
      <PageHeading title="Team" subtitle={`People with access to ${company.legal_name}. Every change is recorded in the audit log.`} />
      <FormError message={error} />
      {info ? <Notice tone="green">{info}</Notice> : null}
      <Card title="Members">
        {team.loading && !team.data ? <Loading /> : (
          <ul className="divide-y divide-border">
            {team.data.members.map((x) => {
              const owner = x.user_id === company.owner_id;
              return (
                <li key={x.user_id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 text-sm">
                    <p className="truncate font-medium">{x.email}{x.user_id === me ? <span className="text-xs font-normal text-muted-foreground"> · you</span> : null}</p>
                    <p className="text-xs text-muted-foreground">{owner ? 'Opened the account · ' : ''}joined {formatDate(x.created_at)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {isAdmin && !owner && x.user_id !== me ? (
                      <>
                        <SelectInput id={`role-${x.user_id}`} aria-label={`Role of ${x.email}`} className="h-9 w-32" value={x.role} disabled={pending}
                          onChange={(e) => run('c2b_set_member_role', { p_user: x.user_id, p_role: e.target.value })}>
                          {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                        </SelectInput>
                        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run('c2b_remove_member', { p_user: x.user_id }, `Remove ${x.email} from the team?`)}>Remove</Button>
                      </>
                    ) : <Badge meta={{ label: ROLES[x.role].label, tone: x.role === 'admin' ? 'blue' : 'muted' }} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {!isAdmin ? <p className="mt-4 text-xs text-muted-foreground">Only company admins can invite people or change roles.</p> : null}
        {member.user_id !== company.owner_id ? <Button className="mt-4" size="sm" variant="outline" disabled={pending} onClick={leave}>Leave company</Button> : null}
      </Card>
      {isAdmin ? (
        <Card title="Invite a colleague">
          <form className="grid gap-4 sm:grid-cols-[1fr_180px_auto] sm:items-end" noValidate onSubmit={invite}>
            <Field id="invite_email" label="Work email"><TextInput id="invite_email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field id="invite_role" label="Role">
              <SelectInput id="invite_role" value={role} onChange={(e) => setRole(e.target.value)}>
                {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </SelectInput>
            </Field>
            <Button type="submit" disabled={pending}><UserPlus className="h-4 w-4" />Invite</Button>
          </form>
          <p className="mt-3 text-xs text-muted-foreground">{ROLES[role].hint} The invitation is valid for 7 days and works only for this email address.</p>
          {team.data?.invites.length ? (
            <ul className="mt-4 divide-y divide-border border-t border-border">
              {team.data.invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0 truncate">{i.email} <span className="text-xs text-muted-foreground">· {ROLES[i.role].label} · expires {formatDate(i.expires_at)}</span></span>
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => run('c2b_revoke_invite', { p_invite: i.id }, `Revoke the invitation for ${i.email}?`)}>Revoke</Button>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}
      <Card title="Roles">
        <ul className="space-y-2 text-sm">
          {Object.entries(ROLES).map(([k, v]) => <li key={k}><span className="font-medium">{v.label}:</span> <span className="text-muted-foreground">{v.hint}</span></li>)}
        </ul>
      </Card>
    </>
  );
}

// ---------- reference rates ----------
export function useRates() {
  return useLoad(async () => must(await supabase.from('c2b_rates').select('*')));
}

export function RatesCard() {
  const r = useRates();
  const [fiat, setFiat] = useState('EUR');
  const rows = (r.data ?? []).filter((x) => x.fiat === fiat);
  const newest = rows.reduce((t, x) => (x.fetched_at > t ? x.fetched_at : t), '');
  return (
    <Card
      title="Reference market rates"
      action={
        <SelectInput id="rates_fiat" aria-label="Currency" className="h-9 w-24" value={fiat} onChange={(e) => setFiat(e.target.value)}>
          {FIAT.map((f) => <option key={f}>{f}</option>)}
        </SelectInput>
      }
    >
      {r.loading && !r.data ? <Loading /> : !rows.length ? <p className="text-sm text-muted-foreground">Rates are not available right now.</p> : (
        <>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            {ASSETS.map((a) => {
              const x = rows.find((y) => y.asset === a);
              return (
                <div key={a} className="rounded-lg border border-border px-3 py-2">
                  <dt className="text-xs text-muted-foreground">1 {a}</dt>
                  <dd className="whitespace-nowrap font-medium">{x ? `${Number(x.price).toLocaleString('en-GB', { maximumFractionDigits: Number(x.price) > 100 ? 2 : 4 })}\u00a0${fiat}` : '—'}</dd>
                </div>
              );
            })}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">
            Indicative mid-market prices from public market data ({rows[0].source}{rows[0].source.includes('ECB') ? ' reference FX' : ''}), updated {formatDate(newest)}.
            Not an offer: your price is the quote our team sends for each request.
          </p>
        </>
      )}
    </Card>
  );
}

export function MarketHint({ asset, fiat, onUse }) {
  const r = useRates();
  const x = (r.data ?? []).find((y) => y.asset === asset && y.fiat === fiat);
  if (!x) return null;
  const price = Number(x.price);
  return (
    <p className="text-xs text-muted-foreground">
      Market mid ({x.source}): {price.toLocaleString('en-GB', { maximumFractionDigits: 6 })} {fiat} · {formatDate(x.fetched_at)}{' '}
      <button type="button" className="text-electric hover:underline" onClick={() => onUse(String(Number(price.toPrecision(6))))}>Use</button>
    </p>
  );
}

// ---------- GDPR: export and deletion request ----------
export function DataCard({ company }) {
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [pending, setPending] = useState(false);
  const exportData = async () => {
    setError(''); setInfo('');
    setPending(true);
    const { data, error: err } = await supabase.rpc('c2b_export_company');
    setPending(false);
    if (err) return setError(errorText(err));
    downloadJson(`cryp2bus-${company.legal_name.replace(/[^\w-]+/g, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`, data);
    setInfo('The export was downloaded. Uploaded documents can be opened from this page.');
  };
  const erase = async () => {
    setError(''); setInfo('');
    const note = window.prompt('Ask us to delete the company data. Anything we should know? (optional)', '');
    if (note === null) return;
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_request_erasure', { p_note: note });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    setInfo('Request sent. We reply within one month. Records we must keep under anti-money-laundering law stay for 5 years, everything else is deleted.');
  };
  return (
    <Card title="Your data">
      <FormError message={error} />
      {info ? <Notice tone="green">{info}</Notice> : null}
      <p className="text-sm text-muted-foreground leading-relaxed">
        Download everything we hold about the company account in a machine-readable file (GDPR access and portability), or ask us to delete it.
        Unfinished requests are deleted automatically after 180 days and abandoned onboarding after 180 days without activity.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" disabled={pending} onClick={exportData}><Download className="h-4 w-4" />Export data (JSON)</Button>
        <Button variant="ghost" disabled={pending} onClick={erase}>Request deletion</Button>
      </div>
    </Card>
  );
}

// ---------- deal page: messages and disputes ----------
function Thread({ request, messages, canWrite, onPosted, admin }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const send = async (event) => {
    event.preventDefault();
    setError('');
    if (!body.trim()) return;
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_post_message', { p_request: request.id, p_body: body.trim() });
    setPending(false);
    if (err) return setError(errorText(err));
    setBody('');
    kickNotify();
    onPosted();
  };
  return (
    <Card title="Messages">
      {!messages.length ? <p className="text-sm text-muted-foreground">No messages yet.</p> : (
        <ul className="space-y-3">
          {messages.map((m) => {
            const mine = admin ? m.side === 'operator' : m.side === 'client';
            return (
              <li key={m.id} className={cn('max-w-[85%] rounded-xl px-3 py-2 text-sm', mine ? 'ml-auto bg-electric/15' : 'bg-secondary/60')}>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {m.side === 'operator' ? (admin ? m.author_email : 'Cryp2bus team') : m.author_email} · {formatDate(m.created_at)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {canWrite ? (
        <form className="mt-4 space-y-2" onSubmit={send}>
          <FormError message={error} />
          <TextArea id="message" aria-label="Message" className="min-h-20" maxLength={4000} placeholder={admin ? 'Reply to the client…' : 'Write to our team about this request…'}
            value={body} onChange={(e) => setBody(e.target.value)} />
          <Button type="submit" size="sm" disabled={pending || !body.trim()}><Send className="h-4 w-4" />Send</Button>
        </form>
      ) : <p className="mt-4 text-xs text-muted-foreground">{admin ? 'You cannot write in a thread of your own company.' : 'Viewers can read messages; admins and traders can write.'}</p>}
    </Card>
  );
}

function DisputeClient({ request, disputes, trade, onDone }) {
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const active = disputes.find((d) => ['open', 'resolution_proposed'].includes(d.status));
  const eligible = ['accepted', 'awaiting_confirmation'].includes(request.status)
    || (request.status === 'executed' && Date.now() - new Date(request.confirmed_at ?? request.updated_at).getTime() < 90 * 86400000);
  const run = async (fn, args, text) => {
    setError('');
    if (text && !window.confirm(text)) return;
    setPending(true);
    const { error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    setOpen(false); setReason('');
    onDone();
  };
  if (!disputes.length && !eligible) return null;
  return (
    <Card title="Dispute">
      <FormError message={error} />
      {disputes.map((d) => (
        <div key={d.id} className="mb-3 rounded-lg border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Opened {formatDate(d.created_at)} by {d.opened_by_email}</span>
            <Badge meta={DISPUTE_STATUS[d.status]} />
          </div>
          <p className="mt-2 whitespace-pre-wrap">{d.reason}</p>
          {d.status === 'resolved' ? (
            <div className="mt-3 rounded-lg bg-success/10 p-3">
              <p className="font-medium">{DISPUTE_OUTCOME[d.outcome]}</p>
              <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{d.resolution_note}</p>
              <p className="mt-1 text-xs text-muted-foreground">Decided {formatDate(d.resolved_at)} by two members of our team.</p>
            </div>
          ) : null}
          {['open', 'resolution_proposed'].includes(d.status) ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted-foreground">Our team reviews the deal; the decision needs two people. Use the messages below for details.</p>
              {trade ? <Button size="sm" variant="ghost" disabled={pending} onClick={() => run('c2b_withdraw_dispute', { p_dispute: d.id }, 'Withdraw the dispute?')}>Withdraw</Button> : null}
            </div>
          ) : null}
        </div>
      ))}
      {!active && eligible && trade ? (
        open ? (
          <div className="space-y-2">
            <Field id="dispute_reason" label="What went wrong?" hint="For example: amount received, wrong address, delay. At least 10 characters.">
              <TextArea id="dispute_reason" className="min-h-24" maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button size="sm" disabled={pending || reason.trim().length < 10} onClick={() => run('c2b_open_dispute', { p_request: request.id, p_reason: reason.trim() }, 'Open a dispute for this deal?')}>Open dispute</Button>
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">Something wrong with this deal? Open a dispute and our team will investigate.</p>
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Open a dispute</Button>
          </div>
        )
      ) : null}
    </Card>
  );
}

function DisputeAdmin({ disputes, me, own, admins, onDone }) {
  const roles = useStaffRoles();
  const canDecide = staffCan(roles, ['compliance', 'admin']);
  const [outcome, setOutcome] = useState('client_favour');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const run = async (fn, args, text) => {
    setError('');
    if (text && !window.confirm(text)) return;
    setPending(true);
    const { error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    setNote('');
    onDone();
  };
  if (!disputes.length) return null;
  return (
    <Card title="Dispute">
      <FormError message={error} />
      {disputes.map((d) => (
        <div key={d.id} className="mb-3 rounded-lg border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Opened {formatDate(d.created_at)} by {d.opened_by_email}</span>
            <Badge meta={DISPUTE_STATUS[d.status]} />
          </div>
          <p className="mt-2 whitespace-pre-wrap">{d.reason}</p>
          {d.status === 'resolved' ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {DISPUTE_OUTCOME[d.outcome]} {d.resolution_note} · proposed by {admins[d.proposed_by] ?? 'admin'}, approved by {admins[d.resolved_by] ?? 'admin'} {formatDate(d.resolved_at)}
            </p>
          ) : null}
          {own && ['open', 'resolution_proposed'].includes(d.status) ? <Notice tone="amber">This is your own company. Other admins handle the dispute.</Notice> : null}
          {!own && d.status === 'open' ? (
            <div className="mt-3 space-y-2">
              <Field id={`outcome-${d.id}`} label="Proposed outcome">
                <SelectInput id={`outcome-${d.id}`} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                  <option value="client_favour">Client is right: correct or refund manually</option>
                  <option value="no_error">No error: executed as quoted</option>
                </SelectInput>
              </Field>
              <Field id={`note-${d.id}`} label="Decision for the client" hint="Shown to the client after a second admin approves. At least 10 characters.">
                <TextArea id={`note-${d.id}`} className="min-h-20" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              {canDecide ? <Button size="sm" disabled={pending || note.trim().length < 10} onClick={() => run('c2b_admin_propose_resolution', { p_dispute: d.id, p_outcome: outcome, p_note: note.trim() })}>Propose resolution</Button>
                : <p className="text-xs text-muted-foreground">Dispute decisions need the compliance or admin role.</p>}
            </div>
          ) : null}
          {!own && d.status === 'resolution_proposed' ? (
            <div className="mt-3 space-y-2 rounded-lg bg-secondary/40 p-3">
              <p className="text-xs text-muted-foreground">Proposed by {admins[d.proposed_by] ?? 'admin'} · {formatDate(d.proposed_at)}</p>
              <p className="font-medium">{DISPUTE_OUTCOME[d.proposed_outcome]}</p>
              <p className="whitespace-pre-wrap">{d.proposed_note}</p>
              {d.proposed_by === me ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Notice tone="muted">Waiting for a second admin to approve.</Notice>
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => run('c2b_admin_decide_resolution', { p_dispute: d.id, p_approve: false }, 'Withdraw your proposal?')}>Withdraw proposal</Button>
                </div>
              ) : !canDecide ? <p className="text-xs text-muted-foreground">Dispute decisions need the compliance or admin role.</p> : (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={pending} onClick={() => run('c2b_admin_decide_resolution', { p_dispute: d.id, p_approve: true }, 'Approve this resolution? The client is notified.')}>Approve as second admin</Button>
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => {
                    const reason = window.prompt('Why is the proposal sent back? (at least 5 characters)');
                    if (reason) run('c2b_admin_decide_resolution', { p_dispute: d.id, p_approve: false, p_reason: reason });
                  }}>Send back</Button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ))}
    </Card>
  );
}

export function RequestDetail({ admin = false }) {
  const { id } = useParams();
  const [invoiceError, setInvoiceError] = useState('');
  const location = useLocation();
  const auth = useAppAuth();
  const d = useLoad(async () => {
    const request = must(await supabase.from('c2b_requests').select(exactSelect(admin ? '*, c2b_companies(legal_name)' : '*')).eq('id', id).maybeSingle());
    if (!request) return { request: null };
    const screenings = admin ? must(await supabase.from('c2b_screenings').select('*').eq('subject_type', 'request').eq('subject_id', id).order('created_at', { ascending: false })) : [];
    const [messages, disputes] = await Promise.all([
      supabase.from('c2b_messages').select('*').eq('request_id', id).order('created_at'),
      supabase.from('c2b_disputes').select('*').eq('request_id', id).order('created_at'),
    ]);
    let role = null; let admins = {};
    if (admin) {
      admins = Object.fromEntries(must(await supabase.from('c2b_admins').select('user_id,email')).map((a) => [a.user_id, a.email]));
    } else {
      role = must(await supabase.from('c2b_members').select('role').eq('user_id', auth.user.id).maybeSingle())?.role ?? null;
    }
    const { data: own } = admin ? await supabase.rpc('c2b_owns_company', { p_company: request.company_id }) : { data: false };
    return { request, messages: must(messages), disputes: must(disputes), role, admins, own: Boolean(own), screenings };
  }, [id]);
  // V52: re-render exactly when the quote of this request expires.
  const loadedUntil = d.data?.request?.status === 'quoted' ? d.data.request.quote_valid_until : null;
  const now = useNow(5000, [loadedUntil]);
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <FormError message={errorText(d.error)} />;
  const back = admin ? '/app/admin/requests?status=all' : '/app/requests';
  if (!d.data.request) return (<><PageHeading title="Request not found" /><Link className="text-sm text-electric hover:underline" to={back}>← Back</Link></>);
  const { request: r, messages, disputes, role, admins, own, screenings } = d.data;
  // V52: an expired quote is shown as Expired here at the same moment as in the Requests list.
  const statusMeta = quoteExpired(r, now) ? { label: 'Expired', tone: 'muted' } : (admin ? ADMIN_REQUEST_STATUS : REQUEST_STATUS)[r.status];
  // V60: return to History with the filters that were open there.
  const backParams = new URLSearchParams(location.search);
  const historyBack = !admin && backParams.get('back') === 'history';
  const historyQuery = new URLSearchParams(['status', 'from', 'to'].filter((k) => backParams.has(k)).map((k) => [k, backParams.get(k)])).toString();
  const backTo = historyBack ? `/app/history${historyQuery ? `?${historyQuery}` : ''}` : back;
  const backLabel = historyBack ? '← Back to history' : '← All requests';
  return (
    <>
      <PageHeading title={`${REQUEST_KINDS[r.kind].label} · ${formatAmount(r)}`}
        subtitle={`${r.ref}${admin ? ` · ${r.c2b_companies?.legal_name ?? ''}` : ''} · ${pairLabel(r)} · ${formatDate(r.created_at)}`}
        action={<Badge meta={statusMeta} className="self-start sm:self-auto" />} />
      <p><Link className="text-sm text-electric hover:underline" to={backTo}>{backLabel}</Link>
        {admin ? <> · <Link className="text-sm text-electric hover:underline" to={`/app/admin/companies/${r.company_id}`}>Company</Link></> : null}</p>
      <Card title="Deal">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-muted-foreground">{REQUEST_KINDS[r.kind].destination}</dt><dd className="break-all">{r.beneficiary} · {r.destination}{r.network ? ` (${r.network})` : ''}</dd></div>
          {r.invoice_path || r.invoice_number ? (
            <div data-testid="request-invoice">
              <dt className="text-xs text-muted-foreground">Invoice</dt>
              <dd className="break-all">
                {r.invoice_number ? <span>No. {r.invoice_number}</span> : <span>{r.invoice_name || '—'}</span>}
                {r.invoice_date ? <span> · {r.invoice_date}</span> : null}
                {r.invoice_path ? <>
                  {' · '}
                  <button type="button" className="text-electric hover:underline" onClick={() => { setInvoiceError(''); openSignedInvoice(r.invoice_path).catch((e) => setInvoiceError(errorText(e) || 'Could not open the invoice.')); }}>
                    Open invoice{r.invoice_name ? ` (${r.invoice_name})` : ''}
                  </button>
                </> : null}
                {invoiceError ? <p className="mt-1 text-xs text-destructive" role="alert">{invoiceError}</p> : null}
              </dd>
            </div>
          ) : null}
          {r.quote_total_fiat ? <div><dt className="text-xs text-muted-foreground">Quote</dt><dd>{money(exactValue(r, 'quote_total_fiat'), r.fiat)} · {cryptoExact(r, 'quote_asset_amount', r.asset)} · fee {feeText(r, r.fiat)}</dd></div> : null}
          {r.quote_price ? <div><dt className="text-xs text-muted-foreground">Quote terms</dt><dd data-testid="quote-terms">Client price {priceFmt(exactValue(r, 'quote_price'))} {r.fiat} per {r.asset} · base rate {priceFmt(exactValue(r, 'quote_rate'))} · spread {Number(r.quote_spread_pct)}% · fee {Number(r.quote_fee_pct)}%{r.quote_valid_until ? ` · valid until ${formatDate(r.quote_valid_until)}` : ''}</dd></div> : null}
          {r.status === 'executed' ? <div><dt className="text-xs text-muted-foreground">Executed</dt><dd className="break-all">{formatDate(r.confirmed_at)} · Ref {r.tx_reference}</dd></div> : null}
          {r.status === 'rejected' && r.reject_reason ? <div><dt className="text-xs text-muted-foreground">Reason</dt><dd>{r.reject_reason}</dd></div> : null}
          {r.status === 'cancelled' ? <div><dt className="text-xs text-muted-foreground">Closed</dt><dd>{r.cancel_reason === 'expired' ? 'Automatically, after no activity' : 'Cancelled by the client'}</dd></div> : null}
          {r.note ? <div><dt className="text-xs text-muted-foreground">Client note</dt><dd>{r.note}</dd></div> : null}
        </dl>
      </Card>
      {admin && (screenings?.length || ['awaiting_confirmation', 'executed'].includes(r.status))
        ? <Card title="KYT screening"><ScreeningPanel subjectType="request" subjectId={r.id} rows={screenings ?? []} onDone={d.reload} title="Destination and transaction" /></Card>
        : null}
      {admin
        ? <DisputeAdmin disputes={disputes} me={auth.user.id} own={own} admins={admins} onDone={d.reload} />
        : <DisputeClient request={r} disputes={disputes} trade={canDo(role, 'trade')} onDone={d.reload} />}
      <Thread request={r} messages={messages} admin={admin} canWrite={admin ? !own : canDo(role, 'trade')} onPosted={d.reload} />
    </>
  );
}

export function AdminDisputes() {
  const [status, setStatus] = useState('active');
  const list = useLoad(async () => {
    let q = supabase.from('c2b_disputes').select('*, c2b_requests(ref,kind,amount,amount_unit,asset,fiat), c2b_companies(legal_name)').order('created_at', { ascending: false });
    if (status === 'active') q = q.in('status', ['open', 'resolution_proposed']);
    return must(await q.limit(200));
  }, [status]);
  return (
    <>
      <PageHeading title="Disputes" subtitle="Client disputes per deal. One admin proposes the resolution, a different admin approves it."
        action={
          <SelectInput id="dispute_status" className="w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Open</option><option value="all">All</option>
          </SelectInput>
        } />
      <Card>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <p className="text-sm text-muted-foreground">No disputes.</p> : (
          <ul className="divide-y divide-border">
            {list.data.map((x) => (
              <li key={x.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link className="text-sm font-medium hover:text-electric" to={`/app/admin/requests/${x.request_id}`}>
                    {x.c2b_requests?.ref} · {x.c2b_companies?.legal_name}
                  </Link>
                  <Badge meta={DISPUTE_STATUS[x.status]} />
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{formatDate(x.created_at)} · {x.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export function AdminCompanyTeam({ company }) {
  const d = useLoad(async () => ({
    members: must(await supabase.from('c2b_members').select('*').eq('company_id', company.id).order('created_at')),
    invites: must(await supabase.from('c2b_invites').select('*').eq('company_id', company.id).eq('status', 'pending')),
  }), [company.id]);
  const [error, setError] = useState('');
  const exportData = async () => {
    setError('');
    if (!window.confirm('Export all data of this company for a data request? The export is recorded in the audit log.')) return;
    const { data, error: err } = await supabase.rpc('c2b_admin_export_company', { p_company: company.id });
    if (err) return setError(errorText(err));
    downloadJson(`cryp2bus-export-${company.id}.json`, data);
  };
  return (
    <Card title="Team and data" action={<Button size="sm" variant="outline" onClick={exportData}><Download className="h-4 w-4" />Export (data request)</Button>}>
      <FormError message={error} />
      {d.loading && !d.data ? <Loading /> : (
        <ul className="space-y-1.5 text-sm">
          {d.data.members.map((m) => (
            <li key={m.user_id} className="flex flex-wrap justify-between gap-2"><span className="truncate">{m.email}{m.user_id === company.owner_id ? ' · opened the account' : ''}</span><span className="text-xs text-muted-foreground">{ROLES[m.role].label} · {formatDate(m.created_at)}</span></li>
          ))}
          {d.data.invites.map((i) => (
            <li key={i.id} className="flex flex-wrap justify-between gap-2 text-muted-foreground"><span className="truncate">{i.email} (invited)</span><span className="text-xs">{ROLES[i.role].label}</span></li>
          ))}
        </ul>
      )}
    </Card>
  );
}
