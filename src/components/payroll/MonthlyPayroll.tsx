import { useEffect, useState } from 'react';
import { CalendarDays, Check, ChevronRight } from 'lucide-react';
import { monthLabel, payrollService, previousMonth } from '../../services/payrollService';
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
  const [closedAt, setClosedAt] = useState('');
  const [officialStep, setOfficialStep] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [freezing, setFreezing] = useState(false);

  useEffect(() => {
    let active = true;
    setError('');
    Promise.all([payrollService.calendar(month), payrollService.governance(month)]).then(([calendar, governance]) => {
      if (!active) return;
      setPeriod(calendar);
      setClosedAt(governance.run?.closedAt || '');
      const status = calendar.runStatus;
      const next = governance.run?.closedAt ? 4 : status === 'PAID'
        ? (governance.tasks.some((task: { status: string }) => task.status !== 'DONE') ? 3 : 4)
        : status === 'LOCKED' ? 2 : status === 'APPROVED' || calendar.status === 'FROZEN' ? 1 : 0;
      setOfficialStep(next);
      setStep((current) => current ?? next);
    }).catch((err: Error) => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, [month, refresh]);

  async function freeze() {
    setFreezing(true);
    setError('');
    try {
      await payrollService.freezeMonth(month);
      setRefresh((attempt) => attempt + 1);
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
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950">Monthly payroll</h1>
            <p className="mt-1 flex items-center gap-2 text-sm text-slate-600">
              <CalendarDays className="h-4 w-4" aria-hidden="true" /> {monthLabel(month)}
              {period && <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-800">
                {closedAt ? 'Closed' : period.runStatus === 'NOT_RUN' ? 'Collecting inputs' : period.runStatus.toLowerCase().replaceAll('_', ' ')}
              </span>}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Payroll period">
              <input className={input} type="month" value={month} disabled={freezing}
                onChange={(event) => {
                  if (!event.target.value) return;
                  setStep(null);
                  setPeriod(null);
                  setClosedAt('');
                  setOfficialStep(0);
                  setMonth(event.target.value);
                }} />
            </Field>
            <button className={btnGhost} disabled={freezing} onClick={() => setRefresh((attempt) => attempt + 1)}>Refresh status</button>
          </div>
        </div>
        <nav aria-label="Monthly payroll steps" className="mt-5">
          <ol className="grid gap-2 lg:grid-cols-5">
            {stages.map((label, index) => {
              const done = !!period && (!!closedAt || index < officialStep);
              return <li key={label}>
                <button type="button" disabled={!period} aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}
                  className={`flex h-full min-h-14 w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-medium disabled:opacity-60 ${step === index
                    ? 'border-violet-300 bg-violet-50 text-violet-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                  {done
                    ? <Check className="h-4 w-4 shrink-0 text-emerald-700" aria-label="Completed" />
                    : <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />}
                  {label}
                </button>
              </li>;
            })}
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
