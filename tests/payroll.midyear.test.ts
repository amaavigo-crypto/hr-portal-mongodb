/** With automatic tax, a run says whose pay from earlier in the year is missing. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routePayroll } from '../api/_lib/payrollApi.ts';

const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const headers = { authorization: `Bearer ${Buffer.from(JSON.stringify({ uid: 'u_pm', email: 'pm@acme.com', cid: 'c1', cs: 'ACTIVE', perms: ['payroll.manage'] })).toString('base64')}` };
const reviewerHeaders = { authorization: `Bearer ${Buffer.from(JSON.stringify({ uid: 'u_reviewer', email: 'reviewer@acme.com', cid: 'c1', cs: 'ACTIVE', perms: ['payroll.manage'] })).toString('base64')}` };
fdb.seed('companies', 'c1', { name: 'Acme Ltd' });
fdb.seed('employees', 'u_pm', { companyId: 'c1', authUid: 'u_pm', name: 'Pia Payroll', email: 'pm@acme.com', active: true, createdAt: '2020-01-01T00:00:00Z', empId: 'E1' });

const ok = async (method: string, action: string, body: any = {}, query: any = {}, actorHeaders = headers) => {
  const r = await routePayroll({ method, action, headers: actorHeaders, body, query });
  assert.equal(r.status, 200, `${action}: ${JSON.stringify(r.json)}`);
  return r.json;
};
await ok('POST', 'apply-starter');
const split = await ok('POST', 'split-ctc', { annualCtc: 1_800_000 });
await ok('POST', 'save-structure', { uid: 'u_pm', amounts: split.amounts, annualCtc: 1_800_000, state: 'Maharashtra', pan: 'ABCDE1234F' });
const { settings } = await ok('GET', 'settings');
await ok('POST', 'save-settings', { settings: { ...settings, tax: { ...settings.tax, mode: 'AUTO' } } });

const warned = async (month: string) => (await ok('POST', 'calculate', { month })).run.warnings.some((w: string) => w.startsWith('Income tax may be under-deducted'));
assert.equal(await warned('2025-11'), true, 'payroll starts mid-year and nothing earlier is recorded');
assert.equal(await warned('2025-04'), false, 'April: nothing is missing');
await ok('POST', 'save-tax-declaration', { uid: 'u_pm', fy: '2025', declaration: { prevIncome: 900_000, prevTds: 40_000 } });
assert.equal(await warned('2025-11'), false, 'earlier salary has been entered');
// the same gap is shown on a full and final settlement, and a verified declaration of nothing clears it
await ok('POST', 'save-tax-declaration', { uid: 'u_pm', fy: '2025', declaration: {} });
const warns = (c: any) => c.warnings.some((w: string) => w.startsWith('Income tax may be under-deducted'));
const settle = async () => (await ok('POST', 'save-settlement', { uid: 'u_pm', lastWorkingDay: '2025-11-15' })).settlement.calc;
const before = await settle();
assert.equal(warns(before), true);
assert.equal(before.tax.priorPayMissing, true);
const verifyBody = { uid: 'u_pm', fy: '2025' };
const selfVerification = await routePayroll({ method: 'POST', action: 'verify-declaration', headers, body: verifyBody, query: {} });
assert.equal(selfVerification.status, 403, 'a payroll manager cannot verify their own declaration');
await ok('POST', 'verify-declaration', verifyBody, {}, reviewerHeaders);
assert.equal(warns(await settle()), false);
assert.equal(await warned('2025-11'), false);

// a scheduled historical correction is paid by the settlement and marked posted
const id = '11111111-1111-1111-1111-111111111111';
const plain = await settle();
fdb.seed('payrollHistoricalCorrections', id, { companyId: 'c1', uid: 'u_pm', status: 'QUEUED', month: '2025-09', postingMonth: '2025-12', hash: 'h1', report: { net: 2000 }, leaveCorrectionIds: [] });
const withCorrection = await settle();
assert.equal(withCorrection.line.historicalMovements[0].amount, 2000);
assert.equal(withCorrection.totals.net, Math.round((plain.totals.net + 2000) * 100) / 100);
await ok('POST', 'approve-settlement', { uid: 'u_pm', expectedNet: withCorrection.totals.net });
await ok('POST', 'calculate', { month: '2025-12' });
await ok('POST', 'pay-settlement', { uid: 'u_pm', paidOn: '2025-12-01', amount: withCorrection.totals.net, ref: 'N1', evidence: 'Bank statement' });
assert.equal((await fdb.collection('payrollHistoricalCorrections').doc(id).get()).data()!.status, 'POSTED');
console.log('mid-year tax and settlement correction tests passed');
