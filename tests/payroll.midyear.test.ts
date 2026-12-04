/** With automatic tax, a run says whose pay from earlier in the year is missing. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routePayroll } from '../api/_lib/payrollApi.ts';

const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const headers = { authorization: `Bearer ${Buffer.from(JSON.stringify({ uid: 'u_pm', email: 'pm@acme.com', cid: 'c1', cs: 'ACTIVE', perms: ['payroll.manage'] })).toString('base64')}` };
fdb.seed('companies', 'c1', { name: 'Acme Ltd' });
fdb.seed('employees', 'u_pm', { companyId: 'c1', authUid: 'u_pm', name: 'Pia Payroll', email: 'pm@acme.com', active: true, createdAt: '2020-01-01T00:00:00Z', empId: 'E1' });

const ok = async (method: string, action: string, body: any = {}, query: any = {}) => {
  const r = await routePayroll({ method, action, headers, body, query });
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
console.log('mid-year tax warning tests passed');
