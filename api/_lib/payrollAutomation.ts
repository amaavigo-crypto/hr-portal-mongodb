import { PAYROLL_WORKFLOWS, type PayrollWorkflow } from '../../shared/payrollWorkflows.js';
import { addDays, istToday } from '../../shared/leaveEngine.js';
import { periodDates, periodOf, stageOf } from '../../shared/payrollControls.js';
import { hasFeature, serviceHasEnded } from './access.js';
import { db, nowIso, str } from './leaveCore.js';
import { fingerprint, strictPayroll } from './payrollGovernance.js';
import { fail, needMonth, needView, ok, runId, runOf, runPayrollTransaction, type PayrollRequestIn, type Result, type Who } from './payrollKit.js';
import { loadControls } from './payrollControlsApi.js';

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
    case 'PAY-WF-014': return { released: rows.some((row: any) => row.month === month) };
    case 'PAY-WF-015': return { journalFingerprint: json.record.hash, acknowledged: !!json.record.acknowledgement };
    case 'PAY-WF-016': return { correctionId: json.id, fingerprint: json.preview.hash };
    case 'PAY-WF-017': return { status: json.settlement.status };
    case 'PAY-WF-018': return { authorities: rows.length, confirmedRemittances: json.reviews.length };
    case 'PAY-WF-019': return { paid: json.status === 'PAID', departments: json.departments.length, projects: json.projects.length };
    case 'PAY-WF-020': return { exceptionId: json.id };
    default: return { processed: rows.length };
  }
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
    return ok({ workflows: PAYROLL_WORKFLOWS, receipts: records.docs.map((doc) => ({
      id: doc.id, workflow: doc.get('workflow'), eventId: doc.get('eventId'), status: doc.get('status'),
      createdAt: doc.get('createdAt'), outcome: doc.get('result')?.json?.outcome || null,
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
  const result = await dispatch({
    ...request, automated: true, action: workflow.action, method: workflow.method,
    query: workflow.method === 'GET' ? { month } : {},
    body: workflow.method === 'POST' ? command : {},
  });
  const summary = result.status >= 200 && result.status < 300
    ? ok({ workflow: workflow.id, eventId, month, outcome: summarize(workflow, month, result.json) })
    : fail(result.status, 'The payroll action was refused. Review the event and tenant audit in Payroll.');
  await receipt.update({ result: summary, status: summary.status === 200 ? 'COMPLETED' : 'REJECTED', completedAt: nowIso() });
  return summary;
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
    lock: ['PAY-WF-012', 'PAY-WF-015'],
    'payment-close': ['PAY-WF-018'],
    'close-period': ['PAY-WF-019'],
  };
  const workflows = events[request.action];
  if (!workflows || !(await strictPayroll(who.cid))) return;
  if (request.action === 'period-freeze' && result.json.already) return;
  const month = request.body?.month || addDays(istToday().slice(0, 8) + '01', -1).slice(0, 7);
  const run = await runOf(who.cid, month);
  const eventId = fingerprint([request.action, month, run?.contentHash || '', request.body, result.json]);
  for (const workflow of workflows) {
    try {
      await runPayrollWorkflow(who, { ...request, action: 'automation', body: { workflow, month, eventId } }, dispatch);
    } catch {
      // The original transaction has committed. A workflow error stays visible in its own receipt.
    }
  }
}
