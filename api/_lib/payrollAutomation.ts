import { randomUUID } from 'node:crypto';
import { PAYROLL_WORKFLOWS, type PayrollWorkflow } from '../../shared/payrollWorkflows.js';
import { addDays, istToday } from '../../shared/leaveEngine.js';
import { nextStep, periodDates, periodOf, stageOf } from '../../shared/payrollControls.js';
import { hasFeature, serviceHasEnded } from './access.js';
import { db, nowIso, str } from './leaveCore.js';
import { canReviewPayroll, fingerprint, strictPayroll } from './payrollGovernance.js';
import { fail, loadLines, needMonth, needView, ok, runId, runOf, runPayrollTransaction, type PayrollRequestIn, type Result, type Who } from './payrollKit.js';
import { loadControls, runHash } from './payrollControlsApi.js';

function summarize(workflow: PayrollWorkflow, month: string, json: any) {
  const rows = Array.isArray(json.rows) ? json.rows : Array.isArray(json.items) ? json.items : [];
  switch (workflow.id) {
    case 'PAY-WF-001': return { controlled: !!json.strict, approvedPolicies: json.policies.filter((policy: any) => policy.status === 'APPROVED' && policy.effectiveMonth <= month).length };
    case 'PAY-WF-002':
    case 'PAY-WF-008': return {
      verifiedProfiles: json.profiles.filter((profile: any) => profile.verified).length,
      unverifiedProfiles: json.profiles.filter((profile: any) => !profile.verified).length,
    };
    case 'PAY-WF-003': return { applied: !!json.applied, employees: rows.length };
    case 'PAY-WF-004': return { stage: json.stage, cutoff: json.cutoff, payDate: json.payDate, status: json.status, requiresAttention: !!json.warning };
    case 'PAY-WF-005': return { employees: rows.length, incomplete: rows.filter((row: any) => row.incompleteDays > 0).length };
    case 'PAY-WF-006': return { earnings: rows.filter((row: any) => row.kind === 'EARNING' && row.approvalStatus === 'APPROVED').length };
    case 'PAY-WF-007': return { activeRecoveries: rows.filter((row: any) => row.active).length };
    case 'PAY-WF-009': return { payrollStatus: json.run.status, headcount: json.run.totals.headcount, fingerprint: json.run.contentHash };
    case 'PAY-WF-010': return { exceptions: json.exceptions.length, tracked: json.exceptionRegister.length };
    case 'PAY-WF-011': return { nextApproval: json.next, requiresApproval: !!json.next, fingerprint: json.hash };
    case 'PAY-WF-012': return { paymentStatus: json.payment?.status || 'READY' };
    case 'PAY-WF-013': return { updated: json.updated || 0, unmatched: json.unknownEmployees?.length || 0, problems: json.problems?.length || 0 };
    case 'PAY-WF-014': return { released: json.released, payslips: json.payslips };
    case 'PAY-WF-015': return { journalFingerprint: json.record.hash, acknowledged: !!json.record.acknowledgement };
    case 'PAY-WF-016': return { correctionId: json.id, fingerprint: json.preview.hash };
    case 'PAY-WF-017': return { status: json.settlement.status };
    case 'PAY-WF-018': return { authorities: rows.length, confirmedRemittances: json.reviews.length };
    case 'PAY-WF-019': return { paid: json.status === 'PAID', departments: json.departments.length, projects: json.projects.length };
    case 'PAY-WF-020': return { exceptionId: json.id };
    default: return { processed: rows.length };
  }
}

/** Give an operator a durable correlation ID without retaining request data or exception text. */
export async function recordUnexpectedPayrollFailure(who: Who, request: PayrollRequestIn) {
  if (!who.canView && !who.canManage) return;
  const candidate = request.body?.month;
  const month = typeof candidate === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(candidate) ? candidate : istToday().slice(0, 7);
  const eventId = randomUUID();
  const workflow = 'PAY-WF-020';
  const timestamp = nowIso();
  const target = db().collection('payrollWorkflowReceipts').doc(fingerprint([who.cid, workflow, eventId]));
  await target.set({
    companyId: who.cid, workflow, month, eventId, requestHash: eventId, actorUid: who.ctx.uid, status: 'REVIEW_REQUIRED',
    createdAt: timestamp, completedAt: timestamp, errorCode: 'PAYROLL_ACTION_UNCERTAIN',
    result: ok({ outcome: { action: /^[a-z-]{1,64}$/.test(request.action) ? request.action : 'unknown' } }),
  });
}

