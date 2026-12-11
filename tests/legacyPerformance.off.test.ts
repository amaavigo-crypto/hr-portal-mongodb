/**
 * The old Performance module and the duplicate HRBP performance screens are switched off by default; their records stay.
 * Run: npx tsx tests/legacyPerformance.off.test.ts
 */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routePm } from '../api/_lib/pmApi.ts';
import { routeHrbp } from '../api/_lib/hrbpApi.ts';

delete process.env.LEGACY_PERFORMANCE;
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const CID = 'c1';
const h = (uid: string, perms: string[]) => ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@a.com`, cid: CID, cs: 'ACTIVE', perms, adm: false })).toString('base64')}` });
const HR = h('u_hr', ['pm.manage', 'hrbp.manage', 'hrbp.view']);
fdb.seed('companies', CID, { status: 'ACTIVE', name: 'Acme' });
fdb.seed('employees', 'u_hr', { companyId: CID, authUid: 'u_hr', name: 'Hema', email: 'u_hr@a.com', active: true, departmentName: 'HR', title: 'HR', createdAt: '2025-01-01T00:00:00Z' });
fdb.seed('pmPlans', 'old', { id: 'old', companyId: CID, uid: 'u_hr', status: 'ACTIVE' });

// old Performance routes answer 410; the new perf-* routes still work
for (const action of ['home', 'my', 'setup-save', 'run-daily']) {
  const r = await routePm({ method: action.endsWith('save') || action === 'run-daily' ? 'POST' : 'GET', action, headers: HR, query: {}, body: {} });
  assert.equal(r.status, 410, `${action}: ${JSON.stringify(r.json)}`);
}
assert.equal((await routePm({ method: 'GET', action: 'perf-home', headers: HR, query: {}, body: {} })).status, 200);

// the daily job no longer runs the old module (only the new one)
process.env.CRON_SECRET = 'k';
const daily = await routePm({ method: 'GET', action: 'daily', headers: { authorization: 'Bearer k' }, query: {}, body: {} });
assert.equal(daily.status, 200);
assert.deepEqual(Object.keys(daily.json.results[CID]), ['perf'], JSON.stringify(daily.json));

// duplicate HRBP performance screens: writes are off, reads and probation stay
for (const action of ['talent-save', 'kpi-save', 'pip-save', 'okr-save', 'promo-propose', 'qc-open']) {
  assert.equal((await routeHrbp({ method: 'POST', action, headers: HR, query: {}, body: {} })).status, 410, action);
}
assert.equal((await routeHrbp({ method: 'GET', action: 'kpi-list', headers: HR, query: {}, body: {} })).status, 200, 'old records stay readable');
assert.notEqual((await routeHrbp({ method: 'GET', action: 'prob-list', headers: HR, query: {}, body: {} })).status, 410, 'probation is not switched off');
assert.ok((await fdb.collection('pmPlans').doc('old').get()).exists, 'old records are kept');

console.log('legacy performance off tests passed');
