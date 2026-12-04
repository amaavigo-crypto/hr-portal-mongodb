import { isIsoDate } from '../../shared/leaveEngine.js';
import { PayrollDecimal, r2, sum } from '../../shared/payrollDecimal.js';
import { nextMonthOf } from '../../shared/payrollControls.js';
import { duesFor } from '../../shared/statutoryFiles.js';
import { totalsOf } from '../../shared/payrollEngine.js';
import { db } from './leaveCore.js';
import { canViewPayrollAnalytics, fail, loadLines, loadLoans, needMonth, ok, runOf, type InputRow, type LineDoc, type Result, type Who } from './payrollKit.js';

import type { SettlementDoc } from './payrollExtras.js';

type ProjectSource = { planId: string; planName: string; uid: string; from: string; to: string; status: string; pct: number; endedAt?: string };
export interface ProjectCostShare { id: string; name: string; share: string }
const unallocated = { id: '__unallocated', name: 'Unallocated' };

export async function loadPayrollProjectSources(cid: string) {
  const hrbp = db().collection('hrbpItems').where('companyId', '==', cid);
  const [records, plans] = await Promise.all([hrbp.where('kind', '==', 'allocation').get(), hrbp.where('kind', '==', 'projectPlan').get()]);
  const approved = new Set(plans.docs.filter((plan) => ['APPROVED', 'ARCHIVED'].includes(plan.get('status'))).map((plan) => plan.id));
  const byUid = new Map<string, ProjectSource[]>();
  for (const record of records.docs) {
    const item = record.data() as ProjectSource;
    if (!item.uid || !approved.has(item.planId) || !isIsoDate(item.from) || !isIsoDate(item.to) || !Number.isFinite(item.pct) || item.pct <= 0 || item.pct > 100) continue;
    if (item.status !== 'ACTIVE' && !(item.status === 'ENDED' && isIsoDate(item.endedAt?.slice(0, 10)))) continue;
    const rows = byUid.get(item.uid) ?? [];
    rows.push(item);
    byUid.set(item.uid, rows);
  }
  return byUid;
}

