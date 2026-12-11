import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { orgService, type AccountRow } from '../services/orgService';
import { FEATURES, FEATURE_KEYS, featureLabel } from '../../shared/billing';

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
const niceDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

interface Draft { limit?: string; email?: string; off?: string[]; grants?: Record<string, number>; revoke?: string[] }
interface Ask { accountId: string; key: string; planName: string; step: 'confirm' | 'days'; days: string }

/** Platform administrators: organisation limit, modules (including ones outside the plan for a set time) and group administrators. */
export const AccountsPanel: React.FC = () => {
  const [rows, setRows] = useState<AccountRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [edit, setEdit] = useState<Record<string, Draft>>({});
  const [ask, setAsk] = useState<Ask | null>(null);

  const load = useCallback(async () => { try { setRows((await orgService.accounts()).accounts); } catch (e) { setError(msg(e)); } }, []);
  useEffect(() => { void load(); }, [load]);

  const patch = (id: string, p: Partial<Draft>) => setEdit((e) => ({ ...e, [id]: { ...(e[id] || {}), ...p } }));
  const offOf = (a: AccountRow, d: Draft) => d.off ?? (a.featuresOn ? FEATURE_KEYS.filter((k) => !a.featuresOn!.includes(k)) : []);
  const inPlan = (a: AccountRow, k: string) => !a.planFeatures || a.planFeatures.includes(k);
  const granted = (a: AccountRow, d: Draft, k: string) => d.grants?.[k] !== undefined || ((a.activeGrants || []).includes(k) && !(d.revoke || []).includes(k));

  const toggle = (a: AccountRow, k: string, on: boolean) => {
    const d = edit[a.id] || {};
    const off = offOf(a, d);
    if (on) {
      if (!inPlan(a, k) && !granted(a, d, k)) { setAsk({ accountId: a.id, key: k, planName: a.planName || 'current', step: 'confirm', days: '30' }); return; }
      patch(a.id, { off: off.filter((x) => x !== k) });
    } else if (!inPlan(a, k)) {
      const grants = { ...(d.grants || {}) }; delete grants[k];
      patch(a.id, { grants, revoke: [...new Set([...(d.revoke || []), k])] });
    } else {
      patch(a.id, { off: [...new Set([...off, k])] });
    }
  };

  const applyGrant = () => {
    if (!ask || !rows) return;
    const days = Number(ask.days);
    if (!Number.isInteger(days) || days < 1 || days > 3650) { setError('Days must be a whole number from 1 to 3650.'); return; }
    const a = rows.find((r) => r.id === ask.accountId)!;
    const d = edit[a.id] || {};
    patch(a.id, { off: offOf(a, d).filter((x) => x !== ask.key), grants: { ...(d.grants || {}), [ask.key]: days }, revoke: (d.revoke || []).filter((x) => x !== ask.key) });
    setAsk(null); setError('');
  };

  const save = async (a: AccountRow) => {
    const d = edit[a.id] || {};
    setBusy(a.id); setError('');
    try {
      const features = d.off ? FEATURE_KEYS.filter((k) => !d.off!.includes(k)) : undefined;
      const grants = d.grants && Object.keys(d.grants).length ? d.grants : undefined;
      const revoke = d.revoke?.length ? d.revoke : undefined;
      if (d.limit !== undefined || features || grants || revoke) {
        await orgService.updateAccount({ accountId: a.id, ...(d.limit !== undefined ? { orgLimit: Number(d.limit) } : {}), ...(features ? { features } : {}), ...(grants ? { grants } : {}), ...(revoke ? { revoke } : {}) });
      }
      if (d.email?.trim()) await orgService.setGroupAdmin(d.email.trim(), true, a.id);
      setEdit((e) => { const n = { ...e }; delete n[a.id]; return n; });
      await load();
    } catch (e) { setError(msg(e)); } finally { setBusy(''); }
  };

  if (!rows) return <div className="flex justify-center p-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  return (
    <div className="space-y-3">
      <div><h1 className="text-2xl font-black tracking-tight text-slate-900">Accounts</h1><p className="text-sm text-slate-500">An account groups a customer's organisations. Modules set here apply to all of them.</p></div>
      {error && <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}</div>}
      {rows.map((a) => {
        const d = edit[a.id] || {};
        const off = offOf(a, d);
        const dirty = d.limit !== undefined || d.off !== undefined || !!d.grants || !!d.revoke || !!d.email;
        return (
          <div key={a.id} className="rounded-2xl border border-slate-200 bg-white p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><b className="text-slate-900">{a.name}</b> <span className="text-xs text-slate-500">{a.ownerEmail} · {a.organisations} organisation{a.organisations === 1 ? '' : 's'} · {(a.groupAdminUids || []).length} group admin{(a.groupAdminUids || []).length === 1 ? '' : 's'}</span></div>
              <label className="text-xs font-bold text-slate-600">Limit <input type="number" min={1} value={d.limit ?? a.orgLimit} onChange={(e) => patch(a.id, { limit: e.target.value })} className="ml-1 w-16 rounded-lg border border-slate-200 px-2 py-1" /></label>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">{a.planName ? `Plan: ${a.planName}` : 'No plan: every module is included.'}</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-xs">
              {FEATURES.map((f) => {
                const k = f.key as string;
                const extra = !inPlan(a, k) && granted(a, d, k);
                const pending = d.grants?.[k];
                const until = a.featureGrants?.[k]?.until;
                return (
                  <label key={k} className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={!off.includes(k) && (inPlan(a, k) || granted(a, d, k))} onChange={(e) => toggle(a, k, e.target.checked)} />
                    <span className={inPlan(a, k) ? '' : 'text-slate-500'}>{f.label}</span>
                    {extra && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">{pending ? `extra · ${pending} day${pending === 1 ? '' : 's'}` : until ? `extra · until ${niceDate(until)}` : 'extra'}</span>}
                  </label>
                );
              })}
            </div>
            <div className="mt-3 flex gap-2">
              <input value={d.email || ''} onChange={(e) => patch(a.id, { email: e.target.value })} placeholder="Add a group administrator by email" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs" />
              <button disabled={!dirty || busy === a.id} onClick={() => save(a)} className="rounded-lg bg-[#6A3DE8] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">{busy === a.id ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        );
      })}

      {ask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => setAsk(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 text-sm shadow-xl" onClick={(e) => e.stopPropagation()}>
            {ask.step === 'confirm' ? (
              <>
                <h2 className="text-base font-black text-slate-900">Not in the plan</h2>
                <p className="mt-2 text-slate-600"><b>{featureLabel(ask.key)}</b> is not included in the {ask.planName} plan. Give it to this account anyway?</p>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setAsk(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600">Cancel</button>
                  <button onClick={() => setAsk({ ...ask, step: 'days' })} className="rounded-lg bg-[#6A3DE8] px-3 py-1.5 text-xs font-bold text-white">Accept</button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-base font-black text-slate-900">For how long?</h2>
                <p className="mt-2 text-slate-600">Number of days {featureLabel(ask.key)} stays on, starting today. It switches off by itself after that.</p>
                <div className="mt-3 flex items-center gap-2">
                  <input autoFocus type="number" min={1} max={3650} value={ask.days} onChange={(e) => setAsk({ ...ask, days: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && applyGrant()} className="w-24 rounded-lg border border-slate-200 px-2 py-1.5" />
                  <span className="text-xs text-slate-500">days</span>
                  {[7, 30, 90, 365].map((n) => <button key={n} onClick={() => setAsk({ ...ask, days: String(n) })} className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600">{n}</button>)}
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setAsk(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600">Cancel</button>
                  <button onClick={applyGrant} className="rounded-lg bg-[#6A3DE8] px-3 py-1.5 text-xs font-bold text-white">Apply</button>
                </div>
                <p className="mt-2 text-[11px] text-slate-400">Click Save on the account afterwards.</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