export async function reviewPayrollWorkflow(who: Who, request: PayrollRequestIn): Promise<Result> {
  if (request.method !== 'POST') return fail(405, 'Method not allowed.');
  needView(who);
  if (!(await canReviewPayroll(who))) return fail(403, 'Finance or signatory review is required.');
  const id = request.body?.id;
  const month = needMonth(request.body?.month);
  const evidence = str(request.body?.evidence, 500);
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !evidence) return fail(400, 'Select an event and record reconciliation evidence.');
  const target = db().collection('payrollWorkflowReceipts').doc(id);
  return runPayrollTransaction(async (tx) => {
    const prior = (await tx.get(target)).data();
    if (!prior || prior.companyId !== who.cid || prior.month !== month) return fail(404, 'Payroll workflow event not found.');
    if (!['REVIEW_REQUIRED', 'REJECTED'].includes(prior.status)) return fail(409, 'This event is not awaiting review.');
    tx.update(target, { status: 'REVIEWED', reviewedAt: nowIso(), reviewedByUid: who.ctx.uid, reviewEvidence: evidence });
    return ok({ id });
  });
}

export async function runPayrollWorkflow(
  who: Who,
  request: PayrollRequestIn,
  dispatch: (request: PayrollRequestIn) => Promise<Result>,
): Promise<Result> {
  if (request.method === 'GET') {
    needView(who);
    const month = needMonth(request.query.month);
    const records = await db().collection('payrollWorkflowReceipts').where('companyId', '==', who.cid)
      .where('month', '==', month).orderBy('createdAt', 'desc').limit(100).get();
    return ok({ workflows: PAYROLL_WORKFLOWS, canReview: await canReviewPayroll(who), receipts: records.docs.map((doc) => ({
      id: doc.id, workflow: doc.get('workflow'), eventId: doc.get('eventId'), status: doc.get('status'),
      createdAt: doc.get('createdAt'), reviewedAt: doc.get('reviewedAt') || '', outcome: doc.get('result')?.json?.outcome || null,
      reason: doc.get('status') === 'REJECTED' ? doc.get('result')?.json?.error || '' : '',
    })) });
  }
  if (request.method !== 'POST') return fail(405, 'Method not allowed.');
  needView(who);
  const body = request.body;
  const workflow = PAYROLL_WORKFLOWS.find((entry) => entry.id === body?.workflow);
  const eventId = body?.eventId;
  if (!workflow || typeof eventId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(eventId)) {
    return fail(400, 'Select a payroll workflow and provide a stable event ID.');
  }
  const month = needMonth(body?.month);
  const input = body?.input ?? {};
  if (typeof input !== 'object' || Array.isArray(input)) return fail(400, 'Workflow input must be an object.');
  if (workflow.method === 'POST' && !who.canManage) return fail(403, 'Payroll management permission is required to run this workflow.');
  if (workflow.method === 'POST' && !(await strictPayroll(who.cid))) return fail(409, 'Publish an approved payroll policy before automating writes.');
  if (workflow.id === 'PAY-WF-009' && (await loadControls(who.cid)).periods[month]?.status !== 'FROZEN') {
    return fail(409, 'Freeze payroll inputs before automated calculation.');
  }
  if (workflow.id === 'PAY-WF-019' && !(await runOf(who.cid, month))?.closedAt) return fail(409, 'Close the payroll period first.');
  let command = { ...input, month };
  if (workflow.id === 'PAY-WF-017') {
    const uid = str(input.uid, 128);
    if (!uid || uid.includes('/')) return fail(400, 'Choose an employee for settlement.');
    const exit = (await db().collection('lifecycleExits').doc(`${who.cid}__${uid}`).get()).data();
    if (!exit || exit.companyId !== who.cid || exit.status !== 'APPROVED' || !exit.lastWorkingDay?.startsWith(month + '-')) {
      return fail(409, 'An approved exit in the requested month is required.');
    }
    command = { uid, lastWorkingDay: exit.lastWorkingDay, month };
  }
  if (workflow.id === 'PAY-WF-020') command = { month, owner: input.owner, summary: input.summary };
  const id = fingerprint([who.cid, workflow.id, eventId]);
  const requestHash = fingerprint([workflow.id, workflow.method === 'GET' ? { month } : command]);
  const receipt = db().collection('payrollWorkflowReceipts').doc(id);
  const claim = await runPayrollTransaction(async (tx) => {
    const existing = (await tx.get(receipt)).data();
    if (existing) {
      if (existing.requestHash !== requestHash || existing.actorUid !== who.ctx.uid) {
        return fail(409, 'This event ID was already claimed for the workflow.');
      }
      return existing.result ?? fail(409, 'This workflow event is awaiting reconciliation.');
    }
    tx.set(receipt, { companyId: who.cid, workflow: workflow.id, eventId, requestHash, month, actorUid: who.ctx.uid, status: 'PROCESSING', createdAt: nowIso() });
    return null;
  });
  if (claim) return claim;
  let summary: Result;
  let receiptStatus: string;
  try {
    const result = workflow.id === 'PAY-WF-014'
      ? await payslipRelease(who.cid, month)
      : await dispatch({
          ...request, automated: true, action: workflow.action, method: workflow.method,
          query: workflow.method === 'GET' ? { month } : {},
          body: workflow.method === 'POST' ? command : {},
        });
    if (result.status >= 200 && result.status < 300) {
      summary = ok({ workflow: workflow.id, eventId, month, outcome: summarize(workflow, month, result.json) });
      receiptStatus = 'COMPLETED';
    } else {
      // A refusal carries the same message the person would have seen doing the action by hand. Server errors do not.
      const reason = result.status < 500 ? str(result.json?.error, 300) : '';
      summary = fail(result.status, reason || 'The payroll action was refused. Review the tenant payroll audit.');
      receiptStatus = result.status >= 500 ? 'REVIEW_REQUIRED' : 'REJECTED';
    }
  } catch {
    summary = fail(500, 'Payroll automation needs reconciliation. Check the payroll audit before retrying.');
    receiptStatus = 'REVIEW_REQUIRED';
  }
  await receipt.update({
    result: summary, status: receiptStatus, completedAt: nowIso(),
    ...(receiptStatus === 'REVIEW_REQUIRED' ? { errorCode: 'WORKFLOW_EXECUTION_UNCERTAIN' } : {}),
  });
  return summary;
}

