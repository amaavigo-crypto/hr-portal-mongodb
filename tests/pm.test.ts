/**
 * Performance Management end to end, following one year of the scenario (Priya = "u_a", her manager = "u_boss", HR = "u_hr"),
 * with every check from the specification's section 14 (UAT) marked "UAT n".
 * Run: npx tsx tests/pm.test.ts
 */
// Exercises the old Performance module and the old HRBP performance screens, which are switched off by default (kept for records).
process.env.LEGACY_PERFORMANCE = 'on';
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routePm } from '../api/_lib/pmApi.ts';
import { clearAccessCache } from '../api/_lib/access.ts';
import { addDays, istToday, previousQuarter, quarterOf, scoreReview, weightsProblem, kpiProblem, quarterByKey, periodByKey, periodOf, previousPeriod, needsExample, nineBoxLevel } from '../shared/pmEngine.ts';

// ---------------------------------------------------------------- pure rules
{
  assert.equal(weightsProblem({ results: 60, behaviour: 25, sop: 15 }), null);
  assert.match(weightsProblem({ results: 60, behaviour: 25, sop: 10 })!, /add up to 95/);
  assert.match(kpiProblem([{ id: 'a', kra: 'x', kpi: 'y', measure: '', weight: 50 }])!, /add up to 50/);
  const s = scoreReview({ kpis: [{ id: 'k1', weight: 60, rating: 4 }, { id: 'k2', weight: 40, rating: 'NO' }], comps: [{ id: 'c', rating: 3 }], sops: [{ id: 's', critical: false, result: 'C' }, { id: 't', critical: false, result: 'N' }] }, { results: 60, behaviour: 25, sop: 15 });
  assert.equal(s.results, 4, 'UAT 6: "Not observed" is left out, not counted as 0');
  assert.equal(s.sop, 3);
  assert.equal(s.overall, 3.6);
  const noSop = scoreReview({ kpis: [{ id: 'k1', weight: 100, rating: 4 }], comps: [{ id: 'c', rating: 4 }], sops: [] }, { results: 60, behaviour: 25, sop: 15 });
  assert.equal(noSop.overall, 4, 'an empty SOP part is left out and the weights rescaled');
  const crit = scoreReview({ kpis: [{ id: 'k1', weight: 100, rating: 5 }], comps: [{ id: 'c', rating: 5 }], sops: [{ id: 's', critical: true, result: 'N' }, { id: 't', critical: false, result: 'C' }, { id: 'u', critical: false, result: 'C' }] }, { results: 60, behaviour: 25, sop: 15 });
  assert.ok(crit.criticalBreach, 'a critical SOP breach is never averaged away');
  assert.ok(scoreReview({ kpis: [{ id: 'k1', weight: 100, rating: 'NO' }], comps: [{ id: 'c', rating: 3 }], sops: [] }, { results: 60, behaviour: 25, sop: 15 }).blocking.length > 0, 'nothing rated on results: cannot be scored');
  assert.equal(quarterByKey('2026-Q4')!.to, '2026-12-31');
  assert.equal(previousQuarter('2026-01-05').key, '2025-Q4');
  const cs = [{ id: 'a', name: 'Ownership' }, { id: 'b', name: 'Communication' }, { id: 'c', name: 'Quality' }];
  assert.deepEqual(needsExample(cs, { a: 5, b: 3, c: 'NO' }, {}), ['Ownership'], 'only 1, 2 and 5 need an example; 3 and "Not observed" do not');
  assert.deepEqual(needsExample(cs, { a: 2 }, { a: 'Missed two deadlines without telling the client' }), []);
  assert.deepEqual(needsExample(cs, { a: 1 }, { a: 'late' }), ['Ownership'], 'an example must say something');
  assert.equal(nineBoxLevel(2.4), 1); assert.equal(nineBoxLevel(3.0), 2); assert.equal(nineBoxLevel(4.2), 3); assert.equal(nineBoxLevel(null), null);
}

