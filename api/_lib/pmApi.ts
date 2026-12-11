/**
 * Performance Management, reached as /api/pm/<action>.
 * This file checks who is asking, builds each person's to-do list, and runs the daily job.
 * The work itself lives in pmSetup / pmPlans / pmWork / pmReviews / pmGrowth.
 */
import { authErrorResponse, requireActiveTenant, featureGate } from './authContext.js';
import { adminDb } from './firebaseAdmin.js';
import { REVIEW_WORDS, addDays, istToday, periodOf, previousPeriod } from '../../shared/pmEngine.js';
import { hasFeature } from './access.js';
import { SETUP_ROUTES, draftChanged, releaseScheduled } from './pmSetup.js';
import { OPEN_PLAN, PLAN_ROUTES, openPlanOf, planReminders, planView, syncPlans } from './pmPlans.js';
import { WORK_ROUTES, checkinReminders, generateCheckins, runFeed } from './pmWork.js';
import { REVIEW_ROUTES, autoOpen, releaseHeld, reviewDaily, sopChecksFor, visible } from './pmReviews.js';
import { GROWTH_ROUTES, growthReminders, withLearning } from './pmGrowth.js';
import { EXTRA_PM_ROUTES, autoAnnual, probationGenerate } from './pmExtra.js';
import { routePerf, perfDaily } from './perfApi.js';
import {
  active, fail, frameworkOf, get, hasReports, list, load, loadSystem, managerOf, ok, reportsOf, settingsOf,
  type C, type Result, type Route, legacyPerformanceOn, LEGACY_OFF_MESSAGE,
} from './pmCore.js';

export interface PmRequest { method: string; action: string; query: Record<string, any>; body?: any; headers: Record<string, any> }

type Todo = { text: string; go: string; id?: string; who: 'me' | 'team' | 'hr' };

/** Probation reviews (kept by HR Business Partner) that this manager has to write, shown here so nothing is missed. */
async function probationDue(c: C): Promise<{ id: string; uid: string; name: string; key: string; label: string; dueOn: string; final: boolean; own?: boolean }[]> {
  if (!(await hasFeature(c.cid, 'hrbp'))) {
    const soon = addDays(istToday(), 7);
    return (await list(c.cid, 'probation', { status: 'DUE' })).filter((p) => p.uid !== c.ctx.uid && (managerOf(c, p.uid) || p.managerUid) === c.ctx.uid && p.dueOn <= soon)
      .map((p) => ({ id: p.id, uid: p.uid, name: p.name, key: String(p.days), label: p.label, dueOn: p.dueOn, final: !!p.final, own: true }));
  }
  const snap = await adminDb().collection('hrbpItems').where('companyId', '==', c.cid).where('kind', '==', 'prob').get();
  const soon = addDays(istToday(), 7);
  return snap.docs.map((d: any) => d.data() as any)
    .filter((p: any) => p.status === 'ACTIVE' && p.uid !== c.ctx.uid && p.managerUid === c.ctx.uid)
    .flatMap((p: any) => (p.milestones || []).filter((m: any) => m.status === 'PENDING' && m.dueOn <= soon).slice(0, 1)
      .map((m: any) => ({ id: p.id, uid: p.uid, name: p.name, key: m.key, label: m.label, dueOn: m.dueOn, final: !!m.final })));
}

