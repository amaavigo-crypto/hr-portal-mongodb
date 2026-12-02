import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { startOnboarding } from '../api/_lib/onboarding.ts';
import { getApplicationRecord } from '../api/_lib/serverSheets.ts';

// The home company takes candidates from the website feed AND keeps stored applications (webhook, manual, copied website rows).
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: {} } as any);
process.env.HOME_COMPANY_ID = 'home';
globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, data: [{ id: 41, name: 'Web Person', email: 'web@x.com', designation: 'Dev', status: 'New Applicant' }] }), { status: 200, headers: { 'content-type': 'application/json' } })) as any;
const base = { companyId: 'home', status: 'Selected', designation: 'Dev', designationKey: 'dev', mobile: '9876543210', createdAt: new Date().toISOString(), source: 'WEBHOOK' };
fdb.seed('applications', 'abc123', { ...base, id: 'abc123', name: 'Hook Person', email: 'hook@x.com', emailLower: 'hook@x.com' });
fdb.seed('applications', 'web_home_77', { ...base, id: 'web_home_77', name: 'Copied Person', email: 'copy@x.com', emailLower: 'copy@x.com' });
fdb.seed('applications', 'other1', { ...base, companyId: 'someone-else', id: 'other1', name: 'Not Ours', email: 'no@x.com', emailLower: 'no@x.com' });
const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

async function main() {
  for (const [id, email] of [['abc123', 'hook@x.com'], ['web_home_77', 'copy@x.com'], ['41', 'web@x.com']]) {
    const rec = await getApplicationRecord('home', id);
    assert.equal(rec?.email, email, `found ${id}`);
    assert.equal(rec?.id, id);
    const r: any = await startOnboarding('home', { applicationId: id, onboardingDate: day, hrName: 'HR', hrEmail: 'hr@x.com' }, 'https://hr.test');
    assert.equal(r.status, 200, `${id}: ${JSON.stringify(r.json)}`);
  }
  assert.equal(await getApplicationRecord('home', 'other1'), null, "another company's candidate stays hidden");
  assert.equal(await getApplicationRecord('home', 'missing'), null);
  console.log('onboarding.homecompany.test.ts passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
