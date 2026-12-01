/** Administration > Product info (company administrators only): everything the company is being provided, read only. */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowUpCircle, Check, CheckCircle2, Download, Loader2, Minus, UserPlus, X } from 'lucide-react';
import { billingApi, type ProductInfo as Info } from '../../services/billingService';
import { REQUEST_LABEL, inr, type PublicPlan, type RequestKind } from '../../../shared/billing';
import { Labelled, box } from '../company/CompanyFields';
import { PlanPicker, planChoiceProblems, cycleForPlan, type PlanChoice } from './PlanCards';

const message = (e: any) => e?.message || 'Something went wrong.';
export const showDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const showTime = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

const STATE_STYLE: Record<string, string> = {
  TRIAL: 'bg-sky-50 text-sky-700', ACTIVE: 'bg-emerald-50 text-emerald-700', EXPIRING: 'bg-amber-50 text-amber-700', EXPIRED: 'bg-rose-50 text-rose-700',
};

const Card: React.FC<{ title: string; children: React.ReactNode; action?: React.ReactNode }> = ({ title, children, action }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-4">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-black text-slate-900">{title}</h2>{action}</div>
    {children}
  </section>
);
const Facts: React.FC<{ items: [string, React.ReactNode][] }> = ({ items }) => (
  <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
    {items.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{k}</dt><dd className="mt-0.5 break-words text-sm font-semibold text-slate-900">{v}</dd></div>)}
  </dl>
);
const Meter: React.FC<{ label: string; used: number; limit: number; show?: (n: number) => string; note?: string }> = ({ label, used, limit, show = String, note }) => {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between gap-2 text-xs"><span className="font-bold text-slate-700">{label}</span><span className="text-slate-500">{show(used)} {limit > 0 ? `of ${show(limit)}` : '(no limit)'}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${limit > 0 && used > limit ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-[#6050D0]'}`} style={{ width: `${pct}%` }} /></div>
      {note && <p className="mt-1 text-[11px] text-slate-400">{note}</p>}
    </div>
  );
};
const storageText = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`);

const primary = 'inline-flex items-center gap-1.5 rounded-lg bg-[#6050D0] px-3 py-2 text-xs font-bold text-white hover:bg-[#5243BE] disabled:opacity-50';
const ghost = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

/** Plans that cost more per user or add a module to what the company has now. */
export const upgradesFor = (info: Info): PublicPlan[] => {
  const sub = info.subscription;
  if (!sub) return info.plans;
  const have = info.modules.filter((m) => m.included).map((m) => m.key);
  return info.plans.filter((p) => p.id !== sub.planId && (p.pricePerUser > sub.pricePerUser || (have.every((k) => p.features.includes(k)) && p.features.some((k) => !have.includes(k)))));
};

type Dialog = 'CHOOSE_PLAN' | 'UPGRADE' | 'ADD_USERS' | null;

const RequestDialog: React.FC<{ kind: Exclude<Dialog, null>; info: Info; onClose: () => void; onSent: () => void }> = ({ kind, info, onClose, onSent }) => {
  const sub = info.subscription;
  const plans = kind === 'UPGRADE' ? upgradesFor(info) : info.plans;
  const nothingToChoose = kind !== 'ADD_USERS' && !plans.length;
  const [choice, setChoice] = useState<PlanChoice>(() => {
    const first = plans[0];
    const seats = String(Math.max(sub?.seats || 0, info.usage.users.used, 1));
    return { planId: kind === 'CHOOSE_PLAN' ? '' : first?.id || '', cycle: first ? cycleForPlan(first, sub?.cycle || '') : '', seats };
  });
  const [total, setTotal] = useState(String((sub?.seats || 0) + 1));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (kind !== 'ADD_USERS') {
      const found = planChoiceProblems(plans, choice);
      setProblems(found);
      if (Object.keys(found).length) return;
    } else if (!(Number(total) > (sub?.seats || 0))) {
      return setError(`Enter a total higher than ${sub?.seats}.`);
    }
    setBusy(true);
    try {
      await billingApi.request(kind === 'ADD_USERS' ? { kind, seats: Number(total), note } : { kind, planId: choice.planId, cycle: choice.cycle, seats: Number(choice.seats), note });
      onSent();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label={REQUEST_LABEL[kind]}>
      <form onSubmit={send} className="max-h-full w-full max-w-lg space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-black text-slate-900">{kind === 'ADD_USERS' ? 'Add users' : kind === 'UPGRADE' ? 'Upgrade your plan' : 'Choose a plan'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>
        <p className="text-xs text-slate-500">This sends us a request. Nothing changes and nothing is charged until we confirm it.</p>
        {kind === 'ADD_USERS' ? (
          <>
            <Labelled label="Total users you want" required hint={`You have ${sub?.seats} now, and ${info.usage.users.used} ${info.usage.users.used === 1 ? 'is' : 'are'} in use.`}>
              {(id) => <input id={id} className={box()} inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value.replace(/\D/g, '').slice(0, 6))} />}
            </Labelled>
            {sub && Number(total) > sub.seats && !sub.isTrial && (
              <p className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-600">
                You are charged only for the time left in your current period. From the next period, {total} users at {inr(sub.pricePerUser)} per user per month.
              </p>
            )}
          </>
        ) : plans.length ? (
          <PlanPicker plans={plans} value={choice} onChange={setChoice} problems={problems} lockCycle={kind === 'UPGRADE' && !!sub && !sub.isTrial && sub.state !== 'EXPIRED'} />
        ) : <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">There is no higher plan to move to right now. If you only need more users, use Add users.</p>}
        {!nothingToChoose && <Labelled label="Note to us">
          {(id) => <textarea id={id} className={box()} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Labelled>}
        {error && <p role="alert" className="text-xs font-medium text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghost} onClick={onClose}>{nothingToChoose ? 'Close' : 'Cancel'}</button>
          {!nothingToChoose && <button type="submit" className={primary} disabled={busy}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Send request</button>}
        </div>
      </form>
    </div>
  );
};

/** `ended`: service has stopped, so only the invoices and what is needed to renew are shown. */
export const ProductInfo: React.FC<{ ended?: boolean }> = ({ ended }) => {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try { setInfo(await billingApi.info()); setError(''); } catch (e) { setError(message(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setError('');
    setNotice('');
    try { await fn(); if (done) setNotice(done); await load(); } catch (e) { setError(message(e)); } finally { setBusy(''); }
  };
  const download = (id: string) => act(id, async () => {
    const [doc, pdf] = await Promise.all([billingApi.document(id), import('./billingPdf')]);
    pdf.downloadBillingPdf(doc);
  });

  if (!info) return error ? <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : <div className="flex justify-center p-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const sub = info.subscription;
  const open = info.requests.filter((r) => r.status === 'OPEN');
  const has = (k: RequestKind) => open.some((r) => r.kind === k);
  const included = info.modules.filter((m) => m.included);
  const excluded = info.modules.filter((m) => !m.included);

  return (
    <div className="space-y-3">
      {error && <p className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
      {notice && <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</p>}

      {!sub && !ended && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <div className="min-w-0">
            <p className="text-sm font-black text-slate-900">Please choose a plan</p>
            <p className="text-xs text-slate-600">{info.plans.length ? 'Your company is not on a plan yet. You can keep working while you choose.' : 'Your company is not on a plan yet. Plans are not available to choose here at the moment.'}</p>
          </div>
          {info.plans.length > 0 && <button className={primary} disabled={has('CHOOSE_PLAN')} onClick={() => setDialog('CHOOSE_PLAN')}>{has('CHOOSE_PLAN') ? 'Request sent' : 'Choose a plan'}</button>}
        </div>
      )}

      {sub && (
        <Card title="Plan overview" action={
          <div className="flex flex-wrap gap-2">
            {(ended || sub.state === 'EXPIRING' || sub.state === 'EXPIRED') && (
              <button className={primary} disabled={has('RENEW') || busy === 'renew'} onClick={() => act('renew', () => billingApi.request({ kind: 'RENEW' }), 'Your renewal request has been sent.')}>{has('RENEW') ? 'Renewal requested' : 'Request renewal'}</button>
            )}
            {!ended && <button className={ghost} disabled={has('UPGRADE')} onClick={() => setDialog('UPGRADE')}><ArrowUpCircle className="h-3.5 w-3.5" /> {has('UPGRADE') ? 'Upgrade requested' : 'Upgrade'}</button>}
            {!ended && <button className={ghost} disabled={has('ADD_USERS')} onClick={() => setDialog('ADD_USERS')}><UserPlus className="h-3.5 w-3.5" /> {has('ADD_USERS') ? 'More users requested' : 'Add users'}</button>}
          </div>
        }>
          <Facts items={[
            ['Plan type', <>{sub.planName}{sub.custom && <span className="ml-1 text-xs font-medium text-slate-400">(with custom terms)</span>}</>],
            ['Status', <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATE_STYLE[sub.state]}`}>{sub.stateLabel}</span>],
            ['Start date', showDate(sub.startDate)],
            ['Expiry date', `${showDate(sub.endDate)}, ${showTime(sub.cutoffTime)} IST`],
            ['Days left', sub.state === 'EXPIRED' ? '0' : sub.daysLeft === 0 ? 'Ends today' : String(sub.daysLeft)],
          ]} />
          {sub.description && <p className="mt-3 text-xs text-slate-500">{sub.description}</p>}
        </Card>
      )}

      {sub && (
        <Card title="Billing">
          <Facts items={[
            ['Billing cycle', `${sub.cycleLabel}${sub.discountPct ? ` (${sub.discountPct}% off)` : ''}`],
            ['Price per user', `${inr(sub.pricePerUser)} per month`],
            ['Amount for the cycle', `${inr(sub.cycleAmount)} for ${sub.seats} users`],
            ['GST', sub.gstRate ? `${inr(sub.gstAmount)} (${sub.gstRate}%)` : 'Added on the invoice'],
            ['Total for the cycle', inr(sub.cycleTotal)],
            ['Payment status', sub.paymentStatus],
          ]} />
          {sub.minimumCharge > 0 && <p className="mt-2 text-[11px] text-slate-400">Minimum charge: {inr(sub.minimumCharge)} per month.</p>}
          {sub.paymentStatus === 'Payment due' && info.paymentInstructions && <div className="mt-3 whitespace-pre-line rounded-xl bg-slate-50 p-3 text-xs text-slate-700"><b>How to pay</b>{'\n'}{info.paymentInstructions}</div>}
        </Card>
      )}

      {!ended && (
        <Card title="Usage and limits">
          <div className="grid gap-4 md:grid-cols-2">
            <Meter label="Users" used={info.usage.users.used} limit={info.usage.users.limit} note="Active employees with a login, not counting those who have left." />
            <Meter label="Organisations" used={info.usage.organisations.used} limit={info.usage.organisations.limit} />
            <Meter label="AI calls this month" used={info.usage.aiCalls.used} limit={info.usage.aiCalls.limit} note="For this organisation." />
            <Meter label="File storage" used={info.usage.storage.usedBytes} limit={info.usage.storage.limitGb * 1024 ** 3} show={storageText} note="Updated every few hours." />
          </div>
        </Card>
      )}

      {!ended && (
        <Card title="Modules">
          <ul className="grid gap-2 md:grid-cols-2">
            {included.map((m) => <li key={m.key} className="flex gap-2 rounded-xl border border-slate-100 p-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /><span><b className="block text-sm text-slate-900">{m.label}</b><span className="text-xs text-slate-500">{m.about}</span></span></li>)}
          </ul>
          {excluded.length > 0 && (
            <>
              <h3 className="mb-2 mt-4 text-xs font-black uppercase tracking-wide text-slate-400">Not included</h3>
              <ul className="grid gap-2 md:grid-cols-2">
                {excluded.map((m) => <li key={m.key} className="flex gap-2 rounded-xl border border-dashed border-slate-200 p-2.5"><Minus className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" /><span><b className="block text-sm text-slate-500">{m.label}</b><span className="text-xs text-slate-400">{m.about}</span></span></li>)}
              </ul>
            </>
          )}
        </Card>
      )}

      {!ended && info.highlights.length > 0 && (
        <Card title="Other inclusions">
          <ul className="space-y-1 text-sm text-slate-700">{info.highlights.map((h) => <li key={h} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />{h}</li>)}</ul>
        </Card>
      )}

      <Card title="Invoices and payment requests">
        {info.documents.length === 0 ? <p className="text-sm text-slate-400">Nothing yet.</p> : (
          <ul className="divide-y divide-slate-100">
            {info.documents.map((d) => (
              // Stacks on a phone, so the download button is never off screen.
              <li key={d.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 text-sm sm:grid-cols-[1.3fr_1fr_1fr_1fr_4rem_auto]">
                <span className="font-semibold text-slate-900">{d.number}</span>
                <span className="text-right text-slate-600 sm:text-left">{d.kind === 'TAX_INVOICE' ? 'Tax invoice' : 'Payment request'}</span>
                <span className="text-slate-600">{showDate(d.date)}</span>
                <span className="text-right text-slate-900 sm:text-left">{inr(d.total)}</span>
                <span><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${d.status === 'PAID' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{d.status === 'PAID' ? 'Paid' : 'Due'}</span></span>
                <span className="text-right"><button className={ghost} disabled={busy === d.id} onClick={() => download(d.id)} aria-label={`Download ${d.number}`}><Download className="h-3.5 w-3.5" /> PDF</button></span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {info.requests.length > 0 && (
        <Card title="Your requests">
          <ul className="space-y-2">
            {info.requests.slice(0, 5).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 p-2.5 text-sm">
                <span className="min-w-0 text-slate-700"><b className="text-slate-900">{REQUEST_LABEL[r.kind]}</b>: {r.planName}, {r.seats} users{r.reply ? `. Our reply: ${r.reply}` : ''}</span>
                {r.status === 'OPEN'
                  ? <button className={ghost} disabled={busy === r.id} onClick={() => act(r.id, () => billingApi.withdraw(r.id))}>Withdraw</button>
                  : <span className="text-xs font-bold text-slate-400">{r.status === 'APPROVED' ? 'Approved' : r.status === 'DECLINED' ? 'Declined' : 'Withdrawn'}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {dialog && <RequestDialog kind={dialog} info={info} onClose={() => setDialog(null)} onSent={() => { setDialog(null); setNotice('Your request has been sent.'); load(); }} />}
    </div>
  );
};

