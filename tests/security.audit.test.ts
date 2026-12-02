/** Audit log entries (dataApi.ts) cannot be forged, changed or read by the wrong people. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeData } from '../api/_lib/dataApi.ts';

const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const tok = (uid: string, perms: string[] = [], cid = 'c1', extra: any = {}) =>
  ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@a.com`, cid, cs: 'ACTIVE', perms, adm: false, ...extra })).toString('base64')}` });

async function main() {
  fdb.seed('employees', 'eve', { companyId: 'c1', name: 'Eve', email: 'eve@a.com', role: 'EMPLOYEE', active: true });
  const eve = tok('eve', ['doc.acknowledge']);

  // ---- audit trail
  const data = (headers: any, action: string, body: any) => routeData({ method: 'POST', action, body, headers });
  const forged = { id: 'l1', action: 'DOCUMENT_PUBLISHED', performedById: 'hr', performedByName: 'Hema', performedByRole: 'CREATOR', performedAt: '2001-01-01T00:00:00Z', ipAddress: '1.1.1.1', actorUid: 'hr' };
  assert.equal((await data({ ...eve, 'x-forwarded-for': '9.9.9.9, 10.0.0.7' }, 'data-set', { collection: 'auditLogs', id: 'l1', data: forged })).status, 200);
  const stored = fdb.all('auditLogs').find((x) => x.id === 'l1')!;
  assert.equal(stored.performedById, 'eve');
  assert.equal(stored.actorUid, 'eve');
  assert.equal(stored.performedByName, 'Eve');
  assert.equal(stored.performedByRole, 'EMPLOYEE');
  assert.equal(stored.ipAddress, '10.0.0.7');
  assert.notEqual(stored.performedAt.slice(0, 4), '2001');
  assert.equal((await data(eve, 'data-set', { collection: 'auditLogs', id: 'l1', data: forged })).status, 403);

  await data(tok('hr', ['doc.create']), 'data-set', { collection: 'auditLogs', id: 'l2', data: { id: 'l2', action: 'VIEW' } });
  const ids = async (h: any) => (await data(h, 'data-list', { collection: 'auditLogs' })).json.docs.map((d: any) => d.id).sort();
  assert.deepEqual(await ids(eve), ['l1'], 'an employee reads only their own entries');
  assert.deepEqual(await ids(tok('a', ['audit.view'])), ['l1', 'l2']);
  assert.deepEqual(await ids(tok('a', [], 'c1', { adm: true })), ['l1', 'l2']);
  assert.deepEqual(await ids(tok('x', ['audit.view'], 'c2')), []);
  assert.equal((await data(eve, 'data-get', { collection: 'auditLogs', id: 'l2' })).json.exists, false);

  console.log('security audit tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
