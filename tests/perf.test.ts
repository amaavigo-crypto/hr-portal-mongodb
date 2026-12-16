/**
 * Keka-style Performance (perfApi.ts) and Business Partners (bpApi.ts), end to end:
 * goals → check-ins → feedback → 1:1 → review cycle (self → manager → calibration → final → released) → increment → PIP,
 * with the PIP and increment approvals routed to the employee's HRBP through Business Partner scopes.
 * Run: npx tsx tests/perf.test.ts
 */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { routePm } from '../api/_lib/pmApi.ts';
import { routeHrbp } from '../api/_lib/hrbpApi.ts';
import {
  bandOf, distribution, goalProgress, incrementFor, measureProgress, nineBoxName, perfLevel, quarterKey, quarterRange, ratingFromProgress, scoreReview, sectionProblem, weightProblem,
} from '../shared/perfEngine.ts';
import { matches } from '../api/_lib/bpApi.ts';
import { goalSignals, isReviewedWork, performanceMode } from '../shared/performanceIntelligence.ts';

// ---------------------------------------------------------------- pure rules
{
  assert.equal(measureProgress({ metric: 'NUMBER', start: 0, target: 50, current: 30 }), 60);
  assert.equal(measureProgress({ metric: 'NUMBER', start: 100, target: 50, current: 75 }), 50, 'lower is better works');
  assert.equal(measureProgress({ metric: 'DONE', target: 1, current: 1 }), 100);
  assert.equal(measureProgress({ metric: 'NUMBER', start: 0, target: 10, current: 20 }), 100, 'capped at 100');
  assert.equal(goalProgress({ metric: 'NUMBER', target: 10, current: 0, keyResults: [{ id: 'a', title: 'a', metric: 'NUMBER', start: 0, target: 10, current: 7 }, { id: 'b', title: 'b', metric: 'NUMBER', start: 0, target: 10, current: 3 }] }), 50, 'key results are averaged');
  assert.equal(weightProblem([60, 25, 15]), null);
  assert.match(weightProblem([60, 25])!, /85%/);
  assert.equal(sectionProblem({ goals: 60, competencies: 25, questions: 15 }), null);
  assert.equal(ratingFromProgress(60), 3); assert.equal(ratingFromProgress(95), 5); assert.equal(ratingFromProgress(10), 1);
  const s = scoreReview({ goals: [{ weight: 60, rating: 3 }, { weight: 40, rating: 4 }], competencies: [4, 4, null], questions: null }, { goals: 60, competencies: 25, questions: 15 });
  assert.equal(s.goals, 3.4); assert.equal(s.competencies, 4); assert.equal(s.questions, null);
  assert.equal(s.overall, 3.6, 'an unrated section is left out and the rest rescaled');
  assert.equal(bandOf(4.6), 'A+'); assert.equal(bandOf(3.4), 'B'); assert.equal(bandOf(null), null);
  assert.deepEqual(distribution([1, 3, 3, 4.6]), [25, 0, 50, 0, 25]);
  assert.equal(perfLevel(2.4), 1); assert.equal(perfLevel(3.5), 3); assert.equal(nineBoxName(3, 3), 'Star');
  assert.equal(incrementFor(3.4), 9); assert.equal(incrementFor(4.7), 20);
  assert.equal(quarterKey('2026-12-08'), '2026-Q4'); assert.equal(quarterRange('2026-Q1')!.to, '2026-03-31');
  assert.ok(matches({ conditions: [{ field: 'department', op: 'eq', value: 'sales ' }] }, { department: 'Sales', designation: '', location: '', businessUnit: '' }), 'case and spaces ignored');
  assert.ok(!matches({ conditions: [{ field: 'department', op: 'eq', value: 'Sales' }, { field: 'location', op: 'eq', value: 'Pune' }] }, { department: 'Sales', designation: '', location: 'Mumbai', businessUnit: '' }), 'AND means all rules');
  assert.ok(matches({ conditions: [{ field: 'location', op: 'neq', value: 'Pune' }] }, { department: '', designation: '', location: 'Mumbai', businessUnit: '' }));
}

