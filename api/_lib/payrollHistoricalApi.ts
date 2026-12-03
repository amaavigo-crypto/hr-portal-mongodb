import { randomUUID } from 'node:crypto';
import { r2, sum } from '../../shared/payrollDecimal.js';
import { calculateLine, type LineInput } from '../../shared/payrollEngine.js';
import { db, nowIso, str } from './leaveCore.js';
import { loadArchivedPayrollLine } from './payrollArchive.js';
import { canReviewPayroll, fingerprint } from './payrollGovernance.js';
import { clean, fail, money, needManage, needMonth, needView, ok, PayrollError, runOf, type LineDoc, type Result, type Who } from './payrollKit.js';
import { fullMonthFacts, monthlyTds } from './payrollTax.js';

interface Change {
  salary: Record<string, number>;
  attendance: { date: string; fraction: number }[];
}

const proposals = () => db().collection('payrollHistoricalCorrections');

async function loadSource(who: Who, month: string, uid: string) {
  const run = await runOf(who.cid, month);
  if (!run || run.status !== 'PAID') throw new PayrollError(409, 'Select a reconciled, paid source period.');
  return loadArchivedPayrollLine(run, uid);
}

function dateRange(line: LineDoc) {
  const unit = line.inputs.payDays / line.inputs.monthDays;
  const finalDay = line.inputs.monthDays - Math.round((line.inputs.postExitDays || 0) / unit);
  return { start: line.employee.joinDate, end: `${line.month}-${String(finalDay).padStart(2, '0')}`, unit };
}

function requireReplay(line: LineDoc) {
  const source = line.calculationSnapshot;
  if (source?.engineVersion !== 'monthly-decimal-v1' || !source.structure) throw new PayrollError(409, 'The source has no supported calculation snapshot.');
  if (source.salaryHasSegments !== false) throw new PayrollError(409, 'A segmented or unclassified salary needs segment-level historical inputs.');
  return { ...source, structure: source.structure };
}

function correction(line: LineDoc, value: any, componentIds: Set<string>): Change {
  const salary: Record<string, number> = {};
  if (value?.salary != null) {
    if (typeof value.salary !== 'object' || Array.isArray(value.salary)) throw new PayrollError(400, 'Enter salary changes by component.');
    for (const [id, amount] of Object.entries(value.salary)) {
      if (!componentIds.has(id)) throw new PayrollError(400, 'A corrected component is missing from the original policy.');
      if (amount === '' || amount == null) throw new PayrollError(400, 'Enter a corrected salary amount.');
      salary[id] = money(amount, 'Corrected salary component');
    }
  }
  const attendance: Change['attendance'] = [];
  const dates = new Set<string>();
  const original = line.calculationSnapshot?.payableByDate;
  const { start, end } = dateRange(line);
  if (value?.attendance != null) {
    if (!Array.isArray(value.attendance) || value.attendance.length > 31) throw new PayrollError(400, 'Enter at most 31 attendance corrections.');
    for (const change of value.attendance) {
      const date = change?.date;
      const fraction = change?.fraction;
      if (!original || typeof date !== 'string' || !Object.hasOwn(original, date) || date < start || date > end ||
        dates.has(date) || typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
        throw new PayrollError(400, 'Choose distinct dates within the original employment period with a payable fraction from 0 to 1.');
      }
      dates.add(date);
      attendance.push({ date, fraction });
    }
  }
  if (!attendance.length && !Object.keys(salary).length) throw new PayrollError(400, 'Provide at least one historical correction.');
  return { salary, attendance };
}