/** One list per person: everything waiting for them, most important first. */
async function home(c: C): Promise<Result> {
  const uid = c.ctx.uid; const t = istToday();
  const [s, plans, reviews, evidence, checkins, growth, logs] = await Promise.all([
    settingsOf(c.cid), list(c.cid, 'plans'), list(c.cid, 'reviews'), list(c.cid, 'evidence'), list(c.cid, 'checkins', { status: 'DUE' }), list(c.cid, 'growth'),
    c.isHr ? list(c.cid, 'log', { status: 'OPEN' }) : Promise.resolve([]),
  ]);
  const todo: Todo[] = [];
  const isManager = hasReports(c, uid);

  // ---- me
  for (const r of reviews.filter((x) => x.uid === uid)) {
    if (r.status === 'SELF') todo.push({ who: 'me', go: 'review', id: r.id, text: `Do your ${r.cycleName} self-review (due ${r.selfDue})` });
    if (r.status === 'PUBLISHED') todo.push({ who: 'me', go: 'review', id: r.id, text: `Read your ${r.cycleName} review and respond` });
  }
  const mine = openPlanOf(plans, uid);
  if (mine?.status === 'ACTIVE' && !mine.ackAt) todo.push({ who: 'me', go: 'mine', text: 'Read and acknowledge your targets' });
  const sops = (mine?.sops || []).filter((x: any) => !x.ackAt).length;
  if (mine && sops) todo.push({ who: 'me', go: 'mine', text: `Read and acknowledge ${sops} SOP${sops > 1 ? 's' : ''}` });
  for (const ci of checkins.filter((x) => x.uid === uid && !x.wentWell)) todo.push({ who: 'me', go: 'mine', text: `Add your notes to the ${ci.month} check-in (optional, 2 minutes)` });

  // ---- my team
  const team = new Set(reportsOf(c, uid).map((p) => p.uid));
  for (const p of plans.filter((x) => team.has(x.uid) && x.status === 'SET_TARGETS')) todo.push({ who: 'team', go: 'targets', id: p.id, text: `Set targets for ${p.name}${p.hrNote ? ' (HR asked for a change)' : ''}` });
  // Whoever manages the person today does the manager's part.
  for (const r of reviews.filter((x) => x.uid !== uid && (managerOf(c, x.uid) || x.managerUid) === uid)) {
    if (r.status === 'MANAGER') todo.push({ who: 'team', go: 'review', id: r.id, text: `Review ${r.name} for ${r.cycleName} (due ${r.managerDue})${r.hrReturnNote ? ' (HR asked for a change)' : ''}` });
    if (r.status === 'SELF' && t > r.selfDue) todo.push({ who: 'team', go: 'review', id: r.id, text: `${r.name}'s self-review is overdue: you can continue without it` });
  }
  const pend = evidence.filter((e) => team.has(e.uid) && (e.status === 'PENDING' || e.status === 'DISPUTED'));
  if (pend.length) todo.push({ who: 'team', go: 'team', text: `Verify ${pend.length} work item${pend.length > 1 ? 's' : ''} from your team` });
  for (const ci of checkins.filter((x) => team.has(x.uid))) todo.push({ who: 'team', go: 'team', text: `Monthly check-in with ${ci.name} (${ci.month})` });
  for (const g of growth.filter((x) => team.has(x.uid))) {
    if (g.status === 'PROPOSED') todo.push({ who: 'team', go: 'team', text: `Confirm ${g.name}'s ${g.type === 'IMPROVEMENT' ? 'improvement plan' : g.type === 'RECOGNITION' ? 'recognition' : 'development plan'}` });
    if (g.status === 'ACTIVE' && g.reviewDate <= t) todo.push({ who: 'team', go: 'team', text: `Follow up on ${g.name}'s plan (follow-up date ${g.reviewDate})` });
  }

  for (const p of await probationDue(c)) todo.push({ who: 'team', go: 'team', id: `prob_${p.id}`, text: `${p.name}: ${p.label} probation review (due ${p.dueOn})` });
  const sopChecks = (await sopChecksFor(c)).filter((x) => x.pending > 0);
  for (const x of sopChecks) todo.push({ who: 'team', go: 'sopcheck', id: x.id, text: `Check SOP steps for ${x.name} (you own the process)` });

  // ---- HR
  let canOpen = '';
  if (c.isHr) {
    if (!s.setupDone) todo.push({ who: 'hr', go: 'setup', text: s.submittedAt ? 'Performance setup is waiting for an approver' : 'Finish Performance setup (3 steps)' });
    for (const g of growth.filter((x) => x.status === 'ACTIVE' && x.type === 'IMPROVEMENT' && !x.hrReviewedBy && x.uid !== uid && x.managerUid !== uid)) todo.push({ who: 'hr', go: 'plans', id: `growth_${g.id}`, text: `Look over ${g.name}'s improvement plan` });
    const hrCheck = plans.filter((p) => p.status === 'HR_CHECK' && p.uid !== uid);
    if (hrCheck.length) todo.push({ who: 'hr', go: 'plans', text: `Approve targets for ${hrCheck.length} ${hrCheck.length > 1 ? 'people' : 'person'}` });
    const held = plans.filter((p) => p.status === 'ON_HOLD');
    if (s.setupDone && held.length) todo.push({ who: 'hr', go: 'plans', text: `${held.length} plan${held.length > 1 ? 's are' : ' is'} on hold: something is missing (see why)` });
    const prev = previousPeriod(t, s.reviewEvery);
    if (s.setupDone && s.setupDoneAt.slice(0, 10) <= prev.to && !(await get(c.cid, 'cycles', `${c.cid}_${prev.key}`))) { canOpen = prev.key; todo.push({ who: 'hr', go: 'reviews', text: `Open the ${prev.name} reviews` }); }
  }
  if (c.isApprover) {
    if (s.submittedAt) todo.push({ who: 'hr', go: 'setup', text: s.setupDone ? 'Approve the changed Performance settings' : 'Approve and turn on Performance' });
    else if (s.setupDone && draftChanged(s)) todo.push({ who: 'hr', go: 'setup', text: 'Performance settings changed and are waiting to be turned on' });
    const tpl = (await list(c.cid, 'templates')).filter((x) => x.pending);
    if (s.setupDone && tpl.length) todo.push({ who: 'hr', go: 'setup', text: `Approve ${tpl.length} goal template${tpl.length > 1 ? 's' : ''}` });
  }
  if (c.isHr || c.isApprover) {
    const toApprove = reviews.filter((r) => r.status === 'HR' && r.uid !== uid && r.managerUid !== uid && r.managerByUid !== uid);
    if (toApprove.length) todo.push({ who: 'hr', go: 'reviews', text: `Approve ${toApprove.length} review${toApprove.length > 1 ? 's' : ''} (risky ones are at the top)` });
    for (const r of reviews.filter((x) => x.status === 'DISPUTED' && x.uid !== uid)) todo.push({ who: 'hr', go: 'review', id: r.id, text: `${r.name} disagrees with their ${r.cycleName} review` });
  }
  const blocks = logs.filter((x) => x.kind === 'EXCEPTION' && x.behaviour === 'BLOCK').length;
  if (c.isHr && blocks) todo.push({ who: 'hr', go: 'exceptions', text: `${blocks} thing${blocks > 1 ? 's are' : ' is'} blocking someone's plan or review` });

  // Where this person stands this quarter, for the four-step bar: 1 set goals, 2 track work, 3 review, 4 grow.
  const open = reviews.some((r) => r.uid === uid && ['SELF', 'MANAGER', 'HR', 'APPROVED', 'PUBLISHED', 'DISPUTED'].includes(r.status));
  const growing = growth.some((g) => g.uid === uid && g.status === 'ACTIVE');
  const step = mine?.status !== 'ACTIVE' ? 1 : open ? 3 : growing ? 4 : 2;
  return ok({ todo, step, isHr: c.isHr, isApprover: c.isApprover, isManager, canReports: c.canReports, setupDone: s.setupDone, canOpen, openExceptions: logs.filter((x) => x.kind === 'EXCEPTION').length, name: c.me?.name || '', periodName: periodOf(t, s.reviewEvery).name });
}