async function payslipRelease(cid: string, month: string): Promise<Result> {
  const run = await runOf(cid, month);
  if (run?.status !== 'PAID') return fail(409, 'Reconcile payment before releasing payslips.');
  const lines = await loadLines(cid, month);
  if (lines.length !== run.totals.headcount || (run.contentHash && runHash(month, lines) !== run.contentHash)) {
    return fail(500, 'Released payslips do not match the paid payroll calculation.');
  }
  return ok({ released: true, payslips: lines.length });
}

async function recordNativeResult(who: Who, workflow: PayrollWorkflow, month: string, eventId: string, outcome: Record<string, unknown>) {
  const target = db().collection('payrollWorkflowReceipts').doc(fingerprint([who.cid, workflow.id, eventId]));
  await runPayrollTransaction(async (tx) => {
    if ((await tx.get(target)).exists) return;
    const at = nowIso();
    tx.set(target, {
      companyId: who.cid, workflow: workflow.id, month, eventId, requestHash: fingerprint(outcome), actorUid: who.ctx.uid,
      status: 'COMPLETED', createdAt: at, completedAt: at,
      result: ok({ workflow: workflow.id, month, eventId, outcome }),
    });
  });
}

/** Refresh the previous wage month's calendar in the native automation register. */
export async function runPayrollCalendarAll(today = istToday()) {
  const month = addDays(today.slice(0, 8) + '01', -1).slice(0, 7);
  const companies = await db().collection('companies').where('status', '==', 'ACTIVE').get();
  let refreshed = 0;
  let failed = 0;
  for (const company of companies.docs) {
    try {
      if (!(await hasFeature(company.id, 'payroll')) || await serviceHasEnded(company.id)) continue;
      const controls = await loadControls(company.id);
      if (!controls.calendar.enabled) continue;
      const [run, payment] = await Promise.all([
        runOf(company.id, month), db().collection('payrollPayments').doc(runId(company.id, month)).get(),
      ]);
      const period = periodOf(controls, month);
      const dates = periodDates(month, controls.calendar);
      const stage = stageOf(run?.status || null, run?.approvals, period.status === 'FROZEN', payment.exists);
      const outcome = {
        stage, ...dates,
        inputAttention: today >= dates.cutoff && period.status !== 'FROZEN' && !['APPROVED', 'LOCKED', 'PAID'].includes(run?.status || ''),
        approvalAttention: today >= dates.cutoff && run?.status === 'DRAFT' && period.status === 'FROZEN',
        nextApproval: run?.status === 'DRAFT' && period.status === 'FROZEN' && controls.chain.enabled ? nextStep(run.approvals) : null,
        paymentAttention: today >= dates.payDate && run?.status !== 'PAID',
        closureAttention: run?.status === 'PAID' && !run.closedAt,
      };
      const workflow = 'PAY-WF-004';
      const eventId = `calendar-${today}`;
      const receipt = db().collection('payrollWorkflowReceipts').doc(fingerprint([company.id, workflow, eventId]));
      const requestHash = fingerprint(outcome);
      await runPayrollTransaction(async (tx) => {
        const existing = await tx.get(receipt);
        if (existing.get('requestHash') === requestHash) return;
        const timestamp = nowIso();
        tx.set(receipt, {
          companyId: company.id, workflow, eventId, month, requestHash, status: 'COMPLETED',
          actorUid: 'payroll-scheduler', createdAt: existing.get('createdAt') || timestamp,
          completedAt: timestamp, result: ok({ workflow, eventId, month, outcome }),
        });
      });
      refreshed++;
    } catch {
      failed++;
    }
  }
  return { refreshed, failed };
}