async function replay(who: Who, month: string, uid: string, value: unknown) {
  const { run, line } = await loadSource(who, month, uid);
  const source = requireReplay(line);
  const settings = run.calculationRules!;
  const change = correction(line, value, new Set(settings.components.filter((component) => component.active).map((component) => component.id)));
  const byDate = { ...source.payableByDate };
  for (const edit of change.attendance) byDate[edit.date] = edit.fraction * dateRange(line).unit;
  const baseline: LineInput = {
    settings, month, structure: { ...source.structure, amounts: source.salaryAmounts },
    payDays: line.inputs.payDays, paidDays: line.inputs.paidDays, encashDays: line.inputs.encashDays,
    adjustments: line.line.adjustments, loanRecoveries: line.line.loans, reimbursements: line.line.reimbursements,
  };
  function calculate(input: LineInput) {
    if (settings.tax.mode !== 'AUTO') return calculateLine(input);
    if (!source.taxReplay) throw new PayrollError(409, 'The archived annual tax projection inputs are missing.');
    const current = calculateLine({ ...input, tds: 0 });
    const tax = monthlyTds({
      ...source.taxReplay, settings, month, current,
      fullMonth: fullMonthFacts(settings, input.structure, month, input.payDays),
    });
    return calculateLine({ ...input, tds: tax.tds });
  }
  const original = calculate(baseline);
  const expected = line.line;
  const financial = (result: typeof original) => ({
    gross: result.gross, deductions: result.totalDeductions, net: result.net, employerCost: result.employerCost,
    tds: result.tds, statutory: result.statutory,
  });
  if (fingerprint(financial(original)) !== fingerprint(financial(expected))) {
    throw new PayrollError(409, 'The original calculation could not be reproduced.');
  }
  const corrected = calculate({
    ...baseline, paidDays: change.attendance.length ? r2(sum(Object.values(byDate))) : baseline.paidDays,
    structure: { ...baseline.structure, amounts: { ...source.salaryAmounts, ...change.salary } },
  });
  if (corrected.blocking) throw new PayrollError(409, 'The correction produces a blocked payroll calculation. Review the source inputs.');
  const difference = (next: number, previous: number) => r2(sum([next, -previous]));
  const statutory = Object.fromEntries([...new Set([...Object.keys(original.statutory), ...Object.keys(corrected.statutory)])].map((field) => {
    const key = field as keyof typeof original.statutory;
    return [field, difference(corrected.statutory[key] || 0, original.statutory[key] || 0)];
  }));
  const report = {
    gross: difference(corrected.gross, original.gross), deductions: difference(corrected.totalDeductions, original.totalDeductions),
    net: difference(corrected.net, original.net), employerCost: difference(corrected.employerCost, original.employerCost),
    tds: difference(corrected.tds, original.tds), statutory,
  };
  const result = {
    month, uid, sourceVersionId: run.calculationVersionId, sourceHash: run.contentHash, change,
    original: financial(original), corrected: financial(corrected), report,
  };
  return { ...result, hash: fingerprint(result) };
}

export async function routeHistoricalPayroll(action: string, method: string, who: Who, body: any, query: any): Promise<Result | undefined> {
  if (!['historical-payroll', 'historical-source', 'historical-preview', 'historical-propose', 'historical-review'].includes(action)) return;
  needView(who);
  if (action === 'historical-payroll' && method === 'GET') {
    const records = await proposals().where('companyId', '==', who.cid).where('month', '==', needMonth(query.month)).get();
    return ok({ records: records.docs.map((doc) => ({ id: doc.id, ...doc.data() })), canReview: await canReviewPayroll(who) });
  }
  if (action === 'historical-source' && method === 'GET') {
    const { run, line } = await loadSource(who, needMonth(query.month), str(query.uid, 128));
    const source = requireReplay(line);
    return ok({
      amounts: source.salaryAmounts, components: run.calculationRules?.components.filter((component) => component.active),
      payableByDate: source.payableByDate || {}, ...dateRange(line),
    });
  }
  if (method !== 'POST') return fail(405, 'Method not allowed.');
  if (action === 'historical-review') {
    if (!(await canReviewPayroll(who))) return fail(403, 'An authorized Finance or signatory reviewer is required.');
    const target = proposals().doc(str(body?.id, 80));
    const prior = (await target.get()).data();
    if (!prior || prior.companyId !== who.cid) return fail(404, 'Historical proposal not found.');
    if (prior.status !== 'PROPOSED') return fail(409, 'This proposal has already been reviewed.');
    if (prior.proposedByUid === who.ctx.uid) return fail(403, 'An independent reviewer is required.');
    const note = str(body?.note, 500);
    const status = body?.status;
    if (!note || !['REVIEWED', 'REJECTED'].includes(status) || body?.hash !== prior.hash) return fail(400, 'Confirm the preview fingerprint and provide review evidence.');
    if (status === 'REVIEWED' && (await replay(who, prior.month, prior.uid, prior.change)).hash !== prior.hash) {
      return fail(409, 'The historical calculation changed. Generate a new proposal.');
    }
    await target.update({ status, note, reviewedByUid: who.ctx.uid, reviewedAt: nowIso() });
    return ok({ id: target.id, status });
  }
  if (!['historical-preview', 'historical-propose'].includes(action)) return fail(405, 'Method not allowed.');
  needManage(who);
  const preview = await replay(who, needMonth(body?.month), str(body?.uid, 128), body?.change);
  if (action === 'historical-preview') return ok({ preview });
  const evidence = str(body?.evidence, 500);
  if (!evidence || body?.hash !== preview.hash) return fail(400, 'Review the current preview and provide source evidence.');
  const matching = await proposals().where('companyId', '==', who.cid).where('month', '==', preview.month).where('uid', '==', preview.uid).get();
  if (matching.docs.some((doc) => doc.get('status') !== 'REJECTED')) return fail(409, 'A proposal already exists for this employee and source period.');
  const id = randomUUID();
  await proposals().doc(id).set(clean({
    ...preview, companyId: who.cid, status: 'PROPOSED', evidence, proposedByUid: who.ctx.uid, proposedAt: nowIso(),
  }));
  return ok({ id, preview });
}