/** Everything about me on one screen. */
async function my(c: C): Promise<Result> {
  const uid = c.ctx.uid;
  const [s, plans, evidence, checkins, reviews, growth, years, probation] = await Promise.all([settingsOf(c.cid), list(c.cid, 'plans', { uid }), list(c.cid, 'evidence', { uid }), list(c.cid, 'checkins', { uid }), list(c.cid, 'reviews', { uid }), list(c.cid, 'growth', { uid }), list(c.cid, 'annual', { uid }), list(c.cid, 'probation', { uid })]);
  const plan = openPlanOf(plans, uid);
  return ok({
    weights: plan?.weights || frameworkOf(s).weights,
    plan: plan ? await planView(c, plan) : null,
    pastPlans: plans.filter((p) => p.status === 'CLOSED').map((p) => ({ id: p.id, designation: p.designation, department: p.department, effectiveFrom: p.effectiveFrom, effectiveTo: p.effectiveTo })),
    evidence: evidence.filter((e) => !plan || e.planId === plan.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 100),
    checkins: checkins.sort((a, b) => b.month.localeCompare(a.month)).slice(0, 6),
    reviews: reviews.sort((a, b) => String(b.from).localeCompare(String(a.from))).map((r) => ({ ...visible(c, r), statusText: REVIEW_WORDS[r.status] || r.status })),
    myName: c.me?.name || '',
    growth: growth.filter((g) => g.status !== 'PROPOSED').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((g) => withLearning(s, g)),
    years: years.sort((a, b) => String(b.year).localeCompare(String(a.year))),
    probation: probation.filter((p) => p.status === 'DONE').sort((a, b) => a.days - b.days),
    learning: s.learning,
    scale: frameworkOf(s).scale || null,
    periodName: periodOf(istToday(), s.reviewEvery).name,
  });
}

