import { isIsoDate } from '../../shared/leaveEngine.js';
import { PayrollDecimal, r2, sum } from '../../shared/payrollDecimal.js';
import { totalsOf } from '../../shared/payrollEngine.js';
import { db } from './leaveCore.js';
import { canViewPayrollAnalytics, fail, loadLines, needMonth, ok, runOf, type InputRow, type LineDoc, type Result, type Who } from './payrollKit.js';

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
  return ok({
    month, previous, status: run?.status || 'NOT_RUN', hasComparison, suppressed,
    totals: summarize(suppressed ? [] : current), prior: summarize(hasComparison ? prior : []),
    departments: breakdown('department'), projects: breakdown('project'),
    projectCoverage: suppressed ? 0 : current.filter((line) => line.calculationSnapshot?.projectCostShares).length,
    allocationConflicts: suppressed ? 0 : current.filter((line) => line.calculationSnapshot?.projectAllocationConflict).length,
  });
}
