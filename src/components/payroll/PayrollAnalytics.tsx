import { useEffect, useState } from 'react';
import { inr, monthLabel, payrollService, previousMonth } from '../../services/payrollService';
import { downloadCsv } from '../../services/leaveService';
import { btnGhost, Card, Field, input, Notice } from '../leave/ui';

interface CostRow { id: string; name: string; people: number; employerCost: number }
interface Metrics { gross: number; deductions: number; net: number; employerCost: number; headcount: number }
interface Analytics {
  status: string; hasComparison: boolean; suppressed: boolean; previous: string; totals: Metrics; prior: Metrics;
  departments: CostRow[]; projects: CostRow[]; projectCoverage: number; allocationConflicts: number;
}

function CostTable({ title, rows, month }: { title: string; rows: CostRow[]; month: string }) {
  return <Card title={title} right={<button className={btnGhost} disabled={!rows.length} onClick={() => {
    downloadCsv(`payroll-${title.toLowerCase().replaceAll(' ', '-')}-${month}.csv`, [
      ['Group', 'Employees', 'Employer cost'], ...rows.map((row) => [
        /^[\s]*[=+\-@]/.test(row.name) || /^[\t\r\n]/.test(row.name) ? "'" + row.name : row.name,
        row.people, row.employerCost,
      ]),
    ]);
  }}>Export CSV</button>}>
    {rows.length === 0 && <p className="text-sm text-slate-600">No groups available for this period.</p>}
    {rows.length > 0 && <table className="w-full text-sm">
      <thead className="border-b border-slate-200 text-slate-600"><tr><th className="p-2 text-left">Group</th><th className="p-2 text-right">Employees</th><th className="p-2 text-right">Employer cost</th></tr></thead>
      <tbody className="divide-y divide-slate-100">{rows.map((row) => <tr key={row.id}>
        <td className="p-2">{row.name}</td><td className="p-2 text-right">{row.people}</td>
        <td className="p-2 text-right tabular-nums">{inr(row.employerCost)}</td>
      </tr>)}</tbody>
    </table>}
  </Card>;
}

export function PayrollAnalytics() {
  const [month, setMonth] = useState(previousMonth());
  const [report, setReport] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setReport(null);
    setError('');
    payrollService.analytics(month).then((data) => { if (active) setReport(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [month]);
  const metrics: [keyof Metrics, string][] = [
    ['headcount', 'Employees'], ['gross', 'Gross'], ['deductions', 'Deductions'], ['net', 'Net pay'], ['employerCost', 'Employer cost'],
  ];

  return <div className="space-y-4">
    <Card title="Payroll analytics" right={<Field label="Payroll period">
      <input type="month" className={input} value={month} onChange={(event) => event.target.value && setMonth(event.target.value)} />
    </Field>}>
      {error && <Notice tone="error">{error}</Notice>}
      {!report && !error && <p role="status" className="text-sm text-slate-500">Loading payroll report…</p>}
      {report?.status && report.status !== 'PAID' && <p className="text-sm text-slate-600">Reports are available after payment reconciliation.</p>}
      {report?.suppressed && <Notice>Payroll totals are withheld for periods with fewer than three employees.</Notice>}
      {report?.status === 'PAID' && !report.suppressed && <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {metrics.map(([key, title]) => {
          const value = report.totals[key];
          const delta = value - report.prior[key];
          return <div key={key} className="rounded-lg bg-slate-50 p-3">
            <dt className="text-sm text-slate-600">{title}</dt>
            <dd className="font-bold tabular-nums">{key === 'headcount' ? value : inr(value)}</dd>
            {report.hasComparison && <dd className="text-xs text-slate-600">{delta > 0 ? '+' : ''}{key === 'headcount' ? delta : inr(delta)} vs {monthLabel(report.previous)}</dd>}
          </div>;
        })}
      </dl>}
    </Card>
    {report?.status === 'PAID' && !report.suppressed && <>
      <CostTable title="Department cost" rows={report.departments} month={month} />
      <CostTable title="HRBP project cost" rows={report.projects} month={month} />
      {report.projectCoverage < report.totals.headcount && <Notice>Employees without a saved project allocation appear under Unallocated.</Notice>}
      {report.allocationConflicts > 0 && <Notice tone="warn">{report.allocationConflicts} employee allocation(s) exceeded 100% on at least one day. Cost for those days appears under Unallocated.</Notice>}
    </>}
  </div>;
}
