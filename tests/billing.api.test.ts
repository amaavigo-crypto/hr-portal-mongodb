/** Plans and billing through the API: registration, approval, limits, module blocking, payments, invoices and expiry. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeTenant } from '../api/_lib/tenantAdmin.ts';
import { routeTasks } from '../api/_lib/taskApi.ts';
import { requireActiveTenant } from '../api/_lib/authContext.ts';
import { clearAccessCache } from '../api/_lib/access.ts';
import { runBillingDaily } from '../api/_lib/billingApi.ts';
import { reserveAiCall, aiUsage } from '../api/_lib/openaiHelper.ts';
import { addDays, istDate } from '../shared/billing.ts';

delete process.env.SMTP_USER; delete process.env.SMTP_PASS; delete process.env.AI_MONTHLY_CALLS;
process.env.CRON_SECRET = 'test-secret';
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '{"fake":true}';

const fdb = new FakeFirestore();
const users = new Map<string, { uid: string; email: string; claims: any }>();
let n = 0;
const byEmail = (email: string) => [...users.values()].find((u) => u.email === email);
__useFakeAdmin({
  db: fdb,
  auth: {
    verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()),
    getUser: async (uid: string) => ({ uid, email: users.get(uid)!.email, disabled: false, customClaims: users.get(uid)!.claims, metadata: {} }),
    getUserByEmail: async (email: string) => { const u = byEmail(email); if (!u) throw Object.assign(new Error('nf'), { code: 'auth/user-not-found' }); return u; },
    createUser: async (p: any) => { const uid = `u${++n}`; users.set(uid, { uid, email: p.email, claims: {} }); return { uid }; },
    updateUser: async () => undefined,
    deleteUser: async (uid: string) => { users.delete(uid); },
    setCustomUserClaims: async (uid: string, c: any) => { users.get(uid)!.claims = c; },
    revokeRefreshTokens: async () => undefined,
    generatePasswordResetLink: async () => 'https://x/reset',
  },
});

const token = (p: any) => ({ authorization: `Bearer ${Buffer.from(JSON.stringify(p)).toString('base64')}` });
const PLATFORM = token({ uid: 'platform', email: 'root@platform.com', pa: true });
/** The sign-in token a person would hold now, from the claims the server last set. */
const as = (uid: string) => token({ uid, email: users.get(uid)!.email, ...users.get(uid)!.claims });

const api = (action: string, headers: any = {}, body?: any, method = body === undefined ? 'GET' : 'POST') =>
  routeTenant({ method, action, headers, body, origin: 'https://app.example' }) as Promise<any>;
