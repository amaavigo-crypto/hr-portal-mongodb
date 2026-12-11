import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';

const { rupeesInWords } = await import('../src/components/payroll/payslipPdf.ts');
assert.equal(rupeesInWords(36800), 'Thirty Six Thousand Eight Hundred');
assert.equal(rupeesInWords(98000), 'Ninety Eight Thousand');
assert.equal(rupeesInWords(125000.5), 'One Lakh Twenty Five Thousand and Fifty Paise');
assert.equal(rupeesInWords(23456789), 'Two Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine');
assert.equal(rupeesInWords(0), 'Zero');

// Company logo: company admin only, images only, size-limited.
const fdb = new FakeFirestore();
const tok = (o: any) => Buffer.from(JSON.stringify(o)).toString('base64');
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } as any });
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '{"fake":true}';
const { routeCompanyProfile } = await import('../api/_lib/companyProfileApi.ts');
fdb.seed('companies', 'c1', { id: 'c1', name: 'Co', status: 'ACTIVE' });
const admin = { authorization: `Bearer ${tok({ uid: 'a', email: 'a@x.com', cid: 'c1', cs: 'ACTIVE', adm: true, perms: [] })}` };
const staff = { authorization: `Bearer ${tok({ uid: 'b', email: 'b@x.com', cid: 'c1', cs: 'ACTIVE', adm: false, perms: [] })}` };
const png = 'data:image/png;base64,iVBORw0KGgo=';
let r = await routeCompanyProfile({ method: 'POST', action: 'company-logo-save', headers: staff, body: { logo: png } });
assert.equal(r.status, 403);
r = await routeCompanyProfile({ method: 'POST', action: 'company-logo-save', headers: admin, body: { logo: 'data:text/html;base64,PGI+' } });
assert.equal(r.status, 400);
r = await routeCompanyProfile({ method: 'POST', action: 'company-logo-save', headers: admin, body: { logo: 'data:image/png;base64,' + 'A'.repeat(420_000) } });
assert.equal(r.status, 400);
r = await routeCompanyProfile({ method: 'POST', action: 'company-logo-save', headers: admin, body: { logo: png } });
assert.equal(r.status, 200, JSON.stringify(r.json));
assert.equal(fdb.all('companies')[0].logoUrl, png);
r = await routeCompanyProfile({ method: 'POST', action: 'company-logo-save', headers: admin, body: { logo: '' } });
assert.equal(r.status, 200);
assert.equal(fdb.all('companies')[0].logoUrl, '');
console.log('payslip template: ok');
