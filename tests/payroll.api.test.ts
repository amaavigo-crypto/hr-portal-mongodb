import assert from 'node:assert/strict';
import { calculateSha256 } from '../shared/documentContentHash.ts';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeLeave } from '../api/_lib/leaveApi.ts';
import { runPayrollCalendarAll } from '../api/_lib/payrollAutomation.ts';
import { routePayroll } from '../api/_lib/payrollApi.ts';
import { addDays, istToday } from '../shared/leaveEngine.ts';
import { calculateLine, daysInMonth, r2 } from '../shared/payrollEngine.ts';

const fdb = new FakeFirestore();
__useFakeAdmin({
  db: fdb,
  auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) },
});

const CID = 'c1';
const tokenFor = (uid: string, perms: string[] = [], adm = false, cid = CID) =>
  ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid, cs: 'ACTIVE', perms, adm })).toString('base64')}` });
const HR = tokenFor('u_hr', ['leave.manage', 'leave.report']);
const PM = tokenFor('u_pm', ['payroll.manage']);
const PV = tokenFor('u_pv', ['payroll.view']);
const EMP = tokenFor('u_emp');
const OTHER = tokenFor('u_other');
const LOW = tokenFor('u_low');

// the previous month has ended, so a run can be approved without forcing
const lastOfPrev = addDays(istToday().slice(0, 8) + '01', -1);
const MONTH = lastOfPrev.slice(0, 7);
const MD = daysInMonth(MONTH);
const nextMonthStart = addDays(lastOfPrev, 1);

fdb.seed('companies', CID, { name: 'Acme Ltd' });
const people: [string, string][] = [
  ['u_hr', 'Hema HR'], ['u_pm', 'Pia Payroll'], ['u_pv', 'Vik Viewer'], ['u_emp', 'Esha Employee'], ['u_other', 'Omar Other'],
  ['u_low', 'Lal Low'], ['u_new', 'Nia New'], ['u_none', 'Nora NoStructure'],
];
for (const [uid, name] of people) {
  fdb.seed('employees', uid, { companyId: CID, authUid: uid, name, email: `${uid}@acme.com`, active: true, createdAt: '2020-01-01T00:00:00Z', departmentName: 'Ops', empId: uid.toUpperCase() });
}

const call = (headers: any, method: string, action: string, body: any = {}, query: any = {}) => routePayroll({ method, action, headers, body, query });
const ok = async (headers: any, method: string, action: string, body?: any, query?: any) => {
  const r = await call(headers, method, action, body, query);
  assert.equal(r.status, 200, `${action}: ${JSON.stringify(r.json)}`);
  return r.json;
};
const lcall = (headers: any, method: string, action: string, body: any = {}) => routeLeave({ method, action, headers, body, query: {}, ip: '1.2.3.4' });

// ---------------------------------------------------------------- access
assert.equal((await call(EMP, 'GET', 'settings')).status, 403, 'employees cannot read payroll setup');
assert.equal((await call(EMP, 'GET', 'structures')).status, 403);
assert.equal((await call(PV, 'POST', 'apply-starter')).status, 403, 'view permission cannot change anything');
assert.equal((await call({}, 'GET', 'me')).status, 401);
let me = await ok(EMP, 'GET', 'me');
assert.equal(me.canManage, false);
assert.equal(me.canView, false);
assert.equal((await ok(PM, 'GET', 'me')).canManage, true);
assert.equal((await ok(PV, 'GET', 'me')).canView, true);
assert.equal((await ok(tokenFor('x', [], true), 'GET', 'me')).canManage, true, 'company admin can manage');

// Employee payroll queries are private to the author and authorized managers of that tenant.
const query = (await ok(EMP, 'POST', 'query-create', { month: MONTH, subject: 'Paid days', message: 'Please review my payable days.' })).item;
const reply = { id: query.id, message: 'Attendance was reconciled.', fromPayroll: true, resolve: true };
assert.equal((await ok(EMP, 'GET', 'queries')).items[0].id, query.id);
assert.equal((await ok(OTHER, 'GET', 'queries')).items.length, 0);
assert.equal((await call(PV, 'GET', 'queries', {}, { scope: 'queue' })).status, 403);
assert.equal((await call(OTHER, 'POST', 'query-reply', { ...reply, fromPayroll: false, resolve: false })).status, 404);
assert.equal((await call(EMP, 'POST', 'query-reply', reply)).status, 403);
fdb.seed('companies', 'outside', { name: 'Other employer' });
const outside = tokenFor('outside_pm', ['payroll.manage'], false, 'outside');
assert.equal((await ok(outside, 'GET', 'queries', {}, { scope: 'queue' })).items.length, 0);
assert.equal((await call(outside, 'POST', 'query-reply', reply)).status, 404);
assert.equal((await ok(PM, 'GET', 'queries', {}, { scope: 'queue' })).items[0].id, query.id);
assert.equal((await ok(PM, 'POST', 'query-reply', reply)).item.status, 'RESOLVED');
const reopened = (await ok(EMP, 'POST', 'query-reply', { id: query.id, message: 'I still have a question.' })).item;
assert.equal(reopened.status, 'OPEN');
assert.deepEqual(reopened.messages.map((entry: any) => entry.author), ['EMPLOYEE', 'PAYROLL', 'EMPLOYEE']);
assert.ok(reopened.messages.every((entry: any) => !('authorUid' in entry)));

// ---------------------------------------------------------------- leave setup (join dates, one unpaid leave)
await lcall(HR, 'POST', 'apply-starter', { yearStartMonth: 4 });
const joinNew = `${MONTH}-11`;
await lcall(HR, 'POST', 'save-profiles', { profiles: [
  { uid: 'u_emp', joinDate: '2020-01-01', gender: 'F' }, { uid: 'u_other', joinDate: '2020-01-01' }, { uid: 'u_low', joinDate: '2020-01-01' },
  { uid: 'u_new', joinDate: joinNew }, { uid: 'u_none', joinDate: '2020-01-01' },
] });
fdb.seed('leaveRequests', 'r1', {
  id: 'r1', companyId: CID, uid: 'u_other', typeId: 'lop', status: 'APPROVED', from: `${MONTH}-10`, to: `${MONTH}-11`,
  detail: [{ date: `${MONTH}-10`, value: 1 }, { date: `${MONTH}-11`, value: 0.5 }], createdAt: '2020-01-01T00:00:00Z',
});

// ---------------------------------------------------------------- payroll setup
assert.equal((await call(PM, 'POST', 'save-structure', { uid: 'u_emp', amounts: { basic: 1 } })).status, 409, 'components first');
await ok(PM, 'POST', 'apply-starter');
assert.equal((await call(PM, 'POST', 'apply-starter')).status, 409, 'starter only once');
const st = await ok(PV, 'GET', 'settings');
assert.equal(st.settings.company.legalName, 'Acme Ltd');
assert.ok(st.settings.components.some((c: any) => c.isBasic));

const split = await ok(PM, 'POST', 'split-ctc', { annualCtc: 600000 });
assert.equal(split.amounts.basic, 25000);

// salaries: one by hand, the rest by CSV rows
await ok(PM, 'POST', 'save-structure', { uid: 'u_emp', amounts: split.amounts, annualCtc: 600000, state: 'Maharashtra', bankAccount: '1234567890', ifsc: 'HDFC0001', bankName: 'HDFC' });
const imp = await ok(PM, 'POST', 'import-structures', { rows: [
  { email: 'u_other@acme.com', BASIC: '30000', HRA: '12000', SPL: '8000', state: 'Maharashtra', TDS: '1000' },
  { email: 'u_low@acme.com', BASIC: '9000', HRA: '3000', SPL: '3000', state: 'Maharashtra', uan: '1000', esic_no: 'E1' },
  { email: 'u_new@acme.com', annual_ctc: '600000', state: 'Gujarat' },
  { email: 'nobody@acme.com', BASIC: '1' },
  { email: 'u_emp@acme.com', BASIC: 'abc' },
] });
assert.equal(imp.saved, 3);
assert.equal(imp.errors.length, 2);
assert.ok(imp.errors[0].error.includes('No employee'));
const stOf = await ok(PV, 'GET', 'structure', {}, { uid: 'u_new' });
assert.equal(stOf.structure.amounts.basic, 25000, 'annual_ctc was split with the template');
const list = await ok(PV, 'GET', 'structures');
assert.equal(list.rows.find((r: any) => r.uid === 'u_none').hasStructure, false);
assert.equal(list.rows.find((r: any) => r.uid === 'u_other').monthlyGross, 50000);
assert.ok(!JSON.stringify(list).includes('1234567890'), 'bank numbers are not in the list');
const hist = await ok(PM, 'POST', 'save-structure', { uid: 'u_emp', amounts: split.amounts, annualCtc: 600000 });
assert.ok(hist.success);
assert.equal((await ok(PV, 'GET', 'structure', {}, { uid: 'u_emp' })).structure.history.length, 1, 'edits are kept in history');

// ---------------------------------------------------------------- phase 1: inputs
const inp = await ok(PV, 'GET', 'inputs', undefined, { month: MONTH });
const row = (uid: string) => inp.rows.find((r: any) => r.uid === uid);
assert.equal(row('u_other').lop.unpaidLeave, 1.5);
assert.equal(row('u_other').paidDays, r2(MD - 1.5));
assert.equal(row('u_emp').paidDays, MD, 'LEAVE_ONLY mode ignores missing attendance');
assert.equal(row('u_new').preJoinDays, 10);
assert.equal(row('u_new').paidDays, MD - 10);
assert.equal(row('u_none').hasStructure, false);

// leave encashment recorded in the leave module for this month
await lcall(HR, 'POST', 'adjust', { uid: 'u_emp', typeId: 'el', delta: 1, kind: 'ENCASH', note: 'year end', date: `${MONTH}-15` });
assert.equal((await ok(PV, 'GET', 'inputs', undefined, { month: MONTH })).rows.find((r: any) => r.uid === 'u_emp').encashDays, 1);

// ---------------------------------------------------------------- adjustments and loans
assert.equal((await call(PV, 'POST', 'save-adjustment', { uid: 'u_emp', month: MONTH, label: 'Bonus', amount: 5000 })).status, 403);
await ok(PM, 'POST', 'save-adjustment', { uid: 'u_emp', month: MONTH, kind: 'EARNING', label: 'Bonus', amount: 5000 });
const dAdj = await ok(PM, 'POST', 'save-adjustment', { uid: 'u_other', month: MONTH, kind: 'DEDUCTION', label: 'Wrong entry', amount: 100 });
await ok(PM, 'POST', 'delete-adjustment', { id: dAdj.id });
assert.equal((await ok(PV, 'GET', 'adjustments', undefined, { month: MONTH })).items.length, 1);
assert.equal((await call(PM, 'POST', 'save-loan', { uid: 'u_other', principal: 1000, installment: 5000 })).status, 400);
await ok(PM, 'POST', 'save-loan', { uid: 'u_other', label: 'Laptop loan', principal: 3000, installment: 2000 });

// ---------------------------------------------------------------- phases 2-3: run lifecycle
assert.equal((await call(PM, 'POST', 'approve', { month: MONTH, expectedNet: 1 })).status, 409, 'nothing calculated yet');
fdb.seed('hrbpItems', 'project-1', { companyId: CID, kind: 'projectPlan', status: 'APPROVED' });
fdb.seed('hrbpItems', 'allocation-1', {
  companyId: CID, kind: 'allocation', status: 'ACTIVE', uid: 'u_other', planId: 'project-1',
  planName: 'Client project', pct: 40, from: `${MONTH}-01`, to: lastOfPrev,
});
const calc = await ok(PM, 'POST', 'calculate', { month: MONTH });
assert.equal(calc.run.status, 'DRAFT');
assert.equal(calc.lines.length, 4, 'four people have a structure');
assert.ok(calc.run.skipped.some((s: any) => s.name === 'Nora NoStructure'));
const lineOf = (lines: any[], uid: string) => lines.find((l) => l.uid === uid);

const esha = lineOf(calc.lines, 'u_emp').line;
assert.equal(esha.encashment.days, 1);
assert.equal(esha.encashment.amount, 833.33);
assert.equal(esha.gross, 50000 + 833.33 + 5000);
assert.equal(esha.statutory.pfEmployee, 1800);
assert.equal(esha.statutory.pt, 200, 'female above 25,000 in Maharashtra');
assert.equal(esha.net, r2(esha.gross - esha.totalDeductions));
assert.ok(!JSON.stringify(calc.lines).includes('1234567890'), 'run lines do not expose full account numbers');
assert.equal(lineOf(calc.lines, 'u_emp').employee.bankAccountMasked, 'XXXXXX7890');
assert.equal((await ok(PV, 'GET', 'structure', {}, { uid: 'u_emp' })).structure.bankAccount, 'XXXXXX7890');
const identifierViewer = tokenFor('u_bank', ['payroll.view', 'payroll.bank.view']);
assert.equal((await ok(identifierViewer, 'GET', 'structure', {}, { uid: 'u_emp' })).structure.bankAccount, '1234567890');

const omar = lineOf(calc.lines, 'u_other').line;
assert.equal(omar.deductions.find((d: any) => d.code === 'TDS').amount, 1000);
assert.equal(omar.loans[0].amount, 2000);
assert.equal(omar.paidDays, r2(MD - 1.5));
assert.ok(omar.gross < 50000);

const nia = lineOf(calc.lines, 'u_new').line;
assert.equal(nia.paidDays, MD - 10);
assert.equal(lineOf(calc.lines, 'u_low').line.statutory.esicEmployee, 113);

const total = calc.run.totals.net;
assert.equal(total, r2(calc.lines.reduce((n: number, l: any) => n + l.line.net, 0)));

// a manual change needs a note and is kept across recalculation
assert.equal((await call(PM, 'POST', 'set-override', { month: MONTH, uid: 'u_low', lopDelta: 2 })).status, 400);
const ov = await ok(PM, 'POST', 'set-override', { month: MONTH, uid: 'u_low', lopDelta: 2, note: 'unrecorded absence' });
assert.equal(lineOf(ov.lines, 'u_low').line.paidDays, MD - 2);
const again = await ok(PM, 'POST', 'calculate', { month: MONTH });
assert.equal(lineOf(again.lines, 'u_low').line.paidDays, MD - 2, 'override survives recalculation');

// approval needs the total that was reviewed
const net = again.run.totals.net;
assert.equal((await call(PM, 'POST', 'approve', { month: MONTH, expectedNet: net + 100, expectedHash: again.run.contentHash })).status, 409, 'changed figures are refused');
assert.equal((await call(PM, 'POST', 'approve', { month: MONTH, expectedNet: net + 0.01, expectedHash: again.run.contentHash })).status, 409, 'reviewed net must match to the paise');
assert.equal((await call(PV, 'POST', 'approve', { month: MONTH, expectedNet: net, expectedHash: again.run.contentHash })).status, 403);

// employees cannot see a payslip before the run is locked
assert.equal((await call(EMP, 'GET', 'payslip', {}, { month: MONTH })).status, 404);
assert.equal((await ok(EMP, 'GET', 'my-payslips')).items.length, 0);

const approved = await ok(PM, 'POST', 'approve', { month: MONTH, expectedNet: net, expectedHash: again.run.contentHash });
assert.equal(approved.run.status, 'APPROVED');
assert.ok(approved.run.events.some((e: any) => e.action === 'APPROVED'));
assert.equal((await call(PM, 'POST', 'calculate', { month: MONTH })).status, 409, 'approved runs do not recalculate');
assert.equal((await call(PM, 'POST', 'save-adjustment', { uid: 'u_emp', month: MONTH, label: 'Late', amount: 1 })).status, 409, 'no changes once approved');
assert.equal((await call(PM, 'POST', 'delete-run', { month: MONTH })).status, 409);

// reopen, then approve again
await ok(PM, 'POST', 'reopen', { month: MONTH });
assert.equal((await ok(PV, 'GET', 'run', undefined, { month: MONTH })).run.status, 'DRAFT');
await ok(PM, 'POST', 'approve', { month: MONTH, expectedNet: net, expectedHash: again.run.contentHash });

assert.equal((await call(PM, 'POST', 'mark-paid', { month: MONTH })).status, 409, 'lock first');
const loanBefore = (await ok(PV, 'GET', 'loans')).items[0];
assert.equal(loanBefore.balance, 3000);
const locked = await ok(PM, 'POST', 'lock', { month: MONTH });
assert.equal(locked.run.status, 'LOCKED');
const lockedLine = lineOf(again.lines, 'u_emp');
const snapshot = lockedLine.calculationSnapshot;
assert.equal(snapshot.engineVersion, 'monthly-decimal-v1');
assert.equal(snapshot.policyHash, locked.run.policyHash);
const replay = calculateLine({
  settings: locked.run.calculationRules,
  structure: { ...snapshot.structure, amounts: snapshot.salaryAmounts },
  month: MONTH,
  paidDays: lockedLine.inputs.paidDays,
  payDays: lockedLine.inputs.payDays,
  encashDays: lockedLine.inputs.encashDays,
  adjustments: lockedLine.line.adjustments,
  loanRecoveries: lockedLine.line.loans,
  reimbursements: lockedLine.line.reimbursements,
  tds: snapshot.autoTds,
});
assert.equal(replay.net, lockedLine.line.net);
assert.deepEqual(replay.statutory, lockedLine.line.statutory);

const loanAfter = (await ok(PV, 'GET', 'loans')).items[0];
assert.equal(loanAfter.balance, 3000, 'locking does not recover an unpaid loan');
assert.deepEqual(loanAfter.appliedMonths, []);
assert.equal((await call(PM, 'POST', 'reopen', { month: MONTH })).status, 409, 'locked runs stay locked');
assert.equal((await call(PM, 'POST', 'save-adjustment', { uid: 'u_emp', month: MONTH, label: 'x', amount: 1 })).status, 409);

// payslips: own only after reconciliation, never someone else's
assert.equal((await ok(EMP, 'GET', 'my-payslips')).items.length, 0);
assert.equal((await call(EMP, 'GET', 'payslip', {}, { month: MONTH })).status, 404);
assert.equal((await call(PM, 'POST', 'mark-paid', { month: MONTH })).status, 409, 'cannot bypass bank batch');
const batch = await ok(PM, 'POST', 'payment-create', { month: MONTH });
for (const i of batch.payment.instructions) await ok(PM, 'POST', 'payment-mark', { month: MONTH, uid: i.uid, status: 'PAID', ref: 'UTR-' + i.uid });
const paid = await ok(PM, 'POST', 'payment-close', { month: MONTH, paidOn: nextMonthStart });
assert.equal(paid.run.status, 'PAID');
assert.equal((await ok(PV,'GET','loans')).items[0].balance,1000,'reconciliation settles the recovery');
const mine = await ok(EMP, 'GET', 'my-payslips');
assert.equal(mine.items.length, 1);
assert.equal(mine.items[0].net, esha.net);
const slip = await ok(EMP, 'GET', 'payslip', undefined, { month: MONTH });
assert.equal(slip.line.net, esha.net);
assert.equal(slip.company.legalName, 'Acme Ltd');
const liveLineRef = fdb.collection('payrollRunLines').doc(`${CID}__${MONTH}__u_emp`);
const archivedFixture = (await liveLineRef.get()).data()!;
await liveLineRef.update({ line: { ...archivedFixture.line, net: 1 } });
assert.equal((await ok(EMP, 'GET', 'payslip', {}, { month: MONTH })).line.net, slip.line.net,
  'paid payslips use the integrity-checked archive');
await liveLineRef.set(archivedFixture);
assert.equal((await call(EMP, 'GET', 'payslip', {}, { month: MONTH, uid: 'u_other' })).status, 403, 'cannot read a colleague payslip');
assert.equal((await call(OTHER, 'GET', 'payslip', {}, { month: MONTH, uid: 'u_emp' })).status, 403);
assert.equal((await call(tokenFor('u_none'), 'GET', 'payslip', {}, { month: MONTH })).status, 404, 'no line for a person outside the run');
assert.equal((await ok(PV, 'GET', 'payslip', undefined, { month: MONTH, uid: 'u_other' })).line.loans.length, 1, 'payroll viewer can open any payslip');
assert.equal((await ok(LOW, 'GET', 'my-payslips')).items.length, 1);

// exports
const bank = await ok(PM, 'GET', 'export', undefined, { month: MONTH, kind: 'bank' });
assert.ok(bank.rows.some((r: any[]) => r[3] === '1234567890'), 'bank file carries the full account number');
assert.equal((await ok(PM, 'GET', 'export', undefined, { month: MONTH, kind: 'pf' })).rows.length >= 3, true);
assert.equal((await ok(PM, 'GET', 'export', undefined, { month: MONTH, kind: 'register' })).rows.length, 4);
assert.equal((await call(PM, 'GET', 'export', {}, { month: MONTH, kind: 'nope' })).status, 400);


assert.equal((await ok(EMP, 'GET', 'payslip', undefined, { month: MONTH })).paidOn, nextMonthStart);

// ---------------------------------------------------------------- next month: loan recovery continues, current month needs force
const NEXT = nextMonthStart.slice(0, 7);
const c2 = await ok(PM, 'POST', 'calculate', { month: NEXT });
assert.equal(lineOf(c2.lines, 'u_other').line.loans[0].amount, 1000, 'last instalment is the remaining balance');
assert.ok(c2.run.warnings.some((w: string) => w.includes('has not ended')));
assert.equal((await call(PM, 'POST', 'approve', { month: NEXT, expectedHash: c2.run.contentHash, expectedNet: c2.run.totals.net })).status, 409, 'month not over');
await ok(PM, 'POST', 'approve', { month: NEXT, expectedHash: c2.run.contentHash, expectedNet: c2.run.totals.net, force: true });
await ok(PM, 'POST', 'lock', { month: NEXT });
assert.equal((await ok(PV, 'GET', 'loans')).items[0].active, true, 'locked payroll has not recovered the final instalment');
const nextBatch=await ok(PM,'POST','payment-create',{month:NEXT});
for(const i of nextBatch.payment.instructions) await ok(PM,'POST','payment-mark',{month:NEXT,uid:i.uid,status:'PAID',ref:'NEXT-'+i.uid});
await ok(PM,'POST','payment-close',{month:NEXT});
assert.equal((await ok(PV,'GET','loans')).items[0].active,false,'reconciled loan closes itself');
assert.equal((await ok(PV, 'GET', 'runs')).items.length, 2);

// a draft can be deleted
const M3 = addDays(nextMonthStart.slice(0, 8) + '01', 40).slice(0, 7);
await ok(PM, 'POST', 'calculate', { month: M3 });
await ok(PM, 'POST', 'delete-run', { month: M3 });
assert.equal((await ok(PV, 'GET', 'run', undefined, { month: M3 })).run, null);

// a deduction larger than pay blocks approval
fdb.seed('payrollAdjustments', 'big', { companyId: CID, uid: 'u_low', month: M3, kind: 'DEDUCTION', label: 'Recovery', amount: 999999, by: 'x', createdAt: 'x' });
const bad = await ok(PM, 'POST', 'calculate', { month: M3 });
assert.equal(lineOf(bad.lines, 'u_low').line.blocking, true);
assert.equal((await call(PM, 'POST', 'approve', { month: M3, expectedHash: bad.run.contentHash, expectedNet: bad.run.totals.net, force: true })).status, 409);

// settings validation
const badSettings = await call(PM, 'POST', 'save-settings', { settings: { components: [{ id: 'a', code: 'A', name: 'A', kind: 'EARNING' }], ctcTemplate: [{ componentId: 'a', mode: 'BALANCE' }, { componentId: 'a', mode: 'BALANCE' }] } });
assert.equal(badSettings.status, 400);
assert.equal((await call(PM, 'GET', 'nope')).status, 404);

// HRBP reports use the allocation captured on the paid run and reconcile to total employer cost.
assert.equal((await call(EMP, 'GET', 'analytics', {}, { month: MONTH })).status, 403);
const analyst = tokenFor('u_analyst', ['payroll.analytics']);
assert.equal((await call(analyst, 'GET', 'run', {}, { month: MONTH })).status, 403);
const limitedAnalytics = await ok(analyst, 'GET', 'analytics', {}, { month: MONTH });
assert.ok(!limitedAnalytics.projects.some((row: any) => row.id === 'project-1'), 'aggregate-only roles cannot read single-person groups');
const analytics = await ok(PV, 'GET', 'analytics', {}, { month: MONTH });
assert.equal(limitedAnalytics.operations, null, 'aggregate analytics access excludes operational registers');
assert.equal(analytics.operations.settlements.length, 3);
const caseWorker = tokenFor('u_case', ['payroll.query.resolve']);
assert.equal((await call(caseWorker, 'GET', 'structures')).status, 403);
assert.equal((await ok(caseWorker, 'GET', 'queries', {}, { scope: 'queue' })).items[0].id, query.id);
assert.ok(analytics.projects.some((row: any) => row.id === 'project-1' && row.employerCost > 0));
assert.equal(r2(analytics.projects.reduce((sum: number, row: any) => sum + row.employerCost, 0)), paid.run.totals.employerCost);
await fdb.collection('hrbpItems').doc('allocation-1').update({ pct: 100 });
assert.deepEqual((await ok(PV, 'GET', 'analytics', {}, { month: MONTH })).projects, analytics.projects);

// Replay from the immutable version even when the active salary is different.
assert.ok(paid.run.calculationVersionId);
const reviewer = tokenFor('u_fin', ['payroll.view']);
fdb.seed('payrollControls', CID, { companyId: CID, chain: { finance: ['u_fin'] } });
const source = await ok(PV, 'GET', 'historical-source', {}, { month: MONTH, uid: 'u_emp' });
const basic = source.components.find((component: any) => component.isBasic).id;
const linkedDate = Object.keys(source.payableByDate).find((day) => source.payableByDate[day] >= 1);
assert.ok(linkedDate);
const replayRequest = { month: MONTH, uid: 'u_emp', change: {
  salary: { [basic]: source.amounts[basic] + 1500 }, attendance: [{ date: linkedDate, fraction: 0.9 }],
} };
assert.equal((await call(EMP, 'GET', 'historical-source', {}, { month: MONTH, uid: 'u_emp' })).status, 403);
assert.equal((await call(PM, 'GET', 'historical-source', {}, { month: M3, uid: 'u_emp' })).status, 409);
const historical = (await ok(PM, 'POST', 'historical-preview', replayRequest)).preview;
assert.equal(historical.original.net, slip.line.net);
assert.ok(historical.report.gross > 0);
assert.ok(historical.report.statutory.pfWage > 0);
const datedSource = await ok(PV, 'GET', 'historical-source', {}, { month: MONTH, uid: 'u_other' });
const paidDate = Object.keys(datedSource.payableByDate).find((day) => datedSource.payableByDate[day] > 0);
assert.ok(paidDate, 'historical attendance has a paid date to correct');
const attendance = (await ok(PM, 'POST', 'historical-preview', {
  month: MONTH, uid: 'u_other', change: { attendance: [{ date: paidDate, fraction: 0 }] },
})).preview;
assert.ok(attendance.report.gross < 0);
assert.ok(attendance.report.net < 0);
const submitted = await ok(PM, 'POST', 'historical-propose', { ...replayRequest, hash: historical.hash, evidence: 'Approved original salary evidence' });
assert.equal((await call(PM, 'POST', 'historical-propose', { ...replayRequest, hash: historical.hash, evidence: 'Duplicate' })).status, 409);
const review = { id: submitted.id, status: 'REVIEWED', hash: historical.hash, note: 'Reconciled with original payroll' };
assert.equal((await call(PM, 'POST', 'historical-review', review)).status, 403);
await ok(reviewer, 'POST', 'historical-review', review);
assert.equal((await ok(PV, 'GET', 'historical-payroll', {}, { month: MONTH })).records[0].status, 'REVIEWED');
assert.deepEqual((await ok(EMP, 'GET', 'payslip', {}, { month: MONTH })).line, slip.line);
const postingMonth = addDays(`${M3}-01`, 40).slice(0, 7);
await ok(PM, 'POST', 'save-accounting-mapping', { ledgers: { historicalPayrollClearing: 'Prior-period payroll clearing' } });
const postingDraft = (await ok(PM, 'POST', 'calculate', { month: postingMonth })).run;
fdb.seed('leavePayrollInputs', 'linked-leave-correction', {
  id: 'linked-leave-correction', companyId: CID, uid: 'u_emp', sourceMonth: MONTH, applyMonth: postingMonth,
  affectedDates: [linkedDate], lopDelta: 0.1, status: 'PENDING',
});
const posting = { id: submitted.id, hash: historical.hash, postingMonth, accountingReference: 'Journal 42', statutoryReference: 'Finance disposition 42' };
assert.equal((await call(PM, 'POST', 'historical-post', posting)).status, 403);
assert.equal((await call(reviewer, 'POST', 'historical-post', { ...posting, statutoryReference: '' })).status, 400);
await ok(reviewer, 'POST', 'historical-post', posting);
await ok(reviewer, 'POST', 'historical-post', posting);
await ok(reviewer, 'POST', 'historical-unschedule', { ...posting, reason: 'Check destination period' });
await ok(reviewer, 'POST', 'historical-post', posting);
const withCorrection = (await ok(PM, 'POST', 'calculate', { month: postingMonth })).run;
assert.equal(withCorrection.totals.net, r2(postingDraft.totals.net + historical.report.net));
assert.equal(withCorrection.totals.gross, postingDraft.totals.gross);
assert.equal(withCorrection.totals.pfEmployee, postingDraft.totals.pfEmployee);
await ok(PM, 'POST', 'approve', { month: postingMonth, expectedNet: withCorrection.totals.net, expectedHash: withCorrection.contentHash, force: true });
await ok(PM, 'POST', 'lock', { month: postingMonth });
assert.equal((await call(reviewer, 'POST', 'historical-unschedule', { ...posting, reason: 'Locked' })).status, 409);
const journal = (await ok(PM, 'GET', 'accounting-export', {}, { month: postingMonth, format: 'preview' })).journal;
assert.equal(journal.balanced, true);
assert.ok(journal.entries.some((entry: any) => entry.key === 'historicalPayrollClearing' && entry.debit === historical.report.net));
const correctionBatch = await ok(PM, 'POST', 'payment-create', { month: postingMonth });
for (const instruction of correctionBatch.payment.instructions) {
  await ok(PM, 'POST', 'payment-mark', { month: postingMonth, uid: instruction.uid, status: 'PAID', ref: 'RETRO-' + instruction.uid });
}
await ok(PM, 'POST', 'payment-close', { month: postingMonth });
const posted = (await ok(PV, 'GET', 'historical-payroll', {}, { month: MONTH })).records[0];
assert.equal(posted.status, 'POSTED');
assert.equal((await fdb.collection('leavePayrollInputs').doc('linked-leave-correction').get()).get('status'), 'APPLIED');
const adjustedSlip = await ok(EMP, 'GET', 'payslip', {}, { month: postingMonth });
assert.equal(adjustedSlip.line.historicalMovements[0].amount, historical.report.net);
assert.deepEqual((await ok(EMP, 'GET', 'payslip', {}, { month: MONTH })).line, slip.line);
const archived = fdb.collection('payrollCalculationVersionLines').doc(`${paid.run.calculationVersionId}__u_emp`);
const archivedRow = (await archived.get()).data()!;
await archived.set({ ...archivedRow, snapshot: { ...archivedRow.snapshot, line: { ...archivedRow.snapshot.line, gross: 0 } } });
assert.equal((await call(PM, 'POST', 'historical-preview', replayRequest)).status, 409, 'a tampered archive cannot be replayed');

// All 15 blank templates enter the existing Document Governance review queue.
const documentCreator = tokenFor('u_doc', ['payroll.manage', 'doc.create']);
const dates = { effective: istToday(), reviewDue: addDays(istToday(), 365) };
assert.equal((await call(PM, 'POST', 'payroll-documents', dates)).status, 403);
assert.equal((await ok(documentCreator, 'POST', 'payroll-documents', dates)).created, 15);
assert.equal((await ok(documentCreator, 'POST', 'payroll-documents', dates)).created, 0);
const templateList = (await ok(PV, 'GET', 'payroll-documents')).templates;
assert.equal(templateList.length, 15);
assert.ok(templateList.every((entry: any) => entry.status === 'IN_REVIEW'));
const template = (await fdb.collection('versions').doc(`${CID}__HR-PAY-DOC-010__1_0`).get()).data()!;
assert.equal(template.documentMasterId, `${CID}__HR-PAY-DOC-010`);
assert.ok(!template.rawContent.includes('1234567890'));
assert.equal(template.contentHash, calculateSha256(template.rawContent));

// Native workflow receipts are tenant-scoped, deduplicated, and exclude salary data.
const workflows = await ok(PV, 'GET', 'automation', {}, { month: MONTH });
assert.equal(workflows.workflows.length, 20);
const event = { workflow: 'PAY-WF-004', eventId: 'calendar-test-1', month: MONTH };
const releaseEvent = { month: MONTH, workflow: 'PAY-WF-014', eventId: 'verify-paid-payslips' };
const releaseReceipt = await ok(PV, 'POST', 'automation', releaseEvent);
assert.deepEqual(releaseReceipt.outcome, { released: true, payslips: paid.run.totals.headcount });
assert.equal((await call(EMP, 'POST', 'automation', releaseEvent)).status, 403);
const firstEvent = await ok(PV, 'POST', 'automation', event);
assert.deepEqual(await ok(PV, 'POST', 'automation', event), firstEvent);
assert.equal((await call(PV, 'POST', 'automation', { ...event, month: NEXT })).status, 409);
assert.equal((await call(PM, 'POST', 'automation', event)).status, 409);
assert.equal((await call(EMP, 'POST', 'automation', event)).status, 403);
assert.equal((await call(PV, 'POST', 'automation', { ...event, workflow: 'PAY-WF-009' })).status, 403);
assert.equal((await call(PM, 'POST', 'automation', { ...event, workflow: 'PAY-WF-009' })).status, 409, 'legacy tenants cannot automate writes');
assert.ok(!JSON.stringify(firstEvent).includes('1234567890'));
fdb.seed('companies', CID, { name: 'Acme Ltd', status: 'ACTIVE' });
fdb.seed('payrollControls', CID, { companyId: CID, calendar: { enabled: true, cutoffDay: 2, payDay: 5 } });
assert.equal((await runPayrollCalendarAll(istToday())).refreshed, 1);
await runPayrollCalendarAll(istToday());
const receiptList = (await ok(PV, 'GET', 'automation', {}, { month: MONTH })).receipts;
assert.equal(receiptList.filter((entry: any) => entry.eventId === event.eventId).length, 1);
assert.equal(receiptList.filter((entry: any) => entry.eventId === `calendar-${istToday()}`).length, 1);
assert.equal(receiptList.find((entry: any) => entry.eventId === `calendar-${istToday()}`).outcome.stage, 'PAID');

const ownHistory = await ok(EMP, 'GET', 'my-salary-history', {}, { uid: 'u_other' });
assert.ok(ownHistory.records.length > 0);
assert.ok(ownHistory.records.every((entry: any) => !('uid' in entry) && !('note' in entry)));
assert.ok(fdb.all('payrollGovernance').some((entry: any) => entry.action === 'payslip-access' && entry.actorUid === 'u_emp' && entry.outcome === '200'));
assert.ok(fdb.all('payrollGovernance').some((entry: any) => entry.action === 'payslip-access' && entry.actorUid === 'u_emp' && entry.outcome === '403'));

const olderPeriod = addDays(`${MONTH}-01`, -1).slice(0, 7);
fdb.seed('payrollRuns', `${CID}__${olderPeriod}`, { ...paid.run, month: olderPeriod, totals: { ...paid.run.totals, gross: 100000 } });
const forecastReport = await ok(PV, 'GET', 'analytics', {}, { month: NEXT });
assert.equal(forecastReport.forecast.periods.length, 3);
assert.equal(forecastReport.forecast.gross, r2((forecastReport.totals.gross + paid.run.totals.gross + 100000) / 3));
assert.ok(forecastReport.operational);
assert.equal((await ok(analyst, 'GET', 'analytics', {}, { month: NEXT })).operational, null);

// Independently approved backdated salary revisions must reconcile the original payroll before application.
const revisedSource = await ok(PV, 'GET', 'historical-source', {}, { month: postingMonth, uid: 'u_other' });
const effectiveFrom = `${postingMonth}-16`;
const revisionTarget = addDays(`${postingMonth}-01`, 40).slice(0, 7);
fdb.seed('payrollGovernance', `${CID}__POLICY__revision-test`, {
  companyId: CID, kind: 'POLICY', status: 'APPROVED', effectiveMonth: revisionTarget, settings: paid.run.calculationRules,
});
fdb.seed('payrollControls', CID, { companyId: CID, chain: { finance: ['u_fin'] } });
const revision = await ok(PM, 'POST', 'save-revision', {
  uid: 'u_other', effectiveFrom, amounts: { ...revisedSource.amounts, [basic]: revisedSource.amounts[basic] + 1000 },
  note: 'Approved backdated increase',
});
const revisionReplay = { month: postingMonth, uid: 'u_other', change: { revisionId: revision.id } };
assert.equal((await call(PM, 'POST', 'historical-preview', revisionReplay)).status, 409);
await ok(reviewer, 'POST', 'decide-revision', { id: revision.id, decision: 'APPROVE', note: 'Reviewed compensation approval' });
assert.equal((await call(PM, 'POST', 'apply-revisions', { month: revisionTarget })).status, 409);
const revisionPreview = (await ok(PM, 'POST', 'historical-preview', revisionReplay)).preview;
assert.equal(revisionPreview.revisionId, revision.id);
assert.ok(revisionPreview.report.gross > 0 && revisionPreview.report.gross < 1000, 'the archived attendance weights the mid-month increase');
const proposal = await ok(PM, 'POST', 'historical-propose', { ...revisionReplay, hash: revisionPreview.hash, evidence: 'Approved revision' });
await ok(reviewer, 'POST', 'historical-review', { id: proposal.id, hash: revisionPreview.hash, status: 'REVIEWED', note: 'Reviewed archived inputs' });
await ok(reviewer, 'POST', 'historical-post', { id: proposal.id, hash: revisionPreview.hash, postingMonth: revisionTarget, accountingReference: 'Journal 81', statutoryReference: 'Disposition 81' });
assert.equal((await call(PM, 'POST', 'cancel-revision', { id: revision.id })).status, 409);
const appliedRevision = await ok(PM, 'POST', 'apply-revisions', { month: revisionTarget });
assert.equal(appliedRevision.items[0].arrearsTotal, revisionPreview.report.net);
assert.equal((await fdb.collection('payrollRevisions').doc(revision.id).get()).get('status'), 'APPLIED');
assert.equal((await call(reviewer, 'POST', 'historical-unschedule', { id: proposal.id, hash: revisionPreview.hash, reason: 'Test applied revision' })).status, 409);
assert.equal(fdb.all('payrollAdjustments').filter((entry) => entry.month === revisionTarget && entry.source === 'REVISION').length, 0);

console.log('payroll api tests passed');
