import React, { useEffect, useMemo, useState } from 'react';
import { Briefcase, Building2, Check, ChevronLeft, ChevronRight, Copy, Loader2, Plus, UserPlus, X } from 'lucide-react';
import type { Department, User } from '../../types';
import type { RoleDef } from '../../../shared/permissions';
import { adminApi } from '../../services/adminService';
import { lifecycleService } from '../../services/lifecycleService';
import { identityProblem, normalizeIdentity } from '../../../shared/employeeIdentity';
import { employeeCodeProblem, normalizeEmployeeCode } from '../../../shared/employeeCode';
import { toNameCase } from '../../../shared/nameCase';

/**
 * Add a person in three steps: who they are, their role, and where they sit in the organisation.
 * Only name, work email and a role are required; everything else can be filled in later from the employee profile.
 * The account is created first; the extra details are then saved through the same routes the profile screens use.
 */

const input = 'w-full h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#6A3DE8] focus:outline-none focus:ring-2 focus:ring-[#6A3DE8]/20';
const label = 'block text-xs font-bold text-slate-600';
const primaryBtn = 'inline-flex items-center gap-2 h-10 rounded-xl bg-[#6A3DE8] px-4 text-sm font-bold text-white hover:bg-[#5A2FD0] disabled:opacity-60 cursor-pointer';
const ghostBtn = 'inline-flex items-center gap-1.5 h-10 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer';
const arrowBtn = 'w-10 h-10 rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-default cursor-pointer';

const STEPS = ['Add a person', 'Role Overview', 'Organization Details'] as const;
const STEP_ICONS = [UserPlus, Briefcase, Building2];
const SALUTATIONS = ['Mr', 'Ms', 'Mrs', 'Dr'];
const FALLBACK_TYPES = ['Permanent', 'Probation', 'Contract', 'Intern', 'Trainee', 'Consultant', 'Part-time'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Form {
  salutation: string; firstName: string; middleName: string; lastName: string; shortName: string;
  email: string; empId: string; machineCode: string; gender: string; dob: string; roleIds: string[];
  employmentType: string; joinDate: string; confirmationDate: string; groupJoinDate: string; gratuityStartDate: string;
  probationDays: string; managerUid: string; approvingManagerUid: string; pan: string; aadhaar: string;
  company: string; grade: string; branch: string; title: string; departmentId: string;
}
const empty: Form = {
  salutation: '', firstName: '', middleName: '', lastName: '', shortName: '', email: '', empId: '', machineCode: '', gender: '', dob: '', roleIds: [],
  employmentType: 'Permanent', joinDate: '', confirmationDate: '', groupJoinDate: '', gratuityStartDate: '', probationDays: '', managerUid: '', approvingManagerUid: '',
  pan: '', aadhaar: '', company: '', grade: '', branch: '', title: '', departmentId: '',
};
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e || 'Something went wrong.'));

