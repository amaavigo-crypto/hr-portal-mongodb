import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';

export type PickerPerson = { uid: string; name: string; empId: string; email?: string; department?: string; title?: string; roles?: string[]; payrollAccess?: boolean };

const uniq = (list: (string | undefined)[]) => [...new Set(list.filter((x): x is string => !!x && !!x.trim()))].sort((a, b) => a.localeCompare(b));

/** Choose several employees from a dropdown with search and filters (department, designation, role, payroll access). */
export const ApproverPicker: React.FC<{ people: PickerPerson[]; value: string[]; onChange: (uids: string[]) => void; disabled?: boolean; placeholder?: string }> = ({ people, value, onChange, disabled, placeholder = 'Choose people' }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [title, setTitle] = useState('');
  const [role, setRole] = useState('');
  const [payrollOnly, setPayrollOnly] = useState(false);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const depts = useMemo(() => uniq(people.map((p) => p.department)), [people]);
  const titles = useMemo(() => uniq(people.map((p) => p.title)), [people]);
  const roles = useMemo(() => uniq(people.flatMap((p) => p.roles || [])), [people]);
  const byUid = useMemo(() => new Map(people.map((p) => [p.uid, p])), [people]);

  const shown = people.filter((p) => {
    if (selectedOnly && !value.includes(p.uid)) return false;
    if (dept && p.department !== dept) return false;
    if (title && p.title !== title) return false;
    if (role && !(p.roles || []).includes(role)) return false;
    if (payrollOnly && !p.payrollAccess) return false;
    const t = q.trim().toLowerCase();
    return !t || `${p.name} ${p.empId} ${p.email || ''} ${p.department || ''} ${p.title || ''}`.toLowerCase().includes(t);
  });
  const toggle = (uid: string) => onChange(value.includes(uid) ? value.filter((x) => x !== uid) : [...value, uid]);
  const allShownOn = shown.length > 0 && shown.every((p) => value.includes(p.uid));
  const toggleShown = () => onChange(allShownOn ? value.filter((u) => !shown.some((p) => p.uid === u)) : [...new Set([...value, ...shown.map((p) => p.uid)])]);
  const filtered = !!(q || dept || title || role || payrollOnly || selectedOnly);
  const sel = 'rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700';

  return (
    <div ref={box} className="relative">
      <button type="button" disabled={disabled} onClick={() => setOpen((o) => !o)} className="flex min-h-[38px] w-full items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-left disabled:opacity-60">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1">
          {value.length === 0 && <span className="px-1 text-xs text-slate-400">{placeholder}</span>}
          {value.map((uid) => {
            const p = byUid.get(uid);
            return (
              <span key={uid} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${p ? 'bg-violet-100 text-violet-800' : 'bg-slate-100 text-slate-500'}`}>
                {p?.name || 'Former employee'}
                {!disabled && <span role="button" aria-label={`Remove ${p?.name || uid}`} onClick={(e) => { e.stopPropagation(); toggle(uid); }} className="rounded-full hover:bg-violet-200"><X className="h-3 w-3" /></span>}
              </span>
            );
          })}
        </div>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ID, email, department…" className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-2 text-xs" />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <select className={sel} value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{depts.map((d) => <option key={d}>{d}</option>)}</select>
            <select className={sel} value={title} onChange={(e) => setTitle(e.target.value)}><option value="">All designations</option>{titles.map((d) => <option key={d}>{d}</option>)}</select>
            <select className={sel} value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{roles.map((d) => <option key={d}>{d}</option>)}</select>
            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" checked={payrollOnly} onChange={(e) => setPayrollOnly(e.target.checked)} /> Payroll access only</label>
            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" checked={selectedOnly} onChange={(e) => setSelectedOnly(e.target.checked)} /> Selected only</label>
            {filtered && <button type="button" onClick={() => { setQ(''); setDept(''); setTitle(''); setRole(''); setPayrollOnly(false); setSelectedOnly(false); }} className="text-[11px] font-bold text-violet-700">Clear</button>}
          </div>
          <div className="mt-2 flex items-center justify-between border-b border-slate-100 pb-1 text-[11px] text-slate-500">
            <span>{shown.length} shown · {value.length} selected</span>
            {shown.length > 0 && <button type="button" onClick={toggleShown} className="font-bold text-violet-700">{allShownOn ? 'Unselect shown' : 'Select shown'}</button>}
          </div>
          <div className="max-h-64 overflow-y-auto">
            {shown.length === 0 && <p className="py-4 text-center text-xs text-slate-400">No one matches.</p>}
            {shown.map((p) => (
              <label key={p.uid} className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-slate-50">
                <input type="checkbox" checked={value.includes(p.uid)} onChange={() => toggle(p.uid)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-slate-800">{p.name} <span className="font-normal text-slate-400">{p.empId}</span></span>
                  <span className="block truncate text-[11px] text-slate-500">{[p.title, p.department, (p.roles || []).join(', ')].filter(Boolean).join(' · ') || p.email}</span>
                </span>
                {p.payrollAccess === false && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700" title="Needs the payroll view permission to open the Payroll run page">no payroll access</span>}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