// ---------------------------------------------------------------- the app
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const CID = 'c1';
const tok = (uid: string, perms: string[] = [], cid = CID) => ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid, cs: 'ACTIVE', perms })).toString('base64')}` });
const HR = tok('u_hr', ['pm.manage', 'hrbp.manage']); const BOSS = tok('u_boss'); const A = tok('u_a'); const B = tok('u_b'); const BP = tok('u_bp'); const OTHER = tok('x1', ['pm.manage', 'hrbp.manage'], 'c2');
const pm = (h: any, method: string, action: string, body: any = {}, query: any = {}) => routePm({ method, action, headers: h, body, query });
const hr = (h: any, method: string, action: string, body: any = {}, query: any = {}) => routeHrbp({ method, action, headers: h, body, query } as any);
const okc = (r: any, msg = '') => { assert.equal(r.status, 200, `${msg} ${JSON.stringify(r.json)}`); return r.json; };
const no = (r: any, status: number, msg = '') => assert.equal(r.status, status, `${msg} ${JSON.stringify(r.json)}`);

const emp = (id: string, name: string, dept: string, title: string, perms: string[] = []) => fdb.seed('employees', id, { companyId: CID, authUid: id, name, email: `${id}@acme.com`, active: true, departmentName: dept, title, perms, createdAt: '2025-01-01T00:00:00Z' });
emp('u_hr', 'Neha HR', 'HR', 'HR Manager', ['pm.manage', 'hrbp.manage']); emp('u_boss', 'Rahul', 'Sales', 'Sales Lead'); emp('u_a', 'Riya', 'Sales', 'Account Executive');
emp('u_b', 'Bilal', 'Sales', 'BDR'); emp('u_bp', 'Priya BP', 'HR', 'HR Business Partner'); emp('u_t', 'Tara', 'Tech', 'Engineer');
fdb.seed('employees', 'x1', { companyId: 'c2', authUid: 'x1', name: 'Other', email: 'x1@o.com', active: true, departmentName: 'Sales', title: 'X' });
fdb.seed('companies', CID, { status: 'ACTIVE', name: 'Acme' });
const mgr = (uid: string, m: string) => fdb.seed('leaveProfiles', `${CID}__${uid}`, { companyId: CID, uid, managerUid: m });
mgr('u_a', 'u_boss'); mgr('u_b', 'u_boss'); mgr('u_boss', 'u_hr'); mgr('u_t', 'u_hr');
const TF = quarterKey(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
const R = quarterRange(TF)!;

async function main() {
  assert.equal(performanceMode(undefined),'AUTOMATED');
  assert.equal(goalSignals({progress:100,endDate:'2026-01-01'},'2026-02-01').length,0);
  assert.equal(goalSignals({progress:20,endDate:'2026-01-01'},'2026-02-01')[0].code,'OVERDUE');
  assert.equal(isReviewedWork({id:'a',assigneeUid:'u_a',status:'DONE',requiresReview:true,reviewerUid:'u_a',reviewedAt:'2026-01-01',reviewedBy:'A',completedAt:'2026-01-01'},'u_a','2026-01-01','2026-02-01'),false);
  no(await pm(A,'POST','perf-intelligence-save',{mode:'BASIC'}),403);
  no(await pm(A,'GET','perf-intelligence',{}, {scope:'team'}),403);
  okc(await pm(HR,'POST','perf-intelligence-save',{mode:'BASIC'}));
  assert.equal(okc(await pm(A,'GET','perf-intelligence')).mode,'BASIC');
  no(await pm(A,'POST','perf-goal-draft',{profile:'SALES'}),403);
  okc(await pm(HR,'POST','perf-intelligence-save',{mode:'AUTOMATED'}));
  assert.equal(okc(await pm(A,'POST','perf-goal-draft',{profile:'SALES'})).source,'template');
  // ---- access
  no(await pm({}, 'GET', 'perf-home'), 401);
  no(await pm(A, 'POST', 'perf-home'), 405);
  no(await pm(A, 'GET', 'perf-nope'), 404);
  no(await pm(A, 'GET', 'perf-cycles'), 403, 'employees do not see review cycles');
  no(await hr(A, 'POST', 'bp-role-save', { name: 'X' }), 403, 'only HRBP managers create roles');

  // ---- Business Partners: built-in role, scope, uniqueness, preview
  const meta = okc(await hr(HR, 'GET', 'bp-meta'));
  assert.ok(meta.values.department.includes('Sales'));
  const roles = okc(await hr(HR, 'GET', 'bp-roles')).roles;
  const hrbp = roles.find((r: any) => r.system);
  assert.equal(hrbp.name, 'HRBP Default');
  no(await hr(HR, 'POST', 'bp-role-delete', { id: hrbp.id }), 409, 'the built-in role stays');
  no(await hr(HR, 'POST', 'bp-scope-save', { roleId: hrbp.id, conditions: [], bpUid: 'u_bp' }), 400, 'a scope needs a rule');
  okc(await hr(HR, 'POST', 'bp-scope-save', { roleId: hrbp.id, conditions: [{ field: 'department', op: 'eq', value: 'Sales' }], bpUid: 'u_bp' }));
  no(await hr(HR, 'POST', 'bp-scope-save', { roleId: hrbp.id, conditions: [{ field: 'department', op: 'eq', value: 'sales' }], bpUid: 'u_hr' }), 409, 'one partner per scope');
  const prev = okc(await hr(HR, 'POST', 'bp-preview', { conditions: [{ field: 'department', op: 'eq', value: 'Sales' }] }));
  assert.equal(prev.count, 3, 'Rahul, Riya, Bilal');
  const fin = okc(await hr(HR, 'POST', 'bp-role-save', { name: 'Finance BP', perms: ['salary.view'] })).role;
  no(await hr(HR, 'POST', 'bp-role-save', { name: 'finance bp' }), 409, 'role names are unique');
  okc(await hr(HR, 'POST', 'bp-scope-save', { roleId: fin.id, conditions: [{ field: 'department', op: 'neq', value: 'HR' }], bpUid: 'u_hr' }));
  no(await hr(HR, 'POST', 'bp-role-delete', { id: fin.id }), 409, 'a role with scopes cannot be deleted');
  const card = okc(await hr(A, 'GET', 'bp-employee'));
  assert.equal(card.partners.find((p: any) => p.roleId === hrbp.id).partners[0].bpName, 'Priya BP', 'Riya sees her HRBP');
  assert.equal(card.org.manager, 'Rahul');
  no(await hr(B, 'GET', 'bp-employee', {}, { uid: 'u_a' }), 403, 'a colleague cannot open someone else\'s card');
  okc(await hr(BP, 'GET', 'bp-employee', {}, { uid: 'u_a' }), 'the partner can');
  no(await hr(OTHER, 'GET', 'bp-scopes', {}, { roleId: hrbp.id }), 200);
  assert.equal(okc(await hr(OTHER, 'GET', 'bp-scopes', {}, { roleId: hrbp.id })).scopes.length, 0, 'another company sees nothing');

  // ---- goals and check-ins
  const g1 = okc(await pm(A, 'POST', 'perf-goal-save', { title: 'Close ₹50L new revenue', metric: 'CURRENCY', target: 50, weight: 60, timeframe: TF, startDate: R.from, endDate: R.to,
    keyResults: [{ title: 'New logos', metric: 'CURRENCY', target: 30 }, { title: 'Upsell', metric: 'CURRENCY', target: 20 }] })).goal;
  const g2 = okc(await pm(A, 'POST', 'perf-goal-save', { title: 'Run 20 demos', metric: 'NUMBER', target: 20, weight: 25, timeframe: TF, startDate: R.from, endDate: R.to })).goal;
  let gl = okc(await pm(A, 'GET', 'perf-goals', {}, { timeframe: TF }));
  assert.equal(gl.weightTotal, 85); assert.match(gl.weightProblem, /85%/);
  okc(await pm(BOSS, 'POST', 'perf-goal-save', { ownerUid: 'u_a', title: 'CRM certification', metric: 'DONE', weight: 15, timeframe: TF, startDate: R.from, endDate: R.to }), 'the manager sets a goal for a report');
  no(await pm(B, 'POST', 'perf-goal-save', { ownerUid: 'u_a', title: 'Nope', target: 1, weight: 1 }), 403, 'a colleague cannot');
  no(await pm(A, 'POST', 'perf-goal-save', { scope: 'COMPANY', title: 'Revenue', target: 10 }), 403, 'company goals are HR\'s');
  const co = okc(await pm(HR, 'POST', 'perf-goal-save', { scope: 'COMPANY', title: 'Revenue ₹10 Cr', target: 10, timeframe: TF, startDate: R.from, endDate: R.to })).goal;
  okc(await pm(A, 'POST', 'perf-goal-save', { id: g1.id, parentId: co.id }));
  gl = okc(await pm(A, 'GET', 'perf-goals', {}, { timeframe: TF }));
  assert.equal(gl.weightTotal, 100); assert.equal(gl.weightProblem, null);
  no(await pm(A, 'POST', 'perf-checkin', { goalId: g1.id, value: 10 }), 400, 'a goal with key results is updated through them');
  okc(await pm(A, 'POST', 'perf-checkin', { goalId: g1.id, krId: g1.keyResults[0].id, value: 21, status: 'ON_TRACK', note: 'Apex signed' }));
  okc(await pm(A, 'POST', 'perf-checkin', { goalId: g2.id, value: 15, status: 'ON_TRACK' }));
  const one = okc(await pm(A, 'GET', 'perf-goal', {}, { id: g1.id }));
  assert.equal(one.goal.progress, 35, '(70% + 0%) / 2'); assert.equal(one.chain[0].title, 'Revenue ₹10 Cr'); assert.equal(one.checkins.length, 1);
  no(await pm(B, 'GET', 'perf-goal', {}, { id: g1.id }), 403, 'colleagues cannot see goals');
  okc(await pm(BP, 'GET', 'perf-goal', {}, { id: g1.id }), 'the HRBP (perf.view) can');
  no(await pm(HR, 'POST', 'perf-goal-delete', { id: co.id }), 409, 'aligned goals block deleting the parent');

  // ---- Reviewed work is linked explicitly, and does not change progress or ratings.
  const reviewed = {id:'reviewed-demo',companyId:CID,assigneeUid:'u_a',creatorUid:'u_boss',reviewerUid:'u_boss',requiresReview:true,status:'DONE',title:'Accepted demonstration',reviewedAt:R.from+'T12:00:00Z',reviewedBy:'Rahul',completedAt:R.from+'T12:00:00Z'};
  fdb.seed('taskItems',reviewed.id,reviewed);
  fdb.seed('taskItems','unreviewed-demo',{...reviewed,id:'unreviewed-demo',reviewedAt:'',reviewedBy:''});
  fdb.seed('taskItems','other-tenant-demo',{...reviewed,id:'other-tenant-demo',companyId:'c2'});
  no(await pm(A,'POST','perf-goal-work-link',{id:g2.id,taskIds:[reviewed.id]}),403);
  no(await pm(B,'POST','perf-goal-work-link',{id:g2.id,taskIds:[reviewed.id]}),403);
  no(await pm(OTHER,'POST','perf-goal-work-link',{id:g2.id,taskIds:[reviewed.id]}),404);
  no(await pm(BOSS,'POST','perf-goal-work-link',{id:g2.id,taskIds:['unreviewed-demo']}),400);
  no(await pm(BOSS,'POST','perf-goal-work-link',{id:g2.id,taskIds:['other-tenant-demo']}),400);
  okc(await pm(BOSS,'POST','perf-goal-work-link',{id:g2.id,taskIds:[reviewed.id,reviewed.id]}));
  const linked=okc(await pm(A,'GET','perf-goal',{}, {id:g2.id}));
  assert.equal(linked.work.length,1);
  assert.equal(linked.goal.progress,75,'evidence does not overwrite declared progress');
  assert.equal(linked.canLinkWork,false);
  fdb.seed('taskItems',reviewed.id,{...reviewed,status:'IN_PROGRESS'});
  assert.equal(okc(await pm(A,'GET','perf-goal',{}, {id:g2.id})).work.length,0,'reopened work is no longer eligible');
  fdb.seed('taskItems',reviewed.id,reviewed);
  // ---- feedback
  okc(await pm(BOSS, 'POST', 'perf-praise', { toUid: 'u_a', category: 'Ownership', message: 'Saved the Apex deal.' }));
  no(await pm(A, 'POST', 'perf-praise', { toUid: 'u_a', message: 'Me!' }), 400, 'no praising yourself');
  okc(await pm(BOSS, 'POST', 'perf-feedback-give', { toUid: 'u_a', message: 'Send proposals a day earlier.' }));
  okc(await pm(BOSS, 'POST', 'perf-note', { aboutUid: 'u_a', message: 'Ready for team lead next year.' }));
  no(await pm(B, 'POST', 'perf-note', { aboutUid: 'u_a', message: 'Gossip' }), 403, 'only managers and HR keep notes');
  const req = okc(await pm(A, 'POST', 'perf-feedback-request', { askedUid: 'u_b', message: 'How did the demo go?' })).feedback;
  let fb = okc(await pm(A, 'GET', 'perf-feedback'));
  assert.equal(fb.wall.length, 1); assert.equal(fb.mine.length, 1, 'Riya sees the feedback but not the internal note');
  assert.ok(!fb.mine.some((f: any) => f.kind === 'NOTE'));
  const fbBoss = okc(await pm(BOSS, 'GET', 'perf-feedback', {}, { uid: 'u_a' }));
  assert.equal(fbBoss.about.filter((f: any) => f.kind === 'NOTE').length, 1, 'the manager sees the note');
  fb = okc(await pm(B, 'GET', 'perf-feedback'));
  assert.equal(fb.requests.length, 1);
  okc(await pm(B, 'POST', 'perf-feedback-give', { toUid: 'u_a', message: 'Great demo energy.', requestId: req.id }));
  assert.equal(okc(await pm(B, 'GET', 'perf-feedback')).requests.length, 0, 'answering closes the request');

  // ---- 1:1
  no(await pm(B, 'POST', 'perf-meeting-save', { withUid: 'u_a', date: R.to }), 400, '1:1s are manager ↔ report');
  const m = okc(await pm(BOSS, 'POST', 'perf-meeting-save', { withUid: 'u_a', date: R.to, time: '11:00', recurrence: 'WEEKLY' })).meeting;
  okc(await pm(A, 'POST', 'perf-meeting-save', { id: m.id, agenda: [{ text: 'Pune accounts' }], myNotes: 'only mine' }));
  okc(await pm(BOSS, 'POST', 'perf-meeting-save', { id: m.id, actions: [{ text: 'Intro to Pune client', ownerUid: 'u_boss' }], myNotes: 'boss private' }));
  const mv = okc(await pm(A, 'GET', 'perf-meetings')).upcoming[0];
  assert.equal(mv.myNotes, 'only mine', 'private notes stay private'); assert.equal(mv.agenda.length, 1); assert.equal(mv.actions.length, 1);
  assert.ok(!('privateNotes' in mv));
  no(await pm(B, 'POST', 'perf-meeting-save', { id: m.id, sharedNotes: 'x' }), 403);
  okc(await pm(BOSS, 'POST', 'perf-meeting-save', { id: m.id, status: 'DONE' }));
  assert.equal(okc(await pm(BOSS, 'GET', 'perf-meetings')).upcoming.length, 1, 'a weekly 1:1 books the next one');

  // ---- review cycle
  no(await pm(HR, 'POST', 'perf-cycle-save', { name: 'Q', periodFrom: R.from, periodTo: R.to, sections: { goals: 60, competencies: 25, questions: 10 } }), 400, 'sections add to 100');
  const cy = okc(await pm(HR, 'POST', 'perf-cycle-save', { name: `${TF} Quarterly`, periodFrom: R.from, periodTo: R.to, goalTimeframe: TF, reviewers: { self: true, peers: true }, include: { departments: ['Sales'] } }));
  assert.equal(cy.matched, 3);
  no(await pm(HR, 'POST', 'perf-cycle-status', { id: cy.cycle.id, to: 'CALIBRATION' }), 409, 'steps cannot be skipped');
  const launched = okc(await pm(HR, 'POST', 'perf-cycle-launch', { id: cy.cycle.id }));
  assert.equal(launched.created, 3);
  no(await pm(HR, 'POST', 'perf-cycle-launch', { id: cy.cycle.id }), 409);
  const rid = `${cy.cycle.id}__u_a`;
  let rv = okc(await pm(A, 'GET', 'perf-review', {}, { id: rid }));
  assert.equal(rv.goals.length, 3); assert.equal(rv.review.stage, 'SELF'); assert.ok(rv.evidence.length >= 3, 'praise, feedback and check-ins are evidence');
  assert.ok(!rv.evidence.some((e: any) => e.kind === 'NOTE'), 'the employee does not see internal notes');
  no(await pm(BOSS, 'POST', 'perf-review-save', { id: rid, part: 'manager', submit: true }), 409, 'self-review first');
  okc(await pm(A, 'POST', 'perf-review-save', { id: rid, part: 'self', goals: { [g1.id]: 4 }, comps: { Ownership: 5 }, answers: { 'What was your biggest win this period?': 'Apex deal' }, submit: true }));
  no(await pm(A, 'POST', 'perf-review-save', { id: rid, part: 'self', submit: true }), 409);
  okc(await pm(BOSS, 'POST', 'perf-review-peers', { id: rid, uids: ['u_b', 'u_a'] }));
  rv = okc(await pm(BOSS, 'GET', 'perf-review', {}, { id: rid }));
  assert.deepEqual(rv.review.peerUids, ['u_b'], 'nobody peer-reviews themselves');
  okc(await pm(B, 'POST', 'perf-review-save', { id: rid, part: 'peer', comps: { Teamwork: 4 }, comment: 'Helpful', submit: true }));
  no(await pm(BOSS, 'POST', 'perf-review-save', { id: rid, part: 'manager', goals: { [g1.id]: 3 }, comps: { Ownership: 5 }, submit: true }), 400, 'every competency must be rated');
  const comps = Object.fromEntries(rv.cycle.competencies.map((k: string) => [k, 4]));
  no(await pm(BOSS, 'POST', 'perf-review-save', { id: rid, part: 'manager', goals: { [g1.id]: 3 }, comps, submit: true }), 400, 'potential is needed for the 9-box');
  const sub = okc(await pm(BOSS, 'POST', 'perf-review-save', { id: rid, part: 'manager', goals: { [g1.id]: 3 }, comps, questionsRating: 3, potential: 2, submit: true })).review;
  assert.equal(sub.stage, 'CALIBRATION'); assert.ok(sub.score.overall >= 3 && sub.score.overall <= 4);
  rv = okc(await pm(A, 'GET', 'perf-review', {}, { id: rid }));
  assert.equal(rv.review.manager, null, 'the employee cannot see the manager review before release');
  no(await pm(BOSS, 'POST', 'perf-review-save', { id: `${cy.cycle.id}__u_b`, part: 'manager', comps, potential: 1, submit: false }), 409, 'Bilal has not done his self-review yet');

  // ---- calibration
  okc(await pm(HR, 'POST', 'perf-cycle-status', { id: cy.cycle.id, to: 'CALIBRATION' }));
  no(await pm(HR, 'POST', 'perf-calibrate', { reviewId: rid, rating: 4.2 }), 400, 'a change needs a reason');
  okc(await pm(HR, 'POST', 'perf-calibrate', { reviewId: rid, rating: 4.2, reason: 'Best quarter in the team' }));
  const cal = okc(await pm(HR, 'GET', 'perf-calibration', {}, { cycleId: cy.cycle.id }));
  const row = cal.rows.find((r: any) => r.uid === 'u_a');
  assert.equal(row.final, 4.2); assert.equal(row.band, 'A'); assert.equal(row.box, 'High performer');
  assert.equal(cal.post[3], 100, 'one scored review, now a 4');
  no(await pm(HR, 'POST', 'perf-cycle-status', { id: cy.cycle.id, to: 'FINALISED' }), 409, 'open reviews block finalising');
  okc(await pm(HR, 'POST', 'perf-cycle-status', { id: cy.cycle.id, to: 'FINALISED', force: true }));
  okc(await pm(HR, 'POST', 'perf-cycle-status', { id: cy.cycle.id, to: 'RELEASED' }));
  rv = okc(await pm(A, 'GET', 'perf-review', {}, { id: rid }));
  assert.equal(rv.review.final, 4.2, 'released: Riya sees her result');
  okc(await pm(A, 'POST', 'perf-review-ack', { id: rid, agree: true }));

  // ---- increments: Rahul recommends, HR (default route) approves
  no(await pm(B, 'POST', 'perf-increment-save', { reviewId: rid, pct: 20 }), 403);
  okc(await pm(BOSS, 'POST', 'perf-increment-save', { reviewId: rid, pct: 16, promote: true, newTitle: 'Senior AE' }));
  let inc = okc(await pm(HR, 'GET', 'perf-increments', {}, { cycleId: cy.cycle.id }));
  assert.equal(inc.rows[0].rulePct, 14); assert.equal(inc.rows[0].increment.status, 'RECOMMENDED'); assert.ok(inc.rows[0].canDecide);
  okc(await pm(HR, 'POST', 'perf-increment-save', { reviewId: rid, ctc: 850000, recommend: true }));
  okc(await pm(HR, 'POST', 'perf-increment-decide', { reviewId: rid, approve: true }));
  inc = okc(await pm(HR, 'GET', 'perf-increments', {}, { cycleId: cy.cycle.id }));
  assert.equal(inc.rows[0].increment.status, 'APPROVED'); assert.equal(inc.rows[0].newCtc, 986000);
  assert.equal(okc(await pm(BOSS, 'GET', 'perf-increments', {}, { cycleId: cy.cycle.id })).rows[0].increment.ctc, null, 'managers do not see salary');

  // ---- PIP: Rahul raises for Bilal → Bilal's HRBP (Priya) → HR
  no(await pm(BOSS, 'POST', 'perf-pip-save', { uid: 'u_b', reason: 'short', tasks: [{ text: 'x' }] }), 400);
  const pip = okc(await pm(BOSS, 'POST', 'perf-pip-save', { uid: 'u_b', reason: 'Missed SLA for two quarters running.', durationDays: 60, tasks: [{ text: 'Hit 95% SLA' }] })).pip;
  assert.equal(pip.status, 'PENDING'); assert.equal(pip.approvals[0].uids[0], 'u_bp', 'routed to the HRBP by scope');
  no(await pm(BOSS, 'POST', 'perf-pip-save', { uid: 'u_b', reason: 'Missed SLA for two quarters running.', tasks: [{ text: 'x' }] }), 409, 'one open plan per person');
  assert.equal(okc(await pm(B, 'GET', 'perf-pips')).pips.length, 0, 'the employee does not see a plan before approval');
  no(await pm(HR, 'POST', 'perf-pip-decide', { id: pip.id }), 403, 'waiting for the HRBP, not HR');
  const ib = okc(await hr(BP, 'GET', 'bp-inbox'));
  assert.equal(ib.stats.employees, 3); assert.ok(ib.items.some((i: any) => i.kind === 'PIP' && i.actionable));
  okc(await pm(BP, 'POST', 'perf-pip-decide', { id: pip.id, approve: true }));
  const live = okc(await pm(HR, 'POST', 'perf-pip-decide', { id: pip.id, approve: true })).pip;
  assert.equal(live.status, 'ACTIVE');
  okc(await pm(BOSS, 'POST', 'perf-pip-update', { id: pip.id, checkin: { status: 'IMPROVING', note: 'SLA up to 71%' } }));
  okc(await pm(BOSS, 'POST', 'perf-pip-update', { id: pip.id, extendDays: 30 }));
  const closed = okc(await pm(BOSS, 'POST', 'perf-pip-update', { id: pip.id, close: 'PASSED', outcome: 'SLA at 96% for 4 weeks.' })).pip;
  assert.equal(closed.status, 'PASSED'); assert.equal(closed.durationDays, 90);

  // ---- routing: send PIPs to the manager's manager only
  okc(await hr(HR, 'POST', 'bp-routing-save', { routes: { PIP: [{ type: 'MANAGER' }], INCREMENT: [{ type: 'HR' }] }, triggers: [] }));
  const pip2 = okc(await pm(HR, 'POST', 'perf-pip-save', { uid: 'u_t', reason: 'Code reviews ignored repeatedly.', tasks: [{ text: 'Review within 1 day' }] })).pip;
  assert.equal(pip2.approvals[0].uids[0], 'u_hr', 'Tara\'s manager');

  // ---- home
  const home = okc(await pm(A, 'GET', 'perf-home'));
  assert.equal(home.goals.length, 3); assert.equal(home.stats.praise, 1);
  assert.ok(okc(await pm(BOSS, 'GET', 'perf-home')).flags.isManager);
  console.log('perf.test: all passed');
}

main().catch((e) => { console.error(e); process.exit(1); });
