/** Platform administration > Plans & billing: plans, company subscriptions, requests, invoices and billing settings. */
import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Copy, Download, Loader2, Pencil, Plus } from 'lucide-react';
import { billingApi, type BillingAccount, type BillingOverview } from '../../services/billingService';
import {
  CYCLES, REQUEST_LABEL, STATE_LABEL, cycleLabel, featureLabel, inr, type BillingDoc, type BillingRequest, type CycleKey, type Plan, type PlanTerms, type SellerSettings,
} from '../../../shared/billing';
import { INDIAN_STATES } from '../../../shared/companyProfile';
import { Labelled, SearchSelect, box } from '../company/CompanyFields';
import { showDate, showTime } from '../billing/ProductInfo';
import { TermsEditor, emptyTerms } from './TermsEditor';
import { AssignPlanForm, assignBody, startDraft, todayIst, type AssignDraft } from './AssignPlanForm';
import { Alert, Check, Modal, card, danger, ghost, primary } from './ui';

const message = (e: any) => e?.message || 'Something went wrong.';
type Run = (action: string, body: unknown, done?: string) => Promise<any>;
/** Props shared by the dialogs: `run` saves and reloads, and throws so the dialog can show what went wrong. */
interface DialogProps { run: Run; onClose: () => void }

function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); onClose(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  return { busy, error, submit };
}

const Buttons: React.FC<{ onClose: () => void; onSave: () => void; busy: boolean; error: string; label: string }> = ({ onClose, onSave, busy, error, label }) => (
  <>
    {error && <Alert tone="error">{error}</Alert>}
    <div className="flex justify-end gap-2">
      <button type="button" className={ghost} onClick={onClose}>Cancel</button>
      <button type="button" className={primary} disabled={busy} onClick={onSave}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{label}</button>
    </div>
  </>
);

// ------------------------------------------------------------------ plans

type PlanDraft = PlanTerms & { id?: string; active: boolean; isPublic: boolean; popular: boolean };
const newPlan = (): PlanDraft => ({ ...emptyTerms(), active: true, isPublic: false, popular: false });

const PlanDialog: React.FC<DialogProps & { start: PlanDraft }> = ({ start, run, onClose }) => {
  const [draft, setDraft] = useState<PlanDraft>(start);
  const s = useSubmit(onClose);
  const set = (patch: Partial<PlanDraft>) => setDraft((d) => ({ ...d, ...patch }));
  return (
    <Modal wide title={draft.id ? `Edit plan: ${start.name}` : 'New plan'} onClose={onClose}>
      <section className="space-y-3 rounded-2xl border border-slate-200 p-3">
        <h3 className="text-sm font-black text-slate-900">Basics</h3>
        <Labelled label="Plan name" required>{(id) => <input id={id} className={box()} maxLength={60} value={draft.name} onChange={(e) => set({ name: e.target.value })} />}</Labelled>
        <Labelled label="Short description">{(id) => <input id={id} className={box()} maxLength={300} value={draft.description} onChange={(e) => set({ description: e.target.value })} />}</Labelled>
        <Check checked={draft.active} label="Active" hint="Switch off to hide the plan from registration, upgrades and the pricing page." onChange={(active) => set({ active })} />
        <Check checked={draft.isPublic} label="Show publicly" hint="Shows it on the pricing page, at registration and in the customer's plan choices." onChange={(isPublic) => set({ isPublic })} />
        <Check checked={draft.popular} label="Tag as “Most popular”" onChange={(popular) => set({ popular })} />
      </section>
      <TermsEditor value={draft} onChange={(t) => set(t)} />
      {draft.id && <Alert tone="warn">Companies already on this plan keep their current price and terms until you move them from the Companies list.</Alert>}
      <Buttons {...s} onClose={onClose} label="Save plan" onSave={() => s.submit(() => run('plan-save', { plan: draft }, 'Plan saved.'))} />
    </Modal>
  );
};