/** A manager's view of the people who report to them. */
async function team(c: C): Promise<Result> {
  const uid = c.ctx.uid;
  const people = reportsOf(c, uid);
  const ids = new Set(people.map((p) => p.uid));
  const probation = await probationDue(c);
  if (!ids.size && !c.isHr) return ok({ people: [], evidence: [], checkins: [], growth: [], probation });
  const [plans, evidence, checkins, reviews, growth] = await Promise.all([list(c.cid, 'plans'), list(c.cid, 'evidence').then((l) => l.filter((e) => e.status === 'PENDING' || e.status === 'DISPUTED')), list(c.cid, 'checkins', { status: 'DUE' }), list(c.cid, 'reviews'), list(c.cid, 'growth')]);
  const s = await settingsOf(c.cid);
  const rows = people.map((p) => {
    const plan = openPlanOf(plans, p.uid);
    const rv = reviews.filter((r) => r.uid === p.uid).sort((a, b) => String(b.from).localeCompare(String(a.from)))[0];
    return {
      uid: p.uid, name: p.name, designation: p.title, department: p.department,
      plan: plan ? { id: plan.id, status: plan.status, holds: plan.holds || [], hrNote: plan.hrNote || '', ackAt: plan.ackAt, kpis: plan.kpis.map((k: any) => ({ id: k.id, kpi: k.kpi })) } : null,
      review: rv ? { id: rv.id, status: rv.status, statusText: REVIEW_WORDS[rv.status], cycleName: rv.cycleName } : null,
      pending: evidence.filter((e) => e.uid === p.uid).length,
    };
  });
  return ok({
    probation,
    people: rows,
    evidence: evidence.filter((e) => ids.has(e.uid)).sort((a, b) => a.date.localeCompare(b.date)),
    checkins: checkins.filter((x) => ids.has(x.uid)).sort((a, b) => a.month.localeCompare(b.month)),
    growth: growth.filter((g) => ids.has(g.uid) && ['PROPOSED', 'ACTIVE'].includes(g.status)).map((g) => withLearning(s, g)),
  });
}

