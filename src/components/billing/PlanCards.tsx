/** Plans as cards, for registration, the upgrade screen and anywhere else a plan is chosen. */
import React from 'react';
import { Check } from 'lucide-react';
import { cycleCharge, cycleLabel, discountFor, featureLabel, inr, type CycleKey, type PublicPlan } from '../../../shared/billing';
import { Labelled, box } from '../company/CompanyFields';

export const planLimits = (p: PublicPlan): string[] => [
  p.limits.users ? `Up to ${p.limits.users} users` : 'No limit on users',
  p.limits.organisations ? `${p.limits.organisations} organisation${p.limits.organisations === 1 ? '' : 's'}` : '',
  p.limits.aiCallsPerMonth ? `${p.limits.aiCallsPerMonth} AI calls a month` : '',
  p.limits.storageGb ? `${p.limits.storageGb} GB storage` : '',
].filter(Boolean);

export interface PlanChoice { planId: string; cycle: CycleKey | ''; seats: string }

/** The cycle to keep when the plan changes. */
export const cycleForPlan = (p: PublicPlan, wanted: string): CycleKey => (p.cycles.find((c) => c.key === wanted) || p.cycles[0]).key;

export const PlanPicker: React.FC<{ plans: PublicPlan[]; value: PlanChoice; onChange: (v: PlanChoice) => void; problems?: Record<string, string>; lockCycle?: boolean; sideBySide?: boolean }> = ({ plans, value, onChange, problems = {}, lockCycle, sideBySide }) => {
  const chosen = plans.find((p) => p.id === value.planId);
  const seats = Math.floor(Number(value.seats)) || 0;
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Plans" className={sideBySide ? 'grid grid-cols-1 items-start gap-2 sm:grid-cols-2' : 'space-y-2'}>
        {plans.map((p) => {
          const on = p.id === value.planId;
          return (
            <button key={p.id} type="button" role="radio" aria-checked={on}
              onClick={() => onChange({ ...value, planId: p.id, cycle: cycleForPlan(p, value.cycle) })}
              className={`block w-full rounded-2xl border p-3 text-left transition ${on ? 'border-[#6050D0] bg-[#6050D0]/5 ring-2 ring-[#6050D0]/20' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-black text-slate-900">
                    {p.name}
                    {p.popular && <span className="rounded-full bg-[#6050D0] px-2 py-0.5 text-[10px] font-bold text-white">Most popular</span>}
                  </div>
                  {p.description && <p className="text-xs text-slate-500">{p.description}</p>}
                </div>
                <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${on ? 'border-[#6050D0] bg-[#6050D0] text-white' : 'border-slate-300'}`}>{on && <Check className="h-3 w-3" />}</span>
              </div>
              <div className="mt-1.5 text-sm text-slate-900"><b>{inr(p.pricePerUser)}</b> <span className="text-xs text-slate-500">per user per month + GST{p.trialDays ? ` · ${p.trialDays} day trial` : ''}</span></div>
              <div className="mt-1 text-[11px] text-slate-500">{planLimits(p).join(' · ')}</div>
              {on && (
                <>
                  <div className="mt-2 flex flex-wrap gap-1">{p.features.map((f) => <span key={f} className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">{featureLabel(f)}</span>)}</div>
                  {p.highlights.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-slate-600">{p.highlights.map((h) => <li key={h} className="flex gap-1.5"><Check className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" />{h}</li>)}</ul>}
                </>
              )}
            </button>
          );
        })}
      </div>
      {problems.planId && <p role="alert" className="text-xs font-medium text-rose-600">{problems.planId}</p>}
      {chosen && (
        <div className="grid grid-cols-2 gap-3">
          <Labelled label="Billing cycle" required>
            {(id) => (
              <select id={id} className={box()} disabled={lockCycle} value={value.cycle} onChange={(e) => onChange({ ...value, cycle: e.target.value as CycleKey })}>
                {chosen.cycles.map((c) => <option key={c.key} value={c.key}>{cycleLabel(c.key)}{c.discountPct ? ` (${c.discountPct}% off)` : ''}</option>)}
              </select>
            )}
          </Labelled>
          <Labelled label="Number of users" required error={problems.seats}>
            {(id) => <input id={id} className={box(!!problems.seats)} inputMode="numeric" value={value.seats} onChange={(e) => onChange({ ...value, seats: e.target.value.replace(/\D/g, '').slice(0, 6) })} />}
          </Labelled>
        </div>
      )}
      {chosen && seats > 0 && value.cycle && (
        <p className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-600">
          <b className="text-slate-900">{inr(cycleCharge(chosen, value.cycle, seats))}</b> {cycleLabel(value.cycle).toLowerCase()} + GST
          {discountFor(chosen, value.cycle) ? ` (includes ${discountFor(chosen, value.cycle)}% off)` : ''}
          {chosen.setupFee ? `, plus a one-time setup fee of ${inr(chosen.setupFee)}` : ''}.
        </p>
      )}
    </div>
  );
};

export function planChoiceProblems(plans: PublicPlan[], v: PlanChoice): Record<string, string> {
  const plan = plans.find((p) => p.id === v.planId);
  if (!plan) return { planId: 'Choose a plan.' };
  const seats = Math.floor(Number(v.seats)) || 0;
  if (seats < 1) return { seats: 'Enter how many users you need.' };
  if (plan.limits.users && seats > plan.limits.users) return { seats: `This plan allows up to ${plan.limits.users}.` };
  return {};
}