const PlansTab: React.FC<{ data: BillingOverview; run: Run; guard: (fn: () => Promise<unknown>) => void }> = ({ data, run, guard }) => {
  const [editing, setEditing] = useState<PlanDraft | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const live = data.plans.filter((p) => !p.archived);
  const shown = showArchived ? data.plans : live;
  const move = (plan: Plan, by: number) => {
    const ids = live.map((p) => p.id);
    const i = ids.indexOf(plan.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    guard(() => run('plan-order', { ids }));
  };
  const copyName = (name: string) => {
    for (let n = 1; ; n++) {
      const tried = `${name.slice(0, 50)} copy${n > 1 ? ` ${n}` : ''}`;
      if (!data.plans.some((p) => p.name.toLowerCase() === tried.toLowerCase())) return tried;
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Check checked={showArchived} onChange={setShowArchived} label="Show archived plans" />
        <button className={primary} onClick={() => setEditing(newPlan())}><Plus className="h-3.5 w-3.5" /> New plan</button>
      </div>
      {!shown.length && <p className={`${card} text-sm text-slate-500`}>No plans yet. The pricing page and the plan step at registration appear once a plan is active and shown publicly.</p>}
      {shown.map((p) => {
        const i = live.findIndex((x) => x.id === p.id);
        return (
          <div key={p.id} className={`${card} flex flex-wrap items-start justify-between gap-3`}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-black text-slate-900">{p.name}</span>
                {p.popular && <span className="rounded-full bg-[#6050D0] px-2 py-0.5 text-[10px] font-bold text-white">Most popular</span>}
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${p.archived ? 'bg-slate-100 text-slate-500' : p.active && p.isPublic ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{p.archived ? 'Archived' : !p.active ? 'Hidden' : p.isPublic ? 'Published' : 'Not public'}</span>
              </div>
              <p className="text-xs text-slate-500">{p.description}</p>
              <p className="mt-1 text-xs text-slate-700">{inr(p.pricePerUser)} per user per month · {p.cycles.map((c) => `${cycleLabel(c.key)}${c.discountPct ? ` -${c.discountPct}%` : ''}`).join(', ')}{p.trialDays ? ` · ${p.trialDays} day trial` : ''}</p>
              <p className="mt-1 text-[11px] text-slate-400">{p.features.map(featureLabel).join(', ')}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {!p.archived && <>
                <button className={ghost} aria-label={`Move ${p.name} up`} disabled={i === 0} onClick={() => move(p, -1)}><ArrowUp className="h-3.5 w-3.5" /></button>
                <button className={ghost} aria-label={`Move ${p.name} down`} disabled={i === live.length - 1} onClick={() => move(p, 1)}><ArrowDown className="h-3.5 w-3.5" /></button>
                <button className={ghost} onClick={() => setEditing({ ...p })}><Pencil className="h-3.5 w-3.5" /> Edit</button>
              </>}
              <button className={ghost} onClick={() => { const { id: _id, ...rest } = p; setEditing({ ...rest, name: copyName(p.name), isPublic: false, popular: false } as PlanDraft); }}><Copy className="h-3.5 w-3.5" /> Copy</button>
              <button className={ghost} onClick={() => guard(() => run('plan-archive', { planId: p.id, archived: !p.archived }, p.archived ? 'Plan restored.' : 'Plan archived. Companies on it keep their terms.'))}>
                {p.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />} {p.archived ? 'Restore' : 'Archive'}
              </button>
            </div>
          </div>
        );
      })}
      {editing && <PlanDialog start={editing} run={run} onClose={() => setEditing(null)} />}
    </div>
  );
};

// ------------------------------------------------------------------ companies

const AssignDialog: React.FC<DialogProps & { account: BillingAccount; plans: Plan[] }> = ({ account, plans, run, onClose }) => {
  const [draft, setDraft] = useState<AssignDraft>(() => startDraft(plans, account.subscription
    ? { planId: account.subscription.planId, cycle: account.subscription.cycle, seats: account.subscription.seats }
    : account.requestedAtSignup, account.usersUsed || 0));
  const s = useSubmit(onClose);
  return (
    <Modal title={`${account.subscription ? 'Change plan' : 'Assign a plan'}: ${account.name}`} onClose={onClose}>
      {account.requestedAtSignup && !account.subscription && <Alert tone="ok">Asked for at registration: {account.requestedAtSignup.planName}, {cycleLabel(account.requestedAtSignup.cycle).toLowerCase()}, {account.requestedAtSignup.seats} users.</Alert>}
      {account.subscription && <Alert tone="warn">This replaces the current subscription, including any custom terms. A payment request still due for a renewal is cancelled.</Alert>}
      <AssignPlanForm plans={plans} value={draft} onChange={setDraft} />
      <Buttons {...s} onClose={onClose} label="Save" onSave={() => s.submit(() => run('sub-assign', { companyId: account.companyId, ...assignBody(draft) }, `${account.name} is on the plan.`))} />
    </Modal>
  );
};

const SubscriptionDialog: React.FC<DialogProps & { account: BillingAccount }> = ({ account, run, onClose }) => {
  const sub = account.subscription!;
  const [terms, setTerms] = useState<PlanTerms>(sub.terms);
  const [form, setForm] = useState({ seats: String(sub.seats), cycle: sub.cycle as CycleKey, status: sub.status, endDate: sub.endDate, cutoffTime: sub.cutoffTime });
  const s = useSubmit(onClose);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const save = () => s.submit(() => run('sub-update', {
    accountId: account.accountId, cycle: form.cycle, seats: Number(form.seats), status: form.status, endDate: form.endDate, cutoffTime: form.cutoffTime,
    ...(JSON.stringify(terms) === JSON.stringify(sub.terms) ? {} : { terms }),
  }, 'Subscription saved.'));
  return (
    <Modal wide title={`Subscription: ${account.name}`} onClose={onClose}>
      <p className="text-xs text-slate-500">Changes here apply to this company only. The {sub.terms.name} plan is not changed.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Labelled label="Status">{(id) => <select id={id} className={box()} value={form.status} onChange={(e) => set({ status: e.target.value as any })}><option value="TRIAL">Trial</option><option value="ACTIVE">Active</option></select>}</Labelled>
        <Labelled label="Billing cycle">{(id) => <select id={id} className={box()} value={form.cycle} onChange={(e) => set({ cycle: e.target.value as CycleKey })}>{CYCLES.filter((c) => terms.cycles.some((x) => x.key === c.key)).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select>}</Labelled>
        <Labelled label="Users bought">{(id) => <input id={id} className={box()} inputMode="numeric" value={form.seats} onChange={(e) => set({ seats: e.target.value.replace(/\D/g, '') })} />}</Labelled>
        <Labelled label="Last day of service">{(id) => <input id={id} type="date" className={box()} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />}</Labelled>
        <Labelled label="Cut-off time (IST)">{(id) => <input id={id} type="time" className={box()} value={form.cutoffTime} onChange={(e) => set({ cutoffTime: e.target.value })} />}</Labelled>
      </div>
      <TermsEditor forCompany value={terms} onChange={setTerms} />
      <Alert tone="warn">Changing the number of users or the price here does not create a charge. For a charged change, approve the company's request instead.</Alert>
      <Buttons {...s} onClose={onClose} label="Save subscription" onSave={save} />
    </Modal>
  );
};

const STATE_STYLE: Record<string, string> = { TRIAL: 'bg-sky-50 text-sky-700', ACTIVE: 'bg-emerald-50 text-emerald-700', EXPIRING: 'bg-amber-50 text-amber-700', EXPIRED: 'bg-rose-50 text-rose-700' };

const CompaniesTab: React.FC<{ data: BillingOverview; run: Run; guard: (fn: () => Promise<unknown>) => void }> = ({ data, run, guard }) => {
  const [assign, setAssign] = useState<BillingAccount | null>(null);
  const [edit, setEdit] = useState<BillingAccount | null>(null);
  const [q, setQ] = useState('');
  const shown = data.accounts.filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <input className={`${box()} max-w-sm`} placeholder="Search companies" aria-label="Search companies" value={q} onChange={(e) => setQ(e.target.value)} />
      {!shown.length && <p className={`${card} text-sm text-slate-500`}>No companies.</p>}
      {shown.map((a) => {
        const sub = a.subscription;
        return (
          <div key={a.accountId} className={`${card} flex flex-wrap items-start justify-between gap-3`}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-black text-slate-900">{a.name}</span>
                {a.state && <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${STATE_STYLE[a.state]}`}>{STATE_LABEL[a.state]}</span>}
                {a.status !== 'ACTIVE' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">{a.status === 'PENDING' ? 'Awaiting approval' : 'Suspended'}</span>}
                {a.organisations > 1 && <span className="text-[11px] text-slate-400">{a.organisations} organisations</span>}
              </div>
              {sub ? (
                <p className="mt-1 text-xs text-slate-600">{sub.terms.name}{sub.custom ? ' (custom)' : ''} · {cycleLabel(sub.cycle)} · {a.usersUsed} of {sub.seats} users · ends {showDate(sub.endDate)}, {showTime(sub.cutoffTime)} IST</p>
              ) : (
                <p className="mt-1 text-xs text-slate-500">No plan: no expiry and no limits.{a.requestedAtSignup ? ` Asked for ${a.requestedAtSignup.planName} at registration.` : ''}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {a.planOutOfDate && <button className={ghost} onClick={() => { if (window.confirm(`Move ${a.name} to the current price and terms of the ${sub!.terms.name} plan?`)) guard(() => run('sub-apply-latest', { accountId: a.accountId }, `${a.name} now has the plan's current terms.`)); }}>Move to latest terms</button>}
              {sub && <button className={ghost} onClick={() => setEdit(a)}><Pencil className="h-3.5 w-3.5" /> Edit</button>}
              {sub && <button className={ghost} onClick={() => guard(() => run('doc-renewal', { accountId: a.accountId }, 'The renewal payment request is under Invoices.'))}>Create renewal request</button>}
              <button className={sub ? ghost : primary} disabled={!data.plans.some((p) => !p.archived)} onClick={() => setAssign(a)}>{sub ? 'Change plan' : 'Assign plan'}</button>
              {sub && <button className={danger} onClick={() => { if (window.confirm(`Remove ${a.name}'s subscription? It will have no expiry and no limits. Invoices are kept.`)) guard(() => run('sub-remove', { accountId: a.accountId }, 'Subscription removed.')); }}>Remove</button>}
            </div>
          </div>
        );
      })}
      {assign && <AssignDialog account={assign} plans={data.plans} run={run} onClose={() => setAssign(null)} />}
      {edit && <SubscriptionDialog account={edit} run={run} onClose={() => setEdit(null)} />}
    </div>
  );
};

// ------------------------------------------------------------------ requests

const ApproveRequestDialog: React.FC<DialogProps & { request: BillingRequest; plans: Plan[] }> = ({ request, plans, run, onClose }) => {
  const [planId, setPlanId] = useState(request.planId);
  const [cycle, setCycle] = useState(request.cycle);
  const [seats, setSeats] = useState(String(request.seats));
  const [reply, setReply] = useState('');
  const s = useSubmit(onClose);
  const choosesPlan = request.kind === 'CHOOSE_PLAN' || request.kind === 'UPGRADE';
  const plan = plans.find((p) => p.id === planId);
  return (
    <Modal title={`${REQUEST_LABEL[request.kind]}: ${request.companyName}`} onClose={onClose}>
      {request.note && <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">“{request.note}”</p>}
      {request.kind === 'RENEW' ? <p className="text-sm text-slate-600">Approving creates the payment request for the next period and emails it to the company.</p> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {choosesPlan && <Labelled label="Plan">{(id) => <select id={id} className={box()} value={planId} onChange={(e) => setPlanId(e.target.value)}>{plans.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Labelled>}
          {choosesPlan && <Labelled label="Billing cycle" hint="A paying company stays on its current cycle.">{(id) => <select id={id} className={box()} value={cycle} onChange={(e) => setCycle(e.target.value as CycleKey)}>{(plan?.cycles || []).map((c) => <option key={c.key} value={c.key}>{cycleLabel(c.key)}</option>)}</select>}</Labelled>}
          <Labelled label="Total users">{(id) => <input id={id} className={box()} inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value.replace(/\D/g, ''))} />}</Labelled>
        </div>
      )}
      {request.kind !== 'RENEW' && <p className="text-xs text-slate-500">If there is something to pay, a payment request is emailed and the change happens when you mark it paid. Otherwise it applies straight away.</p>}
      <Labelled label="Message to the company">{(id) => <textarea id={id} className={box()} rows={2} maxLength={500} value={reply} onChange={(e) => setReply(e.target.value)} />}</Labelled>
      <Buttons {...s} onClose={onClose} label="Approve" onSave={() => s.submit(() => run('request-approve', { requestId: request.id, planId, cycle, seats: Number(seats), reply }, 'Request approved.'))} />
    </Modal>
  );
};

const RequestsTab: React.FC<{ data: BillingOverview; run: Run; guard: (fn: () => Promise<unknown>) => void }> = ({ data, run, guard }) => {
  const [approve, setApprove] = useState<BillingRequest | null>(null);
  return (
    <div className="space-y-3">
      {!data.requests.length && <p className={`${card} text-sm text-slate-500`}>No requests from companies yet.</p>}
      {data.requests.map((r) => (
        <div key={r.id} className={`${card} flex flex-wrap items-start justify-between gap-3`}>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-slate-900"><b>{r.companyName}</b> · {REQUEST_LABEL[r.kind]}</p>
            <p className="text-xs text-slate-600">{r.planName}, {cycleLabel(r.cycle).toLowerCase()}, {r.seats} users · {showDate(r.createdAt.slice(0, 10))} by {r.createdBy}</p>
            {r.note && <p className="mt-1 text-xs text-slate-500">“{r.note}”</p>}
          </div>
          {r.status === 'OPEN' ? (
            <div className="flex gap-1.5">
              <button className={primary} onClick={() => setApprove(r)}>Approve</button>
              <button className={danger} onClick={() => {
                const reply = window.prompt('Reason to send to the company (optional)');
                if (reply !== null) guard(() => run('request-decline', { requestId: r.id, reply }, 'Request declined.'));
              }}>Decline</button>
            </div>
          ) : <span className="text-xs font-bold text-slate-400">{r.status === 'APPROVED' ? 'Approved' : r.status === 'DECLINED' ? 'Declined' : 'Withdrawn'}</span>}
        </div>
      ))}
      {approve && <ApproveRequestDialog request={approve} plans={data.plans} run={run} onClose={() => setApprove(null)} />}
    </div>
  );
};

// ------------------------------------------------------------------ payment requests and invoices

const PayDialog: React.FC<DialogProps & { doc: BillingDoc }> = ({ doc, run, onClose }) => {
  const [paidOn, setPaidOn] = useState(todayIst());
  const [reference, setReference] = useState('');
  const s = useSubmit(onClose);
  return (
    <Modal title={`Mark paid: ${doc.number}`} onClose={onClose}>
      <p className="text-sm text-slate-600">{doc.buyer.name}: <b>{inr(doc.tax.total)}</b> including GST. This creates the tax invoice and applies the change straight away.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="Payment received on" required>{(id) => <input id={id} type="date" max={todayIst()} className={box()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}</Labelled>
        <Labelled label="Payment reference" hint="Such as the bank transaction number.">{(id) => <input id={id} className={box()} value={reference} onChange={(e) => setReference(e.target.value)} />}</Labelled>
      </div>
      <Buttons {...s} onClose={onClose} label="Mark as paid" onSave={() => s.submit(() => run('doc-pay', { docId: doc.id, paidOn, reference }, 'Marked paid. The tax invoice has been created.'))} />
    </Modal>
  );
};

const InvoicesTab: React.FC<{ data: BillingOverview; run: Run; guard: (fn: () => Promise<unknown>) => void }> = ({ data, run, guard }) => {
  const [pay, setPay] = useState<BillingDoc | null>(null);
  const download = (d: BillingDoc) => guard(async () => (await import('../billing/billingPdf')).downloadBillingPdf(d));
  return (
    <div className={`${card} overflow-x-auto`}>
      {!data.documents.length ? <p className="text-sm text-slate-500">No payment requests or invoices yet.</p> : (
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead><tr className="text-[11px] uppercase tracking-wide text-slate-400"><th className="py-1 pr-3">Number</th><th className="pr-3">Company</th><th className="pr-3">Date</th><th className="pr-3">Total</th><th className="pr-3">Status</th><th /></tr></thead>
          <tbody>
            {data.documents.map((d) => (
              <tr key={d.id} className="border-t border-slate-100">
                <td className="py-2 pr-3"><b className="text-slate-900">{d.number}</b><span className="block text-[11px] text-slate-400">{d.kind === 'TAX_INVOICE' ? 'Tax invoice' : 'Payment request'}</span></td>
                <td className="pr-3 text-slate-700">{d.buyer.name}</td>
                <td className="pr-3 text-slate-600">{showDate(d.date)}</td>
                <td className="pr-3 text-slate-900">{inr(d.tax.total)}</td>
                <td className="pr-3"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${d.status === 'PAID' ? 'bg-emerald-50 text-emerald-700' : d.status === 'DUE' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>{d.status === 'PAID' ? 'Paid' : d.status === 'DUE' ? 'Due' : 'Cancelled'}</span></td>
                <td><div className="flex justify-end gap-1.5">
                  {d.kind === 'PAYMENT_REQUEST' && d.status === 'DUE' && <>
                    <button className={primary} onClick={() => setPay(d)}>Mark paid</button>
                    <button className={danger} onClick={() => { if (window.confirm(`Cancel payment request ${d.number}?`)) guard(() => run('doc-cancel', { docId: d.id }, 'Payment request cancelled.')); }}>Cancel</button>
                  </>}
                  <button className={ghost} onClick={() => download(d)} aria-label={`Download ${d.number}`}><Download className="h-3.5 w-3.5" /> PDF</button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pay && <PayDialog doc={pay} run={run} onClose={() => setPay(null)} />}
    </div>
  );
};

// ------------------------------------------------------------------ billing settings

const SettingsTab: React.FC<{ data: BillingOverview; run: Run; guard: (fn: () => Promise<unknown>) => void }> = ({ data, run, guard }) => {
  const [s, setS] = useState<SellerSettings>(data.seller);
  useEffect(() => setS(data.seller), [data.seller]);
  const set = (patch: Partial<SellerSettings>) => setS((v) => ({ ...v, ...patch }));
  const text = (label: string, key: keyof SellerSettings, hint?: string) => (
    <Labelled label={label} hint={hint}>{(id) => <input id={id} className={box()} value={String(s[key] ?? '')} onChange={(e) => set({ [key]: e.target.value } as any)} />}</Labelled>
  );
  return (
    <form className={`${card} max-w-2xl space-y-3`} onSubmit={(e) => { e.preventDefault(); guard(() => run('seller-save', { seller: s }, 'Billing settings saved.')); }}>
      <p className="text-xs text-slate-500">These appear on payment requests and tax invoices. Please confirm the GST rate, SAC code, invoice numbering, when invoices are issued and whether e-invoicing applies with your accountant.</p>
      {text('Billing company legal name', 'legalName')}
      {text('Registered address', 'address')}
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="State">{(id) => <SearchSelect id={id} value={s.state} placeholder="Choose the state" options={INDIAN_STATES.map((x) => ({ value: x.name, label: x.name }))} onChange={(state) => set({ state })} />}</Labelled>
        {text('GSTIN', 'gstin')}
        <Labelled label="GST rate (%)">{(id) => <input id={id} className={box()} inputMode="decimal" value={s.gstRate || ''} onChange={(e) => set({ gstRate: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })} />}</Labelled>
        {text('SAC code', 'sacCode')}
        {text('Invoice number prefix', 'invoicePrefix', 'Up to 4 letters or numbers. Numbers look like INV/26-27/0001.')}
        {text('Billing email', 'email')}
      </div>
      <Labelled label="How to pay" hint="Bank or UPI details shown on payment requests and in reminder emails.">{(id) => <textarea id={id} className={box()} rows={4} value={s.paymentInstructions} onChange={(e) => set({ paymentInstructions: e.target.value })} />}</Labelled>
      <button type="submit" className={primary}>Save billing settings</button>
    </form>
  );
};

// ------------------------------------------------------------------

type Tab = 'plans' | 'companies' | 'requests' | 'invoices' | 'settings';

export const PlansBillingPanel: React.FC = () => {
  const [data, setData] = useState<BillingOverview | null>(null);
  const [tab, setTab] = useState<Tab>('plans');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => { try { setData(await billingApi.overview()); } catch (e) { setError(message(e)); } }, []);
  useEffect(() => { load(); }, [load]);

  const run: Run = async (action, body, done) => {
    setError(''); setNotice('');
    const result = await billingApi.admin(action, body);
    if (done) setNotice(done);
    await load();
    return result;
  };
  /** For buttons that act without a dialog: shows any problem at the top. */
  const guard = (fn: () => Promise<unknown>) => { fn().catch((e) => { setNotice(''); setError(message(e)); }); };

  if (!data) return error ? <Alert tone="error">{error}</Alert> : <div className="flex justify-center p-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const open = data.requests.filter((r) => r.status === 'OPEN').length;
  const due = data.documents.filter((d) => d.kind === 'PAYMENT_REQUEST' && d.status === 'DUE').length;
  const tabs: [Tab, string][] = [['plans', 'Plans'], ['companies', 'Subscriptions'], ['requests', `Requests${open ? ` (${open})` : ''}`], ['invoices', `Invoices${due ? ` (${due} due)` : ''}`], ['settings', 'Billing settings']];
  const props = { data, run, guard };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {tabs.map(([k, label]) => <button key={k} onClick={() => { setTab(k); setError(''); setNotice(''); }} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${tab === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>)}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="ok">{notice}</Alert>}
      {data.sellerGaps.length > 0 && tab !== 'plans' && <Alert tone="warn">Payment requests and invoices cannot be made until Billing settings has: {data.sellerGaps.join(', ')}.</Alert>}
      {tab === 'plans' && <PlansTab {...props} />}
      {tab === 'companies' && <CompaniesTab {...props} />}
      {tab === 'requests' && <RequestsTab {...props} />}
      {tab === 'invoices' && <InvoicesTab {...props} />}
      {tab === 'settings' && <SettingsTab {...props} />}
    </div>
  );
};