const okay = async (p: Promise<any>) => { const r = await p; assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const refused = async (p: Promise<any>, status: number, text?: RegExp) => {
  const r = await p; assert.equal(r.status, status, JSON.stringify(r.json));
  if (text) assert.match(r.json.error, text);
  return r.json;
};

const address = { address: '1 Main Road', city: 'Mumbai', state: 'Maharashtra', country: 'IN', pincode: '400001' };
const registration = (name: string, email: string, extra: any = {}) => ({
  companyName: name, adminName: 'asha admin', email, password: 'longenough1',
  mobile: { country: 'IN', number: '9876543210' }, headOffice: address, branches: [], gstin: '', ...extra,
});

async function main() {
  // ---- before any plan is published, registration needs no plan
  assert.deepEqual((await okay(api('billing-public-plans'))).plans, []);
  await refused(api('signup', {}, { ...registration('No Details', 'x@nodetails.com'), headOffice: {} }), 400);
  const early = await okay(api('signup', {}, registration('early birds ltd', 'boss@early.com', { branches: [{ ...address, name: 'navi mumbai' }] })));
  const earlyCompany = fdb.all('companies').find((c) => c.id === early.companyId)!;
  assert.equal(earlyCompany.name, 'early birds ltd', 'company names are kept as typed');
  const earlyProfile = fdb.all('companyProfiles').find((p) => p.companyId === early.companyId)!;
  assert.equal(earlyProfile.branches[0].name, 'Navi Mumbai');
  assert.ok(!fdb.all('leaveSettings').length, 'registering never creates leave locations');

  // ---- plans: only the platform admin manages them; only published ones are public
  const plan = {
    name: 'Starter', description: 'For small teams', pricePerUser: 100, minimumCharge: 0, setupFee: 500,
    cycles: [{ key: 'MONTHLY', discountPct: 0 }, { key: 'YEARLY', discountPct: 10 }],
    features: ['leave', 'payroll'], limits: { users: 10, organisations: 1, aiCallsPerMonth: 2, storageGb: 0 }, trialDays: 14, highlights: ['Email support'],
    active: true, isPublic: false,
  };
  await refused(api('billing-plan-save', as(Object.keys(Object.fromEntries(users))[0]), { plan }), 403);
  const saved = (await okay(api('billing-plan-save', PLATFORM, { plan }))).plan;
  assert.equal((await okay(api('billing-public-plans'))).plans.length, 0, 'a private plan is not shown');
  await okay(api('billing-plan-save', PLATFORM, { plan: { ...plan, id: saved.id, isPublic: true } }));
  assert.equal((await okay(api('billing-public-plans'))).plans[0].name, 'Starter');
  await refused(api('signup', {}, registration('Needs Plan', 'boss@needsplan.com')), 400, /plan/i);

  const reg = await okay(api('signup', {}, registration('Acme', 'boss@acme.com', { planId: saved.id, cycle: 'MONTHLY', seats: 2 })));
  const cid = reg.companyId;
  const boss = byEmail('boss@acme.com')!.uid;
  assert.equal(fdb.all('companyProfiles').find((p) => p.companyId === cid)!.requested.planName, 'Starter');

  // ---- approval with a trial
  await okay(api('approve-company', PLATFORM, { companyId: cid, subscription: { planId: saved.id, mode: 'TRIAL', cycle: 'MONTHLY', seats: 2 } }));
  const sub = () => fdb.all('subscriptions').find((s) => s.accountId === `acc_${cid}`)!;
  assert.equal(sub().status, 'TRIAL');
  assert.equal(sub().endDate, addDays(istDate(), 13));
  assert.deepEqual(fdb.all('companies').find((c) => c.id === cid)!.modules, [], 'documents and hiring are not in this plan');
  assert.ok(!users.get(boss)!.claims.perms.some((p: string) => p.startsWith('doc.') || p === 'talent.view'));
  const me = await okay(api('me', as(boss)));
  assert.deepEqual(me.features, ['leave', 'payroll']);
  assert.equal(me.ended, null);
  await refused(api('update-company-modules', PLATFORM, { companyId: cid, modules: ['talent-acquisition'] }), 400, /plan/);

  // ---- modules outside the plan are refused by the server, not just hidden
  const tasks: any = await routeTasks({ method: 'GET', action: 'me', headers: as(boss), query: {} });
  assert.equal(tasks.status, 403);
  assert.match(tasks.json.error, /Tasks is not part/);
  await refused(api('data-list', as(boss), { collection: 'documents' }), 403, /not part/);
  await okay(api('data-list', as(boss), { collection: 'departments' }));

  // ---- the user limit
  const roles = [`${cid}_employee`];
  const second = await okay(api('create-user', as(boss), { name: 'Bala', email: 'bala@acme.com', roleIds: roles, sendInvite: false }));
  await refused(api('create-user', as(boss), { name: 'Chitra', email: 'chitra@acme.com', roleIds: roles, sendInvite: false }), 403, /All 2 users/);
  assert.ok(!byEmail('chitra@acme.com'), 'nothing is left behind');
  await okay(api('update-user', as(boss), { userId: second.userId, active: false }));
  await okay(api('create-user', as(boss), { name: 'Chitra', email: 'chitra@acme.com', roleIds: roles, sendInvite: false }));
  await refused(api('update-user', as(boss), { userId: second.userId, active: true }), 403, /All 2 users/);

  // ---- AI calls follow the plan
  assert.equal(await reserveAiCall(cid), '');
  assert.equal(await reserveAiCall(cid), '');
  assert.match(await reserveAiCall(cid), /limit \(2 calls\)/);
  assert.equal((await aiUsage(cid)).cap, 2);

  // ---- Product info: company admin only, own company only
  const chitra = byEmail('chitra@acme.com')!.uid;
  await refused(api('billing-info', as(chitra)), 403);
  let info = await okay(api('billing-info', as(boss)));
  assert.equal(info.subscription.planName, 'Starter');
  assert.equal(info.subscription.stateLabel, 'Trial');
  assert.deepEqual(info.usage.users, { used: 2, limit: 2 });
  assert.equal(info.modules.find((m: any) => m.key === 'payroll').included, true);
  assert.equal(info.modules.find((m: any) => m.key === 'tasks').included, false);

  // ---- requests change nothing by themselves
  await refused(api('billing-request', as(boss), { kind: 'ADD_USERS', seats: 2 }), 400, /higher total/);
  const addReq = (await okay(api('billing-request', as(boss), { kind: 'ADD_USERS', seats: 5 }))).request;
  assert.equal(sub().seats, 2);
  await refused(api('billing-request-approve', as(boss), { requestId: addReq.id }), 403);
  const applied = await okay(api('billing-request-approve', PLATFORM, { requestId: addReq.id }));
  assert.equal(applied.applied, true, 'adding users on a trial costs nothing');
  assert.equal(sub().seats, 5);

  // ---- no invoices until the billing company's details are complete
  await refused(api('billing-doc-renewal', PLATFORM, { accountId: `acc_${cid}` }), 400, /billing settings/);
  await refused(api('billing-seller-save', PLATFORM, { seller: { state: 'Maharashtra', gstin: '29ABCDE1234F1Z5' } }), 400, /starts with 27/);
  await okay(api('billing-seller-save', PLATFORM, { seller: { legalName: 'Platform Pvt Ltd', address: 'Pune', state: 'Maharashtra', gstin: '27AAAAA0000A1Z5', gstRate: 18, sacCode: '998314', invoicePrefix: 'INV', paymentInstructions: 'Bank transfer' } }));

  // ---- the daily job: reminder with a payment request, once
  await fdb.collection('subscriptions').doc(`acc_${cid}`).update({ endDate: addDays(istDate(), 7) });
  clearAccessCache();
  let run: any = await runBillingDaily();
  assert.equal(run.json.reminders[0].stage, 'WEEK');
  assert.ok(run.json.reminders[0].paymentRequest);
  run = await runBillingDaily();
  assert.equal(run.json.reminders.length, 0, 'each reminder goes once');
  await refused(api('billing-daily', token({}), {}), 401);

  const due = fdb.all('billingDocs').find((d) => d.kind === 'PAYMENT_REQUEST' && d.status === 'DUE')!;
  assert.deepEqual([due.tax.taxable, due.tax.cgst, due.tax.sgst, due.tax.igst, due.tax.total], [1000, 90, 90, 0, 1180], '5 users x 100, plus the 500 setup fee');
  info = await okay(api('billing-info', as(boss)));
  assert.equal(info.subscription.paymentStatus, 'Payment due');

  // ---- marking it paid issues one tax invoice and extends the service
  const oldEnd = sub().endDate;
  const paid = await okay(api('billing-doc-pay', PLATFORM, { docId: due.id, paidOn: istDate(), reference: 'UTR123' }));
  assert.equal(paid.invoice.kind, 'TAX_INVOICE');
  assert.match(paid.invoice.number, /^INV\/\d\d-\d\d\/0001$/);
  assert.equal(sub().status, 'ACTIVE');
  assert.ok(sub().endDate > oldEnd);
  assert.equal(sub().setupFeeCharged, true);
  await refused(api('billing-doc-pay', PLATFORM, { docId: due.id, paidOn: istDate() }), 400, /not waiting/);
  assert.equal(fdb.all('billingDocs').filter((d) => d.kind === 'TAX_INVOICE').length, 1);

  // ---- another company cannot read this one's invoice
  await okay(api('approve-company', PLATFORM, { companyId: early.companyId, modules: ['talent-acquisition'] }));
  const earlyBoss = byEmail('boss@early.com')!.uid;
  await refused(api('billing-doc', as(earlyBoss), { docId: paid.invoice.id }), 404);
  await okay(api('billing-doc', as(boss), { docId: paid.invoice.id }));
  // and a company without a plan keeps working, with no limit
  assert.equal((await okay(api('me', as(earlyBoss)))).features, null);
  await requireActiveTenant(as(earlyBoss));
  await okay(api('create-user', as(earlyBoss), { name: 'Free', email: 'free@early.com', roleIds: [`${early.companyId}_employee`], sendInvite: false }));
  const earlyInfo = await okay(api('billing-info', as(earlyBoss)));
  assert.equal(earlyInfo.subscription, null);
  assert.equal(earlyInfo.plans.length, 1);

  // ---- a price change leaves existing customers alone until they are moved
  await okay(api('billing-plan-save', PLATFORM, { plan: { ...plan, id: saved.id, isPublic: true, pricePerUser: 150 } }));
  assert.equal(sub().terms.pricePerUser, 100);
  const overview = await okay(api('billing-admin', PLATFORM));
  assert.equal(overview.accounts.find((a: any) => a.accountId === `acc_${cid}`).planOutOfDate, true);
  await okay(api('billing-sub-apply-latest', PLATFORM, { accountId: `acc_${cid}` }));
  assert.equal(sub().terms.pricePerUser, 150);

  // ---- expiry: employees are locked out; the company admin still reaches billing; nothing is deleted
  const people = fdb.all('employees').length;
  await okay(api('billing-sub-update', PLATFORM, { accountId: `acc_${cid}`, endDate: addDays(istDate(), -1) }));
  await assert.rejects(() => requireActiveTenant(as(boss)), /subscription has ended/);
  await refused(api('data-list', as(chitra), { collection: 'departments' }), 402);
  await refused(api('create-user', as(boss), { name: 'Late', email: 'late@acme.com', roleIds: roles }), 402);
  await okay(api('data-get', as(chitra), { collection: 'companies', id: cid }));
  assert.ok((await okay(api('me', as(chitra)))).ended);
  info = await okay(api('billing-info', as(boss)));
  assert.equal(info.subscription.stateLabel, 'Expired');
  const renew = (await okay(api('billing-request', as(boss), { kind: 'RENEW' }))).request;
  const approved = await okay(api('billing-request-approve', PLATFORM, { requestId: renew.id }));
  await okay(api('billing-doc-pay', PLATFORM, { docId: approved.document.id, paidOn: istDate() }));
  await requireActiveTenant(as(boss));
  assert.equal(sub().periodStart, istDate(), 'a late renewal starts on the day it is paid');
  assert.equal(fdb.all('employees').length, people);

  // ---- removing the subscription removes the limits
  await okay(api('billing-sub-remove', PLATFORM, { accountId: `acc_${cid}` }));
  assert.equal((await okay(api('me', as(boss)))).features, null);

  console.log('billing api: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