/** Follow up safe internal milestones. Human approval and bank submission remain native actions. */
export async function followPayrollEvent(
  who: Who,
  request: PayrollRequestIn,
  result: Result,
  dispatch: (request: PayrollRequestIn) => Promise<Result>,
) {
  if (request.automated || request.method !== 'POST' || result.status !== 200) return;
  const events: Record<string, string[]> = {
    'policy-decide': ['PAY-WF-001'],
    'profile-verify': ['PAY-WF-002', 'PAY-WF-008'],
    'period-freeze': ['PAY-WF-005', 'PAY-WF-006', 'PAY-WF-007', 'PAY-WF-008', 'PAY-WF-009', 'PAY-WF-010'],
    'approval-step': ['PAY-WF-011'],
    'decide-adjustment': ['PAY-WF-006'],
    'review-loan': ['PAY-WF-007'],
    calculate: ['PAY-WF-010', 'PAY-WF-011'],
    'set-override': ['PAY-WF-010', 'PAY-WF-011'],
    lock: ['PAY-WF-012', 'PAY-WF-015'],
    'payment-close': ['PAY-WF-014', 'PAY-WF-018'],
    'close-period': ['PAY-WF-019'],
  };
  const nativeWorkflow = request.action === 'payment-import' ? PAYROLL_WORKFLOWS.find((entry) => entry.id === 'PAY-WF-013') : undefined;
  const workflows = events[request.action] || [];
  if ((!workflows.length && !nativeWorkflow) || !(await strictPayroll(who.cid))) return;
  if (request.action === 'policy-decide' && result.json.status !== 'APPROVED') return;
  if (request.action === 'decide-adjustment' && result.json.status !== 'APPROVED') return;
  if (request.action === 'review-loan' && result.json.status !== 'APPROVED') return;
  if (request.action === 'period-freeze' && result.json.already) return;
  const month = needMonth(result.json.month || request.body?.month || addDays(istToday().slice(0, 8) + '01', -1).slice(0, 7));
  const run = await runOf(who.cid, month);
  const eventId = fingerprint([request.action, month, run?.contentHash || '', request.body, result.json]);
  if (nativeWorkflow) await recordNativeResult(who, nativeWorkflow, month, eventId, summarize(nativeWorkflow, month, result.json));
  for (const workflow of workflows) {
    try {
      await runPayrollWorkflow(who, { ...request, action: 'automation', body: { workflow, month, eventId } }, dispatch);
    } catch {
      // Receipt persistence can fail after the original action has committed.
      await recordUnexpectedPayrollFailure(who, request).catch(() => undefined);
    }
  }
}
