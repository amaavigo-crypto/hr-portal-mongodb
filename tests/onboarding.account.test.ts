import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeOnboarding, handleCandidateUpload, revokeOnboardingAccount, ONBOARDING_DOCUMENTS } from '../api/_lib/onboarding.ts';
import { createBlockedJoinerAccount } from '../api/_lib/tenantAdmin.ts';
import { loadPeople, profileOf } from '../api/_lib/leaveCore.ts';

delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
const fdb = new FakeFirestore();
const users = new Map<string, any>();
let resetLinks: string[] = [];
__useFakeAdmin({
  db: fdb,
  auth: {
    verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()),
    getUserByEmail: async (e: string) => { const u = [...users.values()].find((x) => x.email === e); if (!u) throw Object.assign(new Error('nf'), { code: 'auth/user-not-found' }); return u; },
    createUser: async (p: any) => { const uid = `new_${users.size + 1}`; users.set(uid, { uid, email: p.email, disabled: !!p.disabled, claims: {} }); return { uid }; },
    getUser: async (uid: string) => ({ uid, disabled: users.get(uid).disabled, customClaims: users.get(uid).claims }),
    setCustomUserClaims: async (uid: string, c: any) => { users.get(uid).claims = c; },
    updateUser: async (uid: string, p: any) => { Object.assign(users.get(uid), p); },
    deleteUser: async (uid: string) => { users.delete(uid); },
    generatePasswordResetLink: async (e: string) => { resetLinks.push(e); return 'https://hr.test/reset?x=1'; },
  },
});

