/** Hiring v2: one stage model, bulk actions and timeline, refer by email, removing applicants from the flow list. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeHiring } from '../api/_lib/hiringRouter.ts';
import { __setEventMailer, fillTemplate } from '../api/_lib/candidateEvents.ts';
import { __setInviteMailer } from '../api/_lib/referralInviteApi.ts';
import { deriveStage, stageFromStatus, stageLabel } from '../shared/hiringStage.ts';

process.env.APP_BASE_URL = 'https://hr.example.test';
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const CID = 'c1';
const tok = (uid: string, perms: string[] = [], cid = CID) =>
  ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid, cs: 'ACTIVE', perms })).toString('base64')}` });
const HR = tok('u_hr', ['app.manage']);
const EMP = tok('u_emp');
const OTHER = tok('u_x', ['app.manage'], 'c2');
const call = (h: any, method: string, action: string, body: any = {}, query: any = {}) => routeHiring({ method, action, headers: h, body, query });
fdb.seed('employees', 'u_hr', { companyId: CID, authUid: 'u_hr', name: 'Hana HR', email: 'u_hr@acme.com', active: true });
fdb.seed('employees', 'u_emp', { companyId: CID, authUid: 'u_emp', name: 'Eli Employee', email: 'u_emp@acme.com', active: true });
fdb.seed('companies', CID, { name: 'Acme', status: 'ACTIVE' });
fdb.seed('requisitions', 'rq1', { id: 'rq1', companyId: CID, positionTitle: 'React Developer', departmentName: 'Eng', status: 'JOB_OPEN', keySkills: 'React', jd: { text: 'Build UIs.' } });

const sent: { to: string; subject: string; body: string }[] = [];
const fakeMail = async (p: any) => { sent.push({ to: p.to, subject: p.subject, body: p.body }); return { success: true } as any; };
__setEventMailer(fakeMail);
__setInviteMailer(fakeMail);

// A tiny real PDF (only the header is checked).
const pdf = { name: 'cv.pdf', data: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64') };

async function main() {
  // ---- stage model (pure)
  assert.equal(stageFromStatus('Shortlisted'), 1, 'shortlisted is screening, not applied');
  assert.equal(stageFromStatus('On Hold'), 0);
  assert.equal(stageFromStatus('Rejected'), null);
  assert.equal(stageFromStatus('Joined'), 4);
  assert.equal(deriveStage({ status: 'New Applicant', interviewed: true }), 2, 'an interview moves them on whatever the status says');
  assert.equal(deriveStage({ status: 'On Hold', screened: true }), 1);
  assert.equal(deriveStage({ status: 'Interviewed', offerStatus: 'PENDING_FOUNDER' }), 3);
  assert.equal(deriveStage({ status: 'Interviewed', offerStatus: 'DECLINED' }), 2, 'a dead offer does not count');
  assert.equal(deriveStage({ status: 'Selected', offerStatus: 'ACCEPTED' }), 4);
  assert.equal(deriveStage({ status: 'Interviewed', runStatus: 'REJECTED' }), null);
  assert.equal(stageLabel(1, 'On Hold'), 'Screening · on hold');
  assert.equal(fillTemplate('Hi {{first_name}}, {{role}} at {{company}} {{other}}', { name: 'Asha Rao', role: 'Dev', company: 'Acme' }), 'Hi Asha, Dev at Acme {{other}}');

  // ---- add with a resume file, duplicate hint across roles
  const a1 = await call(HR, 'POST', 'app-add', { name: 'Asha Rao', email: 'asha@x.com', mobile: '9876543210', designation: 'React Developer', resume: pdf });
  assert.equal(a1.status, 200, JSON.stringify(a1.json));
  const id1 = a1.json.id;
  assert.ok(String(fdb.all('applications').find((x: any) => x.id === id1)?.resumeUrl || '').includes('careers-resume-file'), 'uploaded resume is stored');
  assert.equal((await call(HR, 'POST', 'app-add', { name: 'Asha', email: 'asha@x.com', designation: 'Designer', resume: { name: 'cv.exe', data: 'AAAA' } })).status, 400, 'bad file refused');
  const a2 = await call(HR, 'POST', 'app-add', { name: 'Asha Rao', email: 'asha@x.com', designation: 'Designer' });
  assert.deepEqual(a2.json.alsoAppliedFor, ['React Developer']);
  const id2 = a2.json.id;

  // ---- board carries the stage
  fdb.seed('applications', id2, { ...fdb.all('applications').find((x: any) => x.id === id2), status: 'Shortlisted' });
  const board = (await call(HR, 'GET', 'pipe-board')).json.rows;
  assert.equal(board.find((r: any) => r.id === id2).stage, 1);
  assert.equal(board.find((r: any) => r.id === id1).stage, 0);
  assert.ok('mobile' in board[0] && 'resumeUrl' in board[0]);

  // ---- bulk: reject needs a reason, email goes out with the name filled in, timeline records it
  assert.equal((await call(EMP, 'POST', 'app-bulk', { ids: [id1], status: 'Rejected', reason: 'Other' })).status, 403);
  assert.equal((await call(HR, 'POST', 'app-bulk', { ids: [] , status: 'Shortlisted' })).status, 400);
  assert.equal((await call(HR, 'POST', 'app-bulk', { ids: [id1], status: 'Rejected' })).status, 400, 'reason required');
  const rj = await call(HR, 'POST', 'app-bulk', { ids: [id1, 'nope'], status: 'Rejected', reason: 'Skills do not match', emailSubject: 'About {{role}}', emailBody: 'Hi {{first_name}}' });
  assert.equal(rj.status, 200);
  assert.equal(rj.json.done, 1); assert.equal(rj.json.failed, 1); assert.equal(rj.json.emailed, 1);
  assert.equal(sent.at(-1)!.subject, 'About React Developer'); assert.equal(sent.at(-1)!.body, 'Hi Asha');
  assert.equal(fdb.all('applications').find((x: any) => x.id === id1).status, 'Rejected');
  assert.equal((await call(OTHER, 'POST', 'app-bulk', { ids: [id2], status: 'Rejected', reason: 'x' })).json.failed, 1, 'other company cannot touch it');
  assert.equal((await call(HR, 'POST', 'app-note', { applicationId: id1, text: '' })).status, 400);
  assert.equal((await call(HR, 'POST', 'app-note', { applicationId: id1, text: 'Called, not interested.' })).status, 200);
  const tl = (await call(HR, 'GET', 'app-timeline', {}, { applicationId: id1 })).json.items;
  const texts = tl.map((x: any) => x.text).join('\n');
  assert.ok(/Applied for React Developer/.test(texts));
  assert.ok(/to Rejected \(reason: Skills do not match\)/.test(texts));
  assert.ok(/Email sent: "About React Developer"/.test(texts));
  assert.ok(/Called, not interested/.test(texts));
  assert.equal((await call(OTHER, 'GET', 'app-timeline', {}, { applicationId: id1 })).json.items.length, 0, 'no timeline across companies');
  assert.equal((await call(HR, 'GET', 'pipe-board')).json.rows.find((r: any) => r.id === id1).stage, null);

  // ---- refer by email
  assert.equal((await call(EMP, 'POST', 'ref-invite', { requisitionId: 'rq1', email: 'bad' })).status, 400);
  assert.equal((await call(EMP, 'POST', 'ref-invite', { requisitionId: 'rq1', email: 'u_emp@acme.com' })).status, 400, 'no self-referral');
  const inv = await call(EMP, 'POST', 'ref-invite', { requisitionId: 'rq1', email: 'friend@x.com', name: 'Farah Khan', note: 'Great React dev' });
  assert.equal(inv.status, 200, JSON.stringify(inv.json)); assert.equal(inv.json.emailSent, true);
  const link = sent.at(-1)!.body.match(/\?refer=([a-f0-9]{40})/);
  assert.ok(link, 'the email has the link'); assert.ok(sent.at(-1)!.subject.includes('Eli Employee'));
  const token = link![1];
  assert.equal((await call(EMP, 'GET', 'ref-list')).json.items.find((x: any) => x.candidateName === 'Farah Khan').stage, 'Invited');
  assert.equal((await call({}, 'GET', 'ref-invite-get', {}, { token: 'f'.repeat(40) })).status, 404);
  const g = await call({}, 'GET', 'ref-invite-get', {}, { token });
  assert.equal(g.status, 200); assert.equal(g.json.job.title, 'React Developer'); assert.equal(g.json.referrerName, 'Eli Employee'); assert.equal(g.json.email, 'friend@x.com');
  assert.equal((await call({}, 'POST', 'ref-invite-submit', { token, name: 'Farah Khan', email: 'friend@x.com', mobile: '9999999999', consent: true })).status, 400, 'resume required');
  assert.equal((await call({}, 'POST', 'ref-invite-submit', { token, name: 'Farah Khan', email: 'friend@x.com', mobile: '9999999999', resume: pdf })).status, 400, 'consent required');
  const sub = await call({}, 'POST', 'ref-invite-submit', { token, name: 'Farah Khan', email: 'friend@x.com', mobile: '9999999999', consent: true, resume: pdf });
  assert.equal(sub.status, 200, JSON.stringify(sub.json));
  assert.equal((await call({}, 'POST', 'ref-invite-submit', { token, name: 'Farah Khan', email: 'friend@x.com', mobile: '9999999999', consent: true, resume: pdf })).status, 409, 'link works once');
  const fa = fdb.all('applications').find((x: any) => x.email === 'friend@x.com');
  assert.equal(fa.source, 'REFERRAL'); assert.equal(fa.referredByName, 'Eli Employee'); assert.ok(fa.resumeUrl);
  const mine = (await call(EMP, 'GET', 'ref-list')).json.items.filter((x: any) => x.candidateName === 'Farah Khan');
  assert.equal(mine.length, 1, 'the invite turned into one referral'); assert.notEqual(mine[0].stage, 'Invited');
  fdb.seed('hiringItems', 'old_inv', { id: 'old_inv', companyId: CID, kind: 'refInvite', token: 'a'.repeat(40), email: 'z@x.com', requisitionId: 'rq1', positionTitle: 'React Developer', referrerUid: 'u_emp', referrerName: 'Eli', status: 'SENT', createdAt: '2026-01-01T00:00:00Z', expiresAt: '2026-01-15T00:00:00Z' });
  assert.equal((await call({}, 'GET', 'ref-invite-get', {}, { token: 'a'.repeat(40) })).status, 410, 'expired link');

  // ---- remove applicants from the flow list
  fdb.seed('hiringItems', 'run1', { id: 'run1', companyId: CID, kind: 'flowRun', applicationId: id2, candidateName: 'Asha Rao', designation: 'Designer', status: 'STUCK', stuckReason: 'x', stepId: 's1', flowId: 'f1', history: [], decisions: {}, enteredAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
  assert.equal((await call(tok('u_hr', ['app.manage']), 'POST', 'flow-run-remove', { runIds: [] })).status, 400);
  const rm = await call(HR, 'POST', 'flow-run-remove', { runIds: ['run1'] });
  assert.equal(rm.status, 200, JSON.stringify(rm.json)); assert.equal(rm.json.removed, 1);
  const run = fdb.all('hiringItems').find((x: any) => x.id === 'run1');
  assert.equal(run.status, 'STOPPED'); assert.equal(run.removed, true);
  assert.equal((await call(HR, 'GET', 'flow-runs')).json.items.length, 0, 'removed runs are not listed');

  console.log('hiring.v2: ok');
}
main().catch((e) => { console.error(e); process.exit(1); });
