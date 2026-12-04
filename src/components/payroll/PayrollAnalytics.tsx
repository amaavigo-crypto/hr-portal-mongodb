import { useEffect, useState } from 'react';
import { inr, monthLabel, payrollService, previousMonth } from '../../services/payrollService';
import { downloadCsv } from '../../services/leaveService';
import { btnGhost, Card, Field, input, Notice } from '../leave/ui';

interface CostRow { id: string; name: string; people: number; employerCost: number }
interface Metrics { gross: number; deductions: number; net: number; employerCost: number; headcount: number }
interface Analytics {
  status: string; hasComparison: boolean; suppressed: boolean; previous: string; totals: Metrics; prior: Metrics;
  trend: { month: string; headcount: number; gross: number; employerCost: number }[];
  forecast: { month: string; gross: number; employerCost: number } | null;
  operational: { unpaidDays: number; reimbursements: number; variableEarnings: number; loanRecoveries: number } | null;
  operations: {
    earnings: { label: string; entries: number; amount: number }[];
    outstandingRecoveries: { count: number; balance: number };
    settlements: { status: string; count: number; amount: number }[];
    businessExceptions: number; workflowReviews: number; processingWorkflows: number;
  } | null;
  liabilities: { authority: string; amount: number; confirmed: boolean }[];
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

function OperationsReports({ report, month }: { report: NonNullable<Analytics['operations']>; month: string }) {
  const { earnings, settlements, outstandingRecoveries, businessExceptions, workflowReviews, processingWorkflows } = report;
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card title="Payroll follow-up">
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt>Open business exceptions</dt><dd className="font-semibold">{businessExceptions}</dd></div>
        <div><dt>Workflows needing review</dt><dd className="font-semibold">{workflowReviews}</dd></div>
        <div><dt>Workflows processing</dt><dd className="font-semibold">{processingWorkflows}</dd></div>
        <div><dt>Current recovery balance</dt><dd className="font-semibold">{inr(outstandingRecoveries.balance)} · {outstandingRecoveries.count} recoveries</dd></div>
      </dl>
    </Card>
    <Card title="Full and final settlements" right={<button className={btnGhost} onClick={() => downloadCsv(`settlements-${month}.csv`, [
      ['Status', 'Cases', 'Net'], ...settlements.map((row) => [row.status, row.count, row.amount]),
    ])}>Export CSV</button>}>
      <p className="mb-2 text-sm text-slate-600">Grouped by the employee’s last working month.</p>
      <ul className="divide-y divide-slate-100 text-sm">
        {settlements.map((row) => <li key={row.status} className="flex justify-between gap-3 py-2">
          <span className="capitalize">{row.status.toLowerCase()} · {row.count}</span><span>{inr(row.amount)}</span>
        </li>)}
      </ul>
    </Card>
    <Card title="Paid variable earnings" right={<button className={btnGhost} disabled={!earnings.length} onClick={() => downloadCsv(`variable-earnings-${month}.csv`, [
      ['Earning', 'Entries', 'Amount'], ...earnings.map((row) => [
        /^[\s]*[=+\-@]/.test(row.label) || /^[\t\r\n]/.test(row.label) ? "'" + row.label : row.label, row.entries, row.amount,
      ]),
    ])}>Export CSV</button>}>
      {earnings.length === 0 && <p className="text-sm text-slate-600">No variable earnings were paid in this period.</p>}
      <ul className="divide-y divide-slate-100 text-sm">
        {earnings.map((row) => <li key={row.label} className="flex justify-between gap-3 py-2">
          <span>{row.label} · {row.entries}</span><span>{inr(row.amount)}</span>
        </li>)}
      </ul>
    </Card>
  </div>;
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
    {report?.operations && <OperationsReports report={report.operations} month={month} />}
    {report?.status === 'PAID' && !report.suppressed && <>
      {report.trend.length > 0 && <Card title="Paid payroll trend">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 text-slate-600"><tr><th className="p-2 text-left">Period</th><th className="p-2 text-right">Employees</th><th className="p-2 text-right">Gross</th><th className="p-2 text-right">Employer cost</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{report.trend.map((row) => <tr key={row.month}>
            <td className="p-2">{monthLabel(row.month)}</td><td className="p-2 text-right">{row.headcount}</td>
            <td className="p-2 text-right tabular-nums">{inr(row.gross)}</td><td className="p-2 text-right tabular-nums">{inr(row.employerCost)}</td>
          </tr>)}</tbody>
        </table>
        {report.forecast && <p className="mt-3 text-sm text-slate-700">
          {monthLabel(report.forecast.month)} baseline from the prior three paid months: {inr(report.forecast.gross)} gross and {inr(report.forecast.employerCost)} employer cost.
        </p>}
      </Card>}
      {report.operational && <Card title="Payroll inputs and statutory liability">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt>Unpaid days</dt><dd className="font-semibold">{report.operational.unpaidDays}</dd></div>
          <div><dt>Variable earnings</dt><dd className="font-semibold">{inr(report.operational.variableEarnings)}</dd></div>
          <div><dt>Reimbursements</dt><dd className="font-semibold">{inr(report.operational.reimbursements)}</dd></div>
          <div><dt>Loan recoveries</dt><dd className="font-semibold">{inr(report.operational.loanRecoveries)}</dd></div>
        </dl>
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {report.liabilities.map((row) => <li key={row.authority} className="flex justify-between py-2">
            <span>{row.authority} · {row.confirmed ? 'Remittance confirmed' : 'Awaiting remittance review'}</span><span>{inr(row.amount)}</span>
          </li>)}
        </ul>
      </Card>}
      <CostTable title="Department cost" rows={report.departments} month={month} />
      <CostTable title="HRBP project cost" rows={report.projects} month={month} />
      {report.projectCoverage < report.totals.headcount && <Notice>Employees without a saved project allocation appear under Unallocated.</Notice>}
      {report.allocationConflicts > 0 && <Notice tone="warn">{report.allocationConflicts} employee allocation(s) exceeded 100% on at least one day. Cost for those days appears under Unallocated.</Notice>}
    </>}
  </div>;
}
