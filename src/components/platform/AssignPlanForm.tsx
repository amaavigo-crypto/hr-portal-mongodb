/** Choosing the plan a company starts on: when approving it, or later from Plans & billing. */
import React from 'react';
import { CYCLES, DEFAULT_CUTOFF, cycleLabel, inr, periodLines, type CycleKey, type Plan } from '../../../shared/billing';
import { Labelled, box } from '../company/CompanyFields';

export interface AssignDraft {
  planId: string; mode: 'TRIAL' | 'ACTIVE' | 'PAID_NOW'; cycle: CycleKey | ''; seats: string; endDate: string; cutoffTime: string; paidOn: string; reference: string;
}

export const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export function startDraft(plans: Plan[], wanted?: { planId?: string; cycle?: string; seats?: number } | null, usersUsed = 0): AssignDraft {
  const plan = plans.find((p) => p.id === wanted?.planId && !p.archived);
  const cycle = plan ? (plan.cycles.find((c) => c.key === wanted?.cycle) || plan.cycles[0])?.key : '';
  return {
    planId: plan?.id || '', mode: plan?.trialDays ? 'TRIAL' : 'ACTIVE', cycle: cycle || '',
    seats: String(Math.max(wanted?.seats || 0, usersUsed) || ''), endDate: '', cutoffTime: DEFAULT_CUTOFF, paidOn: todayIst(), reference: '',
  };
}

export const assignBody = (d: AssignDraft) => ({
  planId: d.planId, mode: d.mode, cycle: d.cycle, seats: Number(d.seats), cutoffTime: d.cutoffTime,
  ...(d.mode === 'PAID_NOW' ? { paidOn: d.paidOn, reference: d.reference } : { endDate: d.endDate || undefined }),
});

export const AssignPlanForm: React.FC<{ plans: Plan[]; value: AssignDraft; onChange: (d: AssignDraft) => void }> = ({ plans, value, onChange }) => {
  const usable = plans.filter((p) => !p.archived);
  const plan = usable.find((p) => p.id === value.planId);
  const set = (patch: Partial<AssignDraft>) => onChange({ ...value, ...patch });
  const seats = Number(value.seats) || 0;
  const lines = plan && value.cycle && seats ? periodLines(plan, value.cycle, seats, true) : [];
  return (
    <div className="space-y-3">
      <Labelled label="Plan" required>
        {(id) => (
          <select id={id} className={box()} value={value.planId} onChange={(e) => {
            const next = usable.find((p) => p.id === e.target.value);
            set({ planId: e.target.value, cycle: next ? (next.cycles.find((c) => c.key === value.cycle) || next.cycles[0]).key : '', mode: next && !next.trialDays && value.mode === 'TRIAL' ? 'ACTIVE' : value.mode });
          }}>
            <option value="">Choose a plan…</option>
            {usable.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : ' (hidden)'}</option>)}
          </select>
        )}
      </Labelled>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="How it starts" required>
          {(id) => (
            <select id={id} className={box()} value={value.mode} onChange={(e) => set({ mode: e.target.value as AssignDraft['mode'] })}>
              <option value="TRIAL">Free trial{plan?.trialDays ? ` (${plan.trialDays} days)` : ''}</option>
              <option value="ACTIVE">Active, payment arranged separately</option>
              <option value="PAID_NOW">Already paid: create the tax invoice now</option>
            </select>
          )}
        </Labelled>
        <Labelled label="Billing cycle" required>
          {(id) => <select id={id} className={box()} value={value.cycle} disabled={!plan} onChange={(e) => set({ cycle: e.target.value as CycleKey })}>
            {(plan?.cycles || CYCLES.map((c) => ({ key: c.key }))).map((c) => <option key={c.key} value={c.key}>{cycleLabel(c.key)}</option>)}
          </select>}
        </Labelled>
        <Labelled label="Users bought" required>
          {(id) => <input id={id} className={box()} inputMode="numeric" value={value.seats} onChange={(e) => set({ seats: e.target.value.replace(/\D/g, '').slice(0, 6) })} />}
        </Labelled>
        <Labelled label="Cut-off time on the last day (IST)">
          {(id) => <input id={id} type="time" className={box()} value={value.cutoffTime} onChange={(e) => set({ cutoffTime: e.target.value })} />}
        </Labelled>
        {value.mode === 'PAID_NOW' ? (
          <>
            <Labelled label="Payment received on" required>
              {(id) => <input id={id} type="date" max={todayIst()} className={box()} value={value.paidOn} onChange={(e) => set({ paidOn: e.target.value })} />}
            </Labelled>
            <Labelled label="Payment reference">
              {(id) => <input id={id} className={box()} value={value.reference} onChange={(e) => set({ reference: e.target.value })} />}
            </Labelled>
          </>
        ) : (
          <Labelled label="Last day of service" hint={value.mode === 'TRIAL' ? 'Leave empty to use the plan’s trial days.' : 'Leave empty for one billing cycle from today.'}>
            {(id) => <input id={id} type="date" min={todayIst()} className={box()} value={value.endDate} onChange={(e) => set({ endDate: e.target.value })} />}
          </Labelled>
        )}
      </div>
      {lines.length > 0 && <p className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-600">First period: {lines.map((l) => inr(l.amount)).join(' + ')} before GST{lines.length > 1 ? ' (includes the setup fee)' : ''}.</p>}
    </div>
  );
};