// ---------------------------------------------------------------- the app
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const CID = 'c1';
const tok = (uid: string, perms: string[] = [], cid = CID) => ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid, cs: 'ACTIVE', perms })).toString('base64')}` });
const HR = tok('u_hr', ['pm.manage']); const AP = tok('u_ap', ['pm.approve']); const BOSS = tok('u_boss'); const BOSS_AP = tok('u_boss', ['pm.approve']);
const A = tok('u_a'); const B = tok('u_b'); const D = tok('u_d'); const OTHER = tok('x1', ['pm.manage', 'pm.approve'], 'c2');
const call = (h: any, method: string, action: string, body: any = {}, query: any = {}) => routePm({ method, action, headers: h, body, query });
const get = (h: any, action: string, query: any = {}) => call(h, 'GET', action, {}, query);
const post = (h: any, action: string, body: any = {}) => call(h, 'POST', action, body);
const okc = (r: any, msg = '') => { assert.equal(r.status, 200, `${msg} ${JSON.stringify(r.json)}`); return r.json; };
const no = (r: any, status: number, msg = '') => assert.equal(r.status, status, `${msg} ${JSON.stringify(r.json)}`);

const emp = (id: string, name: string, dept: string, title: string, perms: string[] = []) => fdb.seed('employees', id, { companyId: CID, authUid: id, name, email: `${id}@acme.com`, active: true, departmentName: dept, title, perms, createdAt: '2025-01-01T00:00:00Z' });
emp('u_hr', 'Neha HR', 'HR', 'HR Manager', ['pm.manage']); emp('u_ap', 'Ajay Founder', 'Management', 'Founder', ['pm.approve']); emp('u_boss', 'Rahul', 'Design', 'Design Lead');
emp('u_a', 'Priya', 'Design', 'Designer'); emp('u_b', 'Bilal', 'Design', 'Designer'); emp('u_d', 'Dev', 'Sales', 'Sales Executive');
fdb.seed('employees', 'x1', { companyId: 'c2', authUid: 'x1', name: 'Other', email: 'x1@o.com', active: true, departmentName: 'Design', title: 'Designer' });
fdb.seed('companies', CID, { status: 'ACTIVE', name: 'Acme' });
const mgr = (uid: string, m: string) => fdb.seed('leaveProfiles', `${CID}__${uid}`, { companyId: CID, uid, managerUid: m });
mgr('u_a', 'u_boss'); mgr('u_b', 'u_boss'); mgr('u_d', 'u_boss'); mgr('u_boss', 'u_ap'); mgr('u_hr', 'u_ap');
const doc = (id: string, title: string, dept: string, v: string) => fdb.seed('documents', id, { companyId: CID, documentId: id, title, departmentName: dept, currentPublishedVersionId: v, currentPublishedVersionNumber: v.replace('v', '') + '.0' });
doc('SOP-BRIEF', 'Design brief intake', 'Design', 'v1'); doc('SOP-SEC', 'Information security', 'Design', 'v1'); doc('SOP-CRM', 'CRM updates', 'Sales', 'v1');

const T = istToday(); const Q = quarterOf(T);
fdb.seed('leaveRequests', 'l1', { companyId: CID, uid: 'u_d', status: 'APPROVED', from: Q.from, to: addDays(Q.from, 34) });

async function main() {
  // ---- access
  no(await call({}, 'GET', 'home'), 401);
  no(await get(A, 'setup'), 403, 'an employee cannot open setup');
  no(await post(HR, 'home'), 405);
  no(await get(HR, 'nope'), 404);

  // ---- before setup: nothing starts, nothing is invented
  let h = okc(await get(HR, 'home'));
  assert.ok(h.todo.some((t: any) => t.go === 'setup'), 'HR is told to finish setup');
  no(await post(HR, 'cycle-open', { key: Q.key }), 400, 'reviews cannot open before setup is finished');

  // ---- setup wizard (UAT 7: weights validated)
  no(await post(HR, 'setup-save', { step: 'weights', weights: { results: 60, behaviour: 25, sop: 10 } }), 400, 'UAT 7');
  okc(await post(HR, 'setup-save', { step: 'weights', weights: { results: 60, behaviour: 25, sop: 15 } }));
  const setup = okc(await get(HR, 'setup'));
  okc(await post(HR, 'setup-save', { step: 'behaviours', competencies: setup.settings.competencies, managerExtras: true }));
  okc(await post(HR, 'setup-save', { step: 'sops', sops: [
    { documentId: 'SOP-BRIEF', departments: ['Design'], designations: ['Designer'] },
    { documentId: 'SOP-SEC', departments: ['Design'], designations: [], critical: true },
    { documentId: 'SOP-CRM', departments: ['Sales'], designations: [] },
  ] }));
  okc(await post(HR, 'setup-save', { step: 'timing', timing: { selfDays: 7, managerDays: 7, hrDays: 5, publishDelayDays: 2, remindEvery: 3, escalateAfter: 7 } }));
  const k = (id: string, kpi: string, weight: number) => ({ id, kra: kpi, kpi, measure: 'task records', weight });
  no(await post(HR, 'tpl-save', { designation: 'Designer', kpis: [k('k1', 'Deliverables on time', 50), k('k2', 'Work accepted without rework', 30)] }), 400, 'UAT 7: KPI weights must total 100');
  okc(await post(HR, 'tpl-save', { designation: 'Designer', kpis: [k('k1', 'Deliverables on time', 60), k('k2', 'Work accepted without rework', 40)] }));
  no(await post(HR, 'setup-save', { step: 'finish' }), 403, 'HR prepares; only an authorized approver turns it on');
  okc(await post(HR, 'setup-save', { step: 'submit' }));
  assert.ok(okc(await get(AP, 'home')).todo.some((t: any) => /turn on/i.test(t.text)), 'the approver is told');
  const fin = okc(await post(AP, 'setup-save', { step: 'finish' }));
  assert.ok(fin.settings.setupDone);
  assert.equal(fin.settings.active.version, 1);

  // ---- plans start by themselves (UAT 1, UAT 2)
  let plans = okc(await get(HR, 'plans')).items;
  const planOf = (uid: string) => plans.find((p: any) => p.uid === uid);
  assert.equal(planOf('u_a').status, 'SET_TARGETS');
  assert.deepEqual(planOf('u_a').kpis.map((x: any) => x.kpi), ['Deliverables on time', 'Work accepted without rework'], 'UAT 1: the right KRA/KPI');
  assert.equal(planOf('u_a').competencies.length, 12, 'UAT 1: the behaviours');
  assert.deepEqual(planOf('u_a').sops.map((x: any) => x.documentId).sort(), ['SOP-BRIEF', 'SOP-SEC'], 'UAT 1: the department SOPs');
  assert.equal(planOf('u_d').status, 'ON_HOLD', 'no Sales template: on hold, not a silent default');
  assert.deepEqual(planOf('u_d').sops.map((x: any) => x.documentId), ['SOP-CRM'], 'UAT 2: a different department gets different SOPs');
  assert.equal(planOf('u_boss').status, 'ON_HOLD');
  assert.deepEqual(planOf('u_boss').sops.map((x: any) => x.documentId), ['SOP-SEC'], 'UAT 2: a different role in the same department gets different SOPs');
  const ex = okc(await get(HR, 'exceptions')).items;
  assert.ok(ex.some((x: any) => x.code === 'NO_TEMPLATE' && x.subjectUid === 'u_d'), 'the missing template is logged with who it affects');

  // ---- saving the missing template starts Dev's plan at once (event, not tomorrow)
  const sales = okc(await post(HR, 'tpl-save', { designation: 'Sales Executive', kpis: [k('s1', 'New business closed', 100)] })).item;
  okc(await post(HR, 'run-daily'));
  plans = okc(await get(HR, 'plans')).items;
  assert.equal(planOf('u_d').status, 'ON_HOLD', 'a template nobody approved is not used');
  no(await post(HR, 'tpl-approve', { id: sales.id }), 403);
  okc(await post(AP, 'tpl-approve', { id: sales.id }));
  plans = okc(await get(HR, 'plans')).items;
  assert.equal(planOf('u_d').status, 'SET_TARGETS');

  // ---- running everything twice changes nothing (UAT 10)
  const before = fdb.stores.get('pmPlans')!.size;
  okc(await post(HR, 'run-daily')); okc(await post(HR, 'run-daily'));
  assert.equal(fdb.stores.get('pmPlans')!.size, before, 'UAT 10: no duplicate plans');

  // ---- targets: manager sets, HR approves, employee acknowledges
  const pa = planOf('u_a');
  no(await post(A, 'plan-targets', { id: pa.id, kpis: [], send: true }), 403, 'nobody sets their own targets');
  no(await post(BOSS, 'plan-targets', { id: pa.id, kpis: [{ id: 'k1', target: '20 per month' }], send: true }), 400, 'every KPI needs a target before sending');
  okc(await post(BOSS, 'plan-targets', { id: pa.id, kpis: [{ id: 'k1', target: '20 per month' }, { id: 'k2', target: '90% accepted first time' }], send: true }));
  no(await post(BOSS, 'plan-approve', { id: pa.id }), 403, 'a manager cannot approve targets');
  okc(await post(HR, 'plan-approve', { id: pa.id }));
  no(await post(A, 'sop-ack', { planId: pa.id, documentId: 'SOP-SEC' }), 400, 'read and acknowledge are separate: open it first');
  okc(await post(A, 'sop-open', { planId: pa.id, documentId: 'SOP-SEC' }));
  okc(await post(A, 'sop-ack', { planId: pa.id, documentId: 'SOP-SEC' }));
  okc(await post(A, 'sop-open', { planId: pa.id, documentId: 'SOP-BRIEF' })); okc(await post(A, 'sop-ack', { planId: pa.id, documentId: 'SOP-BRIEF' }));
  okc(await post(A, 'plan-ack', { id: pa.id }));
  h = okc(await get(A, 'home'));
  assert.ok(!h.todo.some((t: any) => /acknowledge/i.test(t.text)), 'nothing left to acknowledge');

  // ---- work evidence
  no(await post(A, 'ev-add', { kpiId: 'k1', date: addDays(T, 1), title: 'Future work' }), 400, 'no future dates');
  const ev = okc(await post(A, 'ev-add', { kpiId: 'k1', date: T, title: 'Diwali campaign creatives delivered' })).item;
  assert.equal(ev.status, 'PENDING');
  no(await post(A, 'ev-add', { kpiId: 'k1', date: T, title: 'Diwali campaign creatives delivered' }), 400, 'the same work is not recorded twice');
  no(await post(A, 'ev-verify', { id: ev.id, ok: true }), 403, 'nobody verifies their own work');
  okc(await post(BOSS, 'ev-verify', { id: ev.id, ok: true }));
  const imp = okc(await post(HR, 'ev-import', { csv: `email,date,kpi,title,link\nu_a@acme.com,${T},Deliverables on time,Landing page delivered,\nnobody@acme.com,${T},x,y,\nu_a@acme.com,${T},Not a KPI,z,` }));
  assert.equal(imp.added, 1); assert.equal(imp.problems.length, 2, 'rows that match nobody are reported, never guessed');

  // ---- monthly check-in
  okc(await post(HR, 'run-daily'));
  const ci = okc(await get(A, 'checkins')).items[0];
  assert.ok(ci, 'the daily job created this month\'s check-in');
  okc(await post(A, 'checkin-save', { id: ci.id, wentWell: 'Delivered campaign', blockers: '', nextFocus: 'Rework rate' }));
  no(await post(BOSS, 'checkin-save', { id: ci.id, done: true }), 400, 'a check-in needs the manager\'s comment');
  okc(await post(BOSS, 'checkin-save', { id: ci.id, managerComment: 'Good month, focus on first-time acceptance.', done: true }));

  // ---- the quarter opens (once)
  const opened = okc(await post(HR, 'cycle-open', { key: Q.key }));
  no(await post(HR, 'cycle-open', { key: Q.key }), 400, 'UAT 10: opening twice never duplicates reviews');
  const rid = `${CID}_${Q.key}_u_a`;
  let rv = okc(await get(A, 'review', { id: rid })).review;
  assert.equal(rv.status, 'SELF');
  const rb = okc(await get(HR, 'review', { id: `${CID}_${Q.key}_u_b` })).review;
  assert.equal(rb.status, 'ON_HOLD', 'no approved targets: the review waits instead of being scored on nothing');
  assert.equal(okc(await get(HR, 'review', { id: `${CID}_${Q.key}_u_d` })).review.status, 'DEFERRED', 'long approved leave pauses the review');
  assert.ok(opened.created >= 1);

  // ---- Bilal's review starts by itself once his targets are approved
  const pb = planOf('u_b');
  okc(await post(BOSS, 'plan-targets', { id: pb.id, kpis: [{ id: 'k1', target: '15' }, { id: 'k2', target: '85%' }], send: true }));
  okc(await post(HR, 'plan-approve', { id: pb.id }));
  // One click acknowledges the whole plan, but reading stays a separate event: every SOP must be opened first.
  no(await post(B, 'plan-ack-all', { id: pb.id }), 400, 'cannot acknowledge the plan before opening its SOPs');
  no(await post(A, 'plan-ack-all', { id: pb.id }), 404, 'nobody acknowledges someone else\'s plan');
  for (const x of okc(await get(B, 'my')).plan.sops) okc(await post(B, 'sop-open', { planId: pb.id, documentId: x.documentId }));
  okc(await post(B, 'plan-ack-all', { id: pb.id }));
  const pbAcked = okc(await get(B, 'my')).plan;
  assert.ok(pbAcked.ackAt && pbAcked.sops.every((x: any) => x.ackAt && x.openedAt), 'targets and every SOP acknowledged together');
  assert.equal(okc(await post(B, 'plan-ack-all', { id: pb.id })).message, 'Already acknowledged.');
  okc(await post(HR, 'run-daily'));
  assert.equal(okc(await get(HR, 'review', { id: `${CID}_${Q.key}_u_b` })).review.status, 'SELF');

  // ---- self-review
  no(await post(A, 'review-self', { id: rid, kpis: { k1: 4 }, submit: true }), 400, 'every line needs a rating or "Not observed"');
  const comps = Object.fromEntries(rv.snap.comps.map((x: any) => [x.id, 3]));
  okc(await post(A, 'review-self', { id: rid, kpis: { k1: 4, k2: 'NO' }, comps, achievements: 'Delivered the Diwali campaign on time.', training: 'Advanced motion design', submit: true }));
  no(await post(A, 'review-manager', { id: rid }), 403, 'nobody does the manager part of their own review');

  // ---- manager part
  const mBody = { id: rid, kpis: { k1: 4, k2: 'NO' }, comps, sops: { 'SOP-BRIEF': 'C', 'SOP-SEC': 'N' }, sopDetail: { 'SOP-SEC': { severity: 'MEDIUM', action: 'Redo the security training' } }, strengths: 'On-time delivery', improve: 'First-time acceptance', training: 'Advanced motion design', comment: 'A solid quarter overall.' };
  no(await post(BOSS, 'review-manager', { ...mBody, submit: true }), 400, 'cannot go to HR before the discussion date is entered');
  const c1 = rv.snap.comps[0].id;
  no(await post(BOSS, 'review-manager', { ...mBody, comps: { ...comps, [c1]: 5 }, discussedOn: T, submit: true }), 400, 'a behaviour rated 5 needs an example');
  no(await post(BOSS, 'review-manager', { ...mBody, comps: { ...comps, [c1]: 1 }, compNotes: { [c1]: 'late' }, discussedOn: T, submit: true }), 400, 'a one-word example is not enough');
  no(await post(BOSS, 'review-manager', { ...mBody, sopDetail: {}, discussedOn: T, submit: true }), 400, 'an SOP problem needs its seriousness and the fix');
  const sub = okc(await post(BOSS, 'review-manager', { ...mBody, discussedOn: T, submit: true }));
  assert.equal(sub.score.results, 4, 'UAT 6: missing evidence ("Not observed") does not produce a negative score');
  assert.ok(sub.score.criticalBreach, 'the critical SOP is flagged');
  rv = okc(await get(A, 'review', { id: rid })).review;
  assert.deepEqual(rv.manager, {}, 'UAT 9: the employee does not see the manager part before it is shared');
  assert.equal(rv.score, null);
  no(await get(B, 'review', { id: rid }), 404, 'UAT 9: a colleague cannot see it');
  no(await get(OTHER, 'review', { id: rid }), 404, 'another company cannot see it');

  // ---- approval (UAT 5)
  no(await post(BOSS_AP, 'review-approve', { id: rid }), 403, 'UAT 5: the manager cannot approve the review they wrote');
  no(await post(HR, 'review-approve', { id: rid }), 400, 'a critical SOP flag needs a note');
  const ap = okc(await post(HR, 'review-approve', { id: rid, note: 'Checked the security incident record; coaching agreed.' }));
  assert.equal(ap.review.status, 'APPROVED');
  okc(await post(HR, 'review-publish', { id: rid }));
  rv = okc(await get(A, 'review', { id: rid })).review;
  assert.equal(rv.status, 'PUBLISHED'); assert.ok(rv.score.overall > 0, 'now the employee sees the score');

  // ---- growth plan proposed automatically, confirmed by the manager
  const g = okc(await get(BOSS, 'growth', { uid: 'u_a' })).items[0];
  assert.equal(g.status, 'PROPOSED');
  no(await post(A, 'growth-save', { id: g.id, confirm: true }), 403, 'the manager confirms, not the employee');
  okc(await post(BOSS, 'growth-save', { id: g.id, type: g.type, objective: g.objective || 'Improve first-time acceptance', actions: [{ text: 'Motion design course' }], reviewDate: addDays(T, 60), expected: 'At least 90% accepted first time', support: 'Weekly feedback', confirm: true }));
  const hrbp = [...(fdb.stores.get('hrbpItems')?.values() || [])].filter((x: any) => x.kind === 'trainingNeed');
  assert.ok(hrbp.length >= 1, 'training needs go to HRBP');

  // ---- disagreement (UAT 8)
  no(await post(A, 'review-respond', { id: rid, agree: false }), 400, 'a disagreement needs words');
  okc(await post(A, 'review-respond', { id: rid, agree: false, comment: 'The security SOP item was a system outage, not my mistake.' }));
  rv = okc(await get(HR, 'review', { id: rid })).review;
  assert.equal(rv.status, 'DISPUTED'); assert.match(rv.response.comment, /system outage/, 'UAT 8: kept exactly as written');
  okc(await post(HR, 'review-resolve', { id: rid, note: 'Confirmed outage with IT. Opening an amendment.' }));

  // ---- amendment, never a silent overwrite (UAT 12)
  no(await post(BOSS, 'review-manager', { ...mBody, discussedOn: T, submit: true }), 403, 'UAT 12: a final review cannot be edited directly');
  no(await post(HR, 'review-amend', { id: rid, reason: 'short' }), 400);
  okc(await post(HR, 'review-amend', { id: rid, reason: 'SOP item was an IT outage, confirmed by IT.' }));
  rv = okc(await get(HR, 'review', { id: rid })).review;
  assert.equal(rv.status, 'MANAGER'); assert.equal(rv.amendments.length, 1); assert.equal(rv.amendments[0].before.score.criticalBreach, true, 'UAT 12: the old version is kept');
  okc(await post(BOSS, 'review-manager', { ...mBody, sops: { 'SOP-BRIEF': 'C', 'SOP-SEC': 'NA' }, discussedOn: T, submit: true }));
  okc(await post(AP, 'review-approve', { id: rid }));
  okc(await post(AP, 'review-publish', { id: rid }));
  okc(await post(A, 'review-respond', { id: rid, agree: true }));
  const hist = okc(await get(HR, 'review', { id: rid })).history.map((x: any) => x.action);
  assert.ok(hist.includes('AMENDMENT_STARTED') && hist.filter((x: string) => x === 'APPROVED').length === 2, 'UAT 12: every step is on the audit trail');

  // ---- AI off never blocks a manual review (UAT 11)
  const rbid = `${CID}_${Q.key}_u_b`;
  okc(await post(B, 'review-self', { id: rbid, kpis: { k1: 3, k2: 3 }, comps: Object.fromEntries(rb.snap === null ? okc(await get(B, 'review', { id: rbid })).review.snap.comps.map((x: any) => [x.id, 3]) : []), achievements: 'Delivered all briefs.', submit: true }));
  const dr = okc(await post(BOSS, 'ai-draft', { id: rbid }));
  assert.equal(dr.ai, false); assert.ok(typeof dr.draft.strengths === 'string', 'UAT 11: with AI off the manager still gets a plain draft and can continue');

  // ---- SOP new version: only that SOP needs a fresh acknowledgement (UAT 3)
  doc('SOP-BRIEF', 'Design brief intake', 'Design', 'v2');
  okc(await post(HR, 'run-daily'));
  const myPlan = okc(await get(A, 'my')).plan;
  assert.equal(myPlan.sops.find((x: any) => x.documentId === 'SOP-BRIEF').ackAt, '', 'UAT 3: the changed SOP needs acknowledging again');
  assert.ok(myPlan.sops.find((x: any) => x.documentId === 'SOP-SEC').ackAt, 'UAT 3: the unchanged SOP keeps its acknowledgement');

  // ---- department change keeps history (UAT 4)
  fdb.seed('employees', 'u_a', { ...JSON.parse(JSON.stringify((await fdb.collection('employees').doc('u_a').get()).data())), departmentName: 'Marketing', title: 'Designer' });
  okc(await post(HR, 'run-daily'));
  const all = [...fdb.stores.get('pmPlans')!.values()].filter((p: any) => p.uid === 'u_a');
  assert.equal(all.length, 2); assert.ok(all.some((p: any) => p.status === 'CLOSED' && p.department === 'Design'), 'UAT 4: the old plan is kept');
  assert.ok([...fdb.stores.get('pmEvidence')!.values()].some((e: any) => e.uid === 'u_a' && e.planId === pa.id), 'UAT 4: old evidence is kept');
  assert.equal(okc(await get(A, 'review', { id: rid })).review.status, 'ACKNOWLEDGED', 'UAT 4: past reviews are untouched');

  // ---- reports: groups only for leadership
  no(await get(A, 'report'), 403);
  const rep = okc(await get(AP, 'report', { cycle: Q.key }));
  assert.ok(rep.total >= 3 && rep.departments.every((d: any) => d.average === null || d.people >= 3), 'department averages only for groups of 3+');

  await depth();
  console.log('pm: all checks passed');
}

/** The deeper rules: framework versions, SOP checkpoints and owner, calibration, locking, hand-offs. */
async function depth() {
  const rbid = `${CID}_${Q.key}_u_b`;
  const snapB = okc(await get(B, 'review', { id: rbid })).review.snap;
  const compsB = Object.fromEntries(snapB.comps.map((x: any) => [x.id, 3]));
  const mB = { id: rbid, kpis: { k1: 3, k2: 3 }, comps: compsB, sops: { 'SOP-BRIEF': 'C', 'SOP-SEC': 'C' }, comment: 'Steady quarter, nothing unusual.', discussedOn: T };

  // too little evidence is not scored (k2 is 40% of the weight, 50% is needed)
  no(await post(BOSS, 'review-manager', { ...mB, kpis: { k1: 'NO', k2: 3 }, submit: true }), 400, 'minimum rated KPI weight');
  okc(await post(BOSS, 'review-manager', { ...mB, submit: true }));

  // calibration: the original is kept and the reason is required
  no(await post(BOSS_AP, 'review-calibrate', { id: rbid, changes: [{ kind: 'kpi', id: 'k1', rating: 4 }], reason: 'Matches the work shown' }), 403, 'the writer cannot calibrate');
  no(await post(AP, 'review-calibrate', { id: rbid, changes: [{ kind: 'kpi', id: 'k1', rating: 4 }], reason: 'x' }), 400);
  const cal = okc(await post(AP, 'review-calibrate', { id: rbid, changes: [{ kind: 'kpi', id: 'k1', rating: 4 }], reason: 'Matches the work shown in the records' }));
  assert.equal(cal.review.calibration[0].from, 3); assert.equal(cal.review.manager.kpis.k1, 4);
  assert.equal(okc(await get(B, 'review', { id: rbid })).review.calibration, undefined, 'calibration notes stay with HR');

  // lock: only when finished, and then nothing changes
  no(await post(AP, 'cycle-lock', { key: Q.key, locked: true }), 400, 'cannot lock with reviews still open');
  okc(await post(AP, 'review-approve', { id: rbid }));
  okc(await post(AP, 'review-publish', { id: rbid }));
  okc(await post(AP, 'cycle-lock', { key: Q.key, locked: true }));
  no(await post(AP, 'review-amend', { id: rbid, reason: 'Trying to change a locked quarter' }), 400, 'locked');
  okc(await post(B, 'review-respond', { id: rbid, agree: true }));
  okc(await post(AP, 'cycle-lock', { key: Q.key, locked: false }));

  // the year view shows the person only what was shared
  const year = okc(await get(B, 'annual', { year: Q.key.slice(0, 4) }));
  assert.equal(year.quarters.length, 1); assert.ok(year.average > 0);
  no(await get(A, 'annual', { uid: 'u_b' }), 404, 'a colleague cannot see it');

  // a new framework version: saved as a draft, in force only after an approver turns it on
  okc(await post(HR, 'setup-save', { step: 'weights', weights: { results: 60, behaviour: 25, sop: 15 }, roleGroups: [{ id: 'g1', name: 'Sales', designations: ['Sales Executive'], weights: { results: 80, behaviour: 10, sop: 10 } }] }));
  let plans = okc(await get(HR, 'plans')).items;
  assert.equal(plans.find((p: any) => p.uid === 'u_d' && p.status !== 'CLOSED').weights.results, 60, 'the draft changes nothing');
  assert.ok(okc(await get(AP, 'setup')).changed);
  okc(await post(AP, 'setup-save', { step: 'finish' }));
  plans = okc(await get(HR, 'plans')).items;
  assert.equal(plans.find((p: any) => p.uid === 'u_d' && p.status !== 'CLOSED').weights.results, 80, 'role weights apply once approved');
  assert.equal(okc(await get(B, 'review', { id: rbid })).review.snap.weights.results, 60, 'a finished review keeps the weights it was scored with');

  // SOP checkpoints answered by the process owner
  okc(await post(HR, 'setup-save', { step: 'sops', sops: [
    { documentId: 'SOP-SEC', departments: [], designations: [], processOwnerUid: 'u_ap', trainingRequired: true, checkpoints: [{ id: 'p1', text: 'Screen locked', critical: false }, { id: 'p2', text: 'Data kept private', critical: true }] },
  ] }));
  okc(await post(HR, 'run-daily'));
  const training = [...(fdb.stores.get('taskItems')?.values() || [])].filter((t: any) => String(t.id).startsWith('pmsop_'));
  assert.ok(training.length > 0, 'training tasks are created');
  okc(await post(HR, 'run-daily'));
  assert.equal([...fdb.stores.get('taskItems')!.values()].filter((t: any) => String(t.id).startsWith('pmsop_')).length, training.length, 'never twice');

  // reopen Bilal's review on the new SOP list, with a changed manager
  fdb.seed('leaveRequests', 'l2', { companyId: CID, uid: 'u_a', status: 'REJECTED', from: Q.from, to: Q.to });
  const prev = previousQuarter(T);
  okc(await post(HR, 'cycle-open', { key: prev.key }));
  const pid = `${CID}_${prev.key}_u_b`;
  const old = okc(await get(B, 'review', { id: pid })).review;
  assert.equal(old.status, 'SELF'); assert.equal(old.snap.sops[0].checkpoints.length, 2);
  const cs = Object.fromEntries(old.snap.comps.map((x: any) => [x.id, 3]));
  okc(await post(B, 'review-self', { id: pid, kpis: { k1: 3, k2: 3 }, comps: cs, achievements: 'Delivered all briefs.', context: [{ type: 'CLIENT', note: 'Client approval came late' }], submit: true }));
  const checks = okc(await get(AP, 'sop-checks')).items;
  assert.ok(checks.some((x: any) => x.id === pid && x.items.length === 2), 'the process owner sees only the SOP lines');
  no(await post(AP, 'review-sop', { id: pid, sops: { 'SOP-SEC#p2': 'N' } }), 400, 'a problem needs seriousness and a fix');
  okc(await post(AP, 'review-sop', { id: pid, sops: { 'SOP-SEC#p1': 'C', 'SOP-SEC#p2': 'N' }, sopDetail: { 'SOP-SEC#p2': { severity: 'HIGH', action: 'Remove the shared folder' } } }));

  mgr('u_b', 'u_hr');
  okc(await post(HR, 'run-daily'));
  const body = { id: pid, kpis: { k1: 3, k2: 3 }, comps: cs, sops: { 'SOP-SEC#p2': 'C' }, comment: 'Reviewed after the handover.', discussedOn: T, submit: true };
  no(await post(BOSS, 'review-manager', body), 403, 'the old manager no longer does it');
  const done = okc(await post(HR, 'review-manager', body));
  assert.equal(done.review.manager.sops['SOP-SEC#p2'], 'N', 'the owner\'s answer stands');
  assert.ok(done.score.criticalBreach); assert.equal(done.score.sop, 3, 'one of two checkpoints');
  no(await post(HR, 'review-approve', { id: pid, note: 'Looks right to me.' }), 403, 'the writer cannot approve');
  assert.equal(okc(await post(AP, 'review-approve-clean', { ids: [pid] })).approved, 0, 'a flagged review is never bulk approved');

  // HR is also an employee: their own unshared review is hidden from them
  const rows = okc(await get(B, 'reviews', { scope: 'mine' })).items;
  assert.ok(rows.filter((r: any) => r.id === pid).every((r: any) => r.score === null && r.risk === 0), 'no hints about an unshared review');

  // conduct hand-off: no details, never visible to the person
  no(await post(A, 'conduct', { uid: 'u_b' }), 403);
  okc(await post(HR, 'conduct', { uid: 'u_b' }));
  assert.equal(okc(await get(AP, 'conduct-list')).items.length, 1);
  assert.equal(okc(await get(HR, 'conduct-list')).items.length, 0, 'approvers only');

  const ins = okc(await post(AP, 'report-insights', { cycle: Q.key }));
  assert.ok(ins.insights.length > 0 && ins.ai === false);
  await extras();
}

/** The remaining parts of the specification: scale and frequency, videos and learning, disputes, governance, sharing, year record, probation. */
async function extras() {
  // This section follows Bilal, whose manager is now Neha (HR).
  const noSubscription = () => clearAccessCache();
  noSubscription();
  // frequency and rating names
  const st = okc(await get(HR, 'setup')).settings;
  no(await post(HR, 'setup-save', { step: 'timing', timing: st.timing, reviewEvery: 'WEEKLY' }), 400);
  okc(await post(HR, 'setup-save', { step: 'timing', timing: st.timing, reviewEvery: 'HALF', probationDays: [90, 30] }));
  assert.deepEqual(okc(await get(HR, 'setup')).settings.probationDays, [30, 90]);
  assert.match(okc(await get(A, 'home')).periodName, /^H[12] /);
  no(await post(HR, 'cycle-open', { key: periodOf(T, 'HALF').key }), 400, 'a half year that overlaps an opened quarter is refused');
  assert.equal(periodByKey('2026-H2')!.from, '2026-07-01'); assert.equal(previousPeriod('2026-02-01', 'YEAR').key, '2025-Y');
  const words = ['Not yet', 'Growing', 'On standard', 'Above', 'Outstanding'];
  no(await post(HR, 'setup-save', { step: 'weights', weights: st.weights, scale: { words: ['a'], help: [] } }), 400);
  okc(await post(HR, 'setup-save', { step: 'weights', weights: st.weights, scale: { words, help: words.map((w) => `${w} means this`) } }));
  assert.equal(scoreReview({ kpis: [{ id: 'k', weight: 100, rating: 3 }], comps: [{ id: 'c', rating: 3 }], sops: [], words }, st.weights).band, 'On standard');

  // induction video and learning list
  no(await post(HR, 'setup-save', { step: 'learning', learning: [{ title: 'Writing briefs', url: 'http://x.y', topics: ['brief'] }] }), 400);
  okc(await post(HR, 'setup-save', { step: 'learning', learning: [{ title: 'Writing briefs', url: 'https://learn.example/briefs', topics: ['brief'] }] }));
  no(await post(HR, 'setup-save', { step: 'sops', sops: [{ documentId: 'SOP-BRIEF', departments: [], designations: [], videoUrl: 'ftp://v' }] }), 400);
  okc(await post(HR, 'setup-save', { step: 'sops', sops: [{ documentId: 'SOP-BRIEF', departments: ['Design'], designations: [], videoUrl: 'https://video.example/induction' }] }));
  assert.equal(okc(await get(B, 'my')).plan?.sops.find((x: any) => x.documentId === 'SOP-BRIEF')?.videoUrl, 'https://video.example/induction');
  fdb.seed('pmDevPlans', 'g_learn', { id: 'g_learn', companyId: CID, uid: 'u_a', type: 'DEVELOPMENT', status: 'ACTIVE', objective: 'Clearer design briefs', actions: [], createdAt: T });
  assert.equal(okc(await get(A, 'my')).growth.find((g: any) => g.id === 'g_learn').resources[0].title, 'Writing briefs');

  // disputed ownership: logged, left out, settled by the manager
  const planA = okc(await get(B, 'my')).plan;
  const item = okc(await post(B, 'ev-add', { kpiId: planA.kpis[0].id, date: T, title: 'Shared campaign launch' })).item;
  no(await post(A, 'ev-dispute', { id: item.id, note: 'not mine at all' }), 404);
  okc(await post(B, 'ev-dispute', { id: item.id, note: 'Priya did most of this' }));
  assert.ok(okc(await get(HR, 'team')).evidence.some((e: any) => e.id === item.id && e.status === 'DISPUTED'));
  assert.ok(okc(await get(HR, 'exceptions')).items.some((x: any) => x.code === 'OWNERSHIP_DISPUTED' && x.status === 'OPEN'));
  okc(await post(HR, 'ev-verify', { id: item.id, ok: false, note: 'Priya owned it' }));
  assert.ok(!okc(await get(HR, 'exceptions')).items.some((x: any) => x.code === 'OWNERSHIP_DISPUTED' && x.status === 'OPEN'));

  // shared behaviours: only inside the same account
  fdb.seed('companies', CID, { id: CID, status: 'ACTIVE', name: 'Acme', accountId: 'acc1' });
  fdb.seed('companies', 'c3', { id: 'c3', status: 'ACTIVE', name: 'Sister', accountId: 'acc1' });
  fdb.seed('companies', 'c4', { id: 'c4', status: 'ACTIVE', name: 'Stranger', accountId: 'acc2' });
  for (const id of ['c3', 'c4']) fdb.seed('pmSettings', id, { id, companyId: id, active: { competencies: [{ id: 'own', name: 'Ownership', standard: 'Closes things' }] } });
  assert.deepEqual(okc(await get(HR, 'shared-behaviours')).organisations.map((o: any) => o.name), ['Sister']);
  no(await get(A, 'shared-behaviours'), 403);

  // Document Governance
  const gov = okc(await get(HR, 'govern'));
  assert.equal(gov.items.length, 2);
  no(await post(HR, 'govern-register', { kind: 'competency' }), 403, 'needs the document permission');
  const author = tok('u_hr', ['pm.manage', 'doc.create']);
  okc(await post(author, 'govern-register', { kind: 'competency' }));
  okc(await post(author, 'govern-register', { kind: 'kpi' }));
  no(await post(author, 'govern-register', { kind: 'competency' }), 400, 'one version in review at a time');
  const vid = `${CID}__HR-PM-DOC-001__1_0`;
  const v1 = (await fdb.collection('versions').doc(vid).get()).data() as any;
  assert.equal(v1.status, 'IN_REVIEW'); assert.match(v1.rawContent, /Outstanding|Exemplary/);
  fdb.seed('versions', vid, { ...v1, status: 'PUBLISHED' });
  no(await post(author, 'govern-register', { kind: 'competency' }), 400, 'nothing changed');

  // year record
  const year = Q.key.slice(0, 4);
  fdb.seed('pmReviews', 'yr1', { id: 'yr1', companyId: CID, uid: 'u_a', name: 'Priya', cycleKey: `${year}-Q1`, cycleName: 'Q1', from: `${year}-01-01`, to: `${year}-03-31`, status: 'ACKNOWLEDGED', score: { overall: 4, band: 'Above' }, manager: { strengths: 'Reliable' } });
  no(await post(A, 'annual-save', { uid: 'u_a', year }), 403, 'not your own');
  okc(await post(HR, 'annual-save', { uid: 'u_a', year, comment: 'A solid year.' }));
  assert.equal(okc(await get(A, 'my')).years[0].comment, 'A solid year.');
  assert.ok(okc(await get(A, 'annual', { year })).saved);

  // probation without HR Business Partner
  fdb.seed('subscriptions', 'acc1', { accountId: 'acc1', status: 'ACTIVE', terms: { features: ['performance', 'documents'] }, endDate: addDays(T, 300) });
  clearAccessCache();
  fdb.seed('leaveProfiles', `${CID}__u_a`, { companyId: CID, uid: 'u_a', managerUid: 'u_boss', joinDate: addDays(T, -28) });
  okc(await post(HR, 'run-daily'));
  const due = okc(await get(BOSS, 'team')).probation;
  if (due.length && due[0].own) {
    assert.equal(due[0].label, 'Day 30');
    no(await post(A, 'probation-save', { id: due[0].id }), 404);
    no(await post(BOSS, 'probation-save', { id: due[0].id, roleFit: 'x' }), 400);
    okc(await post(BOSS, 'probation-save', { id: due[0].id, roleFit: 'Fits the role', learning: 'Learns quickly', performance: 'Meets targets', outcome: 'ON_TRACK' }));
    assert.equal(okc(await get(A, 'my')).probation[0].outcome, 'ON_TRACK');
  } else assert.fail(`no probation review created ${JSON.stringify(due)}`);

  const rep = okc(await get(AP, 'report'));
  assert.ok(Array.isArray(rep.quality) && rep.quality.length > 0);
  assert.ok(Object.keys(rep.distribution).includes('Outstanding') || Object.keys(rep.distribution).length === 5);
}
main().catch((e) => { console.error(e); process.exit(1); });