export function projectCostShares(month: string, input: Pick<InputRow, 'paidDays' | 'payDays' | 'monthDays' | 'payableByDate'>, projects: ProjectSource[]) {
  const weights = new Map<string, { name: string; units: InstanceType<typeof PayrollDecimal> }>();
  let conflict = false;
  const add = (id: string, name: string, units: InstanceType<typeof PayrollDecimal>) => {
    weights.set(id, { name, units: (weights.get(id)?.units ?? new PayrollDecimal(0)).plus(units) });
  };
  const dated = input.payableByDate || (input.paidDays === input.payDays && input.payDays > 0
    ? Object.fromEntries(Array.from({ length: input.monthDays }, (_, index) => [`${month}-${String(index + 1).padStart(2, '0')}`, 1]))
    : {});
  for (const [date, units] of Object.entries(dated)) {
    if (units <= 0) continue;
    const active = projects.filter((project) => project.from <= date && project.to >= date &&
      (project.status === 'ACTIVE' || project.endedAt!.slice(0, 10) >= date));
    const booked = sum(active.map((project) => project.pct));
    if (booked.gt(100)) {
      conflict = true;
      add(unallocated.id, unallocated.name, new PayrollDecimal(units));
      continue;
    }
    for (const project of active) add(project.planId, project.planName || project.planId, new PayrollDecimal(units).times(project.pct).div(100));
    if (booked.lt(100)) add(unallocated.id, unallocated.name, new PayrollDecimal(units).times(new PayrollDecimal(100).minus(booked)).div(100));
  }
  const total = sum([...weights.values()].map((entry) => entry.units));
  const shares = total.isZero() ? [{ ...unallocated, share: '1' }] : [...weights.entries()]
    .map(([id, entry]) => ({ id, name: entry.name, share: entry.units.div(total).toString() }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { shares, conflict };
}

function splitCost(amount: number, shares: ProjectCostShare[]) {
  const paise = new PayrollDecimal(amount).times(100).round().toNumber();
  const parts = shares.map((share) => {
    const exact = new PayrollDecimal(paise).times(share.share);
    return { ...share, paise: exact.floor().toNumber(), remainder: exact.minus(exact.floor()) };
  }).sort((a, b) => b.remainder.cmp(a.remainder) || a.id.localeCompare(b.id));
  let remaining = paise - parts.reduce((acc, part) => acc + part.paise, 0);
  const values = parts.map((part) => {
    const increment = remaining > 0 ? 1 : 0;
    remaining -= increment;
    return { id: part.id, name: part.name, amount: (part.paise + increment) / 100 };
  });
  return values;
}

function groupCost(lines: LineDoc[], dimension: 'department' | 'project') {
  const buckets = new Map<string, { name: string; people: Set<string>; costs: number[] }>();
  for (const line of lines) {
    const department = line.employee.department || 'Unassigned department';
    const rows = dimension === 'department' ? [{ id: department, name: department, amount: line.line.employerCost }]
      : splitCost(line.line.employerCost, line.calculationSnapshot?.projectCostShares || [{ ...unallocated, share: '1' }]);
    for (const row of rows) {
      const bucket = buckets.get(row.id) || { name: row.name, people: new Set<string>(), costs: [] };
      bucket.people.add(line.uid);
      bucket.costs.push(row.amount);
      buckets.set(row.id, bucket);
    }
  }
  return [...buckets.entries()].map(([id, row]) => ({
    id, name: row.name, people: row.people.size, employerCost: r2(sum(row.costs)),
  })).sort((a, b) => b.employerCost - a.employerCost);
}

export async function payrollAnalytics(who: Who, monthValue: unknown): Promise<Result> {
  if (!canViewPayrollAnalytics(who)) return fail(403, 'Payroll analytics access is required.');
  const month = needMonth(monthValue);
  const [year, period] = month.split('-').map(Number);
  const previous = period === 1 ? `${year - 1}-12` : `${year}-${String(period - 1).padStart(2, '0')}`;
  const [run, previousRun] = await Promise.all([runOf(who.cid, month), runOf(who.cid, previous)]);
  const isPaid = (status?: string) => status === 'PAID';
  const [current, prior] = await Promise.all([
    isPaid(run?.status) ? loadLines(who.cid, month) : [],
    isPaid(previousRun?.status) ? loadLines(who.cid, previous) : [],
  ]);
  const minimum = who.canView ? 0 : 3;
  const suppressed = isPaid(run?.status) && current.length < minimum;
  const hasComparison = isPaid(previousRun?.status) && prior.length >= minimum && !suppressed;
  const summarize = (rows: LineDoc[]) => totalsOf(rows.map((line) => line.line));
  const breakdown = (dimension: 'department' | 'project') => {
    const rows = groupCost(current, dimension);
    // Suppress the breakdown as a whole so a small group cannot be recovered by subtraction.
    return suppressed || rows.some((row) => row.people < minimum) ? [] : rows;
  };
  const historyMonths = Array.from({ length: 6 }, (_, index) =>
    new Date(Date.UTC(year, period - 1 - index, 1)).toISOString().slice(0, 7));
  const historyRuns = await Promise.all(historyMonths.map((key) => key === month ? run : key === previous ? previousRun : runOf(who.cid, key)));
  const trend = historyRuns.flatMap((entry) => entry?.status === 'PAID' && entry.totals.headcount >= minimum
    ? [{ month: entry.month, headcount: entry.totals.headcount, gross: entry.totals.gross, employerCost: entry.totals.employerCost }]
    : []);
  const forecast = trend.length >= 3 && trend.slice(0, 3).every((entry, index) => entry.month === historyMonths[index])
    ? { month: nextMonthOf(month), periods: trend.slice(0, 3).map((entry) => entry.month),
        gross: r2(sum(trend.slice(0, 3).map((entry) => entry.gross)).div(3)),
        employerCost: r2(sum(trend.slice(0, 3).map((entry) => entry.employerCost)).div(3)) }
    : null;
  const operational = who.canView && isPaid(run?.status) ? {
    unpaidDays: r2(sum(current.map((line) => line.inputs.lopDays))),
    reimbursements: r2(sum(current.map((line) => line.line.reimbursementTotal || 0))),
    variableEarnings: r2(sum(current.flatMap((line) => line.line.adjustments.filter((entry) => entry.kind === 'EARNING').map((entry) => entry.amount)))),
    loanRecoveries: r2(sum(current.flatMap((line) => line.line.loans.map((entry) => entry.amount)))),
  } : null;
  const due = operational ? duesFor(current, month).filter((entry) => entry.amount > 0) : [];
  const remittances = operational ? (await db().collection('payrollRemittanceReviews').where('companyId', '==', who.cid).where('month', '==', month).get()).docs : [];
  const liabilities = due.map((entry) => ({
    ...entry,
    confirmed: remittances.some((review) => review.get('authority') === entry.authority && review.get('runHash') === run?.contentHash),
  }));
  const operations = who.canView ? await operationsReport(who.cid, month, current) : null;
  return ok({
    month, previous, status: run?.status || 'NOT_RUN', hasComparison, suppressed, trend, forecast, operational, liabilities, operations,
    totals: summarize(suppressed ? [] : current), prior: summarize(hasComparison ? prior : []),
    departments: breakdown('department'), projects: breakdown('project'),
    projectCoverage: suppressed ? 0 : current.filter((line) => line.calculationSnapshot?.projectCostShares).length,
    allocationConflicts: suppressed ? 0 : current.filter((line) => line.calculationSnapshot?.projectAllocationConflict).length,
  });
}

async function operationsReport(cid: string, month: string, lines: LineDoc[]) {
  const [loans, settlements, exceptions, receipts] = await Promise.all([
    loadLoans(cid),
    db().collection('payrollSettlements').where('companyId', '==', cid).get(),
    db().collection('payrollGovernance').where('companyId', '==', cid).where('kind', '==', 'EXCEPTION').where('month', '==', month).get(),
    db().collection('payrollWorkflowReceipts').where('companyId', '==', cid).where('month', '==', month)
      .where('status', 'in', ['REVIEW_REQUIRED', 'PROCESSING']).get(),
  ]);
  const earnings = new Map<string, number[]>();
  for (const line of lines) {
    for (const entry of line.line.adjustments) {
      if (entry.kind !== 'EARNING') continue;
      const amounts = earnings.get(entry.label) || [];
      amounts.push(entry.amount);
      earnings.set(entry.label, amounts);
    }
  }
  const balances = loans.filter((loan) => (loan.active || loan.approvalStatus === 'PAUSED') && loan.balance > 0);
  const monthSettlements = settlements.docs.map((entry) => entry.data() as SettlementDoc)
    .filter((entry) => entry.input.lastWorkingDay.startsWith(month + '-'));
  return {
    earnings: [...earnings].map(([label, amounts]) => ({ label, entries: amounts.length, amount: r2(sum(amounts)) }))
      .sort((a, b) => b.amount - a.amount),
    outstandingRecoveries: { count: balances.length, balance: r2(sum(balances.map((loan) => loan.balance))) },
    settlements: (['DRAFT', 'APPROVED', 'PAID'] as const).map((status) => {
      const group = monthSettlements.filter((entry) => entry.status === status);
      return { status, count: group.length, amount: r2(sum(group.map((entry) => entry.calc.totals.net))) };
    }),
    businessExceptions: exceptions.docs.filter((entry) => entry.get('status') !== 'RESOLVED').length,
    workflowReviews: receipts.docs.filter((entry) => entry.get('status') === 'REVIEW_REQUIRED').length,
    processingWorkflows: receipts.docs.filter((entry) => entry.get('status') === 'PROCESSING').length,
  };
}
