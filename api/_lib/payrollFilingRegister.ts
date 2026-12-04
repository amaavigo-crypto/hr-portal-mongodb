import { nextMonthOf } from '../../shared/payrollControls.js';
import { AUTHORITIES, duesFor, type Authority } from '../../shared/statutoryFiles.js';
import { isIsoDate, istToday } from '../../shared/leaveEngine.js';
import { r2, sum } from '../../shared/payrollDecimal.js';
import { db, nowIso, str } from './leaveCore.js';
import { runHash } from './payrollControlsApi.js';
import { canReviewPayroll, fingerprint, preparePayrollSourceException } from './payrollGovernance.js';
import { fail, loadLines, money, needMonth, needView, ok, runId, runOf, runPayrollTransaction, type Result, type Who } from './payrollKit.js';

const register = () => db().collection('payrollFilingRegister');

export async function routePayrollFiling(action: string, method: string, who: Who, body: any, query: any): Promise<Result | undefined> {
  if (action !== 'filing-register') return;
  needView(who);
  const records = register().where('companyId', '==', who.cid);
  if (method === 'GET') {
    const periodEnd = needMonth(query?.month);
    const list = await records.where('periodEnd', '==', periodEnd).get();
    return ok({ records: list.docs.map((doc) => ({ id: doc.id, ...doc.data() })), canReview: await canReviewPayroll(who) });
  }
  if (method !== 'POST') return fail(405, 'Method not allowed.');
  if (!(await canReviewPayroll(who))) return fail(403, 'Finance or signatory filing review is required.');
  const authority = str(body?.authority, 5).toUpperCase() as Authority;
  if (!AUTHORITIES.includes(authority)) return fail(400, 'Choose a statutory authority.');
  const periodStart = needMonth(body?.periodStart);
  const periodEnd = needMonth(body?.periodEnd);
  const months: string[] = [];
  for (let month = periodStart; month <= periodEnd && months.length < 12; month = nextMonthOf(month)) months.push(month);
  if (!months.length || months.at(-1) !== periodEnd) return fail(400, 'Select a filing period spanning at most 12 months.');
  const status = body?.status;
  const filedOn = body?.filedOn;
  const reference = str(body?.reference, 120);
  const evidence = str(body?.evidence, 500);
  if (!['FILED', 'FAILED', 'NOT_REQUIRED'].includes(status) || !evidence ||
    (status === 'FILED' && (!reference || !isIsoDate(filedOn) || filedOn > istToday()))) {
    return fail(400, 'Record evidence and, for a filed return, its official acknowledgement and date.');
  }
  const id = fingerprint([who.cid, authority, periodStart, periodEnd]);
  const target = register().doc(id);
  const all = await records.where('authority', '==', authority).get();
  if (all.docs.some((doc) => ['FILED', 'NOT_REQUIRED'].includes(doc.get('status')) &&
    doc.get('periodStart') <= periodEnd && doc.get('periodEnd') >= periodStart)) {
    return fail(409, 'An overlapping filing period already has a final acknowledgement.');
  }
  const liabilities = [];
  for (const month of months) {
    const run = await runOf(who.cid, month);
    if (!run || !['LOCKED', 'PAID'].includes(run.status) || !run.contentHash) return fail(409, `Lock the payroll run for ${month} first.`);
    const lines = await loadLines(who.cid, month);
    if (runHash(month, lines) !== run.contentHash) return fail(409, `The locked payroll fingerprint has changed for ${month}.`);
    const due = duesFor(lines.map((line) => ({ employee: line.employee, line: line.line })), month)
      .find((item) => item.authority === authority)?.amount || 0;
    const review = (await db().collection('payrollRemittanceReviews').doc(`${runId(who.cid, month)}__${authority}`).get()).data();
    if (status === 'FILED' && due > 0 && (!review || review.companyId !== who.cid || review.runHash !== run.contentHash || review.amount !== due)) {
      return fail(409, `Confirm ${authority} remittance for ${month} before recording the return.`);
    }
    liabilities.push({ month, amount: due, runHash: run.contentHash, remittanceReference: review?.reference || '' });
  }
  const total = r2(sum(liabilities.map((entry) => entry.amount)));
  if (status === 'NOT_REQUIRED' && total !== 0) return fail(409, 'A nonzero liability requires a return or recorded filing exception.');
  if (status === 'FILED' && (body?.amount === undefined || body.amount === '' || body.amount === null || money(body.amount, 'Filed liability') !== total)) {
    return fail(409, 'The acknowledgement amount must match the archived payroll liability.');
  }

  const attempt = { status, at: nowIso(), reviewerUid: who.ctx.uid, reference, evidence, filedOn: status === 'FILED' ? filedOn : '' };
  await runPayrollTransaction(async (tx) => {
    const prior = (await tx.get(target)).data();
    if (status === 'FAILED') {
      const issue = preparePayrollSourceException(who.cid, periodEnd, who.ctx.uid, 'Statutory filing',
        fingerprint([id, prior?.attempts?.length || 0]), `${authority} filing for ${periodStart} through ${periodEnd} failed. Review the filing attempt and record the resolution.`);
      tx.set(issue.ref, issue.data);
    }
    tx.set(target, { companyId: who.cid, authority, periodStart, periodEnd, status, total, liabilities, attempts: [...(prior?.attempts || []), attempt] });
  });
  return ok({ id, status, total });
}
