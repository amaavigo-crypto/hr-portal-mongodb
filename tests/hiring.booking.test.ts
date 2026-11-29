/** Meet link automation (HR or candidate picks the time), interviewer feedback links and in-app updates. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routeHiring } from '../api/_lib/hiringRouter.ts';
import { __setInterviewMailer, sendDueReminders } from '../api/_lib/interviewApi.ts';
import { __setBookingMailer, __setBookingNow, sweepBookings } from '../api/_lib/bookingApi.ts';
import { __setMailer as __setFlowMailer, sweepFlows } from '../api/_lib/flowApi.ts';
import { createApplication, normalizeApplicationInput } from '../api/_lib/recruitmentData.ts';
import { listItems, putItem } from '../api/_lib/pipelineApi.ts';
import { makeStep, validateFlow, type FlowStep } from '../shared/flowEngine.ts';
import { cleanSlots, freeSlots, bookingDays, schedulingOf } from '../shared/booking.ts';

delete process.env.APP_BASE_URL; delete process.env.APP_URL;
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const mail: { to: string; subject: string; body: string; ics?: any }[] = [];
const catcher: any = async (p: any) => { mail.push({ to: p.to, subject: p.subject, body: p.body, ics: p.icalEvent }); return { success: true, provider: 'test' }; };
__setInterviewMailer(catcher); __setBookingMailer(catcher);
__setFlowMailer(async () => ({ ok: true }));

const CID = 'c1';
const tok = (uid: string, perms: string[] = [], cid = CID) => ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid, cs: 'ACTIVE', perms })).toString('base64')}` });
const HR = tok('hr', ['app.manage']); const DEV = tok('dev'); const NOBODY = tok('nobody'); const OTHER = tok('o1', ['app.manage'], 'c2');
const SITE = 'https://hr.example.com';
const get = (h: any, action: string, query: any = {}, origin: string | undefined = SITE) => routeHiring({ method: 'GET', action, query, headers: h, origin }) as Promise<any>;
const post = (h: any, action: string, body: any = {}, origin: string | undefined = SITE) => routeHiring({ method: 'POST', action, query: {}, body, headers: h, origin }) as Promise<any>;
const okc = (r: any, m = '') => { assert.equal(r.status, 200, `${m} ${JSON.stringify(r.json)}`); return r.json; };
const pub = (ip: string) => ({ 'x-real-ip': ip });

const emp = (id: string, cid = CID) => fdb.seed('employees', id, { companyId: cid, authUid: id, name: id.toUpperCase(), email: `${id}@acme.com`, active: true, perms: [], roleIds: [] });
['hr', 'dev', 'lead', 'guest', 'nobody'].forEach((x) => emp(x)); emp('o1', 'c2');
fdb.seed('companies', CID, { status: 'ACTIVE', name: 'Acme' }); fdb.seed('companies', 'c2', { status: 'ACTIVE', name: 'Other' });

const newApp = async (name: string) => (await createApplication(CID, normalizeApplicationInput({ name, email: `${name.toLowerCase()}@mail.com`, designation: 'Designer', experience: '3 years' }).value!, 'MANUAL')).id;
const at = (hours: number) => new Date(Math.ceil(Date.now() / 3600_000) * 3600_000 + hours * 3600_000).toISOString();
const MEET = 'https://zoom.us/j/123';
const tokenIn = (body: string, key: 'book' | 'feedback') => body.match(new RegExp(`\\?${key}=([a-f0-9]{48})`))?.[1] || '';
const interviews = async () => listItems(CID, 'interview');
const bookings = async () => listItems(CID, 'booking');
const inbox = (uid: string) => fdb.all('leaveNotifications').filter((n: any) => n.uid === uid);

async function main() {
  // ---- pure rules
  assert.equal(schedulingOf({}), 'hr', 'flows saved before this change keep "I\'ll pick it"');
  assert.equal(bookingDays(undefined), 3); assert.equal(bookingDays(99), 14);
  assert.deepEqual(cleanSlots(['nonsense', at(-1), at(5), at(5), at(3)], Date.now()), [at(3), at(5)]);
  assert.deepEqual(freeSlots([at(0), at(5), at(7)], 45, [{ startIso: at(5), durationMinutes: 30 }], Date.now()), [at(7)]);

  const asha = await newApp('Asha'); const ben = await newApp('Ben');
  const base = { round: 'Round 1', mode: 'Video', durationMinutes: 45, location: MEET, panel: ['dev'], guests: ['guest@acme.com'], slots: [at(30), at(32), at(34)] };

  // ---- only hiring managers create links; bad input is refused
  assert.equal((await post(DEV, 'book-create', { applicationId: asha, ...base })).status, 403);
  assert.equal((await post(OTHER, 'book-create', { applicationId: asha, ...base })).status, 404, 'another company cannot see the candidate');
  assert.equal((await post(HR, 'book-create', { applicationId: asha, ...base, panel: [] })).status, 400);
  assert.equal((await post(HR, 'book-create', { applicationId: asha, ...base, slots: [] })).status, 400);
  assert.match((await post(HR, 'book-create', { applicationId: asha, ...base, location: '' })).json.error, /meeting link/i, 'a video interview must be able to get a link');
  assert.equal(mail.length, 0);

  // ---- send a link; the candidate sees times and nothing about the interviewers
  okc(await post(HR, 'book-create', { applicationId: asha, ...base }));
  okc(await post(HR, 'book-create', { applicationId: ben, ...base }));
  const ashaTok = tokenIn(mail.find((m) => m.to === 'asha@mail.com')!.body, 'book');
  const benTok = tokenIn(mail.find((m) => m.to === 'ben@mail.com')!.body, 'book');
  assert.ok(ashaTok && benTok && ashaTok !== benTok);
  assert.equal((await interviews()).length, 0, 'nothing is scheduled until the candidate picks');
  const seen = okc(await get({}, 'book-public-get', { token: ashaTok }));
  assert.equal(seen.state, 'OPEN'); assert.equal(seen.slots.length, 3);
  assert.ok(!/dev@|DEV|guest@/.test(JSON.stringify(seen)), 'no interviewer or guest details on the public page');
  assert.equal((await get({}, 'book-public-get', { token: 'a'.repeat(48) })).status, 404);
  const hrList = okc(await get(HR, 'book-list', { applicationId: asha }));
  assert.equal(hrList.items[0].status, 'OPEN');
  assert.equal((await get(DEV, 'book-list', { applicationId: asha })).status, 403);

  // ---- two candidates take the same time at once: only one gets it
  mail.length = 0;
  const both = await Promise.all([
    post(pub('1.1.1.1'), 'book-public-pick', { token: ashaTok, slot: seen.slots[0] }, 'https://evil.example'),
    post(pub('2.2.2.2'), 'book-public-pick', { token: benTok, slot: seen.slots[0] }),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.json)));
  assert.equal((await interviews()).length, 1);
  const first = (await interviews())[0];
  const winner = both[0].status === 200 ? ashaTok : benTok; const loser = winner === ashaTok ? benTok : ashaTok;
  assert.equal(first.location, MEET);
  assert.ok(!mail.some((m) => /evil\.example/.test(m.body)), 'a public request cannot change the address used in emails');

  // ---- the same link pressed twice never makes a second interview
  const again = await post(pub('3.3.3.3'), 'book-public-pick', { token: winner, slot: seen.slots[1] });
  assert.equal(again.status, 409); assert.equal((await interviews()).length, 1);
  const done = okc(await get({}, 'book-public-get', { token: winner }));
  assert.equal(done.state, 'BOOKED'); assert.equal(done.location, MEET);
  // the other candidate no longer sees the taken time, and can double-click another one
  assert.ok(!okc(await get({}, 'book-public-get', { token: loser })).slots.includes(seen.slots[0]));
  const twice = await Promise.all([1, 2].map((n) => post(pub(`4.4.4.${n}`), 'book-public-pick', { token: loser, slot: seen.slots[1] })));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await interviews()).length, 2);

  // ---- interviewer emails carry the feedback link; the candidate's does not; the app shows an update
  const devMail = mail.find((m) => m.to === 'dev@acme.com')!;
  assert.match(devMail.body, new RegExp(`${SITE}/\\?interview=`));
  assert.match(mail.find((m) => m.to === 'guest@acme.com')!.body, /\?interview=/, 'an employee guest gets it too');
  assert.ok(mail.filter((m) => /@mail\.com$/.test(m.to)).every((m) => !/\?interview=|\?feedback=/.test(m.body)));
  assert.ok(inbox('dev').some((n: any) => String(n.link).startsWith('hiring-interview:')));
  assert.ok(inbox('hr').some((n: any) => n.link === 'hiring-candidates' && /Interview booked/.test(n.title)), 'HR hears about the booking');
  const mine = okc(await get(DEV, 'hupdates-list')); assert.ok(mine.unread > 0);
  assert.equal(okc(await get(NOBODY, 'hupdates-list')).items.length, 0, 'people only see their own updates');
  okc(await post(DEV, 'hupdates-read', { all: true })); assert.equal(okc(await get(DEV, 'hupdates-list')).unread, 0);

  // ---- resume and job details: only for people on the interview, without contact details or pay
  fdb.seed('applications', first.applicationId, { ...fdb.all('applications').find((a: any) => a.id === first.applicationId), resumeUrl: 'https://files.example/cv.pdf', expectedCtcLpa: 12, mobile: '9999999999' });
  const brief = okc(await get(DEV, 'int-brief', { interviewId: first.id }));
  assert.equal(brief.resumeUrl, 'https://files.example/cv.pdf');
  assert.ok(!/@mail\.com|9999999999|expectedCtc/.test(JSON.stringify(brief)));
  okc(await get(tok('guest'), 'int-brief', { interviewId: first.id }));
  assert.equal((await get(NOBODY, 'int-brief', { interviewId: first.id })).status, 403);
  assert.equal((await get(OTHER, 'int-brief', { interviewId: first.id })).status, 404);

  // ---- outside interviewers: a private link for one interview only
  const cara = await newApp('Cara');
  mail.length = 0;
  const outside = [{ name: 'Olive Outside', email: 'olive@partner.com' }];
  assert.equal((await post(HR, 'int-schedule', { applicationId: cara, startIso: at(50), mode: 'Video', location: MEET, panel: ['lead'], outsiders: [{ name: 'x', email: 'dev@acme.com' }] })).status, 400, 'employees are not outsiders');
  assert.equal((await post(HR, 'int-schedule', { applicationId: cara, startIso: at(50), mode: 'Video', location: MEET, panel: [], outsiders: [{ name: 'x', email: 'cara@mail.com' }] })).status, 400, 'the candidate cannot interview');
  const sch = okc(await post(HR, 'int-schedule', { applicationId: cara, startIso: at(50), mode: 'Video', location: MEET, panel: ['lead'], outsiders: outside }));
  const oliveMail = mail.find((m) => m.to === 'olive@partner.com')!;
  const fb = tokenIn(oliveMail.body, 'feedback'); assert.ok(fb, oliveMail.body);
  assert.ok(!/\?interview=/.test(oliveMail.body));
  assert.ok(!JSON.stringify(fdb.all('hiringItems')).includes(fb), 'the database keeps only a fingerprint of the token');
  const page = okc(await get({}, 'fb-public-get', { token: fb }));
  assert.equal(page.state, 'OPEN'); assert.ok(page.criteria.length);
  assert.ok(!/cara@mail|resumeUrl|scorecards|lead@/.test(JSON.stringify(page)));
  assert.equal((await get({}, 'fb-public-get', { token: 'b'.repeat(48) })).status, 404);
  const card = { ratings: Object.fromEntries(page.criteria.map((c: string) => [c, 4])), recommendation: 'YES', strengths: 'Clear', concerns: '' };
  const sent1 = await post({}, 'fb-public-submit', { token: fb, scorecard: card });
  okc(sent1, 'outsider sends feedback');
  assert.equal((await post({}, 'fb-public-submit', { token: fb, scorecard: card })).status, 409, 'once only');
  assert.equal(okc(await get({}, 'fb-public-get', { token: fb })).state, 'DONE');
  okc(await post(tok('lead'), 'int-feedback-submit', { interviewId: sch.interview.id, scorecard: card }));
  assert.equal((await interviews()).find((i: any) => i.id === sch.interview.id)!.status, 'COMPLETED', 'the outsider counts as part of the panel');

  // reschedule: outsiders stay unless removed; removed people get a cancellation; their old link stops working
  const dan = await newApp('Dan'); mail.length = 0;
  const sd = okc(await post(HR, 'int-schedule', { applicationId: dan, startIso: at(60), mode: 'Video', location: MEET, panel: ['lead'], outsiders: outside }));
  const oldTok = tokenIn(mail.find((m) => m.to === 'olive@partner.com')!.body, 'feedback');
  okc(await post(HR, 'int-reschedule', { id: sd.interview.id, startIso: at(62) }));
  assert.ok((await interviews()).find((i: any) => i.id === sd.interview.id)!.panel.some((p: any) => p.external));
  // reminders to an outsider carry a link too
  mail.length = 0;
  await sendDueReminders(CID);
  const item = (await interviews()).find((i: any) => i.id === sd.interview.id)!;
  await putItem({ ...item, startIso: new Date(Date.now() + 50 * 60_000).toISOString(), reminders: [{ kind: '1h', at: new Date(Date.now() - 1000).toISOString(), sent: false }] });
  await sendDueReminders(CID);
  assert.ok(mail.some((m) => m.to === 'olive@partner.com' && tokenIn(m.body, 'feedback')), 'reminder has a link');
  mail.length = 0;
  okc(await post(HR, 'int-reschedule', { id: sd.interview.id, startIso: at(64), panel: ['dev'], outsiders: [], guests: [] }));
  for (const gone of ['olive@partner.com', 'lead@acme.com']) {
    const m = mail.find((x) => x.to === gone)!; assert.match(m.subject, /^Cancelled:/); assert.match(m.body, /taken off/);
  }
  assert.equal((await get({}, 'fb-public-get', { token: oldTok })).status, 404);

  // ---- expiry: one reminder, then HR is told and the link stops working; HR can send a new one
  const eve = await newApp('Eve'); mail.length = 0;
  okc(await post(HR, 'book-create', { applicationId: eve, ...base, slots: [at(200), at(202)], days: 3 }));
  const eveTok = tokenIn(mail.find((m) => m.to === 'eve@mail.com')!.body, 'book');
  mail.length = 0;
  await sweepBookings(); assert.equal(mail.length, 0, 'nothing to do yet');
  __setBookingNow(() => new Date(Date.now() + 2.5 * 86400_000));
  await Promise.all([sweepBookings(), sweepBookings()]); await sweepBookings();
  assert.equal(mail.filter((m) => m.to === 'eve@mail.com').length, 1, 'one reminder');
  __setBookingNow(() => new Date(Date.now() + 3.5 * 86400_000));
  mail.length = 0; await sweepBookings(); await sweepBookings();
  assert.equal(mail.filter((m) => m.to === 'hr@acme.com' && /No time picked/.test(m.subject)).length, 1);
  assert.equal(okc(await get({}, 'book-public-get', { token: eveTok })).state, 'EXPIRED');
  assert.equal((await post(pub('5.5.5.5'), 'book-public-pick', { token: eveTok, slot: at(200) })).status, 409);
  const eveBk = (await bookings()).find((b: any) => b.applicationId === eve)!;
  okc(await post(HR, 'book-resend', { id: eveBk.id }));
  assert.equal((await get({}, 'book-public-get', { token: eveTok })).status, 404, 'the old address stays dead');
  __setBookingNow(null);

  // ---- HR scheduling directly turns the candidate's link off
  const eveNew = (await bookings()).find((b: any) => b.id === eveBk.id)!.token;
  okc(await post(HR, 'int-schedule', { applicationId: eve, startIso: at(300), round: 'Round 1', mode: 'Phone', panel: ['lead'] }));
  assert.equal(okc(await get({}, 'book-public-get', { token: eveNew })).state, 'CLOSED');
  assert.equal((await post(pub('6.6.6.6'), 'book-public-pick', { token: eveNew, slot: at(200) })).status, 409);
  assert.match((await post(HR, 'book-create', { applicationId: eve, ...base, slots: [at(400)] })).json.error, /already scheduled/);

  // ---- the flow: "Candidate picks it"
  const steps: FlowStep[] = [];
  steps.push(makeStep('interview', steps, { ownerUid: 'hr', ownerName: 'HR', settings: { round: 'Culture round', minAverage: 3, scheduling: 'candidate', bookingDays: 2 } }));
  steps.push(makeStep('offer', steps, { ownerUid: 'hr', ownerName: 'HR' }));
  steps.push(makeStep('onboard', steps, { ownerUid: 'hr', ownerName: 'HR' }));
  assert.deepEqual(validateFlow({ name: "Booking flow", steps }).filter((p: any) => p.stepId === steps[0].id), []);
  okc(await post(HR, 'flow-save', { name: 'Booking flow', steps }));
  await new Promise((r) => setTimeout(r, 15));
  okc(await post(HR, 'flow-activate', {}));
  await new Promise((r) => setTimeout(r, 15));
  mail.length = 0;
  const fay = await newApp('Fay');
  const task = async () => (await listItems(CID, 'flowTask')).find((t: any) => t.status === 'OPEN' && t.candidateName === 'Fay') as any;
  assert.match((await task()).instruction, /Add interview slots for "Culture round"/, 'no saved slots: HR is asked, no link goes out');
  assert.equal(mail.length, 0);
  assert.equal((await post(DEV, 'slotplan-save', {})).status, 403);
  okc(await post(HR, 'slotplan-save', { designation: 'Designer', round: 'Culture round', mode: 'Video', location: MEET, durationMinutes: 30, panel: ['dev'], slots: [at(500), at(502)] }));
  const links = () => mail.filter((m) => m.to === 'fay@mail.com' && tokenIn(m.body, 'book'));
  assert.equal(links().length, 1, 'saving the slots sends the link by itself');
  assert.equal(await task(), undefined, 'nothing left for HR to do');
  await Promise.all([sweepFlows(), sweepFlows()]);
  assert.equal(links().length, 1, 'never sent twice');
  const fayTok = tokenIn(links()[0].body, 'book');
  // new times added to the saved slots show on the link already sent
  okc(await post(HR, 'slotplan-save', { designation: 'Designer', round: 'Culture round', mode: 'Video', location: MEET, durationMinutes: 30, panel: ['dev'], slots: [at(500), at(502), at(504)] }));
  const f = okc(await get({}, 'book-public-get', { token: fayTok }));
  assert.equal(f.slots.length, 3);
  okc(await post(pub('7.7.7.7'), 'book-public-pick', { token: fayTok, slot: f.slots[2] }));
  const fayInterview = (await interviews()).find((i: any) => i.applicationId === fay)!;
  assert.equal(fayInterview.round, 'Culture round'); assert.equal(fayInterview.durationMinutes, 30);
  const run = async () => (await listItems(CID, 'flowRun')).find((r: any) => r.applicationId === fay) as any;
  assert.equal((await run()).stepId, steps[0].id, 'the flow waits at this step for the panel feedback'); assert.equal(await task(), undefined);
  // cancelled after booking: HR is asked, no surprise new link; Retry sends a fresh one
  mail.length = 0;
  okc(await post(HR, 'int-cancel', { id: fayInterview.id }));
  await sweepFlows();
  assert.match((await task()).instruction, /was cancelled/);
  assert.equal(links().length, 0);
  okc(await post(HR, 'flow-run-action', { runId: (await run()).id, action: 'retry' }));
  await sweepFlows();
  assert.equal(links().length, 1, 'retry sends one new link');
  // stopping the applicant turns the link off
  const fresh = tokenIn(links()[0].body, 'book');
  okc(await post(HR, 'flow-run-action', { runId: (await run()).id, action: 'stop', note: 'position closed' }));
  assert.equal(okc(await get({}, 'book-public-get', { token: fresh })).state, 'CLOSED');

  // ---- a suspended company's links stop working
  assert.equal((await get(pub('8.8.8.8'), 'book-public-get', { token: fresh })).status, 200);
  fdb.seed('companies', CID, { status: 'SUSPENDED', name: 'Acme' });
  assert.equal((await get(pub('8.8.8.8'), 'book-public-get', { token: fresh })).status, 404);
  assert.equal((await get(pub('8.8.8.8'), 'fb-public-get', { token: fb })).status, 404);
  fdb.seed('companies', CID, { status: 'ACTIVE', name: 'Acme' });

  // ---- public requests are limited
  let limited = 0;
  for (let i = 0; i < 60; i++) if ((await get(pub('9.9.9.9'), 'book-public-get', { token: 'c'.repeat(48) })).status === 429) limited++;
  assert.ok(limited > 0);

  console.log('hiring booking tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