export const AddPersonWizard: React.FC<{
  departments: Department[]; roles: RoleDef[]; currentUser: User;
  onClose: () => void; onDone: (msg: string) => void;
}> = ({ departments, roles, currentUser, onClose, onDone }) => {
  const [f, setF] = useState<Form>(empty);
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inviteLink, setInviteLink] = useState<{ link: string; text: string } | null>(null);
  const [people, setPeople] = useState<{ uid: string; name: string; empId?: string }[]>([]);
  const [lists, setLists] = useState<{ grades: string[]; branches: string[]; companies: string[]; employmentTypes: string[]; canEdit: boolean } | null>(null);
  const [newGrade, setNewGrade] = useState<string | null>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((cur) => ({ ...cur, [k]: v }));
  useEffect(() => {
    lifecycleService.directory().then((d: any) => setPeople((d?.people || []).filter((p: any) => p.active !== false))).catch(() => {});
    lifecycleService.orgLists().then((l) => { setLists(l); if (l.companies.length === 1) setF((cur) => (cur.company ? cur : { ...cur, company: l.companies[0] })); }).catch(() => {});
  }, []);

  // A role is only offered if the actor could grant everything in it (the server enforces this too).
  const assignable = roles.filter((r) => (currentUser.isCompanyAdmin ? true : !r.isAdmin && r.permissions.every((p) => currentUser.perms?.includes(p))));
  const toggleRole = (id: string) => set('roleIds', f.roleIds.includes(id) ? f.roleIds.filter((x) => x !== id) : [...f.roleIds, id]);
  const fullName = useMemo(() => [f.firstName, f.middleName, f.lastName].map((x) => x.trim()).filter(Boolean).join(' '), [f.firstName, f.middleName, f.lastName]);

  /** First problem on a step, or ''. */
  const problem = (s: number): string => {
    if (s === 0) {
      if (!f.firstName.trim()) return 'Enter a first name.';
      if (fullName.length < 2) return 'The name must be at least 2 letters.';
      if (!EMAIL_RE.test(f.email.trim())) return 'Enter a valid work email.';
      if (f.empId.trim()) { const p = employeeCodeProblem(f.empId); if (p) return `Emp code: ${p}`; }
      if (!f.roleIds.length) return 'Choose at least one role.';
    }
    if (s === 1) {
      if (f.probationDays && !(/^\d{1,4}$/.test(f.probationDays) && Number(f.probationDays) <= 1095)) return 'Probation period must be a number of days (0 to 1095).';
      if (f.pan.trim()) { const p = identityProblem('PAN', f.pan); if (p) return p; }
      if (f.aadhaar.trim()) { const p = identityProblem('AADHAAR', f.aadhaar); if (p) return p; }
    }
    return '';
  };
  const go = (to: number) => {
    setError('');
    if (to > step) {
      for (let s = step; s < to; s++) { const p = problem(s); if (p) { setStep(s); setError(p); return; } }
    }
    setStep(to); setReached((r) => Math.max(r, to));
  };

  const submit = async () => {
    for (let s = 0; s < STEPS.length; s++) { const p = problem(s); if (p) { setStep(s); setError(p); return; } }
    setBusy(true); setError('');
    const email = f.email.trim().toLowerCase();
    let created: Awaited<ReturnType<typeof adminApi.createUser>>;
    try {
      created = await adminApi.createUser({ name: fullName, email, title: f.title.trim(), departmentId: f.departmentId, roleIds: f.roleIds });
    } catch (e) { setError(msg(e)); setBusy(false); return; }

    // The account exists now; save the rest and collect anything that did not go through.
    const uid = created.userId;
    const missed: string[] = [];
    const tryIt = async (what: string, job: () => Promise<unknown>) => { try { await job(); } catch (e) { missed.push(`${what} (${msg(e)})`); } };
    let empId = created.empId;
    const code = normalizeEmployeeCode(f.empId);
    if (code && code !== created.empId) await tryIt('Emp code', async () => { await lifecycleService.setEmpId(uid, code); empId = code; });
    const fields: Record<string, string> = {};
    const keep = (k: string, v: string) => { if (v.trim()) fields[k] = v.trim(); };
    keep('salutation', f.salutation); keep('firstName', f.firstName); keep('middleName', f.middleName); keep('lastName', f.lastName); keep('shortName', f.shortName);
    keep('machineCode', f.machineCode); keep('gender', f.gender); keep('dob', f.dob); keep('joinDate', f.joinDate); keep('confirmationDate', f.confirmationDate);
    keep('wef', f.joinDate); keep('groupJoinDate', f.groupJoinDate); keep('gratuityStartDate', f.gratuityStartDate); keep('employmentType', f.employmentType);
    keep('probationDays', f.probationDays); keep('grade', f.grade); keep('branch', f.branch); keep('company', f.company); keep('approvingManagerUid', f.approvingManagerUid);
    if (Object.keys(fields).length) await tryIt('Profile details', () => lifecycleService.saveProfile(uid, fields));
    if (f.managerUid) await tryIt('Reporting manager', () => lifecycleService.setManager(uid, f.managerUid));
    if (f.pan.trim()) await tryIt('PAN', () => lifecycleService.saveIdentity({ uid, type: 'PAN', number: normalizeIdentity(f.pan) }));
    if (f.aadhaar.trim()) await tryIt('Aadhaar', () => lifecycleService.saveIdentity({ uid, type: 'AADHAAR', number: normalizeIdentity(f.aadhaar) }));
    setBusy(false);

    const name = toNameCase(fullName);
    const tail = missed.length ? ` Some details were not saved: ${missed.join('; ')}. Add them from the employee profile.` : '';
    if (created.inviteLink) { setInviteLink({ link: created.inviteLink, text: `${name} added (${empId}). Share the invite link with them.${tail}` }); return; }
    onDone((created.emailed
      ? `${name} added (${empId}). An invite email was sent to ${email}.`
      : `${name} added (${empId}), but the invite email was NOT sent${created.inviteError ? ` (${created.inviteError})` : ''}. Use Resend invite on their row.`) + tail);
  };

  const addGrade = async () => {
    const g = (newGrade || '').trim();
    if (!g || !lists) { setNewGrade(null); return; }
    try {
      const r = await lifecycleService.saveGrades([...lists.grades, g]);
      setLists({ ...lists, grades: r.grades }); set('grade', g); setNewGrade(null);
    } catch (e) { setError(msg(e)); }
  };

  const field = (k: keyof Form, text: string, type = 'text', extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className={label}>{text}
      <input className={`${input} mt-1`} type={type} value={f[k] as string} onChange={(e) => set(k, e.target.value as any)} {...extra} />
    </label>
  );
  const picker = (k: keyof Form, text: string, options: string[], blank = 'Select') => (
    <label className={label}>{text}
      <select className={`${input} mt-1`} value={f[k] as string} onChange={(e) => set(k, e.target.value as any)}>
        <option value="">{blank}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
  const person = (k: 'managerUid' | 'approvingManagerUid', text: string) => (
    <label className={label}>{text}
      <select className={`${input} mt-1`} value={f[k]} onChange={(e) => set(k, e.target.value)}>
        <option value="">{k === 'managerUid' ? 'Department head (default)' : 'Same as reporting manager'}</option>
        {people.map((p) => <option key={p.uid} value={p.uid}>{p.name}{p.empId ? ` (${p.empId})` : ''}</option>)}
      </select>
    </label>
  );

  if (inviteLink) {
    return (
      <Shell title="Person added" onClose={() => onDone(inviteLink.text)}>
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-medium text-emerald-700">The account was created, but the invite email could not be sent. Share this link so they can set a password:</p>
        <div className="mt-3 flex items-center gap-2">
          <input readOnly className={`${input} font-mono text-[11px]`} value={inviteLink.link} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className={ghostBtn} aria-label="Copy link" onClick={() => navigator.clipboard?.writeText(inviteLink.link)}><Copy className="h-4 w-4" /></button>
        </div>
      </Shell>
    );
  }

  const last = step === STEPS.length - 1;
  return (
    <Shell title={STEPS[step]} onClose={onClose}>
      {/* Step indicator: three segment cards, each with an icon and a fill bar */}
      <ol className="mb-5 grid grid-cols-3 gap-2 rounded-2xl bg-slate-100/80 p-1.5" aria-label="Steps">
        {STEPS.map((s, i) => {
          const done = i < step; const on = i === step; const Icon = STEP_ICONS[i];
          return (
            <li key={s}>
              <button type="button" disabled={i > reached || busy} onClick={() => go(i)} aria-current={on ? 'step' : undefined}
                className={`group w-full h-full rounded-xl px-3 py-2.5 text-left transition cursor-pointer disabled:cursor-default ${on ? 'bg-white shadow-sm ring-1 ring-[#6A3DE8]/25' : done ? 'bg-white/60 hover:bg-white' : 'bg-transparent'}`}>
                <span className="flex items-center gap-2.5">
                  <span className={`shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${on ? 'bg-[#6A3DE8] text-white' : done ? 'bg-emerald-100 text-emerald-700' : 'bg-white text-slate-400'}`}>
                    {done ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className={`block text-[10px] font-semibold uppercase tracking-wider ${on ? 'text-[#6A3DE8]' : 'text-slate-400'}`}>{done ? 'Done' : `Step ${i + 1}`}</span>
                    <span className={`block truncate text-xs font-bold ${on ? 'text-slate-900' : done ? 'text-slate-700' : 'text-slate-500'}`}>{s}</span>
                  </span>
                </span>
                <span aria-hidden className="mt-2 block h-1 rounded-full bg-slate-200/80 overflow-hidden">
                  <span className={`block h-full rounded-full transition-all duration-300 ${done ? 'w-full bg-emerald-500' : on ? 'w-1/2 bg-[#6A3DE8]' : 'w-0'}`} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {error && <p role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{error}</p>}

      <form onSubmit={(e) => { e.preventDefault(); if (last) void submit(); else go(step + 1); }}>
        {step === 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[7rem_1fr_1fr] gap-3">
              {picker('salutation', 'Title', SALUTATIONS, '—')}
              {field('firstName', 'First name *', 'text', { onBlur: () => set('firstName', toNameCase(f.firstName)), autoFocus: true })}
              {field('middleName', 'Middle name', 'text', { onBlur: () => set('middleName', toNameCase(f.middleName)) })}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {field('lastName', 'Last name', 'text', { onBlur: () => set('lastName', toNameCase(f.lastName)) })}
              {field('shortName', 'Short name')}
            </div>
            {field('email', 'Work email *', 'email')}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {field('empId', 'Emp code', 'text', { placeholder: 'Given automatically if left blank' })}
              {field('machineCode', 'Machine code')}
              {picker('gender', 'Gender', ['Male', 'Female', 'Other'])}
              {field('dob', 'Date of birth', 'date', { max: new Date().toISOString().slice(0, 10) })}
            </div>
            <fieldset>
              <legend className="text-xs font-bold text-slate-600">Roles *</legend>
              <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {assignable.map((r) => (
                  <label key={r.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer ${f.roleIds.includes(r.id) ? 'border-[#6A3DE8] bg-brand-50' : 'border-slate-200'}`}>
                    <input type="checkbox" checked={f.roleIds.includes(r.id)} onChange={() => toggleRole(r.id)} />
                    <span className="font-bold text-slate-800">{r.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {picker('employmentType', 'Employment type', lists?.employmentTypes?.length ? lists.employmentTypes : FALLBACK_TYPES)}
            {field('joinDate', 'Date of joining', 'date')}
            {field('confirmationDate', 'Expected confirmation date', 'date')}
            {field('groupJoinDate', 'Group joining date', 'date')}
            {field('gratuityStartDate', 'Gratuity start date', 'date')}
            {field('probationDays', 'Probation period (in days)', 'text', { inputMode: 'numeric', placeholder: 'e.g. 90' })}
            {person('managerUid', 'Reporting manager')}
            {person('approvingManagerUid', 'Approving manager')}
            {field('pan', 'PAN number', 'text', { placeholder: 'ABCDE1234F', maxLength: 10, onBlur: () => set('pan', normalizeIdentity(f.pan)) })}
            {field('aadhaar', 'Aadhaar card number', 'text', { placeholder: '12 digits', inputMode: 'numeric', maxLength: 14 })}
          </div>
        )}

        {step === 2 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {picker('company', 'Company', lists?.companies || [])}
            <div>
              {newGrade === null ? (
                <label className={label}>Grade
                  <select className={`${input} mt-1`} value={f.grade} onChange={(e) => (e.target.value === '__new' ? setNewGrade('') : set('grade', e.target.value))}>
                    <option value="">Select</option>
                    {(lists?.grades || []).map((g) => <option key={g} value={g}>{g}</option>)}
                    {lists?.canEdit && <option value="__new">+ Add a grade…</option>}
                  </select>
                </label>
              ) : (
                <label className={label}>New grade
                  <span className="mt-1 flex gap-1.5">
                    <input autoFocus className={input} maxLength={40} value={newGrade} placeholder="e.g. G3" onChange={(e) => setNewGrade(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addGrade(); } if (e.key === 'Escape') setNewGrade(null); }} />
                    <button type="button" className={ghostBtn} onClick={() => void addGrade()} aria-label="Save grade"><Plus className="h-4 w-4" /></button>
                    <button type="button" className={ghostBtn} onClick={() => setNewGrade(null)} aria-label="Cancel"><X className="h-4 w-4" /></button>
                  </span>
                </label>
              )}
            </div>
            {picker('branch', 'Branch', lists?.branches || [], lists && !lists.branches.length ? 'No branches in Company details' : 'Select')}
            {field('title', 'Designation', 'text', { placeholder: 'e.g. Accountant' })}
            <label className={`${label} sm:col-span-2`}>Department
              <select className={`${input} mt-1`} value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">No department</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-4">
          <span className="text-[11px] text-slate-400">Step {step + 1} of {STEPS.length} · * required</span>
          <div className="flex items-center gap-2">
            <button type="button" className={ghostBtn} onClick={onClose} disabled={busy}>Cancel</button>
            <button type="button" className={arrowBtn} onClick={() => go(step - 1)} disabled={step === 0 || busy} aria-label="Previous step" title="Previous"><ChevronLeft className="h-5 w-5" /></button>
            {last ? (
              <button type="submit" className={primaryBtn} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Add and invite</button>
            ) : (
              <button type="submit" className={arrowBtn} aria-label="Next step" title="Next"><ChevronRight className="h-5 w-5" /></button>
            )}
          </div>
        </div>
      </form>
    </Shell>
  );
};

const Shell: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
  // Clicking outside does not close it: a half-filled form would be lost.
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
    <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 sm:p-6 shadow-xl">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-black text-slate-900">{title}</h3>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer" aria-label="Close"><X className="h-4 w-4" /></button>
      </div>
      {children}
    </div>
  </div>
);
