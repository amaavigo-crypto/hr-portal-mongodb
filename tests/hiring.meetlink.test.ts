/** The company's saved default meeting link: who may set it, when it is used, and keeping its one shared room free. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeHiring } from '../api/_lib/hiringRouter.ts';
import { __setInterviewMailer } from '../api/_lib/interviewApi.ts';
import { __setBookingMailer } from '../api/_lib/bookingApi.ts';
import { cleanMeetingLink } from '../api/_lib/meetLinkApi.ts';
import { createApplication, normalizeApplicationInput } from '../api/_lib/recruitmentData.ts';
import { listItems } from '../api/_lib/pipelineApi.ts';

for (const k of ['APP_BASE_URL', 'APP_URL', 'GOOGLE_CLIENT_ID', 'MS_TENANT_ID']) delete process.env[k];
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const mail: { to: string; body: string }[] = [];
const catcher: any = async (p: any) => { mail.push({ to: p.to, body: p.body }); return { success: true, provider: 'test' }; };
__setInterviewMailer(catcher); __setBookingMailer(catcher);

const tok = (uid: string, perms: string[] = [], adm = false, cid = 'c1') => ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid, cs: 'ACTIVE', perms, adm })).toString('base64')}` });
const ADMIN = tok('boss', [], true); const HR = tok('hr', ['app.manage']); const STAFF = tok('dev'); const OTHER = tok('o1', [], true, 'c2');
const get = (h: any, action: string, query: any = {}) => routeHiring({ method: 'GET', action, query, headers: h, origin: 'https://hr.example.com' }) as Promise<any>;
const post = (h: any, action: string, body: any = {}) => routeHiring({ method: 'POST', action, query: {}, body, headers: h, origin: 'https://hr.example.com' }) as Promise<any>;
const okc = (r: any, m = '') => { assert.equal(r.status, 200, `${m} ${JSON.stringify(r.json)}`); return r.json; };
const emp = (id: string, cid = 'c1') => fdb.seed('employees', id, { companyId: cid, authUid: id, name: id, email: `${id}@acme.com`, active: true });
['boss', 'hr', 'dev', 'lead', 'qa', 'pm'].forEach((x) => emp(x)); emp('o1', 'c2');
fdb.seed('companies', 'c1', { name: 'Acme', status: 'ACTIVE' }); fdb.seed('companies', 'c2', { name: 'Other', status: 'ACTIVE' });
const newApp = async (name: string) => (await createApplication('c1', normalizeApplicationInput({ name, email: `${name.toLowerCase()}@mail.com`, designation: 'Designer', experience: '3 years' }).value!, 'MANUAL')).id;
const base = new Date(Math.ceil(Date.now() / 3600_000) * 3600_000 + 48 * 3600_000).getTime();
const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
const ROOM = 'https://meet.google.com/abc-defg-hij';
const iv = (applicationId: string, minute: number, extra: any = {}) => ({ applicationId, startIso: at(minute), durationMinutes: 45, mode: 'Video', round: 'Round 1', panel: ['dev'], ...extra });

async function main() {
  // ---- only a Company Admin sets it; only https
  for (const bad of ['http://meet.google.com/x', 'javascript:alert(1)', 'meet.google.com/x', 'https://a b.com', 'https://user:pw@x.com/', 'https://localhost/x', 'https://x.com/"><script>']) assert.equal(cleanMeetingLink(bad), null, bad);
  assert.equal((await post(HR, 'meetlink-save', { link: ROOM })).status, 403);
  assert.equal((await post(ADMIN, 'meetlink-save', { link: 'http://x.com/a' })).status, 400);
  assert.equal((await post(ADMIN, 'meetlink-save', {})).status, 400, 'a missing value never removes the link');
  assert.equal((await get(STAFF, 'meetlink-get')).status, 403);
  const a = await newApp('Asha'); const b = await newApp('Ben'); const c = await newApp('Cara'); const d = await newApp('Dan');

  // ---- with nothing saved, behaviour is as before
  assert.equal(okc(await post(HR, 'int-schedule', iv(d, 3000))).interview.location, '');

  okc(await post(ADMIN, 'meetlink-save', { link: ` ${ROOM} ` }));
  assert.equal(okc(await get(HR, 'meetlink-get')).link, ROOM);
  assert.equal(okc(await get(OTHER, 'meetlink-get')).link, '', 'another company has its own');

  // ---- HR schedules without typing a link
  mail.length = 0;
  const first = okc(await post(HR, 'int-schedule', iv(a, 0))).interview;
  assert.equal(first.location, ROOM); assert.equal(first.meetProvider, 'default');
  assert.match(mail.find((m) => m.to === 'asha@mail.com')!.body, /wait until you're let in/);
  assert.ok(!/let in/.test(mail.find((m) => m.to === 'dev@acme.com')!.body));

  // ---- the shared room: different interviewers still clash, and 15 minutes must stay free
  for (const minute of [20, 55, -55]) {
    const r = await post(HR, 'int-schedule', iv(b, minute, { panel: ['lead'] }));
    assert.equal(r.status, 409, `${minute}`); assert.match(r.json.error, /meeting link is already in use/); assert.ok(r.json.canForce);
  }
  assert.match((await post(HR, 'int-schedule', iv(b, 20, { panel: ['lead'], location: ROOM }))).json.error, /already in use/, 'typing the same link is checked too');
  assert.equal(okc(await post(HR, 'int-schedule', iv(b, 20, { panel: ['lead'], location: 'https://zoom.us/j/9' }))).interview.meetProvider, 'manual', 'another link is another room');
  okc(await post(HR, 'int-schedule', iv(c, 60, { panel: ['qa'] })), 'exactly 15 minutes later is fine');
  okc(await post(HR, 'int-schedule', iv(d, 10, { panel: ['pm'], force: true })), 'HR may schedule anyway');

  // ---- changing the default leaves existing interviews alone, including on reschedule
  okc(await post(ADMIN, 'meetlink-save', { link: 'https://zoom.us/j/555' }));
  assert.equal(okc(await post(HR, 'int-reschedule', { id: first.id, startIso: at(600) })).interview.location, ROOM);
  okc(await post(ADMIN, 'meetlink-save', { link: ROOM }));

  // ---- candidate picks: no link needed, clashing times are hidden, and two people cannot take the room at once
  const e = await newApp('Eve'); const f = await newApp('Fay');
  const offer = { round: 'Culture', mode: 'Video', durationMinutes: 45, location: '', slots: [at(75), at(1000), at(1030)] };
  mail.length = 0;
  okc(await post(HR, 'book-create', { applicationId: e, ...offer, panel: ['lead'] }));
  okc(await post(HR, 'book-create', { applicationId: f, ...offer, panel: ['qa'] }));
  const token = (to: string) => mail.find((m) => m.to === to)!.body.match(/\?book=([a-f0-9]{48})/)![1];
  const te = token('eve@mail.com'); const tf = token('fay@mail.com');
  assert.deepEqual(okc(await get({}, 'book-public-get', { token: te })).slots, [at(1000), at(1030)], 'at(75) is too close to the 60-105 interview');
  mail.length = 0;
  const both = await Promise.all([
    post({ 'x-real-ip': '1.1.1.1' }, 'book-public-pick', { token: te, slot: at(1000) }),
    post({ 'x-real-ip': '2.2.2.2' }, 'book-public-pick', { token: tf, slot: at(1030) }),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.json)));
  const booked = (await listItems('c1', 'interview')).filter((i) => i.round === 'Culture');
  assert.equal(booked.length, 1); assert.equal(booked[0].location, ROOM);
  assert.ok(mail.some((m) => /wait until you're let in/.test(m.body)));

  // ---- saved slots may leave the link empty; removing the default stops dead links going out
  okc(await post(HR, 'slotplan-save', { designation: 'Designer', ...offer, panel: ['lead'], slots: [at(2000)] }));
  okc(await post(ADMIN, 'meetlink-save', { link: '' }));
  const g = await newApp('Gil');
  assert.match((await post(HR, 'book-create', { applicationId: g, ...offer, panel: ['pm'] })).json.error, /meeting link/i);
  const loser = both[0].status === 200 ? tf : te;
  const r = await post({ 'x-real-ip': '3.3.3.3' }, 'book-public-pick', { token: loser, slot: at(2000 - 970) });
  assert.ok(r.status === 502 || r.status === 409, 'no booking without a link');
  assert.equal((await listItems('c1', 'interview')).filter((i) => i.round === 'Culture').length, 1);

  // ---- automatic links win; if they fail, the shared room is not used silently
  okc(await post(ADMIN, 'meetlink-save', { link: ROOM }));
  Object.assign(process.env, { MS_TENANT_ID: 't', MS_CLIENT_ID: 'c', MS_CLIENT_SECRET: 's', MS_ORGANIZER_UPN: 'u@x.com' });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error('offline'); }) as any;
  try {
    assert.equal(okc(await get(HR, 'meetlink-get')).automatic, 'teams');
    const failed = await post(HR, 'int-schedule', iv(g, 5000, { panel: ['pm'] }));
    assert.equal(failed.status, 502, JSON.stringify(failed.json)); assert.match(failed.json.error, /Teams link could not be made/);
    assert.equal((await listItems('c1', 'interview')).filter((i) => i.applicationId === g).length, 0);
    assert.equal(okc(await post(HR, 'int-schedule', iv(g, 5000, { panel: ['pm'], location: 'https://zoom.us/j/1' }))).interview.location, 'https://zoom.us/j/1');
  } finally { globalThis.fetch = realFetch; for (const k of ['MS_TENANT_ID', 'MS_CLIENT_ID', 'MS_CLIENT_SECRET', 'MS_ORGANIZER_UPN']) delete process.env[k]; }

  console.log('hiring meet link tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
