/**
 * Company registration in steps: your account, head office, branches and (once plans are published) a plan.
 * Everything typed stays while moving between the steps.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Building2, Eye, EyeOff, Loader2, Lock, Mail, Plus, User as UserIcon } from 'lucide-react';
import { registerCompany, loadPublicPlans } from '../../services/authService';
import { toNameCase } from '../../../shared/nameCase';
import {
  EMAIL_PATTERN, MAX_BRANCHES, addressProblems, branchNameCase, branchProblems, cleanBranch, emptyAddress, gstinProblem, phoneProblem,
  type Address, type Branch, type Phone, type Problems,
} from '../../../shared/companyProfile';
import type { PublicPlan } from '../../../shared/billing';
import { AddressFields, BranchCard, Labelled, PhoneField, blankBranch, box } from './CompanyFields';
import { PlanPicker, planChoiceProblems, type PlanChoice } from '../billing/PlanCards';

type StepKey = 'account' | 'office' | 'branches' | 'plan';
const TITLES: Record<StepKey, [string, string]> = {
  account: ['Register your company', 'Create your company workspace. We review new companies before activating them.'],
  office: ['Head office details', 'Where your company is based.'],
  branches: ['Branch details', 'Add each branch you have. No branches? Just carry on.'],
  plan: ['Choose your plan', 'We confirm your plan when we approve your company.'],
};

const firstStep = (key: string): StepKey =>
  key.startsWith('headOffice') || key === 'gstin' ? 'office' : key.startsWith('branches') ? 'branches' : key === 'planId' || key === 'seats' ? 'plan' : 'account';

const WithIcon: React.FC<{ icon: React.ReactNode; children: React.ReactNode }> = ({ icon, children }) => (
  <div className="relative">
    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">{icon}</span>
    {children}
  </div>
);

export const RegisterCompany: React.FC<{ onBackToSignIn: () => void }> = ({ onBackToSignIn }) => {
  const [companyName, setCompanyName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mobile, setMobile] = useState<Phone>({ country: 'IN', number: '' });
  const [headOffice, setHeadOffice] = useState<Address>(emptyAddress());
  const [gstin, setGstin] = useState('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [choice, setChoice] = useState<PlanChoice>({ planId: '', cycle: '', seats: '' });
  const [step, setStep] = useState<StepKey>('account');
  // One branch is shown at a time, so the step stays short.
  const [openBranch, setOpenBranch] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLFormElement>(null);

  // A plan step appears only when there are plans to choose from.
  useEffect(() => { loadPublicPlans().then(setPlans).catch(() => setPlans([])); }, []);
  const steps: StepKey[] = plans.length ? ['account', 'office', 'branches', 'plan'] : ['account', 'office', 'branches'];
  const index = steps.indexOf(step);
  const last = index === steps.length - 1;

  const check = (k: StepKey): Problems => {
    if (k === 'account') {
      const out: Problems = {};
      if (companyName.trim().length < 2) out.companyName = 'Enter your company name.';
      if (adminName.trim().length < 2) out.adminName = 'Enter your full name.';
      if (!EMAIL_PATTERN.test(email.trim())) out.email = 'Enter a valid work email.';
      if (password.length < 8) out.password = 'Choose a password of at least 8 characters.';
      const m = phoneProblem(mobile);
      if (m) out.mobile = m;
      return out;
    }
    if (k === 'office') {
      const clean = { ...headOffice, address: headOffice.address.trim(), city: headOffice.city.trim(), state: headOffice.state.trim(), pincode: headOffice.pincode.trim() };
      const out = addressProblems(clean, 'headOffice');
      const g = gstinProblem(gstin.trim().toUpperCase(), clean);
      if (g) out.gstin = g;
      return out;
    }
    if (k === 'branches') return branchProblems(branches.map((b) => cleanBranch(b, b.id)));
    return planChoiceProblems(plans, choice);
  };

  const show = (next: StepKey, found: Problems = {}) => {
    setStep(next);
    setProblems(found);
    const badBranch = Object.keys(found).map((k) => /^branches\.(\d+)\./.exec(k)?.[1]).find(Boolean);
    if (badBranch && branches[Number(badBranch)]) setOpenBranch(branches[Number(badBranch)].id);
    setError('');
    requestAnimationFrame(() => {
      const bad = top.current?.querySelector('[role="alert"]');
      (bad || top.current)?.scrollIntoView({ block: bad ? 'center' : 'nearest' });
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = check(step);
    if (Object.keys(found).length) return show(step, found);
    if (!last) return show(steps[index + 1]);
    // Check every step again before sending, and go to the first one that needs attention.
    for (const k of steps) {
      const p = check(k);
      if (Object.keys(p).length) return show(k, p);
    }
    setBusy(true);
    setError('');
    try {
      await registerCompany({
        companyName: companyName.trim(), adminName, email: email.trim(), password, mobile, headOffice, branches, gstin: gstin.trim(),
        ...(plans.length ? { planId: choice.planId, cycle: choice.cycle, seats: Number(choice.seats) } : {}),
      });
    } catch (err: any) {
      const server: Problems = err?.data?.problems || {};
      const key = Object.keys(server)[0];
      if (key) show(firstStep(key), server);
      else setError(err?.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const iconBox = (bad?: string) => `${box(!!bad)} pl-10`;

  return (
    <form ref={top} onSubmit={submit} noValidate className="space-y-2.5 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-lg shadow-slate-200/50 [&_fieldset]:p-2.5 [&_input]:py-2 [&_[aria-haspopup=listbox]]:py-2">
      <div>
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <p className="font-bold text-[#6050D0]" aria-live="polite">Step {index + 1} of {steps.length}</p>
          <p className="text-slate-400"><span className="text-rose-600">*</span> Required</p>
        </div>
        <div className="my-1.5 flex gap-1" aria-hidden>
          {steps.map((s, i) => <span key={s} className={`h-1 flex-1 rounded-full ${i <= index ? 'bg-[#6050D0]' : 'bg-slate-200'}`} />)}
        </div>
        <h2 className="text-base font-black text-slate-900">{TITLES[step][0]}</h2>
        {!(step === 'branches' && branches.length > 0) && <p className="text-xs text-slate-500">{TITLES[step][1]}</p>}
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </div>
      )}

      {step === 'account' && (
        <div className="grid grid-cols-1 gap-x-3 gap-y-2.5 sm:grid-cols-2">
          <Labelled label="Company name" required error={problems.companyName}>
            {(id) => <WithIcon icon={<Building2 className="h-4 w-4" />}><input id={id} className={iconBox(problems.companyName)} value={companyName} onChange={(e) => setCompanyName(e.target.value)} autoComplete="organization" /></WithIcon>}
          </Labelled>
          <Labelled label="Your full name" required error={problems.adminName}>
            {(id) => <WithIcon icon={<UserIcon className="h-4 w-4" />}><input id={id} className={iconBox(problems.adminName)} value={adminName} onChange={(e) => setAdminName(e.target.value)} onBlur={() => setAdminName(toNameCase(adminName))} autoComplete="name" /></WithIcon>}
          </Labelled>
          <Labelled label="Work email" required error={problems.email}>
            {(id) => <WithIcon icon={<Mail className="h-4 w-4" />}><input id={id} type="email" className={iconBox(problems.email)} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></WithIcon>}
          </Labelled>
          <Labelled label="Password" required error={problems.password} hint="At least 8 characters.">
            {(id) => (
              <WithIcon icon={<Lock className="h-4 w-4" />}>
                <input id={id} className={`${iconBox(problems.password)} pr-10`} type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
                <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </WithIcon>
            )}
          </Labelled>
          <div className="sm:col-span-2">
            <PhoneField label="Mobile number" required value={mobile} onChange={setMobile} error={problems.mobile} />
          </div>
        </div>
      )}

      {step === 'office' && (
        <>
          <AddressFields value={headOffice} prefix="headOffice" problems={problems} onChange={setHeadOffice} />
          <Labelled label="GSTIN" error={problems.gstin} hint="Optional. Shown on your invoices.">
            {(id) => <input id={id} className={`${box(!!problems.gstin)} uppercase`} maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/\s/g, ''))} />}
          </Labelled>
        </>
      )}

      {step === 'branches' && (
        <>
          {!branches.length && <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">No branches added. That is fine if you only have a head office.</p>}
          {/* Branches sit side by side as tabs, so adding more does not make the step taller. */}
          <div className="flex flex-wrap gap-2">
            {branches.map((b, i) => (
              <button key={b.id} type="button" aria-pressed={b.id === openBranch} onClick={() => setOpenBranch(b.id)}
                className={`max-w-[12rem] truncate rounded-lg border px-3 py-1.5 text-xs font-bold ${b.id === openBranch ? 'border-[#6050D0] bg-[#6050D0] text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`}>
                Branch {i + 1}{b.name ? ` · ${b.name}` : ''}
              </button>
            ))}
            <button type="button" disabled={branches.length >= MAX_BRANCHES}
              onClick={() => { const added = blankBranch(headOffice.country); setBranches((all) => [...all, added]); setOpenBranch(added.id); }}
              className={`flex items-center justify-center gap-2 border-dashed border-[#6050D0]/50 font-bold text-[#6050D0] hover:bg-[#6050D0]/5 disabled:opacity-50 ${branches.length ? 'rounded-lg border px-3 py-1.5 text-xs' : 'w-full rounded-xl border-2 py-2.5 text-sm'}`}>
              <Plus className="h-4 w-4" /> Add branch
            </button>
          </div>
          {branches.map((b, i) => b.id === openBranch && (
            <div key={b.id} onBlur={(e) => {
              // Tidy the branch name's capitals when the person leaves the name box.
              if ((e.target as HTMLInputElement).dataset.branchName !== undefined) setBranches((all) => all.map((x) => (x.id === b.id ? { ...x, name: branchNameCase(x.name) } : x)));
            }}>
              <BranchCard index={i} value={b} problems={problems}
                onChange={(next) => setBranches((all) => all.map((x) => (x.id === b.id ? next : x)))}
                onRemove={() => {
                  const rest = branches.filter((x) => x.id !== b.id);
                  setBranches(rest);
                  setOpenBranch(rest[Math.min(i, rest.length - 1)]?.id || '');
                  setProblems({});
                }} />
            </div>
          ))}
          {problems.branches && <p role="alert" className="text-xs font-medium text-rose-600">{problems.branches}</p>}
        </>
      )}

      {step === 'plan' && <PlanPicker sideBySide plans={plans} value={choice} onChange={setChoice} problems={problems} />}

      {last && (
        <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#6050D0] py-2.5 text-sm font-bold text-white transition hover:bg-[#5243BE] disabled:opacity-60">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Register company
        </button>
      )}

      <div className="flex items-center justify-between gap-3">
        <button type="button" className="text-xs font-semibold text-slate-500 hover:text-[#6050D0]" onClick={onBackToSignIn}>Back to sign in</button>
        <div className="flex gap-2">
          {index > 0 && (
            <button type="button" aria-label="Previous step" title="Previous step" disabled={busy} onClick={() => show(steps[index - 1])}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          {!last && (
            <button type="submit" aria-label="Next step" title="Next step" className="flex h-10 w-10 items-center justify-center rounded-full bg-[#6050D0] text-white hover:bg-[#5243BE]">
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
};
