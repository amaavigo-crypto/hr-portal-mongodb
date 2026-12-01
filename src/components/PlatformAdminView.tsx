import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Loader2, LogOut, Pause, Play, RefreshCw, Trash2, X } from 'lucide-react';
import type { Company } from '../types';
import { platformApi } from '../services/adminService';
import { MODULES } from '../../shared/permissions';
import { LandingContentAdmin } from './LandingContentAdmin';
import { AccountsPanel } from './AccountsPanel';
import { PlansBillingPanel } from './platform/PlansBillingPanel';
import { ApproveCompanyDialog } from './platform/ApproveCompanyDialog';
import { CompanyDetails } from './company/CompanyDetails';
import { billingApi, type BillingOverview } from '../services/billingService';

interface Props {
  email: string;
  onLogout: () => void;
}

const statusStyle: Record<Company['status'], string> = {
  PENDING: 'bg-amber-50 text-amber-700',
  ACTIVE: 'bg-emerald-50 text-emerald-700',
  SUSPENDED: 'bg-rose-50 text-rose-700',
};

/** Platform administrators approve new companies and choose which modules each company gets. */
export const PlatformAdminView: React.FC<Props> = ({ email, onLogout }) => {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'companies' | 'billing' | 'accounts' | 'landing'>('companies');
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  // The company being approved with a plan, and the one whose registration details are open.
  const [approving, setApproving] = useState<Company | null>(null);
  const [detailsOf, setDetailsOf] = useState('');
  const [busyId, setBusyId] = useState('');
  // Module choices per company that are being edited but not saved yet
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  // Company being deleted, the name typed to confirm, and what the server has removed so far
  const [toDelete, setToDelete] = useState<Company | null>(null);
  const [typedName, setTypedName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState('');
  const [deleteError, setDeleteError] = useState('');

  const closeDelete = () => {
    if (deleting) return;
    setToDelete(null);
    setTypedName('');
    setDeleteMsg('');
    setDeleteError('');
  };

  /** The server wipes in time-limited chunks, so keep calling until it reports it is finished. */
  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError('');
    setDeleteMsg('Deleting...');
    try {
      let result = await platformApi.deleteCompany(toDelete.id, typedName);
      while (!result.done) {
        const removed = Object.values(result.deleted || {}).reduce((a, b) => a + b, 0);
        setDeleteMsg(`Deleting... ${removed} records removed so far`);
        result = await platformApi.deleteCompany(toDelete.id, typedName);
      }
      setToDelete(null);
      setTypedName('');
      setDeleteMsg('');
      await load();
    } catch (e: any) {
      setDeleteError(`${e?.message || 'Delete failed.'} You can press Delete again to carry on.`);
      setDeleteMsg('');
    } finally {
      setDeleting(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [list, overview] = await Promise.all([platformApi.listCompanies(), billingApi.overview().catch(() => null)]);
      setCompanies(list);
      setBilling(overview);
    } catch (e: any) {
      setError(e?.message || 'Could not load companies.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Reload when coming back to the list, so changes made under Plans & billing show here.
  useEffect(() => {
    if (tab === 'companies') load();
  }, [load, tab]);

  const hasPlans = !!billing?.plans.some((p) => !p.archived);
  const accountOf = (c: Company) => billing?.accounts.find((a) => a.accountId === (c.accountId || `acc_${c.id}`) || a.companyId === c.id);

  const modulesFor = (c: Company) => draft[c.id] ?? (c.modules.length ? c.modules : MODULES.map((m) => m.key));
  const toggle = (c: Company, key: string) => {
    const cur = modulesFor(c);
    setDraft((d) => ({ ...d, [c.id]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] }));
  };

  const run = async (c: Company, fn: () => Promise<unknown>) => {
    setBusyId(c.id);
    setError('');
    try {
      await fn();
      setDraft((d) => {
        const { [c.id]: _, ...rest } = d;
        return rest;
      });
      await load();
    } catch (e: any) {
      setError(e?.message || 'Action failed.');
    } finally {
      setBusyId('');
    }
  };

  const pending = companies.filter((c) => c.status === 'PENDING');

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div>
          <div className="text-sm font-black text-slate-900">Platform administration</div>
          <div className="text-xs text-slate-500">{email}</div>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button onClick={onLogout} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </header>

      <main className={`mx-auto space-y-4 p-4 sm:p-6 ${tab === 'landing' ? 'max-w-7xl' : 'max-w-5xl'}`}>
        <div className="flex gap-1 border-b border-slate-200">
          {([['companies', 'Companies'], ['billing', 'Plans & billing'], ['accounts', 'Accounts'], ['landing', 'Landing page']] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold ${tab === id ? 'border-[#6050D0] text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'landing' ? <LandingContentAdmin /> : tab === 'accounts' ? <AccountsPanel /> : tab === 'billing' ? <PlansBillingPanel /> : <>
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-900">Companies</h1>
          <p className="text-sm text-slate-500">
            {pending.length ? `${pending.length} waiting for approval.` : 'No companies are waiting for approval.'}
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
          </div>
        )}

        {loading ? (
          <div className="flex justify-center p-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : (
          <div className="space-y-3">
            {companies.map((c) => {
              const mods = modulesFor(c);
              const busy = busyId === c.id;
              const changed = draft[c.id] !== undefined;
              const subscription = accountOf(c)?.subscription || null;
              const wanted = accountOf(c)?.requestedAtSignup;
              return (
                <div key={c.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-slate-900">{c.name}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusStyle[c.status]}`}>{c.status}</span>
                      </div>
                      <div className="text-xs text-slate-500">{c.adminEmail} · registered {new Date(c.createdAt).toLocaleDateString()}</div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {c.status === 'PENDING' && (
                        <button
                          disabled={busy || (!mods.length && !hasPlans)}
                          onClick={() => (hasPlans && !subscription ? setApproving(c) : run(c, () => platformApi.approve(c.id, mods)))}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Approve
                        </button>
                      )}
                      {c.status === 'ACTIVE' && (
                        <>
                          {changed && (
                            <button
                              disabled={busy || !mods.length}
                              onClick={() => run(c, () => platformApi.updateModules(c.id, mods))}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#6050D0] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#5243BE] disabled:opacity-50"
                            >
                              Save modules
                            </button>
                          )}
                          <button
                            disabled={busy}
                            onClick={() => window.confirm(`Suspend ${c.name}? Everyone in the company will lose access.`) && run(c, () => platformApi.suspend(c.id))}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Pause className="h-3.5 w-3.5" /> Suspend
                          </button>
                        </>
                      )}
                      {c.status === 'SUSPENDED' && (
                        <button
                          disabled={busy}
                          onClick={() => run(c, () => platformApi.approve(c.id, mods))}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Play className="h-3.5 w-3.5" /> Reactivate
                        </button>
                      )}
                      <button
                        disabled={busy}
                        onClick={() => { setToDelete(c); setTypedName(''); setDeleteError(''); }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button onClick={() => setDetailsOf(detailsOf === c.id ? '' : c.id)} aria-expanded={detailsOf === c.id} className="text-xs font-bold text-[#6050D0] hover:underline">
                      {detailsOf === c.id ? 'Hide company details' : 'Company details'}
                    </button>
                    {wanted && !subscription && <span className="text-xs text-slate-500">Asked for the {wanted.planName} plan, {wanted.seats} users</span>}
                  </div>
                  {detailsOf === c.id && <div className="mt-3 rounded-2xl bg-slate-50 p-3"><CompanyDetails companyId={c.id} onSaved={load} /></div>}
                  {subscription ? (
                    <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
                      On the <b>{subscription.terms.name}</b> plan{subscription.custom ? ' (custom)' : ''}, {subscription.seats} users. Modules and limits are managed under Plans &amp; billing.
                    </p>
                  ) : <div className="mt-3 flex flex-wrap gap-3 border-t border-slate-100 pt-3">
                    {MODULES.map((m) => (
                      <label key={m.key} className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                        <input type="checkbox" checked={mods.includes(m.key)} onChange={() => toggle(c, m.key)} disabled={c.status === 'SUSPENDED'} />
                        {m.label}
                      </label>
                    ))}
                  </div>}
                </div>
              );
            })}
            {!companies.length && <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-400">No companies have registered yet.</div>}
          </div>
        )}
        </>}
      </main>

      {approving && billing && (
        <ApproveCompanyDialog company={approving} account={accountOf(approving)} plans={billing.plans} modules={modulesFor(approving)}
          onClose={() => setApproving(null)} onDone={() => { setApproving(null); load(); }} />
      )}

      {toDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-base font-black text-slate-900">Delete {toDelete.name} permanently?</h2>
              <button onClick={closeDelete} disabled={deleting} aria-label="Close" className="text-slate-400 hover:text-slate-600 disabled:opacity-50"><X className="h-4 w-4" /></button>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              This removes every login, employee, document, leave, payroll, hiring and onboarding record of this company, and the company itself.
              It cannot be undone. The company is locked first, so nobody can use it while it is being deleted.
            </p>
            <label className="mt-4 block text-xs font-bold text-slate-700">
              Type <span className="font-black text-rose-700">{toDelete.name}</span> to confirm
              <input
                autoFocus
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                disabled={deleting}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
              />
            </label>
            {deleteMsg && <div className="mt-3 flex items-center gap-2 text-xs font-medium text-slate-600"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {deleteMsg}</div>}
            {deleteError && <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {deleteError}</div>}
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={closeDelete} disabled={deleting} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
              <button
                onClick={confirmDelete}
                disabled={deleting || typedName.trim() !== toDelete.name}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete everything
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
