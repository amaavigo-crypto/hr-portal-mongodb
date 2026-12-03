/** The company-wide Audit Trail: who may read it, company isolation, merging the histories, filters, paging and CSV safety. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { auditTrailRoute } from '../api/_lib/auditTrailApi.ts';
import { routeTenant } from '../api/_lib/tenantAdmin.ts';
import { auditCsv, isDocumentAuditAction, istRange } from '../shared/auditTrail.ts';

process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||= '{}';
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const tok = (uid: string, extra: any = {}, cid = 'c1') =>
  ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@a.com`, cid, cs: 'ACTIVE', perms: [], adm: false, ...extra })).toString('base64')}` });
const admin = tok('boss', { adm: true });
const rows = async (body: any = {}, headers: any = admin) => {
  const r = await auditTrailRoute(headers, body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
};
const ids = (j: any) => j.rows.map((r: any) => r.id);

async function main() {
  fdb.seed('employees', 'boss', { companyId: 'c1', name: 'Bina Boss', authUid: 'boss' });
  fdb.seed('employees', 'hema', { companyId: 'c1', name: 'Hema HR', authUid: 'hema' });
  fdb.seed('auditLogs', 'd1', { companyId: 'c1', action: 'VERSION_PUBLISHED', actorUid: 'hema', performedByName: 'Old name', documentId: 'POL-1', versionNumber: '2.0', performedAt: '2026-11-01T10:00:00.000Z', ipAddress: '10.0.0.1' });
  fdb.seed('auditLogs', 'r1', { companyId: 'c1', action: 'USER_UPDATED', actorUid: 'boss', performedAt: '2026-11-04T10:00:00.000Z' });
  fdb.seed('platformAudit', 'x1', { companyId: 'c1', action: 'DELETE_COMPANY', deletedAt: '2026-11-10T10:00:00.000Z' });
  fdb.seed('auditLogs', 'other', { companyId: 'c2', action: 'DOCUMENT_CREATED', performedAt: '2026-11-11T10:00:00.000Z' });

  // ---- who may read it
  assert.equal((await auditTrailRoute({}, {})).status, 401);
  assert.equal((await auditTrailRoute(tok('hema', { perms: ['audit.view', 'doc.create', 'users.manage'] }), {})).status, 403, 'permissions alone are not enough');
  assert.equal((await routeTenant({ method: 'POST', action: 'audit-trail', body: {}, headers: tok('hema') })).status, 403);

  // ---- everything, newest first, own company only, no platform log
  const everything = await rows();
  assert.deepEqual(ids(everything), ['auditLogs:r1', 'auditLogs:d1']);
  assert.deepEqual(everything.rows.map((r: any) => r.module), ['access', 'documents']);
  assert.equal(everything.rows[0].actorName, 'Bina Boss', 'a stored id is shown by name');
  assert.equal(everything.rows[1].ip, '10.0.0.1');
  assert.equal(everything.truncated, false);
  assert.equal((await rows({ companyId: 'c2' })).total, 2, 'the company comes from the token, never the request');

  // ---- filters
  assert.deepEqual(ids(await rows({ module: 'documents' })), ['auditLogs:d1']);
  assert.deepEqual(ids(await rows({ action: 'USER_UPDATED' })), ['auditLogs:r1']);
  assert.equal((await rows({ actor: 'boss' })).total, 1);
  assert.deepEqual(ids(await rows({ search: 'POL-1' })), ['auditLogs:d1']);
  assert.deepEqual(ids(await rows({ from: '2026-11-03', to: '2026-11-04' })), ['auditLogs:r1']);
  assert.equal((await auditTrailRoute(admin, { from: '2026-11-05', to: '2026-11-01' })).status, 400);
  // days are India days: 00:00 IST is 18:30 UTC the day before
  assert.equal(istRange('2026-11-02').fromIso, '2026-11-01T18:30:00.000Z');

  // ---- paging, export and the per-history cap
  for (let i = 0; i < 120; i++) fdb.seed('auditLogs', `m${i}`, { companyId: 'c1', action: 'FILE_UPLOADED', performedAt: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString() });
  const second = await rows({ page: 2 });
  assert.equal(second.total, 122);
  assert.equal(second.rows.length, 50);
  assert.equal((await rows({ page: 99 })).page, 3);
  assert.equal((await rows({ all: true })).rows.length, 122);
  const capped = (await auditTrailRoute(admin, { module: 'documents', all: true }, 10)).json;
  assert.equal(capped.truncated, true);
  assert.ok(ids(capped).includes('auditLogs:d1'), 'the cap keeps the newest entries');

  // ---- classification used by the Document Version Control screen
  for (const a of ['DOCUMENT_CREATED', 'VERSION_PUBLISHED', 'REVIEW_APPROVED', 'NOTIFICATION_SENT', 'SUGGESTION_REVIEWED']) assert.equal(isDocumentAuditAction(a), true, a);
  for (const a of ['USER_UPDATED', 'AUTHORIZATION_UPDATED', 'ROLE_CHANGED']) assert.equal(isDocumentAuditAction(a), false, a);

  // ---- a CSV cell can never run as a spreadsheet formula
  const csv = auditCsv([{ id: '1', module: 'documents', action: 'EDITED', actorUid: '', actorName: '=HYPERLINK("x")', record: '+1', details: 'say "hi"', at: '2026-11-01T10:00:00.000Z', ip: '', userAgent: '@x' }]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`) && csv.includes(`"'+1"`) && csv.includes(`"'@x"`) && csv.includes('"say ""hi"""'));

  console.log('audit trail tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
