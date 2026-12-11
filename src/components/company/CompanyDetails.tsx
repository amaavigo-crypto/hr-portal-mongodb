/**
 * The details given at registration, to view and edit: Administration > Company details (company admin edits, HR can
 * choose which branches are leave locations) and the platform admin's company review.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Plus } from 'lucide-react';
import { companyApi, type ProfileResponse } from '../../services/billingService';
import { MAX_BRANCHES, branchNameCase, checkProfile, type CompanyProfile, type Problems } from '../../../shared/companyProfile';
import { AddressFields, BranchCard, Labelled, PhoneField, blankBranch, box } from './CompanyFields';

const message = (e: any) => e?.message || 'Something went wrong.';

/** Reads an image file and, if it is large, scales it down so it stays under the 300 KB limit. */
async function logoDataUrl(file: File): Promise<string> {
  const raw = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(file); });
  if (raw.length <= 400_000) return raw;
  const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('That image could not be read.')); i.src = raw; });
  const scale = Math.min(1, 600 / img.naturalWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL('image/png');
  return png.length <= 400_000 ? png : canvas.toDataURL('image/jpeg', 0.85);
}

export const CompanyDetails: React.FC<{ companyId?: string; onSaved?: () => void }> = ({ companyId, onSaved }) => {
  const [data, setData] = useState<ProfileResponse | null>(null);
  const [draft, setDraft] = useState<CompanyProfile | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await companyApi.get(companyId);
      setData(r); setDraft(r.profile); setDirty(false); setError('');
    } catch (e) { setError(message(e)); }
  }, [companyId]);
  useEffect(() => { load(); }, [load]);

  if (!data || !draft) return error ? <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : <div className="flex justify-center p-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const readOnly = !data.canEdit;
  const change = (patch: Partial<CompanyProfile>) => { setDraft({ ...draft, ...patch }); setDirty(true); setNotice(''); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setNotice('');
    const checked = checkProfile(draft, (i) => draft.branches[i].id);
    setProblems(checked.problems);
    if (Object.keys(checked.problems).length) return setError('Please correct the boxes marked in red.');
    setBusy('save');
    try {
      const r = await companyApi.save(checked.profile, companyId);
      setDraft(r.profile); setData({ ...data, profile: r.profile, saved: true }); setDirty(false); setNotice('Company details saved.');
      onSaved?.();
    } catch (err: any) {
      setProblems(err?.data?.problems || {});
      setError(message(err));
    } finally { setBusy(''); }
  };

  const useForLeave = async (branchId: string, use: boolean) => {
    setBusy(branchId); setError(''); setNotice('');
    try {
      const r = await companyApi.branchLeave(branchId, use);
      const links = new Map(r.profile.branches.map((b) => [b.id, b.leaveLocationId]));
      const apply = (p: CompanyProfile): CompanyProfile => ({ ...p, branches: p.branches.map((b) => ({ ...b, leaveLocationId: links.get(b.id) })) });
      setData({ ...data, profile: apply(data.profile) });
      setDraft(apply(draft));
      setNotice(use ? 'This branch is now a leave location. Set its holidays and weekly offs under Leave & Attendance.' : 'The branch is no longer linked. The leave location and its holidays have been kept.');
    } catch (err) { setError(message(err)); } finally { setBusy(''); }
  };

  const section = 'space-y-3 rounded-2xl border border-slate-200 bg-white p-4';
  const setLogo = async (logo: string) => {
    setBusy('logo'); setError(''); setNotice('');
    try {
      const r = await companyApi.saveLogo(logo, companyId);
      setData({ ...data, logo: r.logo });
      setNotice(logo ? 'Logo saved. It appears on payslips and your careers page.' : 'Logo removed.');
    } catch (err) { setError(message(err)); } finally { setBusy(''); }
  };
  return (
    <form onSubmit={save} noValidate className="max-w-3xl space-y-3">
      {!data.saved && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800">No company details have been saved yet.{data.canEdit ? ' Fill them in and save. Invoices need the head office address.' : ''}</p>}
      <section className={section}>
        <h2 className="text-sm font-black text-slate-900">Logo</h2>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-16 w-44 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-2">
            {data.logo ? <img src={data.logo} alt="Company logo" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-slate-400">No logo</span>}
          </div>
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 ${busy === 'logo' ? 'pointer-events-none opacity-60' : ''}`}>
                {busy === 'logo' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{data.logo ? 'Change logo' : 'Upload logo'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => {
                  const file = e.target.files?.[0]; e.target.value = '';
                  if (!file) return;
                  try { await setLogo(await logoDataUrl(file)); } catch (err) { setError(message(err)); }
                }} />
              </label>
              {data.logo && <button type="button" disabled={busy === 'logo'} onClick={() => setLogo('')} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50">Remove</button>}
            </div>
          )}
        </div>
        <p className="text-[11px] text-slate-400">PNG, JPEG or WebP. Shown on payslips and your careers page.</p>
      </section>
      <section className={section}>
        <h2 className="text-sm font-black text-slate-900">Contact</h2>
        <PhoneField label="Mobile number" required disabled={readOnly} value={draft.mobile} onChange={(mobile) => change({ mobile })} error={problems.mobile} />
      </section>
      <section className={section}>
        <h2 className="text-sm font-black text-slate-900">Head office</h2>
        <AddressFields value={draft.headOffice} prefix="headOffice" disabled={readOnly} problems={problems} onChange={(headOffice) => change({ headOffice })} />
        <Labelled label="GSTIN" error={problems.gstin} hint="Optional. Shown on your invoices.">
          {(id) => <input id={id} className={`${box(!!problems.gstin)} uppercase`} disabled={readOnly} maxLength={15} value={draft.gstin} onChange={(e) => change({ gstin: e.target.value.toUpperCase().replace(/\s/g, '') })} />}
        </Labelled>
      </section>
      <section className={section}>
        <h2 className="text-sm font-black text-slate-900">Branches</h2>
        {draft.branches.map((b, i) => {
          const stored = data.profile.branches.find((x) => x.id === b.id);
          return (
            <div key={b.id} onBlur={(e) => { if ((e.target as HTMLInputElement).dataset.branchName !== undefined && !readOnly && branchNameCase(b.name) !== b.name) change({ branches: draft.branches.map((x) => (x.id === b.id ? { ...x, name: branchNameCase(x.name) } : x)) }); }}>
              <BranchCard index={i} value={b} problems={problems} disabled={readOnly}
                onChange={(next) => change({ branches: draft.branches.map((x) => (x.id === b.id ? next : x)) })}
                onRemove={() => { change({ branches: draft.branches.filter((x) => x.id !== b.id) }); setProblems({}); }}
                footer={data.canUseForLeave && stored && data.saved ? (
                  <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700">
                    <input type="checkbox" className="mt-0.5" checked={!!b.leaveLocationId} disabled={busy === b.id || dirty} onChange={(e) => useForLeave(b.id, e.target.checked)} />
                    <span><b className="block">Use as leave location</b>{dirty ? 'Save your changes before changing this.' : 'Lets this branch have its own holidays and weekly offs.'}</span>
                  </label>
                ) : undefined} />
            </div>
          );
        })}
        {!draft.branches.length && <p className="text-sm text-slate-400">No branches.</p>}
        {!readOnly && (
          <button type="button" disabled={draft.branches.length >= MAX_BRANCHES} onClick={() => change({ branches: [...draft.branches, blankBranch(draft.headOffice.country)] })}
            className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#6A3DE8]/50 py-2.5 text-sm font-bold text-[#6A3DE8] hover:bg-[#6A3DE8]/5">
            <Plus className="h-4 w-4" /> Add branch
          </button>
        )}
      </section>
      {error && <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
      {notice && <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</p>}
      {!readOnly && (
        <div className="flex gap-2">
          <button type="submit" disabled={busy === 'save' || (!dirty && data.saved)} className="inline-flex items-center gap-2 rounded-xl bg-[#6A3DE8] px-4 py-2 text-sm font-bold text-white hover:bg-[#5243BE] disabled:opacity-50">
            {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />} Save details
          </button>
          {dirty && <button type="button" onClick={load} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">Undo changes</button>}
        </div>
      )}
    </form>
  );
};
