import { useEffect, useState } from 'react';
import { inr, payrollService } from '../../services/payrollService';
import { Card, Notice } from '../leave/ui';

const sources: Record<string, string> = { OFFER: 'Approved offer', REVISION: 'Salary revision', MANUAL: 'Payroll salary record', IMPORT: 'Imported salary record' };

export function MySalaryHistory() {
  const [history, setHistory] = useState<Awaited<ReturnType<typeof payrollService.mySalaryHistory>>['records'] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    payrollService.mySalaryHistory().then(({ records }) => { if (active) setHistory(records); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  return <Card title="Salary history" subtitle="Salary versions recorded by the time your payroll was locked and paid.">
    {error && <Notice tone="error">{error}</Notice>}
    {!history && !error && <p role="status" className="text-sm text-slate-600">Loading salary history…</p>}
    {history?.length === 0 && <p className="text-sm text-slate-600">No paid salary history is available yet.</p>}
    {!!history?.length && <table className="w-full text-sm">
      <thead className="border-b border-slate-200 text-slate-600"><tr><th className="p-2 text-left">Effective date</th><th className="p-2 text-left">Source</th><th className="p-2 text-right">Annual CTC</th></tr></thead>
      <tbody className="divide-y divide-slate-100">{history.map((entry, index) => <tr key={index}>
        <td className="p-2">{entry.effectiveFrom || 'Opening salary record'}</td>
        <td className="p-2">{sources[entry.source] || 'Payroll salary record'}</td>
        <td className="p-2 text-right tabular-nums">{inr(entry.annualCtc)}</td>
      </tr>)}</tbody>
    </table>}
  </Card>;
}
