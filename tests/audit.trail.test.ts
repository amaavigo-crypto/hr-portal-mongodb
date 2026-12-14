/** The company-wide Audit Trail: who may read it, company isolation, merging the histories, filters, paging and CSV safety. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { auditTrailRoute } from '../api/_lib/auditTrailApi.ts';
import { routeTenant } from '../api/_lib/tenantAdmin.ts';
import { auditCsv, auditLogModule, isDocumentAuditAction, istRange } from '../shared/auditTrail.ts';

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
  fdb.seed('auditLogs', 'r1', { companyId: 'c1', action: 'REQUISITION_CREATED', actorUid: 'hema', documentId: 'REQ-7', performedAt: '2026-11-02T10:00:00.000Z' });
  fdb.seed('leaveAudit', 'l1', { companyId: 'c1', entity: 'leave-balance', entityId: 'u1', action: 'BALANCE_ADJUSTED', actor: 'Hema', actorUid: 'hema', at: '2026-11-03T10:00:00.000Z', oldValue: null, newValue: { days: 2 } });
  fdb.seed('leaveAudit', 'l2', { companyId: 'c1', entity: 'employee', entityId: 'u1', action: 'JOIN_DATE_CHANGED', actor: 'Bina', actorUid: 'boss', at: '2026-11-04T10:00:00.000Z', oldValue: '2020-01-01', newValue: '2021-01-01' });
  fdb.seed('leaveAudit', 'l3', { companyId: 'c1', entity: 'payroll-correction', entityId: 'p1', action: 'PAYROLL_CORRECTION_CREATED', actor: 'Bina', actorUid: 'boss', at: '2026-11-05T10:00:00.000Z' });
  fdb.seed('wbAudit', 'w1', { companyId: 'c1', action: 'VIEW_PERSON', actorUid: 'hema', actor: 'hema@a.com', target: 'Eve', at: '2026-11-06T10:00:00.000Z' });
  fdb.seed('pmLog', 'p1', { companyId: 'c1', kind: 'AUDIT', ref: 'rv1', action: 'REVIEW_SHARED', actorUid: 'hema', actor: 'Hema', at: '2026-11-07T10:00:00.000Z' });
  fdb.seed('pmLog', 'p2', { companyId: 'c1', kind: 'EXCEPTION', ref: 'rv1', status: 'OPEN', openedAt: '2026-11-07T10:00:00.000Z' });
  fdb.seed('taskItems', 't1', { companyId: 'c1', title: 'Prepare offer letters' });
  fdb.seed('taskLog', 'k1', { companyId: 'c1', taskId: 't1', kind: 'ACTIVITY', action: 'CREATED', byUid: 'boss', byName: 'Bina', at: '2026-11-08T10:00:00.000Z' });
  fdb.seed('taskLog', 'k2', { companyId: 'c1', taskId: 't1', kind: 'COMMENT', action: 'COMMENT', detail: 'private chat', byUid: 'boss', byName: 'Bina', at: '2026-11-08T11:00:00.000Z' });
  fdb.seed('accountAudit', 'a1', { accountId: 'acc1', action: 'TRANSFER', by: 'boss', at: '2026-11-09T10:00:00.000Z', to: 'c9', moved: 1 });
  fdb.seed('platformAudit', 'x1', { companyId: 'c1', action: 'DELETE_COMPANY', deletedAt: '2026-11-10T10:00:00.000Z' });
  fdb.seed('auditLogs', 'other', { companyId: 'c2', action: 'DOCUMENT_CREATED', performedAt: '2026-11-11T10:00:00.000Z' });

  // ---- who may read it
  assert.equal((await auditTrailRoute({}, {})).status, 401);
  assert.equal((await auditTrailRoute(tok('hema', { perms: ['audit.view', 'doc.create', 'users.manage'] }), {})).status, 403, 'permissions alone are not enough');
  assert.equal((await routeTenant({ method: 'POST', action: 'audit-trail', body: {}, headers: tok('hema') })).status, 403);

  // ---- everything, newest first, own company only, no comments / open exceptions / platform log
  const everything = await rows();
  assert.deepEqual(ids(everything), ['taskLog:k1', 'pmLog:p1', 'wbAudit:w1', 'leaveAudit:l3', 'leaveAudit:l2', 'leaveAudit:l1', 'auditLogs:r1', 'auditLogs:d1']);
  assert.deepEqual(everything.rows.map((r: any) => r.module), ['tasks', 'performance', 'wellbeing', 'payroll', 'employee', 'leave', 'hiring', 'documents']);
  assert.equal(everything.rows[0].record, 'Prepare offer letters');
  assert.equal(everything.rows[2].actorName, 'Hema HR', 'an email actor is shown by name');
  assert.equal(everything.rows[7].ip, '10.0.0.1');
  assert.equal(everything.truncated, false);
  assert.equal(everything.modules.some((m: any) => m.key === 'organisations'), false);
  assert.equal((await rows({ companyId: 'c2' })).total, 8, 'the company comes from the token, never the request');

  // account entries are for group administrators of that account only
  assert.ok(ids(await rows({}, tok('boss', { adm: true, ga: true, aid: 'acc1' }))).includes('accountAudit:a1'));
  assert.equal(ids(await rows({}, tok('boss', { adm: true, ga: true, aid: 'acc2' }))).includes('accountAudit:a1'), false);

  // ---- filters
  assert.deepEqual(ids(await rows({ module: 'documents' })), ['auditLogs:d1']);
  assert.deepEqual(ids(await rows({ action: 'BALANCE_ADJUSTED' })), ['leaveAudit:l1']);
  assert.equal((await rows({ actor: 'boss' })).total, 3);
  assert.deepEqual(ids(await rows({ search: 'offer letters' })), ['taskLog:k1']);
  assert.deepEqual(ids(await rows({ from: '2026-11-03', to: '2026-11-04' })), ['leaveAudit:l2', 'leaveAudit:l1']);
  assert.deepEqual((await rows({ module: 'hiring' })).actions, ['REQUISITION_CREATED']);
  assert.equal((await auditTrailRoute(admin, { from: '2026-11-05', to: '2026-11-01' })).status, 400);
  // days are India days: 00:00 IST is 18:30 UTC the day before
  assert.equal(istRange('2026-11-02').fromIso, '2026-11-01T18:30:00.000Z');

  // ---- paging, export and the per-history cap
  for (let i = 0; i < 120; i++) fdb.seed('auditLogs', `m${i}`, { companyId: 'c1', action: 'FILE_UPLOADED', performedAt: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString() });
  const second = await rows({ page: 2 });
  assert.equal(second.total, 128);
  assert.equal(second.rows.length, 50);
  assert.equal((await rows({ page: 99 })).page, 3);
  assert.equal((await rows({ all: true })).rows.length, 128);
  const capped = (await auditTrailRoute(admin, { module: 'documents', all: true }, 10)).json;
  assert.equal(capped.truncated, true);
  assert.ok(ids(capped).includes('auditLogs:d1'), 'the cap keeps the newest entries');

  // ---- classification used by the Document Version Control screen
  for (const a of ['DOCUMENT_CREATED', 'VERSION_PUBLISHED', 'REVIEW_APPROVED', 'NOTIFICATION_SENT', 'SUGGESTION_REVIEWED']) assert.equal(isDocumentAuditAction(a), true, a);
  for (const a of ['REQUISITION_CLOSED', 'JD_UPDATED', 'JOB_PUBLISHED', 'USER_UPDATED', 'AUTHORIZATION_UPDATED', 'ROLE_CHANGED']) assert.equal(isDocumentAuditAction(a), false, a);
  assert.equal(auditLogModule('JD_GENERATED'), 'hiring');

  // ---- a CSV cell can never run as a spreadsheet formula
  const csv = auditCsv([{ id: '1', module: 'tasks', action: 'EDITED', actorUid: '', actorName: '=HYPERLINK("x")', record: '+1', details: 'say "hi"', at: '2026-11-01T10:00:00.000Z', ip: '', userAgent: '@x' }]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`) && csv.includes(`"'+1"`) && csv.includes(`"'@x"`) && csv.includes('"say ""hi"""'));

  console.log('audit trail tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