/** The daily job for one company. Every step is safe to run twice. */
export async function runDaily(cid: string, c0?: C): Promise<Record<string, any>> {
  const c = c0 || await loadSystem(cid);
  const out: Record<string, any> = {};
  const steps: [string, () => Promise<any>][] = [
    ['framework', () => releaseScheduled(c)],
    ['plans', async () => (await syncPlans(c)).stats],
    ['planReminders', () => planReminders(c)],
    ['feed', () => runFeed(c)],
    ['checkins', () => generateCheckins(c)],
    ['checkinReminders', () => checkinReminders(c)],
    ['openCycle', () => autoOpen(c)],
    ['releaseHeld', () => releaseHeld(c)],
    ['reviews', () => reviewDaily(c)],
    ['growth', () => growthReminders(c)],
    ['probation', () => probationGenerate(c)],
    ['annual', () => autoAnnual(c)],
  ];
  for (const [name, fn] of steps) { try { out[name] = await fn(); } catch (e: any) { out[name] = { error: e?.message || 'failed' }; } }
  return out;
}

async function runNow(c: C): Promise<Result> {
  const sys = await loadSystem(c.cid);
  const result = await runDaily(c.cid, sys);
  return ok({ result, message: 'Daily checks done: plans, reminders, check-ins, reviews and follow-ups are up to date.' });
}

export const ROUTES: Record<string, Route> = {
  home: { method: 'GET', who: 'any', run: (c) => home(c) },
  my: { method: 'GET', who: 'any', run: (c) => my(c) },
  team: { method: 'GET', who: 'any', run: (c) => team(c) },
  'run-daily': { method: 'POST', who: 'hr', run: (c) => runNow(c) },
  ...SETUP_ROUTES, ...PLAN_ROUTES, ...WORK_ROUTES, ...REVIEW_ROUTES, ...GROWTH_ROUTES, ...EXTRA_PM_ROUTES,
};

export async function routePm(r: PmRequest): Promise<Result> {
  // The daily job (cron: GET with CRON_SECRET).
  if (r.action === 'daily') {
    const secret = (process.env.CRON_SECRET || '').trim();
    const auth = String(r.headers?.authorization || r.headers?.Authorization || '');
    if (!secret || auth !== `Bearer ${secret}`) return fail(401, 'Not allowed.');
    const snap = await adminDb().collection('companies').where('status', '==', 'ACTIVE').get();
    const results: Record<string, any> = {};
    for (const d of snap.docs) {
      if (legacyPerformanceOn()) { try { results[d.id] = await runDaily(d.id); } catch (e: any) { results[d.id] = { error: e?.message || 'failed' }; } }
      // The Keka-style Performance module (perfApi.ts) and Business Partner triggers run in the same daily job.
      try { results[d.id] = { ...(results[d.id] || {}), perf: await perfDaily(d.id, await loadSystem(d.id)) }; } catch (e: any) { results[d.id] = { ...(results[d.id] || {}), perf: { error: e?.message || 'failed' } }; }
    }
    return ok({ companies: snap.size, results });
  }
  // The Keka-style Performance module (goals, feedback, 1:1s, review cycles, calibration, increments, PIP).
  if (r.action.startsWith('perf-')) return routePerf(r);
  const gated = await featureGate(r.headers, 'performance');
  if (gated) return gated;
  const route = ROUTES[r.action];
  if (!route) return fail(404, 'Unknown Performance action.');
  if (!legacyPerformanceOn()) return fail(410, LEGACY_OFF_MESSAGE);
  try {
    if (r.method !== route.method) return fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    const c = await load(ctx);
    if (route.who === 'hr' && !c.isHr) return fail(403, 'Only HR can do this.');
    if (route.who === 'approver' && !c.isHr && !c.isApprover) return fail(403, 'Only HR or an authorized approver can do this.');
    if (route.who === 'reports' && !c.canReports) return fail(403, 'You do not have access to these figures.');
    const body = r.body && typeof r.body === 'object' ? r.body : {};
    return await route.run(c, body, r.query || {});
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    if (err?.status && err.status < 500) return fail(err.status, err.message);
    console.error('[PM] error:', err);
    return fail(500, err?.message || 'Performance request failed.');
  }
}
