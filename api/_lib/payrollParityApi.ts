import { comparePayrollBaseline, parsePayrollBaseline, payrollParityRow } from '../../shared/payrollParity.js';
import { db, nowIso, str } from './leaveCore.js';
import { loadControls, runHash } from './payrollControlsApi.js';
import { fingerprint } from './payrollGovernance.js';
import { fail, loadLines, needManage, needMonth, needView, ok, runId, runOf, type Result, type Who } from './payrollKit.js';

export async function routePayrollParity(action: string, method: string, who: Who, body: any, query: any): Promise<Result | undefined> {
  if (action !== 'parallel-payroll') return;
  needView(who);
  const month = needMonth(method === 'GET' ? query.month : body?.month);
  const collection = db().collection('payrollParallelReviews');
  const target = collection.doc(runId(who.cid, month));
  const existing = (await target.get()).data();
  const control = await loadControls(who.cid);
  const canHr = control.chain.hr.includes(who.ctx.uid);
  const canFinance = control.chain.finance.includes(who.ctx.uid);
  if (method === 'GET') {
    const signed = await collection.where('companyId', '==', who.cid).where('status', '==', 'SIGNED_OFF').get();
    return ok({ record: existing || null, canHr, canFinance, signedPeriods: signed.docs.map((doc) => doc.get('month')).sort() });
  }
  if (method !== 'POST') return fail(405, 'Method not allowed.');
  const run = await runOf(who.cid, month);
  if (!run || !['LOCKED', 'PAID'].includes(run.status) || !run.contentHash) return fail(409, 'Lock this payroll cycle before comparing it.');
  const lines = await loadLines(who.cid, month);
  if (runHash(month, lines) !== run.contentHash) return fail(409, 'The locked candidate fingerprint has changed.');
  if (body?.operation === 'compare') {
    needManage(who);
    if (existing && (existing.status !== 'COMPARED' || existing.createdByUid !== who.ctx.uid)) {
      return fail(409, 'Only the original uploader can replace a comparison before HR reviews it.');
    }
    const reference = str(body.reference, 500);
    if (!reference || typeof body.csv !== 'string') return fail(400, 'Provide the approved baseline file and its source reference.');
    let report;
    try {
      report = comparePayrollBaseline(parsePayrollBaseline(body.csv), lines.map((line) => payrollParityRow(line.employee.empId, line.line)));
    } catch (error) {
      return fail(400, error instanceof Error ? error.message : 'Could not validate the baseline.');
    }
    const hash = fingerprint({ month, runHash: run.contentHash, report, baselineHash: fingerprint(body.csv) });
    await target.set({ companyId: who.cid, month, runHash: run.contentHash, hash, reference, report,
      status: 'COMPARED', createdByUid: who.ctx.uid, createdAt: nowIso(),
      previousComparisons: existing ? [...(existing.previousComparisons || []), { hash: existing.hash, at: existing.createdAt }] : [] });
    return ok({ status: 'COMPARED', hash });
  }
  if (!existing || existing.companyId !== who.cid || existing.runHash !== run.contentHash ||
    existing.hash !== body?.hash) return fail(409, 'Review the exact payroll comparison and candidate fingerprint.');
  const note = str(body?.note, 700);
  if (!note) return fail(400, 'Record review evidence.');
  if (body.operation === 'review-hr') {
    if (!canHr || who.ctx.uid === existing.createdByUid) return fail(403, 'A separate HR reviewer must sign off.');
    if (existing.status !== 'COMPARED') return fail(409, 'HR review is already recorded.');
    const explanations = body.explanations;
    if (!explanations || typeof explanations !== 'object' || Array.isArray(explanations)) return fail(400, 'Explain each comparison difference.');
    const resolutions = [];
    for (const item of existing.report.differences) {
      const cause = Object.hasOwn(explanations, item.employeeId) && typeof explanations[item.employeeId] === 'string'
        ? str(explanations[item.employeeId], 500) : '';
      if (!cause) return fail(400, 'Every discrepancy requires an explanation.');
      resolutions.push({ employeeId: item.employeeId, cause });
    }
    await target.update({ status: 'HR_REVIEWED', resolutions, hrReview: { note, uid: who.ctx.uid, at: nowIso() } });
    return ok({ status: 'HR_REVIEWED' });
  }
  if (body.operation === 'sign-off') {
    if (!canFinance || [existing.createdByUid, existing.hrReview?.uid].includes(who.ctx.uid)) return fail(403, 'A separate Finance reviewer must sign off.');
    if (existing.status !== 'HR_REVIEWED') return fail(409, 'Independent HR review is required first.');
    await target.update({ status: 'SIGNED_OFF', financeReview: { note, uid: who.ctx.uid, at: nowIso() } });
    return ok({ status: 'SIGNED_OFF' });
  }
  return fail(400, 'Choose an available parallel payroll action.');
}
