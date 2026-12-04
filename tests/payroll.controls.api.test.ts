import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeLeave } from '../api/_lib/leaveApi.ts';
import { routePayroll } from '../api/_lib/payrollApi.ts';
import { addDays, istToday } from '../shared/leaveEngine.ts';
import { PARITY_FIELDS, payrollParityRow } from '../shared/payrollParity.ts';
import { r2 } from '../shared/payrollEngine.ts';

const fdb = new FakeFirestore();
__useFakeAdmin({
  db: fdb,
  auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) },
});

const CID = 'c1';
const tokenFor = (uid: string, perms: string[] = [], adm = false) =>
  ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid: CID, cs: 'ACTIVE', perms, adm })).toString('base64')}` });
const ADM = tokenFor('u_adm', ['payroll.manage'], true);
const H2 = tokenFor('u_h2', ['payroll.view']);
const FIN = tokenFor('u_fin', ['payroll.view']);
const SIG = tokenFor('u_sig', ['payroll.view']);
const REL = tokenFor('u_rel', ['payroll.manage']);
const HR = tokenFor('u_hr', ['leave.manage', 'leave.report']);
const PM = tokenFor('u_pm', ['payroll.manage']);
const PV = tokenFor('u_pv', ['payroll.view']);
const EMP = tokenFor('u_emp');
const OTHER = tokenFor('u_other');
const LOW = tokenFor('u_low');
const MGR = tokenFor('u_mgr');
const STRANGER = tokenFor('u_stranger');

const CUR = istToday().slice(0, 7);
const M2 = addDays(`${CUR}-01`, -1).slice(0, 7);
const M1 = addDays(`${M2}-01`, -1).slice(0, 7);

fdb.seed('companies', CID, { name: 'Acme Ltd' });
for (const [uid, name] of [['u_hr', 'Hema HR'], ['u_pm', 'Pia Payroll'], ['u_pv', 'Vik Viewer'], ['u_emp', 'Esha Employee'], ['u_other', 'Omar Other'],
  ['u_low', 'Lal Low'], ['u_mgr', 'Mira Manager'], ['u_stranger', 'Sam Stranger'], ['u_adm', 'Ada Admin'], ['u_h2', 'Hal HR'], ['u_fin', 'Fin Fay'], ['u_sig', 'Sig Sam'], ['u_rel', 'Rel Ray']]) {
  fdb.seed('employees', uid, { companyId: CID, authUid: uid, name, email: `${uid}@acme.com`, active: true, createdAt: '2020-01-01T00:00:00Z', departmentName: 'Ops', empId: uid.toUpperCase() });
}

const call = (headers: any, method: string, action: string, body: any = {}, query: any = {}) => routePayroll({ method, action, headers, body, query });
const ok = async (headers: any, method: string, action: string, body?: any, query?: any) => {
  const r = await call(headers, method, action, body, query);
  assert.equal(r.status, 200, `${action}: ${JSON.stringify(r.json)}`);
  return r.json;
};
const lcall = (headers: any, method: string, action: string, body: any = {}) => routeLeave({ method, action, headers, body, query: {}, ip: '1.2.3.4' });
const lineOf = (lines: any[], uid: string) => lines.find((l) => l.uid === uid);

// ---------------------------------------------------------------- setup
await lcall(HR, 'POST', 'apply-starter', { yearStartMonth: 4 });
await lcall(HR, 'POST', 'save-profiles', { profiles: [
  { uid: 'u_emp', joinDate: '2020-01-01', gender: 'F', managerUid: 'u_mgr' }, { uid: 'u_other', joinDate: '2020-01-01', managerUid: 'u_mgr' },
  { uid: 'u_low', joinDate: '2020-01-01' }, { uid: 'u_mgr', joinDate: '2019-01-01' },
] });
await ok(PM, 'POST', 'apply-starter');
const split = await ok(PM, 'POST', 'split-ctc', { annualCtc: 600000 });
await ok(PM, 'POST', 'save-structure', { uid: 'u_emp', amounts: split.amounts, annualCtc: 600000, state: 'Maharashtra', pan: 'ABCDE1234F' });
await ok(PM, 'POST', 'import-structures', { rows: [
  { email: 'u_other@acme.com', BASIC: '30000', HRA: '12000', SPL: '8000', state: 'Maharashtra', TDS: '1000' },
  { email: 'u_low@acme.com', BASIC: '9000', HRA: '3000', SPL: '3000', state: 'Maharashtra' },
] });
const runMonth = async (month: string) => {
  const c = await ok(PM, 'POST', 'calculate', { month });
  await ok(PM, 'POST', 'approve', { month, expectedNet: c.run.totals.net });
  await ok(PM, 'POST', 'lock', { month });
  return c;
};


// ================================================================ controls
await ok(PM, 'POST', 'calculate', { month: M1 });
let st = await ok(PM, 'GET', 'approval-state', {}, { month: M1 });
assert.equal(st.enabled, false, 'chain off by default');

// only an admin can change controls
assert.equal((await call(PM, 'POST', 'save-controls', { controls: { chain: { enabled: true } } })).status, 403);
assert.equal((await call(ADM, 'POST', 'save-controls', { controls: { chain: { enabled: true, hr: ['u_h2'], finance: [], signatory: [] } } })).status, 400, 'all steps need people');
await ok(ADM, 'POST', 'save-controls', { controls: {
  chain: { enabled: true, hr: ['u_h2'], finance: ['u_fin'], signatory: ['u_sig'] }, sod: { enabled: true },
  calendar: { enabled: true, cutoffDay: 3, payDay: 7, requireFreeze: true },
  entity: { pfRegNo: 'MH/123', bankName: 'HDFC', bankAccount: '50100123456', bankIfsc: 'hdfc0001234' },
} });
assert.equal((await ok(PV, 'GET', 'controls')).controls.entity.bankIfsc, 'HDFC0001234');

// the single-step approve is closed once the chain is on
assert.equal((await call(PM, 'POST', 'approve', { month: M1 })).status, 409);

// freeze is needed before HR can verify
st = await ok(H2, 'GET', 'approval-state', {}, { month: M1 });
assert.equal(st.next, 'HR');
const hash0 = st.hash;
assert.equal((await call(H2, 'POST', 'approval-step', { month: M1, step: 'HR', expectedHash: hash0 })).status, 409, 'freeze first');
assert.equal((await call(PM, 'POST', 'period-unfreeze', { month: M1, reason: 'x' })).json.already, true);
await ok(PM, 'POST', 'period-freeze', { month: M1 });
assert.equal((await ok(PV, 'GET', 'calendar', {}, { month: M1 })).status, 'FROZEN');

// inputs are refused while frozen
assert.equal((await call(PM, 'POST', 'save-adjustment', { month: M1, uid: 'u_emp', kind: 'EARNING', label: 'Bonus', amount: 500 })).status, 409, 'frozen inputs');

// wrong person / wrong order / stale hash
assert.equal((await call(FIN, 'POST', 'approval-step', { month: M1, step: 'FINANCE', expectedHash: hash0 })).status, 403, 'order');
assert.equal((await call(PM, 'POST', 'approval-step', { month: M1, step: 'HR', expectedHash: hash0 })).status, 403, 'not an approver');
assert.equal((await call(H2, 'POST', 'approval-step', { month: M1, step: 'HR', expectedHash: 'bad' })).status, 409, 'stale hash');
const s1 = await ok(H2, 'POST', 'approval-step', { month: M1, step: 'HR', expectedHash: hash0, force: true });
assert.equal(s1.next, 'FINANCE');
assert.equal((await call(H2, 'POST', 'approval-step', { month: M1, step: 'FINANCE', expectedHash: hash0 })).status, 403, 'same person cannot do two steps');

// unfreezing wipes the approvals and needs a reason
assert.equal((await call(PM, 'POST', 'period-unfreeze', { month: M1 })).status, 400);
await ok(PM, 'POST', 'period-unfreeze', { month: M1, reason: 'Late bonus' });
st = await ok(H2, 'GET', 'approval-state', {}, { month: M1 });
assert.equal(st.next, 'HR', 'approvals cleared');
await ok(PM, 'POST', 'save-adjustment', { month: M1, uid: 'u_emp', kind: 'EARNING', label: 'Bonus', amount: 500 });
await ok(PM, 'POST', 'calculate', { month: M1 });
st = await ok(H2, 'GET', 'approval-state', {}, { month: M1 });
assert.notEqual(st.hash, hash0, 'figures changed, so the fingerprint changed');
await ok(PM, 'POST', 'period-freeze', { month: M1 });
const h = st.hash;
await ok(H2, 'POST', 'approval-step', { month: M1, step: 'HR', expectedHash: h, force: true });
await ok(FIN, 'POST', 'approval-step', { month: M1, step: 'FINANCE', expectedHash: h });
const last = await ok(SIG, 'POST', 'approval-step', { month: M1, step: 'SIGNATORY', expectedHash: h });
assert.equal(last.complete, true);
assert.equal(last.run.status, 'APPROVED');
await ok(PM, 'POST', 'lock', { month: M1 });

// ---------------------------------------------------------------- payments
assert.equal((await call(REL, 'POST', 'mark-paid', { month: M1 })).status, 409, 'payment batch is mandatory');
assert.equal((await call(PM, 'POST', 'payment-submit', { month: M1 })).status, 409, 'prepare first');
const made = await ok(PM, 'POST', 'payment-create', { month: M1 });
assert.ok(made.payment.instructions.length >= 3);
const blocked = made.payment.instructions.filter((i: any) => i.status === 'BLOCKED');
assert.ok(blocked.length >= 1, 'people without bank details are blocked');
assert.equal(made.payment.debit.ifsc, 'HDFC0001234');
assert.equal((await ok(PM, 'POST', 'payment-create', { month: M1 })).existed, true);

// the maker of the run cannot release the money; a different person can
assert.equal((await call(PM, 'POST', 'payment-submit', { month: M1 })).status, 403, 'maker cannot release');
// nothing ready yet because everyone is blocked
assert.equal((await call(REL, 'POST', 'payment-submit', { month: M1 })).status, 409);
assert.equal((await call(REL, 'POST', 'mark-paid', { month: M1 })).status, 409, 'bank batch is open');

// fix a person's bank details, retry, submit
await ok(PM, 'POST', 'save-structure', { uid: 'u_emp', amounts: (await ok(PM, 'GET', 'structure', {}, { uid: 'u_emp' })).structure.amounts, annualCtc: 600000, state: 'Maharashtra', pan: 'ABCDE1234F', bankName: 'ICICI', bankAccount: '123456789012', ifsc: 'ICIC0000001' });
const retry = await ok(REL, 'POST', 'payment-retry', { month: M1 });
assert.equal(retry.retried, 1);
const sub = await ok(REL, 'POST', 'payment-submit', { month: M1, ref: 'BATCH-1' });
assert.equal(sub.payment.summary.by.SUBMITTED.count, 1);
assert.equal((await call(PV, 'GET', 'payment-export', {}, { month: M1 })).status, 403, 'bank export requires management permission');
const exp = await ok(REL, 'GET', 'payment-export', {}, { month: M1 });
assert.equal(exp.rows.length, 1);
assert.equal(exp.rows[0][3], '123456789012', 'export uses bank details recorded at retry');
assert.ok(!JSON.stringify(sub.payment).includes('123456789012'), 'payment view never exposes the full account snapshot');
await ok(PM, 'POST', 'save-structure', { uid: 'u_emp', amounts: (await ok(PM, 'GET', 'structure', {}, { uid: 'u_emp' })).structure.amounts, annualCtc: 600000, state: 'Maharashtra', pan: 'ABCDE1234F', bankName: 'ICICI', bankAccount: '999999999012', ifsc: 'ICIC0000001' });
const frozenExport = await ok(REL, 'GET', 'payment-export', {}, { month: M1 });
assert.equal(frozenExport.rows[0][3], '123456789012', 'salary account edits cannot redirect an already prepared batch');
const missingRef = await ok(REL, 'POST', 'payment-import', { month: M1, csv: `Employee ID,Status,Reference\n${made.payment.instructions.find((i: any) => i.uid === 'u_emp').empId},PAID,\n` });
assert.equal(missingRef.updated, 0, 'bank import cannot mark paid without a reference');

// the bank answers: one fails, so it cannot be closed
const emp1 = made.payment.instructions.find((i: any) => i.uid === 'u_emp');
const resp = await ok(REL, 'POST', 'payment-import', { month: M1, csv: `Employee ID,Status,Reference,Reason\n${emp1.empId},FAILED,,Account closed\nZZZ,PAID,U1,\n` });
assert.equal(resp.updated, 1);
assert.deepEqual(resp.unknownEmployees, ['ZZZ']);
const bankExceptions = (await ok(PV, 'GET', 'governance', {}, { month: M1 })).exceptionRegister;
assert.equal(bankExceptions.filter((entry: any) => entry.source === 'Bank reconciliation').length, 1);
assert.ok(!JSON.stringify(bankExceptions).includes('Account closed'), 'the register does not copy private bank failure details');
assert.equal((await call(REL, 'POST', 'payment-close', { month: M1 })).status, 409, 'not everything is paid');
assert.equal((await call(REL, 'POST', 'payment-mark', { month: M1, uid: 'u_emp', status: 'PAID' })).status, 400, 'a reference is needed');
await ok(REL, 'POST', 'payment-mark', { month: M1, uid: 'u_emp', status: 'PAID', ref: 'UTR1' });
for (const i of made.payment.instructions.filter((x: any) => x.uid !== 'u_emp')) {
  await ok(REL, 'POST', 'payment-mark', { month: M1, uid: i.uid, status: 'PAID', ref: 'MANUAL' });
}
const closed = await ok(REL, 'POST', 'payment-close', { month: M1, paidOn: `${M1}-28` });
assert.equal(closed.run.status, 'PAID');
assert.equal(closed.payment.status, 'CLOSED');

// ---------------------------------------------------------------- salary versions
const vers = await ok(PV, 'GET', 'salary-versions', {}, { uid: 'u_emp' });
assert.equal(vers.versions.length, 1, 'a bank-detail edit is not a salary change');
const cur = (await ok(PM, 'GET', 'structure', {}, { uid: 'u_emp' })).structure;
const bumped = { ...cur.amounts, [Object.keys(cur.amounts)[0]]: cur.amounts[Object.keys(cur.amounts)[0]] + 1000 };
await ok(PM, 'POST', 'save-structure', { uid: 'u_emp', amounts: bumped, annualCtc: 700000, state: 'Maharashtra', effectiveFrom: `${CUR}-01` });
const vers2 = await ok(PV, 'GET', 'salary-versions', {}, { uid: 'u_emp', asOf: `${M1}-15` });
assert.equal(vers2.versions.length, 2);
assert.equal(vers2.asOf.version.annualCtc, 600000, 'as of last month, the old salary applies');
assert.ok(vers.versions.every((v: any) => v.gross > 0));

// ---------------------------------------------------------------- cost centres
assert.equal((await call(PM, 'POST', 'save-cost-centres', { items: [{ name: 'Sales' }, { name: 'sales' }] })).status, 400, 'duplicate');
await ok(PM, 'POST', 'save-cost-centres', { items: [{ name: 'Sales' }, { name: 'Support' }] });
assert.equal((await call(PM, 'POST', 'save-cost-allocation', { uid: 'u_emp', rows: [{ costCentreId: 'sales', pct: 60 }, { costCentreId: 'support', pct: 30 }] })).status, 400, 'must add to 100');
await ok(PM, 'POST', 'save-cost-allocation', { uid: 'u_emp', rows: [{ costCentreId: 'sales', pct: 60 }, { costCentreId: 'support', pct: 40 }] });
assert.equal((await call(PM, 'POST', 'save-cost-centres', { items: [{ name: 'Support' }] })).status, 409, 'cannot drop a used centre');
const rep = await ok(PV, 'GET', 'cost-report', {}, { month: M1 });
const sales = rep.rows.find((r: any) => r.id === 'sales');
const support = rep.rows.find((r: any) => r.id === 'support');
const lines = (await ok(PV, 'GET', 'run', {}, { month: M1 })).lines;
const emp = lineOf(lines, 'u_emp');
assert.ok(sales && support);
assert.equal(r2(sales.gross + support.gross), emp.line.gross, 'split adds back to the whole, to the paisa');
assert.ok(rep.rows.find((r: any) => r.id === '__none'), 'people without an allocation are shown, not hidden');

// Freeze the accounting journal and require a separate reviewer to reconcile the posted total.
await ok(PM, 'POST', 'save-accounting-mapping', { ledgers: {}, company: 'Acme Test' });
const journal = (await ok(PM, 'POST', 'accounting-prepare', { month: M1 })).record;
await ok(PM, 'POST', 'save-accounting-mapping', { company: 'Different Test Company' });
const exported = await ok(PV, 'GET', 'accounting-export', {}, { month: M1, format: 'tally' });
assert.ok(exported.text.includes('Acme Test'));
assert.ok(!exported.text.includes('Different Test Company'));
const acknowledgement = {
  month: M1, expectedHash: journal.hash, system: 'TALLY', reference: 'JV-123',
  amount: journal.journal.debit, evidence: 'Matched ledger export',
};
assert.equal((await call(PM, 'POST', 'accounting-acknowledge', acknowledgement)).status, 403);
assert.equal((await call(FIN, 'POST', 'accounting-acknowledge', { ...acknowledgement, amount: acknowledgement.amount + 1 })).status, 409);
const recorded = await ok(FIN, 'POST', 'accounting-acknowledge', acknowledgement);
assert.equal(recorded.record.acknowledgement.reference, 'JV-123');

const statutory = await ok(PV, 'GET', 'statutory-dues', {}, { month: M1 });
const pf = statutory.rows.find((row: any) => row.authority === 'PF');
const receipt = { month: M1, authority: 'PF', reference: 'Receipt-123', evidence: 'Matched remittance statement' };
assert.equal((await call(FIN, 'POST', 'statutory-confirm-remittance', receipt)).status, 409, 'deposit has not been recorded');
const deposit = await ok(PM, 'POST', 'save-challan', {
  month: M1, authority: 'PF', amount: pf.amount, challanNo: 'Deposit-123', paidOn: istToday(),
});
assert.equal((await call(PM, 'POST', 'statutory-confirm-remittance', receipt)).status, 403);
const reviewed = await ok(FIN, 'POST', 'statutory-confirm-remittance', receipt);
assert.equal(reviewed.record.amount, pf.amount);
assert.equal((await call(PM, 'POST', 'delete-challan', { id: deposit.id })).status, 409);
const filing = { authority: 'PF', periodStart: M1, periodEnd: M1, reference: 'Return-123', evidence: 'Official receipt', filedOn: istToday(), amount: pf.amount };
assert.equal((await call(PM, 'POST', 'filing-register', { ...filing, status: 'FILED' })).status, 403);
await ok(FIN, 'POST', 'filing-register', { ...filing, status: 'FAILED', evidence: 'Portal validation error' });
assert.equal((await call(FIN, 'POST', 'filing-register', { ...filing, status: 'FILED', amount: pf.amount + 0.01 })).status, 409);
await ok(FIN, 'POST', 'filing-register', { ...filing, status: 'FILED' });
assert.equal((await call(FIN, 'POST', 'filing-register', { ...filing, status: 'FILED' })).status, 409);
const filings = await ok(PV, 'GET', 'filing-register', {}, { month: M1 });
assert.deepEqual(filings.records[0].attempts.map((attempt: any) => attempt.status), ['FAILED', 'FILED']);


const reviewEventId = 'a'.repeat(64);
fdb.seed('payrollWorkflowReceipts', reviewEventId, {
  companyId: CID, month: M1, workflow: 'PAY-WF-020', eventId: reviewEventId, requestHash: reviewEventId, status: 'REVIEW_REQUIRED', actorUid: 'u_rel', createdAt: new Date().toISOString(),
});
const reviewEvent = { id: reviewEventId, month: M1, evidence: 'Bank audit and batch history reconciled' };
assert.equal((await call(PM, 'POST', 'automation-review', reviewEvent)).status, 403);
assert.equal((await call(FIN, 'POST', 'automation-review', { ...reviewEvent, month: M2 })).status, 404);
await ok(FIN, 'POST', 'automation-review', reviewEvent);
assert.equal((await call(FIN, 'POST', 'automation-review', reviewEvent)).status, 409);
const reviewedEvent = (await ok(PV, 'GET', 'automation', {}, { month: M1 })).receipts.find((entry: any) => entry.id === reviewEventId);
assert.equal(reviewedEvent.status, 'REVIEWED');
assert.ok(reviewedEvent.reviewedAt);
assert.equal(reviewedEvent.reviewEvidence, undefined);

// A refused automated action keeps its reason and a reviewer can clear it.
const refusedId = 'b'.repeat(64);
fdb.seed('payrollWorkflowReceipts', refusedId, {
  companyId: CID, month: M1, workflow: 'PAY-WF-015', eventId: refusedId, requestHash: refusedId, status: 'REJECTED', actorUid: 'u_rel', createdAt: new Date().toISOString(),
  result: { status: 409, json: { success: false, error: 'Save the accounting mappings first.' } },
});
const refused = (await ok(PV, 'GET', 'automation', {}, { month: M1 })).receipts.find((entry: any) => entry.id === refusedId);
assert.equal(refused.reason, 'Save the accounting mappings first.');
await ok(FIN, 'POST', 'automation-review', { id: refusedId, month: M1, evidence: 'Mappings saved' });

// Closure verifies the controlled policy and captured evidence beyond bank payment.
assert.equal((await call(PM, 'POST', 'close-period', { month: M1 })).status, 403);
assert.equal((await call(SIG, 'POST', 'close-period', { month: M1 })).status, 409);
const policyId = `${CID}__POLICY__closure-fixture`;
fdb.seed('payrollGovernance', policyId, {
  companyId: CID, kind: 'POLICY', status: 'APPROVED', effectiveMonth: M1, hash: closed.run.policyHash,
});
fdb.seed('payrollRuns', `${CID}__${M1}`, { ...closed.run, policyVersionId: policyId });
const sourceExceptions = (await ok(PV, 'GET', 'governance', {}, { month: M1 })).exceptionRegister;
assert.deepEqual(sourceExceptions.map((entry: any) => entry.source).sort(), ['Bank reconciliation', 'Statutory filing']);
assert.match((await call(SIG, 'POST', 'close-period', { month: M1 })).json.error, /open payroll exceptions/i);
for (const entry of sourceExceptions) {
  await ok(FIN, 'POST', 'governance-exception', { month: M1, id: entry.id, status: 'RESOLVED', note: 'Retry evidence reviewed' });
}
assert.match((await call(SIG, 'POST', 'close-period', { month: M1 })).json.error, /closure evidence/i);
const evidence = { month: M1, status: 'DONE', evidence: 'Reconciled test reference' };
const codes = ['INPUTS', 'REVIEW', 'BANK', 'STATUTORY', 'ACCOUNTING', 'DOCUMENTS'];
for (const code of codes) await ok(PM, 'POST', 'governance-task', { ...evidence, code });
const reported = await ok(PM, 'POST', 'governance-exception', {
  month: M1, summary: 'Verify transfer acknowledgement', owner: 'FINANCE',
});
const resolveException = { month: M1, id: reported.id, status: 'RESOLVED', note: 'Acknowledgement reconciled' };
assert.equal((await call(H2, 'POST', 'governance-exception', resolveException)).status, 403);
assert.equal((await call(FIN, 'POST', 'governance-exception', { ...resolveException, month: M2 })).status, 404);
assert.equal((await call(SIG, 'POST', 'close-period', { month: M1 })).status, 409);
await ok(FIN, 'POST', 'governance-exception', resolveException);
const register = (await ok(PV, 'GET', 'governance', {}, { month: M1 })).exceptionRegister;
assert.ok(register.every((entry: any) => entry.status === 'RESOLVED' && entry.events.length === 2));
const journalDoc = fdb.collection('payrollAccountingJournals').doc(`${CID}__${M1}`);
const keptJournal = (await journalDoc.get()).data()!;
await journalDoc.delete();
assert.match((await call(SIG, 'POST', 'close-period', { month: M1 })).json.error, /accounting journal/i);
await journalDoc.set(keptJournal);
const period = await ok(SIG, 'POST', 'close-period', { month: M1 });
assert.ok(period.closedAt);
assert.equal((await ok(SIG, 'POST', 'close-period', { month: M1 })).closedAt, period.closedAt, 'closure is idempotent');
const closedPeriod = (await ok(PV, 'GET', 'run', {}, { month: M1 })).run;
assert.equal(closedPeriod.status, 'PAID', 'closure preserves employee payslip release');
assert.equal(closedPeriod.closureEvidence.length, 6);
assert.equal((await call(FIN, 'POST', 'governance-exception', { ...resolveException, status: 'OPEN' })).status, 409);
assert.equal((await call(PM, 'POST', 'governance-task', { ...evidence, code: 'BANK' })).status, 409);
assert.equal((await call(PM, 'POST', 'save-challan', { month: M1, authority: 'PF', amount: 10 })).status, 409);

const baseline = ['employeeId', ...PARITY_FIELDS].join(',') + '\n' + lines.map((entry: any) => {
  const row = payrollParityRow(entry.employee.empId, entry.line);
  if (entry.uid === 'u_emp') row.amounts.gross += 1;
  return [row.employeeId, ...PARITY_FIELDS.map((field) => row.amounts[field])].join(',');
}).join('\n');
const comparison = await ok(PM, 'POST', 'parallel-payroll', { month: M1, operation: 'compare', csv: baseline, reference: 'Approved calculation register' });
const verification = { month: M1, hash: comparison.hash, note: 'Verified baseline and differences' };
assert.equal((await call(FIN, 'POST', 'parallel-payroll', { ...verification, operation: 'sign-off' })).status, 409);
assert.equal((await call(H2, 'POST', 'parallel-payroll', { ...verification, operation: 'review-hr', explanations: {} })).status, 400);
await ok(H2, 'POST', 'parallel-payroll', { ...verification, operation: 'review-hr', explanations: { U_EMP: 'Approved rounding adjustment' } });
await ok(FIN, 'POST', 'parallel-payroll', { ...verification, operation: 'sign-off' });
assert.deepEqual((await ok(PV, 'GET', 'parallel-payroll', {}, { month: M1 })).signedPeriods, [M1]);

const proposedLoan = { uid: 'u_emp', principal: 1200, installment: 300, startMonth: CUR, authorizationReference: 'Employee consent' };
const recovery = await ok(PM, 'POST', 'save-loan', proposedLoan);
assert.equal((await ok(PV, 'GET', 'loans')).items.find((loan: any) => loan.id === recovery.id).active, false);
const recoveryApproval = { id: recovery.id, decision: 'APPROVE', evidence: 'Verified consent and disbursement', disbursementReference: 'Bank transfer' };
assert.equal((await call(PM, 'POST', 'review-loan', recoveryApproval)).status, 403);
assert.equal((await call(FIN, 'POST', 'review-loan', { ...recoveryApproval, disbursementReference: '' })).status, 400);
await ok(FIN, 'POST', 'review-loan', recoveryApproval);
assert.equal((await ok(PV, 'GET', 'loans')).items.find((loan: any) => loan.id === recovery.id).active, true);
await ok(FIN, 'POST', 'review-loan', { id: recovery.id, decision: 'PAUSE', evidence: 'Recovery pause authorized' });
assert.equal((await ok(PV, 'GET', 'loans')).items.find((loan: any) => loan.id === recovery.id).approvalStatus, 'PAUSED');
await ok(FIN, 'POST', 'review-loan', { id: recovery.id, decision: 'RESUME', evidence: 'Recovery resumed by Finance' });
assert.equal((await ok(PV, 'GET', 'loans')).items.find((loan: any) => loan.id === recovery.id).active, true);

// An HR approver verifies profiles; Finance only when no HR approver is independent.
const listed = async (headers: any, uid: string) => (await ok(headers, 'GET', 'governance', {}, { month: M1 })).profiles.find((p: any) => p.uid === uid);
assert.equal((await listed(H2, 'u_emp')).canVerify, true);
assert.equal((await listed(FIN, 'u_emp')).canVerify, false);
assert.equal((await listed(FIN, 'u_h2')).canVerify, true, 'the only HR approver cannot verify themselves');
const target = await listed(H2, 'u_emp');
const verify = { uid: 'u_emp', expectedHash: target.hash, evidence: 'Checked documents' };
assert.match((await call(FIN, 'POST', 'profile-verify', verify)).json.error, /HR approver/);

console.log('payroll controls api tests passed');