const CID = 'c1';
const tok = (uid: string, perms: string[] = [], cid = CID) => ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid, cs: 'ACTIVE', perms })).toString('base64')}` });
const HR = tok('u_hr', ['onboarding.manage']);
fdb.seed('companies', CID, { id: CID, name: 'Acme', status: 'ACTIVE', modules: [], adminEmail: 'boss@acme.com', employeeIdPrefix: 'AC', nextEmployeeNumber: 2 });
fdb.seed('roles', 'c1_employee', { id: 'c1_employee', companyId: CID, name: 'employee', permissions: [], portal: 'EMPLOYEE', isAdmin: false });
fdb.seed('employees', 'u_hr', { companyId: CID, authUid: 'u_hr', empId: 'AC001', name: 'Hana HR', email: 'u_hr@acme.com', active: true });
const app = (id: string, name: string, email: string) => fdb.seed('applications', id, { id, companyId: CID, name, email, emailLower: email, mobile: '', designation: 'Dev', designationKey: 'dev', status: 'Selected', source: 'MANUAL', createdAt: new Date().toISOString() });
app('a1', 'Guy New', 'guy@mail.com');
const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const call = (headers: any, method: string, action: string, body: any = {}, query: any = {}) => routeOnboarding({ method, action, headers, body, query, origin: 'https://hr.test' }) as Promise<any>;
const rec = (id: string) => fdb.all('onboardings').find((o: any) => o.id === id) as any;
const emp = (uid: string) => fdb.all('employees').find((e: any) => e.authUid === uid) as any;
const PDF = Buffer.from('%PDF-1.4 test');

async function main() {
  // ---- start: account exists with the onboarding ID but is blocked, and no invitation goes out
  const st = await call(HR, 'POST', 'start', { applicationId: 'a1', onboardingDate: day(10) });
  assert.equal(st.status, 200, JSON.stringify(st.json));
  const id = st.json.onboardingId;
  const uid = rec(id).employeeUid;
  assert.ok(uid, JSON.stringify(rec(id)));
  assert.equal(emp(uid).empId, st.json.employeeId, 'same employee ID as onboarding');
  assert.equal(emp(uid).active, false);
  assert.equal(users.get(uid).disabled, true, 'cannot sign in before verification');
  assert.deepEqual(users.get(uid).claims.perms, []);
  assert.deepEqual(emp(uid).roleIds, ['c1_employee']);
  assert.equal(resetLinks.length, 0, 'no set-password link before verification');
  assert.equal((await loadPeople(CID)).find((p) => p.uid === uid)!.active, false, 'not counted as active staff');
  assert.equal((await profileOf(CID, uid))!.joinDate, day(10));

  // another new account cannot be given the joiner's code
  const other = await createBlockedJoinerAccount(CID, { name: 'Someone Else', email: 'else@mail.com' });
  assert.notEqual(other.empId, st.json.employeeId);

  // ---- uploads show on the profile as soon as they happen, including replacements
  const token = rec(id).token;
  const list = async (h: any, who?: string) => call(h, 'GET', 'employee-docs', {}, who ? { uid: who } : {});
  const key = ONBOARDING_DOCUMENTS[1].key;
  assert.equal((await handleCandidateUpload(token, key, 'first.pdf', 'application/pdf', PDF)).status, 200);
  const named = async () => (await list(HR, uid)).json.items[0].documents.find((d: any) => d.key === key).uploaded.fileName;
  assert.equal(await named(), 'first.pdf');
  await new Promise((r) => setTimeout(r, 5)); // stored file ids are timestamped
  await handleCandidateUpload(token, key, 'second.pdf', 'application/pdf', PDF);
  assert.equal(await named(), 'second.pdf');
  const shown = JSON.stringify((await list(HR, uid)).json);
  assert.ok(!shown.includes(token) && !shown.includes('priorMatches') && !shown.includes('accounts'), 'only the documents are exposed');

  // ---- who may read them
  const file = (h: any, q: any) => call(h, 'GET', 'employee-doc-file', {}, q);
  const own = await file(tok(uid), { id, key });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  assert.equal(String(own.file.data), String(PDF));
  assert.equal((await file(HR, { uid, id, key })).status, 200);
  assert.equal((await list(tok('u_peer'), uid)).status, 403);
  assert.equal((await list(tok('u_peer', ['lifecycle.manage']), uid)).status, 403);
  assert.equal((await file(tok('u_peer'), { id, key })).status, 404, 'cannot read another person by guessing the record id');
  assert.equal((await list(tok('u_hr', ['onboarding.manage'], 'c2'), uid)).json.items?.length || 0, 0);
  assert.equal((await list({}, uid)).status, 401);

  // ---- date change moves the joining date; verification switches the account on and invites
  await call(HR, 'POST', 'update-date', { onboardingId: id, onboardingDate: day(12) });
  assert.equal((await profileOf(CID, uid))!.joinDate, day(12));
  await fdb.collection('onboardings').doc(id).update({ status: 'DOCS_SUBMITTED' });
  const ver = await call(HR, 'POST', 'review-docs', { onboardingId: id, decision: 'VERIFY' });
  assert.equal(ver.status, 200, JSON.stringify(ver.json));
  assert.equal(emp(uid).active, true);
  assert.equal(users.get(uid).disabled, false);
  assert.equal(rec(id).accountState, 'ACTIVE');
  assert.ok(rec(id).inviteSentAt);
  assert.deepEqual(resetLinks, ['guy@mail.com']);
  await call(HR, 'POST', 'account', { onboardingId: id });
  assert.equal(resetLinks.length, 2, 'HR can send the invitation again');

  // ---- withdrawn or rejected switches it off again
  await revokeOnboardingAccount(CID, id, 'HR');
  assert.equal(emp(uid).active, false);
  assert.equal(users.get(uid).disabled, true);

  // ---- rejected at verification: stays blocked, never invited
  app('a2', 'Rita Rejected', 'rita@mail.com');
  const r2 = (await call(HR, 'POST', 'start', { applicationId: 'a2', onboardingDate: day(10) })).json.onboardingId;
  await fdb.collection('onboardings').doc(r2).update({ status: 'DOCS_SUBMITTED' });
  resetLinks = [];
  await call(HR, 'POST', 'review-docs', { onboardingId: r2, decision: 'REJECT', reason: 'no' });
  assert.equal(users.get(rec(r2).employeeUid).disabled, true);
  assert.equal(rec(r2).accountState, 'DISABLED');
  assert.equal(resetLinks.length, 0);
  assert.equal((await call(HR, 'POST', 'account', { onboardingId: r2 })).status, 409);

  // ---- candidate marked Rejected after verification switches the account off
  app('a5', 'Mark Later', 'mark@mail.com');
  const r5 = (await call(HR, 'POST', 'start', { applicationId: 'a5', onboardingDate: day(10) })).json.onboardingId;
  await fdb.collection('onboardings').doc(r5).update({ status: 'DOCS_SUBMITTED' });
  await call(HR, 'POST', 'review-docs', { onboardingId: r5, decision: 'VERIFY' });
  await call(HR, 'POST', 'set-status', { applicationId: 'a5', status: 'REJECTED' });
  assert.equal(users.get(rec(r5).employeeUid).disabled, true);

  // ---- an existing onboarding with no account (made before this feature): the button creates it, still blocked
  fdb.seed('onboardings', 'old1', { id: 'old1', companyId: CID, applicationId: 'x', employeeId: 'AC050', name: 'Old Joiner', email: 'old@mail.com', designation: 'Dev', onboardingDate: day(1), status: 'DOCS_REQUESTED', docs: {}, events: [], token: 'a'.repeat(48), createdAt: new Date().toISOString() });
  resetLinks = [];
  const made = await call(HR, 'POST', 'account', { onboardingId: 'old1' });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(emp(rec('old1').employeeUid).empId, 'AC050');
  assert.equal(users.get(rec('old1').employeeUid).disabled, true);
  assert.equal(resetLinks.length, 0);
  assert.equal((await call(tok(uid), 'POST', 'account', { onboardingId: 'old1' })).status, 403);

  // ---- an email that already has an account: prior-employee review first, then linked and left alone
  users.set('u_ex', { uid: 'u_ex', email: 'ex@mail.com', disabled: false, claims: {} });
  fdb.seed('employees', 'u_ex', { companyId: CID, authUid: 'u_ex', empId: 'AC777', name: 'Ex Person', email: 'ex@mail.com', active: true });
  app('a3', 'Ex Person', 'ex@mail.com');
  const r3 = (await call(HR, 'POST', 'start', { applicationId: 'a3', onboardingDate: day(10) })).json;
  assert.equal(r3.status, 'PRIOR_EMPLOYEE_REVIEW');
  assert.equal(rec(r3.onboardingId).employeeUid, undefined, 'nothing is linked before HR decides');
  await call(HR, 'POST', 'decide-prior', { onboardingId: r3.onboardingId, decision: 'PROCEED' });
  assert.equal(rec(r3.onboardingId).accountOrigin, 'LINKED');
  assert.match(rec(r3.onboardingId).accountNote, /AC777/);
  resetLinks = [];
  await call(HR, 'POST', 'set-status', { applicationId: 'a3', status: 'REJECTED' });
  assert.equal(users.get('u_ex').disabled, false, 'an older account is never switched off');
  assert.equal(emp('u_ex').active, true);
  assert.equal(resetLinks.length, 0);

  // ---- access can never come back by accident
  app('a6', 'Wendy Withdrawn', 'wendy@mail.com');
  const r6 = (await call(HR, 'POST', 'start', { applicationId: 'a6', onboardingDate: day(10) })).json.onboardingId;
  fdb.seed('hiringItems', 'off6', { id: 'off6', companyId: CID, kind: 'offer', status: 'WITHDRAWN' });
  await fdb.collection('onboardings').doc(r6).update({ status: 'DOCS_SUBMITTED', offerId: 'off6' });
  resetLinks = [];
  await call(HR, 'POST', 'review-docs', { onboardingId: r6, decision: 'VERIFY' });
  assert.equal(users.get(rec(r6).employeeUid).disabled, true, 'withdrawn offer: verifying does not give access');
  assert.equal((await call(HR, 'POST', 'account', { onboardingId: r6 })).status, 409);
  assert.equal(resetLinks.length, 0);

  app('a7', 'Leo Left', 'leo@mail.com');
  const r7 = (await call(HR, 'POST', 'start', { applicationId: 'a7', onboardingDate: day(10) })).json.onboardingId;
  await fdb.collection('onboardings').doc(r7).update({ status: 'DOCS_SUBMITTED' });
  await call(HR, 'POST', 'review-docs', { onboardingId: r7, decision: 'VERIFY' });
  const leo = rec(r7).employeeUid;
  await fdb.collection('employees').doc(leo).update({ active: false }); // switched off in Administration
  await fdb.collection('onboardings').doc(r7).update({ status: 'ONBOARDED' });
  resetLinks = [];
  await call(HR, 'POST', 'account', { onboardingId: r7 });
  assert.equal(emp(leo).active, false, 'sending again never re-enables someone who was switched off');
  assert.equal(resetLinks.length, 0);

  console.log('onboarding.account.test.ts passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
