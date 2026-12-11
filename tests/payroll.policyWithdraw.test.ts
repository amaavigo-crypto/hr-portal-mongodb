import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';

// An approved payroll policy locks the controls; withdrawing it (signatory or company admin, with a reason) unlocks them.
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async () => ({}) } as any });
const { routeGovernance, strictPayroll } = await import('../api/_lib/payrollGovernance.ts');

const cid = 'c1';
const who = (uid: string, admin = false) => ({ ctx: { uid, email: `${uid}@x.com`, companyId: cid, companyStatus: 'ACTIVE', perms: ['payroll.view'], isCompanyAdmin: admin, isPlatformAdmin: false } as any, cid, canManage: admin, canView: true });
fdb.seed('payrollControls', cid, { companyId: cid, chain: { enabled: true, hr: ['hr1'], finance: ['fin1'], signatory: ['sig1'] }, sod: { enabled: true }, calendar: { enabled: true, requireFreeze: true, cutoffDay: 3, salaryDay: 7 } });
const id = `${cid}__POLICY__p1`;
fdb.seed('payrollGovernance', id, { id, companyId: cid, kind: 'POLICY', status: 'APPROVED', effectiveMonth: '2026-11', hash: 'h', evidence: 'CA', proposedBy: 'hr1', approvedBy: 'fin1', maxRecoveryPct: 50 });
assert.equal(await strictPayroll(cid), true);

let r = await routeGovernance('policy-withdraw', 'POST', who('emp1') as any, { id, note: 'x' }, {});
assert.equal(r!.status, 403, 'ordinary user cannot withdraw');
r = await routeGovernance('policy-withdraw', 'POST', who('sig1') as any, { id, note: '' }, {});
assert.equal(r!.status, 400, 'reason required');
r = await routeGovernance('policy-withdraw', 'POST', who('sig1') as any, { id, note: 'Moving to simpler approvals' }, {});
assert.equal(r!.status, 200, JSON.stringify(r!.json));
assert.equal(await strictPayroll(cid), false, 'controlled payroll ends');
const p = fdb.all('payrollGovernance').find((x: any) => x.id === id)!;
assert.equal(p.status, 'WITHDRAWN');
assert.equal(p.withdrawnBy, 'sig1');
assert.ok(fdb.all('payrollGovernance').some((x: any) => x.kind === 'AUDIT' && x.action === 'POLICY_WITHDRAWN'), 'logged');
r = await routeGovernance('policy-withdraw', 'POST', who('adm', true) as any, { id, note: 'again' }, {});
assert.equal(r!.status, 409, 'already withdrawn');
console.log('payroll policy withdraw: ok');
