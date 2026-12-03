import { useEffect, useState } from 'react';
import { payrollService, previousMonth } from '../../services/payrollService';
import { btnGhost, btnPrimary, Card, Field, input, Notice } from '../leave/ui';
import { GovernanceTab } from './GovernanceTab';
import { InputsTab } from './InputsTab';
import { PaymentsTab } from './PaymentsTab';
import { RunTab } from './RunTab';
import { StatutoryTab } from './StatutoryTab';

const stages = ['Reconcile inputs', 'Calculate and approve', 'Reconcile payments', 'Filings and accounting', 'Close period'];

export function MonthlyPayroll({ canManage }: { canManage: boolean }) {
  const [month, setMonth] = useState(previousMonth());
  const [step, setStep] = useState<number | null>(null);
  const [period, setPeriod] = useState<{ status: string; enabled: boolean; warning: string; runStatus: string } | null>(null);
  const [error, setError] = useState('');
  const [freezing, setFreezing] = useState(false);

  useEffect(() => {
    let active = true;
    setPeriod(null);
    setError('');
    Promise.all([payrollService.calendar(month), payrollService.governance(month)]).then(([calendar, governance]) => {
      if (!active) return;
      setPeriod(calendar);
      const status = calendar.runStatus;
      const next = governance.run?.closedAt ? 4 : status === 'PAID'
        ? (governance.tasks.some((task: { status: string }) => task.status !== 'DONE') ? 3 : 4)
        : status === 'LOCKED' ? 2 : status === 'APPROVED' || calendar.status === 'FROZEN' ? 1 : 0;
      setStep((current) => current ?? next);
    }).catch((err: Error) => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, [month]);

  async function freeze() {
    setFreezing(true);
    setError('');
    try {
      await payrollService.freezeMonth(month);
      setPeriod(await payrollService.calendar(month));
      setStep(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not freeze the period.');
    } finally {
      setFreezing(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="bg-white">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="text-2xl font-bold text-slate-950">Monthly payroll</h1>
          <div className="w-44">
            <Field label="Payroll period">
              <input className={input} type="month" value={month} disabled={freezing}
                onChange={(event) => { if (event.target.value) { setStep(null); setMonth(event.target.value); } }} />
            </Field>
          </div>
        </div>
        <nav aria-label="Monthly payroll steps" className="mt-4">
          <ol className="grid gap-2 sm:grid-cols-5">
            {stages.map((label, index) => <li key={label}>
              <button type="button" aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}
                className={`w-full rounded-xl border px-3 py-3 text-left text-sm font-semibold ${step === index
                  ? 'border-violet-300 bg-violet-50 text-violet-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{label}</button>
            </li>)}
          </ol>
        </nav>
      </Card>
      {error && <Notice tone="error">{error}</Notice>}
      {step === null && !error && <p role="status" className="text-sm text-slate-600">Loading payroll period…</p>}
      {step === 0 && <>
        <InputsTab fixedMonth={month} />
        {period?.warning && <Notice tone="warn">{period.warning}</Notice>}
        {canManage && period?.enabled && period.status !== 'FROZEN' && ['NOT_RUN', 'DRAFT'].includes(period.runStatus) &&
          <button className={btnPrimary} disabled={freezing} onClick={() => void freeze()}>Freeze inputs and continue</button>}
      </>}
      {step === 1 && <RunTab canManage={canManage} fixedMonth={month} />}
      {step === 2 && <PaymentsTab canManage={canManage} fixedMonth={month} />}
      {step === 3 && <StatutoryTab canManage={canManage} fixedMonth={month} />}
      {step === 4 && <GovernanceTab canManage={canManage} fixedMonth={month} />}
      {step !== null && <div className="flex justify-between">
        <button className={btnGhost} disabled={step === 0} onClick={() => setStep(step - 1)}>Previous step</button>
        {step < stages.length - 1 && <button className={btnGhost} onClick={() => setStep(step + 1)}>Next step</button>}
      </div>}
    </div>
  );
}
