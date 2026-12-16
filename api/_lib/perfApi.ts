/**
 * Performance (Keka-style), reached as /api/pm/perf-<action>.
 *
 * Seven server-only collections, each record carrying its companyId:
 *   perfGoals     goals (individual / department / company) with weights, key results and alignment to a parent goal
 *   perfCheckins  progress updates on a goal or key result
 *   perfFeedback  praise (public), feedback (private), internal notes (managers + HR) and feedback requests
 *   perfMeetings  1:1 meetings: agenda, shared notes, private notes per person, action items
 *   perfCycles    review cycles: reviewers, form (sections, competencies, questions), deadlines, increment rules
 *   perfReviews   one per employee per cycle: self / manager / peer input, score, calibration, increment
 *   perfPips      performance improvement plans with an approval chain
 *
 * The older Performance data (pm* collections) is not read or changed here.
 * Approval chains and email triggers come from Business Partners (bpApi.ts).
 */
import { authErrorResponse, requireActiveTenant, featureGate } from './authContext.js';
import { adminDb } from './firebaseAdmin.js';
import { notify } from './leaveCore.js';
import { load, managerOf, isManagerOf, nameOf, active, hrUids, str, num, ok, fail, clean, nowIso, type C, type Result } from './pmCore.js';
import { bpSettingsOf, coverageOf, fireTrigger, stageAssignees, bpDaily, type Stage } from './bpApi.js';
import {
  DEFAULT_COMPETENCIES, DEFAULT_IDEAL, DEFAULT_INCREMENT_RULES, DEFAULT_PROGRESS_MAP, DEFAULT_QUESTIONS, DEFAULT_SECTIONS, GOAL_STATUSES, METRICS, PRAISE_CATEGORIES,
  bandOf, distribution, goalProgress, incrementFor, isRating, measureProgress, newCtc, nineBoxName, perfLevel, quarterKey, quarterRange, ratingFromProgress, scoreReview, sectionProblem, weightProblem,
  type GoalStatus, type IncrementRule, type KeyResult, type Metric, type SectionWeights,
} from '../../shared/perfEngine.js';

const db = () => adminDb();
import { GOAL_TEMPLATES, goalSignals, type GoalTemplate } from '../../shared/performanceIntelligence.js';
import { draftGoal, readPerformanceMode, reviewedWork, writePerformanceMode } from './performanceIntelligence.js';

const COLL = { goals: 'perfGoals', checkins: 'perfCheckins', feedback: 'perfFeedback', meetings: 'perfMeetings', cycles: 'perfCycles', reviews: 'perfReviews', pips: 'perfPips' } as const;
type Coll = keyof typeof COLL;
type Doc = Record<string, any> & { id: string; companyId: string };

/**
 * perfCycles and perfReviews were also used by the earlier Performance module (Oct 2026), so old records with a
 * different shape can sit in the same collections. They are skipped here so they never reach the new screens.
 */
const isCurrent = (coll: Coll, d: Doc): boolean => {
  if (coll === 'cycles') return typeof d.frequency === 'string' && !!d.sections && !!d.reviewers;
  if (coll === 'reviews') return typeof d.stage === 'string' && Array.isArray(d.peerUids) && !!d.cycleId;
  return true;
};

async function list(cid: string, coll: Coll, eq: Record<string, string> = {}): Promise<Doc[]> {
  let q: any = db().collection(COLL[coll]).where('companyId', '==', cid);
  for (const [k, v] of Object.entries(eq)) q = q.where(k, '==', v);
  return (await q.get()).docs.map((d: any) => d.data() as Doc).filter((d: Doc) => isCurrent(coll, d));
}
async function get(cid: string, coll: Coll, id: string): Promise<Doc | null> {
  if (!id) return null;
  const s = await db().collection(COLL[coll]).doc(id).get();
  const d = s.exists ? (s.data() as Doc) : null;
  return d && d.companyId === cid && isCurrent(coll, d) ? d : null;
}
async function put(coll: Coll, d: Doc): Promise<Doc> {
  const next = clean({ ...d, updatedAt: nowIso(), createdAt: d.createdAt || nowIso() });
  await db().collection(COLL[coll]).doc(d.id).set(next);
  return next;
}
const newId = (coll: Coll) => db().collection(COLL[coll]).doc().id;
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const shortId = () => Math.random().toString(36).slice(2, 10);

/** The signed-in person plus what Business Partner coverage gives them. */
interface P extends C { cover: Map<string, Set<string>>; isManager: boolean }
const emailOf = (c: C, uid: string) => c.byUid.get(uid)?.email || '';
const mail = (c: C, uids: string[], subject: string, body: string) => notify(c.cid, uids.map((u) => emailOf(c, u)).filter(Boolean), subject, body).catch(() => undefined);
const bpCan = (c: P, uid: string, perm: string) => !!c.cover.get(uid)?.has(perm);
/** Self, their manager, HR / approvers, and partners with perf.view may see one person's performance. */
const canSee = (c: P, uid: string) => uid === c.ctx.uid || isManagerOf(c, uid) || c.isHr || c.isApprover || bpCan(c, uid, 'perf.view');
const canManageGoalsOf = (c: P, uid: string) => uid === c.ctx.uid || isManagerOf(c, uid) || c.isHr;

// ------------------------------------------------------------------ goals

function cleanKrs(raw: unknown): KeyResult[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 8).map((k: any) => {
    const metric = (METRICS as string[]).includes(k?.metric) ? (k.metric as Metric) : 'NUMBER';
    return { id: str(k?.id, 20) || shortId(), title: str(k?.title, 160), metric, start: num(k?.start) ?? 0, target: metric === 'DONE' ? 1 : num(k?.target) ?? 0, current: num(k?.current) ?? 0 };
  }).filter((k) => k.title);
}
const decorateGoal = (c: C, g: Doc): Doc & { progress: number; ownerName: string } => ({ ...g, progress: goalProgress(g as any), ownerName: g.ownerUid ? nameOf(c, g.ownerUid) : '' });

async function goalsList(c: P, q: any): Promise<Result> {
  const tf = str(q.timeframe, 10) || quarterKey(today());
  const scope = str(q.scope, 12) || 'mine';
  let all = (await list(c.cid, 'goals')).filter((g) => g.timeframe === tf);
  let goals: Doc[];
  if (scope === 'company') goals = all.filter((g) => g.scope === 'COMPANY' || g.scope === 'DEPARTMENT');
  else if (scope === 'team') { const team = new Set(active(c).filter((p) => isManagerOf(c, p.uid) || (c.isHr && q.all === '1')).map((p) => p.uid)); goals = all.filter((g) => g.scope === 'INDIVIDUAL' && team.has(g.ownerUid)); }
  else { const uid = str(q.uid, 120) || c.ctx.uid; if (!canSee(c, uid)) return fail(403, 'You cannot see these goals.'); goals = all.filter((g) => g.scope === 'INDIVIDUAL' && g.ownerUid === uid); }
  const owner = str(q.uid, 120) || c.ctx.uid;
  const mine = all.filter((g) => g.scope === 'INDIVIDUAL' && g.ownerUid === owner);
  return ok({
    timeframe: tf, goals: goals.map((g) => decorateGoal(c, g)).sort((a, b) => (b.weight || 0) - (a.weight || 0)),
    weightTotal: mine.reduce((s, g) => s + (Number(g.weight) || 0), 0), weightProblem: weightProblem(mine.map((g) => Number(g.weight) || 0)),
    parents: all.filter((g) => g.scope !== 'INDIVIDUAL' || g.ownerUid !== owner).map((g) => ({ id: g.id, title: g.title, scope: g.scope, department: g.department || '', ownerName: g.ownerUid ? nameOf(c, g.ownerUid) : '' })),
    canTeam: c.isHr || active(c).some((p) => isManagerOf(c, p.uid)), canCompany: c.isHr,
  });
}

async function intelligenceSettings(c: P): Promise<Result> {
  return ok({mode:await readPerformanceMode(c.cid),canManage:c.isHr});
}
async function intelligenceSave(c:P,b:any):Promise<Result>{
  if (!c.isHr) return fail(403,'Only HR can change Performance settings.');
  if (!['BASIC','AUTOMATED','INTELLIGENT'].includes(b.mode)) return fail(400,'Choose a valid mode.');
  await writePerformanceMode(c,b.mode);
  return intelligenceSettings(c);
}
async function goalDraft(c:P,b:any):Promise<Result>{
  const profile = str(b.profile,30) as GoalTemplate;
  if (!Object.prototype.hasOwnProperty.call(GOAL_TEMPLATES,profile)) return fail(400,'Choose a role template.');
  const mode = await readPerformanceMode(c.cid);
  if (mode === 'BASIC') return fail(403,'Enable automated or intelligent Performance first.');
  return ok(await draftGoal(c,profile,mode === 'INTELLIGENT' && b.ai === true));
}
async function intelligenceOverview(c:P,q:any):Promise<Result>{
  const mode = await readPerformanceMode(c.cid);
  const team = q.scope === 'team';
  if (team && !c.isManager && !c.isHr) return fail(403,'Only managers or HR can view team goal actions.');
  if (mode === 'BASIC') return ok({mode,items:[],total:0});
  const today0 = today();
  const tf = quarterKey(today0);
  const all = await list(c.cid,'goals',{timeframe:tf});
  const visible = all.filter(g=>g.scope==='INDIVIDUAL' && (team ? (c.isHr || isManagerOf(c,g.ownerUid)) && g.ownerUid!==c.ctx.uid && !!c.byUid.get(g.ownerUid)?.active : g.ownerUid===c.ctx.uid));
  const items = visible.flatMap(g=>goalSignals({...g,progress:goalProgress(g as any)},today0).map(s=>({goalId:g.id,title:g.title,owner:team?nameOf(c,g.ownerUid):'',...s})));
  return ok({mode,total:items.length,items:items.slice(0,100)});
}
async function goalWorkLink(c:P,b:any):Promise<Result>{
  const g = await get(c.cid,'goals',str(b.id,120));
  if (!g) return fail(404,'Goal not found.');
  if (g.scope!=='INDIVIDUAL' || !(c.isHr || isManagerOf(c,g.ownerUid)) || g.ownerUid===c.ctx.uid) return fail(403,'A manager or HR must link work for their employee.');
  if (await readPerformanceMode(c.cid)==='BASIC') return fail(409,'Enable automated Performance first.');
  if (!Array.isArray(b.taskIds) || b.taskIds.length>100) return fail(400,'Choose up to 100 reviewed tasks.');
  const ids=[...new Set<string>(b.taskIds.map((id:unknown)=>str(id,120)).filter(Boolean))];
  const eligible=await reviewedWork(c,g.ownerUid,g.startDate,g.endDate);
  if (ids.some(id=>!eligible.some(t=>t.id===id))) return fail(400,'One or more tasks are not eligible or accessible.');
  await put('goals',{...g,linkedTaskIds:ids,linkedTaskBy:c.ctx.uid,linkedTaskAt:nowIso()});
  return ok({linkedTaskIds:ids});
}

async function goalOne(c: P, q: any): Promise<Result> {
  const g = await get(c.cid, 'goals', str(q.id, 120));
  if (!g) return fail(404, 'Goal not found.');
  if (g.scope === 'INDIVIDUAL' && !canSee(c, g.ownerUid)) return fail(403, 'You cannot see this goal.');
  const checkins = (await list(c.cid, 'checkins', { goalId: g.id })).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 50);
  const chain: any[] = [];
  let cur: Doc | null = g; const seen = new Set<string>();
  while (cur?.parentId && !seen.has(cur.parentId) && chain.length < 5) { seen.add(cur.parentId); cur = await get(c.cid, 'goals', cur.parentId); if (cur) chain.unshift(decorateGoal(c, cur)); }
  const children = (await list(c.cid, 'goals', { parentId: g.id })).map((x) => decorateGoal(c, x));
  const mode = await readPerformanceMode(c.cid);
  const canLinkWork = mode !== 'BASIC' && g.scope==='INDIVIDUAL' && g.ownerUid!==c.ctx.uid && (c.isHr || isManagerOf(c,g.ownerUid));
  const showWork = mode !== 'BASIC' && g.scope==='INDIVIDUAL' && (g.ownerUid===c.ctx.uid || c.isHr || isManagerOf(c,g.ownerUid));
  const available = showWork ? await reviewedWork(c,g.ownerUid,g.startDate,g.endDate) : [];
  const linkedIds: string[] = Array.isArray(g.linkedTaskIds)?g.linkedTaskIds:[];
  const work = available.filter(t=>linkedIds.includes(t.id));
  return ok({ mode, signals:mode==='BASIC'?[]:goalSignals({...g,progress:goalProgress(g as any)},today()), work, workOptions:canLinkWork?available:[], canLinkWork, goal: decorateGoal(c, g), checkins, chain, children, canEdit: g.scope === 'INDIVIDUAL' ? canManageGoalsOf(c, g.ownerUid) : c.isHr });
}

async function goalSave(c: P, b: any): Promise<Result> {
  const id = str(b.id, 120);
  const prev = id ? await get(c.cid, 'goals', id) : null;
  if (id && !prev) return fail(404, 'Goal not found.');
  if (prev && (prev.scope === 'INDIVIDUAL' ? !canManageGoalsOf(c,prev.ownerUid) : !c.isHr)) return fail(403,'You cannot edit this goal.');
  const scope = (['INDIVIDUAL', 'DEPARTMENT', 'COMPANY'].includes(b.scope) ? b.scope : prev?.scope || 'INDIVIDUAL') as string;
  const ownerUid = scope === 'INDIVIDUAL' ? (str(b.ownerUid, 120) || prev?.ownerUid || c.ctx.uid) : '';
  if (scope === 'INDIVIDUAL') {
    if (!c.byUid.get(ownerUid)?.active) return fail(400, 'Choose an active employee.');
    if (!canManageGoalsOf(c, ownerUid)) return fail(403, 'You can set goals for yourself and your team only.');
  } else if (!c.isHr) return fail(403, 'Only HR can set company and department goals.');
  const title = str(b.title ?? prev?.title, 160);
  if (!title) return fail(400, 'Give the goal a name.');
  const metric = ((METRICS as string[]).includes(b.metric) ? b.metric : prev?.metric || 'NUMBER') as Metric;
  const target = metric === 'DONE' ? 1 : num(b.target) ?? prev?.target ?? null;
  if (target === null) return fail(400, 'Set a target.');
  const startDate = isDate(b.startDate) ? b.startDate : prev?.startDate || quarterRange(quarterKey(today()))!.from;
  const endDate = isDate(b.endDate) ? b.endDate : prev?.endDate || quarterRange(quarterKey(today()))!.to;
  if (endDate < startDate) return fail(400, 'The end date is before the start date.');
  const timeframe = /^\d{4}-Q[1-4]$/.test(str(b.timeframe, 10)) ? str(b.timeframe, 10) : quarterKey(endDate);
  const weight = scope === 'INDIVIDUAL' ? num(b.weight) ?? prev?.weight ?? 0 : 0;
  if (weight < 0 || weight > 100) return fail(400, 'Weight must be between 0 and 100.');
  const parentId = b.parentId !== undefined ? str(b.parentId, 120) : prev?.parentId || '';
  if (parentId && parentId !== prev?.parentId) { const p = await get(c.cid, 'goals', parentId); if (!p || p.id === id) return fail(400, 'Choose a valid parent goal.'); }
  const keyResults = b.keyResults !== undefined ? cleanKrs(b.keyResults) : prev?.keyResults || [];
  const g: Doc = {
    ...(prev || {}), id: prev?.id || newId('goals'), companyId: c.cid, scope, ownerUid, department: scope === 'DEPARTMENT' ? str(b.department, 80) : scope === 'INDIVIDUAL' ? c.byUid.get(ownerUid)?.department || '' : '',
    title, description: str(b.description ?? prev?.description, 1000), metric, start: num(b.start) ?? prev?.start ?? 0, target, current: num(b.current) ?? prev?.current ?? 0,
    startDate, endDate, timeframe, weight, parentId, includeInReview: b.includeInReview !== undefined ? !!b.includeInReview : prev?.includeInReview ?? true, keyResults,
    status: (GOAL_STATUSES as string[]).includes(b.status) ? b.status : prev?.status || 'ON_TRACK', createdBy: prev?.createdBy || c.who, createdByUid: prev?.createdByUid || c.ctx.uid,
  };
  if (prev && (prev.ownerUid!==ownerUid || prev.scope!==scope)) { g.linkedTaskIds=[]; }
  const saved = await put('goals', g);
  return ok({ goal: decorateGoal(c, saved) });
}

async function goalDelete(c: P, b: any): Promise<Result> {
  const g = await get(c.cid, 'goals', str(b.id, 120));
  if (!g) return fail(404, 'Goal not found.');
  if (g.scope === 'INDIVIDUAL' ? !canManageGoalsOf(c, g.ownerUid) : !c.isHr) return fail(403, 'You cannot delete this goal.');
  if ((await list(c.cid, 'goals', { parentId: g.id })).length) return fail(409, 'Other goals are aligned to this one. Re-align them first.');
  await db().collection(COLL.goals).doc(g.id).delete();
  return ok();
}

async function checkin(c: P, b: any): Promise<Result> {
  const g = await get(c.cid, 'goals', str(b.goalId, 120));
  if (!g) return fail(404, 'Goal not found.');
  if (g.scope === 'INDIVIDUAL' ? !canManageGoalsOf(c, g.ownerUid) : !c.isHr) return fail(403, 'You cannot update this goal.');
  const value = num(b.value);
  if (value === null) return fail(400, 'Enter the new value.');
  const status = ((GOAL_STATUSES as string[]).includes(b.status) ? b.status : 'ON_TRACK') as GoalStatus;
  const krId = str(b.krId, 20);
  const krs: KeyResult[] = g.keyResults || [];
  let label = g.title; let before = 0;
  if (krs.length) {
    const kr = krs.find((k) => k.id === krId);
    if (!kr) return fail(400, 'This goal is measured by its key results. Choose which key result you are updating.');
    before = measureProgress(kr); kr.current = value; label = kr.title;
  } else { before = goalProgress(g as any); g.current = value; }
  g.status = status; g.lastCheckinAt = nowIso();
  const saved = await put('goals', g);
  const ci = await put('checkins', { id: newId('checkins'), companyId: c.cid, goalId: g.id, krId, label, value, status, note: str(b.note, 600), before, after: goalProgress(saved as any), by: c.who, byUid: c.ctx.uid, at: nowIso() });
  return ok({ goal: decorateGoal(c, saved), checkin: ci });
}

// ------------------------------------------------------------------ feedback

async function feedbackList(c: P, q: any): Promise<Result> {
  const all = (await list(c.cid, 'feedback')).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const me = c.ctx.uid;
  const myDept = c.me?.department || '';
  const wall = all.filter((f) => f.kind === 'PRAISE' && (f.visibility === 'PUBLIC' || f.toUid === me || f.fromUid === me || (f.visibility === 'TEAM' && c.byUid.get(f.toUid)?.department === myDept))).slice(0, 60);
  const about = str(q.uid, 120);
  const subject = about && canSee(c, about) ? about : '';
  const privateFor = (uid: string) => all.filter((f) => (f.kind === 'FEEDBACK' && (f.toUid === uid) && (uid === me || f.fromUid === me || c.isHr || isManagerOf(c, uid)))
    || (f.kind === 'NOTE' && f.aboutUid === uid && uid !== me && (isManagerOf(c, uid) || c.isHr || f.fromUid === me))).slice(0, 60);
  const requests = all.filter((f) => f.kind === 'REQUEST' && f.askedUid === me && !f.done).map((f) => ({ ...f, aboutName: nameOf(c, f.aboutUid) }));
  return ok({
    wall: wall.map((f) => ({ ...f, toName: nameOf(c, f.toUid), fromName: nameOf(c, f.fromUid) })),
    mine: privateFor(me).map((f) => ({ ...f, fromName: nameOf(c, f.fromUid) })),
    given: all.filter((f) => f.fromUid === me && f.kind !== 'REQUEST').slice(0, 40).map((f) => ({ ...f, toName: nameOf(c, f.toUid || f.aboutUid) })),
    about: subject ? privateFor(subject).map((f) => ({ ...f, fromName: nameOf(c, f.fromUid) })) : [],
    requests, categories: PRAISE_CATEGORIES,
    people: active(c).filter((p) => p.uid !== me).map((p) => ({ uid: p.uid, name: p.name, department: p.department })),
    reports: active(c).filter((p) => isManagerOf(c, p.uid) || (c.isHr && p.uid !== me)).map((p) => ({ uid: p.uid, name: p.name })),
  });
}

async function praise(c: P, b: any): Promise<Result> {
  const to = c.byUid.get(str(b.toUid, 120));
  if (!to || !to.active || to.uid === c.ctx.uid) return fail(400, 'Choose who you are praising.');
  const message = str(b.message, 1000);
  if (message.length < 5) return fail(400, 'Write a short message saying what they did.');
  const category = PRAISE_CATEGORIES.includes(str(b.category, 40)) ? str(b.category, 40) : PRAISE_CATEGORIES[0];
  const f = await put('feedback', { id: newId('feedback'), companyId: c.cid, kind: 'PRAISE', toUid: to.uid, fromUid: c.ctx.uid, category, message, visibility: b.visibility === 'TEAM' ? 'TEAM' : 'PUBLIC', likes: [], at: nowIso() });
  mail(c, [to.uid], `${c.who} praised you: ${category}`, `${message}\n\nSee it in Performance → Feedback.`);
  return ok({ feedback: f });
}
async function like(c: P, b: any): Promise<Result> {
  const f = await get(c.cid, 'feedback', str(b.id, 120));
  if (!f || f.kind !== 'PRAISE') return fail(404, 'Not found.');
  const likes = new Set<string>(f.likes || []);
  likes.has(c.ctx.uid) ? likes.delete(c.ctx.uid) : likes.add(c.ctx.uid);
  return ok({ feedback: await put('feedback', { ...f, likes: Array.from(likes) }) });
}
async function giveFeedback(c: P, b: any): Promise<Result> {
  const to = c.byUid.get(str(b.toUid, 120));
  if (!to || !to.active || to.uid === c.ctx.uid) return fail(400, 'Choose who the feedback is for.');
  const message = str(b.message, 1500);
  if (message.length < 5) return fail(400, 'Write the feedback.');
  const reqId = str(b.requestId, 120);
  if (reqId) { const r = await get(c.cid, 'feedback', reqId); if (r && r.kind === 'REQUEST' && r.askedUid === c.ctx.uid) await put('feedback', { ...r, done: true }); }
  const f = await put('feedback', { id: newId('feedback'), companyId: c.cid, kind: 'FEEDBACK', toUid: to.uid, fromUid: c.ctx.uid, message, requestId: reqId, at: nowIso() });
  mail(c, [to.uid], `New feedback from ${c.who}`, 'You have new private feedback in Performance → Feedback.');
  return ok({ feedback: f });
}
async function note(c: P, b: any): Promise<Result> {
  const uid = str(b.aboutUid, 120);
  if (!c.byUid.get(uid)?.active) return fail(400, 'Choose the employee.');
  if (!isManagerOf(c, uid) && !c.isHr) return fail(403, 'Only their manager or HR can keep internal notes.');
  const message = str(b.message, 1500);
  if (message.length < 3) return fail(400, 'Write the note.');
  return ok({ feedback: await put('feedback', { id: newId('feedback'), companyId: c.cid, kind: 'NOTE', aboutUid: uid, fromUid: c.ctx.uid, message, at: nowIso() }) });
}
async function requestFeedback(c: P, b: any): Promise<Result> {
  const asked = c.byUid.get(str(b.askedUid, 120));
  if (!asked || !asked.active || asked.uid === c.ctx.uid) return fail(400, 'Choose who to ask.');
  const aboutUid = str(b.aboutUid, 120) || c.ctx.uid;
  if (aboutUid !== c.ctx.uid && !isManagerOf(c, aboutUid) && !c.isHr) return fail(403, 'You can ask for feedback about yourself or your team.');
  const f = await put('feedback', { id: newId('feedback'), companyId: c.cid, kind: 'REQUEST', askedUid: asked.uid, aboutUid, fromUid: c.ctx.uid, message: str(b.message, 500), done: false, at: nowIso() });
  mail(c, [asked.uid], `${c.who} asked for your feedback`, `Please share feedback about ${nameOf(c, aboutUid)} in Performance → Feedback.`);
  return ok({ feedback: f });
}

// ------------------------------------------------------------------ 1:1 meetings

const meetingView = (c: P, m: Doc) => {
  const { privateNotes, ...rest } = m;
  return { ...rest, myNotes: (privateNotes || {})[c.ctx.uid] || '', managerName: nameOf(c, m.managerUid), employeeName: nameOf(c, m.employeeUid), otherName: nameOf(c, m.managerUid === c.ctx.uid ? m.employeeUid : m.managerUid) };
};
async function meetings(c: P): Promise<Result> {
  const all = await list(c.cid, 'meetings');
  const mine = all.filter((m) => m.managerUid === c.ctx.uid || m.employeeUid === c.ctx.uid).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  const t = today();
  return ok({
    upcoming: mine.filter((m) => m.status !== 'DONE' && m.status !== 'CANCELLED' && m.date >= t).map((m) => meetingView(c, m)),
    past: mine.filter((m) => m.status === 'DONE' || m.date < t).reverse().slice(0, 30).map((m) => meetingView(c, m)),
    reports: active(c).filter((p) => isManagerOf(c, p.uid)).map((p) => ({ uid: p.uid, name: p.name })),
    manager: managerOf(c, c.ctx.uid) ? { uid: managerOf(c, c.ctx.uid), name: nameOf(c, managerOf(c, c.ctx.uid)) } : null,
  });
}
function cleanItems(raw: unknown, max: number, fields: (x: any) => Record<string, any>): any[] {
  return Array.isArray(raw) ? raw.slice(0, max).map((x: any) => ({ id: str(x?.id, 20) || shortId(), ...fields(x) })) : [];
}
async function meetingSave(c: P, b: any): Promise<Result> {
  const id = str(b.id, 120);
  const prev = id ? await get(c.cid, 'meetings', id) : null;
  if (id && !prev) return fail(404, 'Meeting not found.');
  let managerUid = prev?.managerUid; let employeeUid = prev?.employeeUid;
  if (!prev) {
    const other = str(b.withUid, 120);
    if (isManagerOf(c, other)) { managerUid = c.ctx.uid; employeeUid = other; }
    else if (other && managerOf(c, c.ctx.uid) === other) { managerUid = other; employeeUid = c.ctx.uid; }
    else return fail(400, '1:1s are between a manager and someone who reports to them.');
  } else if (prev.managerUid !== c.ctx.uid && prev.employeeUid !== c.ctx.uid) return fail(403, 'Only the two people in this 1:1 can change it.');
  const date = isDate(b.date) ? b.date : prev?.date;
  if (!date) return fail(400, 'Pick a date.');
  const m: Doc = {
    ...(prev || {}), id: prev?.id || newId('meetings'), companyId: c.cid, managerUid, employeeUid, date, time: /^\d{2}:\d{2}$/.test(str(b.time, 5)) ? str(b.time, 5) : prev?.time || '11:00',
    title: str(b.title ?? prev?.title, 120) || '1:1', recurrence: ['NONE', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY'].includes(b.recurrence) ? b.recurrence : prev?.recurrence || 'WEEKLY',
    link: str(b.link ?? prev?.link, 300),
    agenda: b.agenda !== undefined ? cleanItems(b.agenda, 30, (x) => ({ text: str(x?.text, 300), by: str(x?.by, 80) || c.who, done: !!x?.done })).filter((x) => x.text) : prev?.agenda || [],
    sharedNotes: b.sharedNotes !== undefined ? str(b.sharedNotes, 5000) : prev?.sharedNotes || '',
    privateNotes: { ...(prev?.privateNotes || {}), ...(b.myNotes !== undefined ? { [c.ctx.uid]: str(b.myNotes, 5000) } : {}) },
    actions: b.actions !== undefined ? cleanItems(b.actions, 30, (x) => ({ text: str(x?.text, 300), ownerUid: c.byUid.get(str(x?.ownerUid, 120)) ? str(x?.ownerUid, 120) : c.ctx.uid, due: isDate(x?.due) ? x.due : '', done: !!x?.done })).filter((x) => x.text) : prev?.actions || [],
    status: ['UPCOMING', 'DONE', 'CANCELLED'].includes(b.status) ? b.status : prev?.status || 'UPCOMING',
  };
  const saved = await put('meetings', m);
  // A recurring 1:1 marked done books the next one.
  if (prev && prev.status !== 'DONE' && saved.status === 'DONE' && saved.recurrence !== 'NONE' && !saved.nextId) {
    const gap = saved.recurrence === 'WEEKLY' ? 7 : saved.recurrence === 'FORTNIGHTLY' ? 14 : 30;
    const open = saved.actions.filter((a: any) => !a.done);
    const next = await put('meetings', { id: newId('meetings'), companyId: c.cid, managerUid, employeeUid, date: addDays(saved.date, gap), time: saved.time, title: saved.title, recurrence: saved.recurrence, link: saved.link, agenda: [], sharedNotes: '', privateNotes: {}, actions: open, status: 'UPCOMING' });
    await put('meetings', { ...saved, nextId: next.id });
  }
  if (!prev) mail(c, [managerUid === c.ctx.uid ? employeeUid : managerUid], `1:1 booked: ${date} ${m.time}`, `${c.who} booked a 1:1 with you. Add talking points in Performance → 1:1 meetings.`);
  return ok({ meeting: meetingView(c, saved) });
}

// ------------------------------------------------------------------ review cycles

const cycleDefaults = () => ({
  frequency: 'QUARTERLY', reviewers: { self: true, manager: true, peers: false }, sections: { ...DEFAULT_SECTIONS }, competencies: [...DEFAULT_COMPETENCIES], questions: [...DEFAULT_QUESTIONS],
  autoRateGoals: true, progressMap: [...DEFAULT_PROGRESS_MAP], include: { departments: [] as string[], joinedBefore: '' }, incrementRules: DEFAULT_INCREMENT_RULES.map((r) => ({ ...r })), ideal: [...DEFAULT_IDEAL],
});

async function cycles(c: P): Promise<Result> {
  if (!c.isHr && !c.isApprover) return fail(403, 'Only HR can see review cycles.');
  const [all, reviews] = await Promise.all([list(c.cid, 'cycles'), list(c.cid, 'reviews')]);
  return ok({
    cycles: all.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((cy) => {
      const rs = reviews.filter((r) => r.cycleId === cy.id);
      return { ...cy, total: rs.length, selfDone: rs.filter((r) => r.stage !== 'SELF').length, managerDone: rs.filter((r) => ['CALIBRATION', 'DONE'].includes(r.stage)).length };
    }),
    departments: Array.from(new Set(active(c).map((p) => p.department).filter(Boolean))).sort(), defaults: cycleDefaults(), headcount: active(c).length,
  });
}

/** Cycles past launch, for the Calibration and Increments pickers (anyone may see names and status). */
async function cycleOptions(c: P): Promise<Result> {
  const all = await list(c.cid, 'cycles');
  return ok({ cycles: all.filter((x) => x.status !== 'DRAFT').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((x) => ({ id: x.id, name: x.name, status: x.status })) });
}

function includedPeople(c: C, cy: Doc) {
  const depts: string[] = cy.include?.departments || [];
  const before = isDate(cy.include?.joinedBefore) ? cy.include.joinedBefore : '';
  return active(c).filter((p) => (!depts.length || depts.includes(p.department)) && (!before || p.createdDate <= before));
}

async function cycleSave(c: P, b: any): Promise<Result> {
  if (!c.isHr) return fail(403, 'Only HR can set up review cycles.');
  const id = str(b.id, 120);
  const prev = id ? await get(c.cid, 'cycles', id) : null;
  if (id && !prev) return fail(404, 'Cycle not found.');
  const launched = prev && prev.status !== 'DRAFT';
  const name = str(b.name ?? prev?.name, 100);
  if (!name) return fail(400, 'Name the cycle.');
  const d: any = { ...cycleDefaults(), ...(prev || {}) };
  const periodFrom = isDate(b.periodFrom) ? b.periodFrom : d.periodFrom; const periodTo = isDate(b.periodTo) ? b.periodTo : d.periodTo;
  if (!periodFrom || !periodTo || periodTo < periodFrom) return fail(400, 'Set the review period (from and to).');
  const selfDue = isDate(b.selfDue) ? b.selfDue : d.selfDue || addDays(periodTo, 10); const managerDue = isDate(b.managerDue) ? b.managerDue : d.managerDue || addDays(periodTo, 20);
  if (managerDue < selfDue) return fail(400, 'The manager deadline must come after the self-review deadline.');
  const next: Doc = { ...d, id: prev?.id || newId('cycles'), companyId: c.cid, name, periodFrom, periodTo, selfDue, managerDue, status: prev?.status || 'DRAFT' };
  if (!launched) {
    const sections: SectionWeights = b.sections ? { goals: num(b.sections.goals) ?? 0, competencies: num(b.sections.competencies) ?? 0, questions: num(b.sections.questions) ?? 0 } : d.sections;
    const sp = sectionProblem(sections); if (sp) return fail(400, sp);
    const competencies = Array.isArray(b.competencies) ? b.competencies.map((x: unknown) => str(x, 60)).filter(Boolean).slice(0, 12) : d.competencies;
    const questions = Array.isArray(b.questions) ? b.questions.map((x: unknown) => str(x, 200)).filter(Boolean).slice(0, 8) : d.questions;
    if (sections.competencies > 0 && !competencies.length) return fail(400, 'Add at least one competency, or set its weight to 0.');
    if (sections.questions > 0 && !questions.length) return fail(400, 'Add at least one question, or set its weight to 0.');
    const pm = Array.isArray(b.progressMap) && b.progressMap.length === 4 ? b.progressMap.map((x: unknown) => Math.max(0, Math.min(100, Number(x) || 0))) : d.progressMap;
    if (pm.some((x: number, i: number) => i && x <= pm[i - 1])) return fail(400, 'Each progress band must be higher than the one before.');
    Object.assign(next, {
      frequency: ['QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'ADHOC'].includes(b.frequency) ? b.frequency : d.frequency,
      goalTimeframe: /^\d{4}-Q[1-4]$/.test(str(b.goalTimeframe, 10)) ? str(b.goalTimeframe, 10) : d.goalTimeframe || quarterKey(periodTo),
      reviewers: { self: b.reviewers ? b.reviewers.self !== false : d.reviewers.self, manager: true, peers: b.reviewers ? !!b.reviewers.peers : d.reviewers.peers },
      sections, competencies, questions, autoRateGoals: b.autoRateGoals !== undefined ? !!b.autoRateGoals : d.autoRateGoals, progressMap: pm,
      include: b.include ? { departments: (Array.isArray(b.include.departments) ? b.include.departments : []).map((x: unknown) => str(x, 80)).filter(Boolean), joinedBefore: isDate(b.include.joinedBefore) ? b.include.joinedBefore : '' } : d.include,
    });
  }
  const saved = await put('cycles', next);
  return ok({ cycle: saved, matched: includedPeople(c, saved).length });
}

async function cycleLaunch(c: P, b: any): Promise<Result> {
  if (!c.isHr) return fail(403, 'Only HR can launch a review cycle.');
  const cy = await get(c.cid, 'cycles', str(b.id, 120));
  if (!cy) return fail(404, 'Cycle not found.');
  if (cy.status !== 'DRAFT') return fail(409, 'This cycle has already been launched.');
  const people = includedPeople(c, cy);
  if (!people.length) return fail(400, 'Nobody matches who this cycle includes.');
  const existing = new Set((await list(c.cid, 'reviews', { cycleId: cy.id })).map((r) => r.uid));
  let made = 0; const noManager: string[] = [];
  for (const p of people) {
    if (existing.has(p.uid)) continue;
    const mgr = managerOf(c, p.uid);
    if (!mgr) noManager.push(p.name);
    await put('reviews', {
      id: `${cy.id}__${p.uid}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 150), companyId: c.cid, cycleId: cy.id, cycleName: cy.name, uid: p.uid, name: p.name, department: p.department, title: p.title,
      managerUid: mgr, stage: cy.reviewers.self ? 'SELF' : 'MANAGER', self: null, manager: null, peers: [], peerUids: [], score: null, final: null, band: null, calibration: null, released: false, ack: null,
    });
    made++;
    mail(c, [cy.reviewers.self ? p.uid : mgr].filter(Boolean), `Review open: ${cy.name}`, cy.reviewers.self ? `Your self-review is open until ${cy.selfDue}. Open Performance → Reviews.` : `Review ${p.name} by ${cy.managerDue}. Open Performance → Reviews.`);
  }
  const saved = await put('cycles', { ...cy, status: 'LAUNCHED', launchedAt: nowIso(), launchedBy: c.who });
  return ok({ cycle: saved, created: made, noManager });
}

async function cycleStatus(c: P, b: any): Promise<Result> {
  if (!c.isHr && !(c.isApprover && b.to === 'FINALISED')) return fail(403, 'Only HR can move a review cycle on.');
  const cy = await get(c.cid, 'cycles', str(b.id, 120));
  if (!cy) return fail(404, 'Cycle not found.');
  const to = str(b.to, 20);
  const order = ['DRAFT', 'LAUNCHED', 'CALIBRATION', 'FINALISED', 'RELEASED'];
  if (order.indexOf(to) !== order.indexOf(cy.status) + 1) return fail(409, `A ${cy.status.toLowerCase()} cycle cannot move to ${to.toLowerCase()}.`);
  if (to === 'LAUNCHED') return cycleLaunch(c, b);
  const reviews = await list(c.cid, 'reviews', { cycleId: cy.id });
  if (to === 'FINALISED') {
    const open = reviews.filter((r) => r.stage === 'SELF' || r.stage === 'MANAGER');
    if (open.length && !b.force) return fail(409, `${open.length} review(s) are not submitted by managers yet. Finish them, or finalise anyway (they will be left out).`);
    for (const r of reviews) if (r.stage === 'CALIBRATION') await put('reviews', { ...r, stage: 'DONE', final: r.final ?? r.score?.overall ?? null, band: bandOf(r.final ?? r.score?.overall ?? null) });
  }
  if (to === 'RELEASED') {
    for (const r of reviews.filter((x) => x.stage === 'DONE' && !x.released)) {
      await put('reviews', { ...r, released: true, releasedAt: nowIso() });
      mail(c, [r.uid], `Your ${cy.name} review is ready`, 'Open Performance → Reviews to see your result and acknowledge it.');
      void fireTrigger(c.cid, r.uid, 'REVIEW_RELEASED', `${r.name}: review released`, `${r.name}'s ${cy.name} review was released. Final rating ${r.final ?? '—'} (${r.band || '—'}).`);
    }
  }
  return ok({ cycle: await put('cycles', { ...cy, status: to, [`${to.toLowerCase()}At`]: nowIso() }) });
}

async function cycleDelete(c: P, b: any): Promise<Result> {
  if (!c.isHr) return fail(403, 'Only HR can delete a cycle.');
  const cy = await get(c.cid, 'cycles', str(b.id, 120));
  if (!cy) return fail(404, 'Cycle not found.');
  if (cy.status !== 'DRAFT') return fail(409, 'Only a cycle that has not been launched can be deleted.');
  await db().collection(COLL.cycles).doc(cy.id).delete();
  return ok();
}

// ------------------------------------------------------------------ reviews

async function reviewGoals(c: C, r: Doc, cy: Doc) {
  if (r.goalsSnap) return r.goalsSnap as any[];
  const gs = (await list(c.cid, 'goals', { ownerUid: r.uid })).filter((g) => g.scope === 'INDIVIDUAL' && g.timeframe === cy.goalTimeframe && g.includeInReview !== false);
  return gs.map((g) => { const progress = goalProgress(g as any); return { id: g.id, title: g.title, weight: Number(g.weight) || 0, progress, auto: cy.autoRateGoals ? ratingFromProgress(progress, cy.progressMap) : null }; });
}
const roleIn = (c: P, r: Doc) => ({
  self: r.uid === c.ctx.uid, manager: r.managerUid === c.ctx.uid || (c.isHr && r.uid !== c.ctx.uid), peer: (r.peerUids || []).includes(c.ctx.uid),
  hr: c.isHr || c.isApprover, bp: bpCan(c, r.uid, 'perf.view'),
});

async function reviewsList(c: P, q: any): Promise<Result> {
  const all = await list(c.cid, 'reviews');
  const cyById = new Map((await list(c.cid, 'cycles')).map((x) => [x.id, x]));
  const row = (r: Doc) => { const cy = cyById.get(r.cycleId); return { id: r.id, cycleId: r.cycleId, cycleName: r.cycleName, uid: r.uid, name: r.name, department: r.department, managerName: nameOf(c, r.managerUid), stage: r.stage, released: !!r.released, final: r.released || c.isHr || r.managerUid === c.ctx.uid ? r.final : null, band: r.released || c.isHr || r.managerUid === c.ctx.uid ? r.band : null, selfDue: cy?.selfDue, managerDue: cy?.managerDue, cycleStatus: cy?.status }; };
  const cycleId = str(q.cycleId, 120);
  return ok({
    mine: all.filter((r) => r.uid === c.ctx.uid).map(row),
    team: all.filter((r) => r.managerUid === c.ctx.uid).map(row),
    peer: all.filter((r) => (r.peerUids || []).includes(c.ctx.uid) && !(r.peers || []).some((p: any) => p.uid === c.ctx.uid && p.submitted)).map(row),
    all: (c.isHr || c.isApprover) && cycleId ? all.filter((r) => r.cycleId === cycleId).map(row) : [],
  });
}

async function reviewOne(c: P, q: any): Promise<Result> {
  const r = await get(c.cid, 'reviews', str(q.id, 120));
  if (!r) return fail(404, 'Review not found.');
  const role = roleIn(c, r);
  if (!role.self && !role.manager && !role.peer && !role.hr && !role.bp) return fail(403, 'You cannot see this review.');
  const cy = await get(c.cid, 'cycles', r.cycleId);
  if (!cy) return fail(404, 'Cycle not found.');
  const goals = await reviewGoals(c, r, cy);
  const seesAll = role.manager || role.hr || role.bp;
  // Evidence from the year: praise, private feedback, notes (managers/HR only), check-ins and 1:1 actions in the period.
  let evidence: any[] = [];
  if (seesAll || role.self) {
    const inPeriod = (iso: string) => !!iso && iso.slice(0, 10) >= cy.periodFrom && iso.slice(0, 10) <= addDays(cy.periodTo, 30);
    const fb = (await list(c.cid, 'feedback')).filter((f) => inPeriod(f.at) && ((f.kind === 'PRAISE' && f.toUid === r.uid) || (f.kind === 'FEEDBACK' && f.toUid === r.uid) || (f.kind === 'NOTE' && f.aboutUid === r.uid && seesAll)));
    const goalIds = new Set(goals.map((g: any) => g.id));
    const cis = (await list(c.cid, 'checkins')).filter((x) => goalIds.has(x.goalId) && inPeriod(x.at));
    const mts = (await list(c.cid, 'meetings', { employeeUid: r.uid })).filter((m) => inPeriod(`${m.date}T00:00:00Z`));
    evidence = [
      ...fb.map((f) => ({ kind: f.kind, at: f.at, text: f.kind === 'PRAISE' ? `${f.category}: ${f.message}` : f.message, from: nameOf(c, f.fromUid) })),
      ...cis.map((x) => ({ kind: 'CHECKIN', at: x.at, text: `${x.label}: ${x.before}% → ${x.after}%${x.note ? ` · ${x.note}` : ''}`, from: x.by })),
      ...mts.flatMap((m) => (m.actions || []).map((a: any) => ({ kind: 'ONE_ON_ONE', at: `${m.date}T00:00:00Z`, text: `${a.text}${a.done ? ' (done)' : ''}`, from: nameOf(c, a.ownerUid) }))),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 40);
  }
  // Reviewed task records are supporting context only; never fed into rating calculation.
  const taskEvidence = (role.self || role.manager || role.hr) && await readPerformanceMode(c.cid) !== 'BASIC'
    ? await reviewedWork(c,r.uid,cy.periodFrom,cy.periodTo) : [];
  const showManager = seesAll || (role.self && r.released);
  return ok({
    review: {
      ...r, managerName: nameOf(c, r.managerUid),
      manager: showManager ? r.manager : null, score: showManager ? r.score : null, final: showManager ? r.final : null, band: showManager ? r.band : null, calibration: seesAll ? r.calibration : null,
      self: role.self || seesAll ? r.self : null,
      peers: seesAll ? (r.peers || []).map((p: any) => ({ ...p, name: nameOf(c, p.uid) })) : (r.peers || []).filter((p: any) => p.uid === c.ctx.uid),
      peerNames: (r.peerUids || []).map((u: string) => ({ uid: u, name: nameOf(c, u) })),
    },
    cycle: { id: cy.id, name: cy.name, status: cy.status, sections: cy.sections, competencies: cy.competencies, questions: cy.questions, reviewers: cy.reviewers, selfDue: cy.selfDue, managerDue: cy.managerDue, periodFrom: cy.periodFrom, periodTo: cy.periodTo, autoRateGoals: cy.autoRateGoals },
    goals, evidence, taskEvidence, role, people: role.manager || role.hr ? active(c).filter((p) => p.uid !== r.uid).map((p) => ({ uid: p.uid, name: p.name })) : [],
  });
}

function cleanRatings(raw: unknown, keys: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw && typeof raw === 'object') for (const k of keys) { const v = Number((raw as any)[k]); if (isRating(v)) out[k] = v; }
  return out;
}
function cleanAnswers(raw: unknown, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object') for (const k of keys) { const v = str((raw as any)[k], 3000); if (v) out[k] = v; }
  return out;
}

async function reviewSave(c: P, b: any): Promise<Result> {
  const r = await get(c.cid, 'reviews', str(b.id, 120));
  if (!r) return fail(404, 'Review not found.');
  const cy = await get(c.cid, 'cycles', r.cycleId);
  if (!cy || cy.status !== 'LAUNCHED' && cy.status !== 'CALIBRATION') return fail(409, 'This review cycle is not open for input.');
  const role = roleIn(c, r);
  const part = str(b.part, 10);
  const goals = await reviewGoals(c, r, cy);
  const goalIds = goals.map((g: any) => g.id);
  const input = { goals: cleanRatings(b.goals, goalIds), comps: cleanRatings(b.comps, cy.competencies), answers: cleanAnswers(b.answers, cy.questions), questionsRating: isRating(Number(b.questionsRating)) ? Number(b.questionsRating) : null, comment: str(b.comment, 3000) };
  const submit = !!b.submit;
  if (part === 'self') {
    if (!role.self) return fail(403, 'Only the employee writes the self-review.');
    if (r.stage !== 'SELF') return fail(409, 'The self-review has already been submitted.');
    const next = { ...r, self: { ...input, submitted: submit, at: nowIso() }, stage: submit ? 'MANAGER' : 'SELF' };
    if (submit && r.managerUid) mail(c, [r.managerUid], `${r.name} submitted a self-review`, `Review ${r.name} by ${cy.managerDue} in Performance → Reviews.`);
    return ok({ review: await put('reviews', next) });
  }
  if (part === 'manager') {
    if (!role.manager) return fail(403, 'Only the reporting manager (or HR) writes the manager review.');
    if (r.stage === 'SELF') return fail(409, 'Wait for the self-review first.');
    if (r.stage !== 'MANAGER') return fail(409, 'The manager review has already been submitted.');
    const potential = [1, 2, 3].includes(Number(b.potential)) ? Number(b.potential) : null;
    // Goals left unrated by the manager use the rating from progress, when the cycle turns that on.
    const goalRatings = goals.map((g: any) => ({ weight: g.weight, rating: input.goals[g.id] ?? (cy.autoRateGoals ? g.auto : null) }));
    const score = scoreReview({ goals: goalRatings, competencies: cy.competencies.map((k: string) => input.comps[k]), questions: input.questionsRating }, cy.sections);
    if (submit) {
      if (score.overall === null) return fail(400, 'Rate at least one goal or competency before submitting.');
      if (cy.sections.competencies > 0 && cy.competencies.some((k: string) => !input.comps[k])) return fail(400, 'Rate every competency before submitting.');
      if (!potential) return fail(400, 'Choose this person\'s potential (low, medium or high) for the 9-box.');
    }
    const next = { ...r, manager: { ...input, potential, submitted: submit, at: nowIso(), by: c.who }, score, stage: submit ? 'CALIBRATION' : 'MANAGER', ...(submit ? { goalsSnap: goals, final: score.overall, band: bandOf(score.overall) } : {}) };
    return ok({ review: await put('reviews', next) });
  }
  if (part === 'peer') {
    if (!role.peer) return fail(403, 'You were not asked to review this person.');
    if (r.stage === 'DONE') return fail(409, 'This review is closed.');
    const peers = (r.peers || []).filter((p: any) => p.uid !== c.ctx.uid);
    peers.push({ uid: c.ctx.uid, comps: input.comps, comment: input.comment, submitted: submit, at: nowIso() });
    return ok({ review: await put('reviews', { ...r, peers }) });
  }
  return fail(400, 'Unknown part.');
}

async function reviewPeers(c: P, b: any): Promise<Result> {
  const r = await get(c.cid, 'reviews', str(b.id, 120));
  if (!r) return fail(404, 'Review not found.');
  if (r.managerUid !== c.ctx.uid && !c.isHr) return fail(403, 'Only the manager or HR picks peer reviewers.');
  const cy = await get(c.cid, 'cycles', r.cycleId);
  if (!cy?.reviewers?.peers) return fail(409, 'This cycle does not use peer reviews.');
  const uids = (Array.isArray(b.uids) ? b.uids : []).map((u: unknown) => str(u, 120)).filter((u: string) => u !== r.uid && c.byUid.get(u)?.active).slice(0, 6);
  const added = uids.filter((u: string) => !(r.peerUids || []).includes(u));
  mail(c, added, `Peer review: ${r.name}`, `You were asked for a peer review of ${r.name}. Open Performance → Reviews.`);
  return ok({ review: await put('reviews', { ...r, peerUids: uids }) });
}

async function reviewAck(c: P, b: any): Promise<Result> {
  const r = await get(c.cid, 'reviews', str(b.id, 120));
  if (!r || r.uid !== c.ctx.uid) return fail(404, 'Review not found.');
  if (!r.released) return fail(409, 'This review has not been released yet.');
  const agree = b.agree !== false;
  const next = await put('reviews', { ...r, ack: { agree, comment: str(b.comment, 1500), at: nowIso() } });
  if (!agree) { const hr = await hrUids(c); mail(c, [r.managerUid, ...hr].filter(Boolean), `${r.name} disagrees with their review`, str(b.comment, 1500) || 'No comment given.'); }
  return ok({ review: next });
}

// ------------------------------------------------------------------ calibration

async function calibration(c: P, q: any): Promise<Result> {
  const cy = await get(c.cid, 'cycles', str(q.cycleId, 120));
  if (!cy) return fail(404, 'Cycle not found.');
  const all = await list(c.cid, 'reviews', { cycleId: cy.id });
  const rows = all.filter((r) => c.isHr || c.isApprover || bpCan(c, r.uid, 'perf.view'));
  if (!rows.length && !c.isHr && !c.isApprover) return fail(403, 'You cannot calibrate this cycle.');
  const scored = rows.filter((r) => r.score?.overall !== null && r.score?.overall !== undefined);
  const box: Record<string, { count: number; names: string[] }> = {};
  for (const r of scored) {
    const pf = perfLevel(r.final ?? r.score.overall); const pt = Number(r.manager?.potential) || 0;
    if (!pf || !pt) continue;
    const k = `${pt}-${pf}`; box[k] = box[k] || { count: 0, names: [] }; box[k].count++; if (box[k].names.length < 6) box[k].names.push(r.name);
  }
  return ok({
    cycle: { id: cy.id, name: cy.name, status: cy.status, ideal: cy.ideal || DEFAULT_IDEAL },
    rows: rows.map((r) => ({ id: r.id, uid: r.uid, name: r.name, department: r.department, managerName: nameOf(c, r.managerUid), stage: r.stage, managerRating: r.score?.overall ?? null, final: r.final ?? null, band: r.band || bandOf(r.final), potential: r.manager?.potential ?? null, calibration: r.calibration || null, box: perfLevel(r.final) && r.manager?.potential ? nineBoxName(perfLevel(r.final)!, r.manager.potential) : '' }))
      .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name)),
    pre: distribution(scored.map((r) => r.score.overall)), post: distribution(scored.map((r) => r.final ?? r.score.overall)), box,
    canEdit: (c.isHr || c.isApprover) && cy.status === 'CALIBRATION',
  });
}

async function calibrate(c: P, b: any): Promise<Result> {
  if (!c.isHr && !c.isApprover) return fail(403, 'Only HR or an approver can calibrate ratings.');
  const r = await get(c.cid, 'reviews', str(b.reviewId, 120));
  if (!r) return fail(404, 'Review not found.');
  const cy = await get(c.cid, 'cycles', r.cycleId);
  if (cy?.status !== 'CALIBRATION') return fail(409, 'Move the cycle to Calibration first.');
  if (r.stage !== 'CALIBRATION') return fail(409, 'The manager has not submitted this review yet.');
  const rating = num(b.rating);
  if (rating === null || rating < 1 || rating > 5) return fail(400, 'A rating is between 1 and 5.');
  const reason = str(b.reason, 500);
  const from = r.score?.overall ?? null;
  if (rating !== from && reason.length < 5) return fail(400, 'Say why the rating changed. Every change is recorded.');
  const history = [...(r.calibration?.history || []), { from: r.final, to: rating, reason, by: c.who, at: nowIso() }].slice(-20);
  return ok({ review: await put('reviews', { ...r, final: Math.round(rating * 10) / 10, band: bandOf(rating), calibration: { reason, by: c.who, at: nowIso(), history } }) });
}

// ------------------------------------------------------------------ increments

async function buildChain(c: C, uid: string, stages: Stage[]) {
  const out = [];
  for (const s of stages) { const a = await stageAssignees(c.cid, uid, s); out.push({ ...s, label: a.label, uids: a.uids, fallback: !!a.fallback, decision: null as any }); }
  return out;
}

async function increments(c: P, q: any): Promise<Result> {
  const cy = await get(c.cid, 'cycles', str(q.cycleId, 120));
  if (!cy) return fail(404, 'Cycle not found.');
  const all = await list(c.cid, 'reviews', { cycleId: cy.id });
  const rows = all.filter((r) => r.stage === 'DONE' && (c.isHr || c.isApprover || r.managerUid === c.ctx.uid || bpCan(c, r.uid, 'increment.approve') || (r.increment?.approvals || []).some((a: any) => (a.uids || []).includes(c.ctx.uid))));
  const rules: IncrementRule[] = cy.incrementRules || DEFAULT_INCREMENT_RULES;
  const seeCtc = (r: Doc) => c.isHr || bpCan(c, r.uid, 'salary.view');
  const out = rows.map((r) => {
    const inc = r.increment || null; const rule = incrementFor(r.final, rules);
    const ctc = seeCtc(r) ? inc?.ctc ?? null : null; const pct = inc?.pct ?? rule;
    const step = inc?.approvals?.[inc.step];
    return { id: r.id, uid: r.uid, name: r.name, department: r.department, title: r.title, managerName: nameOf(c, r.managerUid), final: r.final, band: r.band, rulePct: rule, increment: inc ? { ...inc, ctc } : null,
      newCtc: ctc !== null && pct !== null ? newCtc(ctc, pct) : null, canRecommend: (r.managerUid === c.ctx.uid || c.isHr) && (!inc || ['DRAFT', 'REJECTED', 'RECOMMENDED'].includes(inc.status)),
      canDecide: inc?.status === 'RECOMMENDED' && !!step && ((step.uids || []).includes(c.ctx.uid) || c.ctx.isCompanyAdmin), waitingOn: inc?.status === 'RECOMMENDED' && step ? step.label : '' };
  }).sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  const priced = out.filter((r) => r.increment?.ctc && r.increment?.status !== 'REJECTED');
  const extra = priced.reduce((s, r) => s + ((r.newCtc || 0) - (r.increment!.ctc || 0)), 0);
  const pcts = out.map((r) => r.increment?.pct ?? r.rulePct).filter((x): x is number => typeof x === 'number');
  return ok({
    cycle: { id: cy.id, name: cy.name, status: cy.status }, rules, rows: out,
    summary: { people: out.length, avgPct: pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : 0, extraCost: extra, promotions: out.filter((r) => r.increment?.promote).length, approved: out.filter((r) => r.increment?.status === 'APPROVED').length },
    canRules: c.isHr, open: cy.status === 'FINALISED' || cy.status === 'RELEASED',
  });
}

async function incrementRules(c: P, b: any): Promise<Result> {
  if (!c.isHr) return fail(403, 'Only HR sets increment rules.');
  const cy = await get(c.cid, 'cycles', str(b.cycleId, 120));
  if (!cy) return fail(404, 'Cycle not found.');
  const rules: IncrementRule[] = (Array.isArray(b.rules) ? b.rules : []).slice(0, 8).map((x: any) => ({ min: Number(x?.min), max: Number(x?.max), pct: Number(x?.pct) }))
    .filter((x: IncrementRule) => [x.min, x.max, x.pct].every(Number.isFinite));
  if (!rules.length) return fail(400, 'Add at least one rule.');
  if (rules.some((x) => x.min > x.max || x.min < 0 || x.max > 5 || x.pct < 0 || x.pct > 100)) return fail(400, 'Each rule needs a rating range inside 0–5 and a raise between 0 and 100%.');
  return ok({ cycle: await put('cycles', { ...cy, incrementRules: rules.sort((a, b) => b.min - a.min) }) });
}

async function incrementSave(c: P, b: any): Promise<Result> {
  const r = await get(c.cid, 'reviews', str(b.reviewId, 120));
  if (!r) return fail(404, 'Review not found.');
  const cy = await get(c.cid, 'cycles', r.cycleId);
  if (!cy || !['FINALISED', 'RELEASED'].includes(cy.status)) return fail(409, 'Increments open once ratings are final.');
  if (r.stage !== 'DONE') return fail(409, 'This review is not final.');
  if (r.managerUid !== c.ctx.uid && !c.isHr) return fail(403, 'Only the manager or HR recommends an increment.');
  const prev = r.increment || {};
  if (prev.status === 'APPROVED') return fail(409, 'This increment is already approved.');
  const pct = num(b.pct) ?? prev.pct ?? incrementFor(r.final, cy.incrementRules);
  if (pct === null || pct < 0 || pct > 100) return fail(400, 'A raise is between 0 and 100%.');
  const ctc = c.isHr ? num(b.ctc) ?? prev.ctc ?? null : prev.ctc ?? null;
  const promote = b.promote !== undefined ? !!b.promote : !!prev.promote;
  const recommend = b.recommend !== false;
  const settings = await bpSettingsOf(c.cid);
  const approvals = recommend ? await buildChain(c, r.uid, settings.routes.INCREMENT) : prev.approvals || [];
  const inc = { ...prev, pct, ctc, promote, newTitle: promote ? str(b.newTitle ?? prev.newTitle, 80) : '', note: str(b.note ?? prev.note, 500), status: recommend ? 'RECOMMENDED' : 'DRAFT', recommendedBy: c.who, recommendedAt: nowIso(), approvals, step: 0 };
  const saved = await put('reviews', { ...r, increment: inc });
  if (recommend && approvals[0]) mail(c, approvals[0].uids, `Increment to approve: ${r.name}`, `${c.who} recommends a ${pct}% raise${promote ? ' and a promotion' : ''} for ${r.name}. Open Performance → Increments.`);
  return ok({ review: saved });
}

async function incrementApplyRule(c: P, b: any): Promise<Result> {
  if (!c.isHr) return fail(403, 'Only HR can do this.');
  const cy = await get(c.cid, 'cycles', str(b.cycleId, 120));
  if (!cy || !['FINALISED', 'RELEASED'].includes(cy.status)) return fail(409, 'Increments open once ratings are final.');
  const settings = await bpSettingsOf(c.cid);
  let n = 0;
  for (const r of await list(c.cid, 'reviews', { cycleId: cy.id })) {
    if (r.stage !== 'DONE' || r.increment) continue;
    const pct = incrementFor(r.final, cy.incrementRules);
    if (pct === null) continue;
    await put('reviews', { ...r, increment: { pct, ctc: null, promote: false, newTitle: '', note: 'From the rule', status: 'RECOMMENDED', recommendedBy: c.who, recommendedAt: nowIso(), approvals: await buildChain(c, r.uid, settings.routes.INCREMENT), step: 0 } });
    n++;
  }
  return ok({ applied: n });
}

async function incrementDecide(c: P, b: any): Promise<Result> {
  const r = await get(c.cid, 'reviews', str(b.reviewId, 120));
  const inc = r?.increment;
  if (!r || !inc) return fail(404, 'Increment not found.');
  if (inc.status !== 'RECOMMENDED') return fail(409, 'Nothing is waiting for a decision.');
  const step = inc.approvals[inc.step];
  if (!step || (!(step.uids || []).includes(c.ctx.uid) && !c.ctx.isCompanyAdmin)) return fail(403, 'This is waiting for someone else.');
  const approve = b.approve !== false;
  const approvals = inc.approvals.map((a: any, i: number) => (i === inc.step ? { ...a, decision: { approve, by: c.who, byUid: c.ctx.uid, note: str(b.note, 500), at: nowIso() } } : a));
  const last = inc.step >= approvals.length - 1;
  const next = { ...inc, approvals, step: approve && !last ? inc.step + 1 : inc.step, status: !approve ? 'REJECTED' : last ? 'APPROVED' : 'RECOMMENDED', ...(approve && last ? { approvedAt: nowIso() } : {}) };
  const saved = await put('reviews', { ...r, increment: next });
  if (approve && !last) mail(c, approvals[inc.step + 1].uids, `Increment to approve: ${r.name}`, `${r.name}: ${inc.pct}% raise. Open Performance → Increments.`);
  if (approve && last) void fireTrigger(c.cid, r.uid, 'INCREMENT_APPROVED', `${r.name}: increment approved`, `${inc.pct}% raise approved${inc.promote ? ` with promotion to ${inc.newTitle || 'a new role'}` : ''}.`);
  if (!approve) mail(c, [r.managerUid].filter(Boolean), `Increment not approved: ${r.name}`, str(b.note, 500) || 'No reason given.');
  return ok({ review: saved });
}

// ------------------------------------------------------------------ PIP

const pipView = (c: P, p: Doc) => {
  const step = p.approvals?.[p.step];
  return { ...p, managerName: nameOf(c, p.managerUid), waitingOn: p.status === 'PENDING' && step ? `${step.label}${step.uids?.length ? `: ${step.uids.map((u: string) => nameOf(c, u)).join(', ')}` : ''}` : '',
    canDecide: p.status === 'PENDING' && !!step && ((step.uids || []).includes(c.ctx.uid) || c.ctx.isCompanyAdmin),
    canManage: ['ACTIVE', 'EXTENDED'].includes(p.status) && (p.managerUid === c.ctx.uid || c.isHr), dayOf: p.startDate ? Math.max(0, Math.round((Date.parse(today()) - Date.parse(p.startDate)) / 86_400_000) + 1) : 0 };
};

async function pips(c: P): Promise<Result> {
  const all = await list(c.cid, 'pips');
  const vis = all.filter((p) => c.isHr || p.managerUid === c.ctx.uid || (p.uid === c.ctx.uid && p.status !== 'PENDING' && p.status !== 'REJECTED')
    || (p.approvals || []).some((a: any) => (a.uids || []).includes(c.ctx.uid)) || bpCan(c, p.uid, 'perf.view'));
  return ok({ pips: vis.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((p) => pipView(c, p)),
    reports: active(c).filter((p) => isManagerOf(c, p.uid) || (c.isHr && p.uid !== c.ctx.uid)).map((p) => ({ uid: p.uid, name: p.name, department: p.department })) });
}

async function pipSave(c: P, b: any): Promise<Result> {
  const uid = str(b.uid, 120);
  const person = c.byUid.get(uid);
  if (!person?.active) return fail(400, 'Choose the employee.');
  if (!isManagerOf(c, uid) && !c.isHr) return fail(403, 'Only their manager or HR can start an improvement plan.');
  if ((await list(c.cid, 'pips', { uid })).some((p) => ['PENDING', 'ACTIVE', 'EXTENDED'].includes(p.status))) return fail(409, `${person.name} already has an open improvement plan.`);
  const reason = str(b.reason, 1500);
  if (reason.length < 10) return fail(400, 'Explain why the plan is needed (at least a sentence).');
  const durationDays = [30, 45, 60, 90].includes(Number(b.durationDays)) ? Number(b.durationDays) : 60;
  const startDate = isDate(b.startDate) ? b.startDate : today();
  const tasks = cleanItems(b.tasks, 15, (x) => ({ text: str(x?.text, 300), due: isDate(x?.due) ? x.due : '', status: 'OPEN' })).filter((x) => x.text);
  if (!tasks.length) return fail(400, 'Add at least one clear expectation the person must meet.');
  const settings = await bpSettingsOf(c.cid);
  const approvals = await buildChain(c, uid, settings.routes.PIP);
  const p: Doc = { id: newId('pips'), companyId: c.cid, uid, name: person.name, department: person.department, managerUid: managerOf(c, uid) || c.ctx.uid, raisedBy: c.who, raisedByUid: c.ctx.uid, reason, template: str(b.template, 80),
    durationDays, startDate, endDate: addDays(startDate, durationDays - 1), tasks, checkins: [], approvals, step: 0, status: approvals.length ? 'PENDING' : 'ACTIVE', outcome: '' };
  const saved = await put('pips', p);
  if (approvals[0]) mail(c, approvals[0].uids, `Improvement plan to approve: ${person.name}`, `${c.who} raised a ${durationDays}-day plan for ${person.name}. Open Performance → PIP.`);
  else void fireTrigger(c.cid, uid, 'PIP_STARTED', `${person.name}: improvement plan started`, `A ${durationDays}-day plan started on ${startDate}.`);
  return ok({ pip: pipView(c, saved) });
}

async function pipDecide(c: P, b: any): Promise<Result> {
  const p = await get(c.cid, 'pips', str(b.id, 120));
  if (!p) return fail(404, 'Plan not found.');
  if (p.status !== 'PENDING') return fail(409, 'Nothing is waiting for a decision.');
  const step = p.approvals[p.step];
  if (!step || (!(step.uids || []).includes(c.ctx.uid) && !c.ctx.isCompanyAdmin)) return fail(403, 'This is waiting for someone else.');
  const approve = b.approve !== false;
  const approvals = p.approvals.map((a: any, i: number) => (i === p.step ? { ...a, decision: { approve, by: c.who, byUid: c.ctx.uid, note: str(b.note, 500), at: nowIso() } } : a));
  const last = p.step >= approvals.length - 1;
  const startDate = approve && last ? (p.startDate < today() ? today() : p.startDate) : p.startDate;
  const next = await put('pips', { ...p, approvals, step: approve && !last ? p.step + 1 : p.step, status: !approve ? 'REJECTED' : last ? 'ACTIVE' : 'PENDING', startDate, endDate: addDays(startDate, p.durationDays - 1) });
  if (approve && !last) mail(c, approvals[p.step + 1].uids, `Improvement plan to approve: ${p.name}`, 'Open Performance → PIP.');
  if (approve && last) {
    mail(c, [p.uid, p.managerUid], `Improvement plan started: ${p.name}`, `The plan runs ${startDate} to ${next.endDate}. Open Performance → PIP.`);
    void fireTrigger(c.cid, p.uid, 'PIP_STARTED', `${p.name}: improvement plan started`, `A ${p.durationDays}-day plan started on ${startDate}.`);
  }
  if (!approve) mail(c, [p.raisedByUid], `Improvement plan not approved: ${p.name}`, str(b.note, 500) || 'No reason given.');
  return ok({ pip: pipView(c, next) });
}

async function pipUpdate(c: P, b: any): Promise<Result> {
  const p = await get(c.cid, 'pips', str(b.id, 120));
  if (!p) return fail(404, 'Plan not found.');
  if (!['ACTIVE', 'EXTENDED'].includes(p.status)) return fail(409, 'This plan is not running.');
  if (p.managerUid !== c.ctx.uid && !c.isHr) return fail(403, 'Only the manager or HR can update the plan.');
  const next: Doc = { ...p };
  if (Array.isArray(b.tasks)) next.tasks = p.tasks.map((t: any) => { const u = b.tasks.find((x: any) => x?.id === t.id); return u && ['OPEN', 'IN_PROGRESS', 'DONE', 'BEHIND'].includes(u.status) ? { ...t, status: u.status } : t; });
  if (b.checkin) {
    const text = str(b.checkin.note, 1000);
    if (text.length < 3) return fail(400, 'Write what was discussed.');
    next.checkins = [...(p.checkins || []), { id: shortId(), date: today(), status: ['IMPROVING', 'NO_CHANGE', 'WORSE'].includes(b.checkin.status) ? b.checkin.status : 'NO_CHANGE', note: text, by: c.who }].slice(-40);
  }
  if (b.extendDays) {
    const d = Number(b.extendDays);
    if (![15, 30, 45].includes(d)) return fail(400, 'Extend by 15, 30 or 45 days.');
    next.durationDays = p.durationDays + d; next.endDate = addDays(p.endDate, d); next.status = 'EXTENDED';
  }
  if (b.close) {
    const to = str(b.close, 10);
    if (!['PASSED', 'FAILED', 'CANCELLED'].includes(to)) return fail(400, 'Choose how the plan ended.');
    const outcome = str(b.outcome, 1500);
    if (outcome.length < 5) return fail(400, 'Write the outcome.');
    Object.assign(next, { status: to, outcome, closedBy: c.who, closedAt: nowIso() });
    const hr = await hrUids(c);
    mail(c, [p.uid, ...hr], `Improvement plan closed: ${p.name}`, `Result: ${to.toLowerCase()}. ${outcome}`);
  }
  return ok({ pip: pipView(c, await put('pips', next)) });
}

// ------------------------------------------------------------------ home

async function home(c: P): Promise<Result> {
  const me = c.ctx.uid; const tf = quarterKey(today());
  const [goals, fb, mts, revs, cys, pipsAll] = await Promise.all([list(c.cid, 'goals'), list(c.cid, 'feedback'), list(c.cid, 'meetings'), list(c.cid, 'reviews'), list(c.cid, 'cycles'), list(c.cid, 'pips')]);
  const cyById = new Map(cys.map((x) => [x.id, x]));
  const myGoals = goals.filter((g) => g.scope === 'INDIVIDUAL' && g.ownerUid === me && g.timeframe === tf).map((g) => decorateGoal(c, g));
  const wsum = myGoals.reduce((s, g) => s + (Number(g.weight) || 0), 0);
  const progress = myGoals.length ? Math.round(wsum > 0 ? myGoals.reduce((s, g) => s + g.progress * (Number(g.weight) || 0), 0) / wsum : myGoals.reduce((s, g) => s + g.progress, 0) / myGoals.length) : 0;
  const todo: any[] = [];
  for (const r of revs) {
    const cy = cyById.get(r.cycleId); if (!cy || cy.status !== 'LAUNCHED' && cy.status !== 'CALIBRATION') continue;
    if (r.uid === me && r.stage === 'SELF') todo.push({ text: 'Submit your self-review', sub: `${cy.name} · due ${cy.selfDue}`, go: 'review', id: r.id });
    if (r.managerUid === me && r.stage === 'MANAGER') todo.push({ text: `Review ${r.name}`, sub: `${cy.name} · due ${cy.managerDue}`, go: 'review', id: r.id });
    if ((r.peerUids || []).includes(me) && !(r.peers || []).some((p: any) => p.uid === me && p.submitted) && r.stage !== 'DONE') todo.push({ text: `Peer review for ${r.name}`, sub: cy.name, go: 'review', id: r.id });
  }
  for (const r of revs) if (r.uid === me && r.released && !r.ack) todo.push({ text: 'Your review result is ready', sub: `${r.cycleName} · read and acknowledge`, go: 'review', id: r.id });
  const stale = new Date(Date.now() - 14 * 86_400_000).toISOString();
  for (const g of myGoals) if (g.progress < 100 && String(g.lastCheckinAt || g.createdAt || '') < stale) todo.push({ text: `Check in on “${g.title}”`, sub: g.lastCheckinAt ? `Last update ${String(g.lastCheckinAt).slice(0, 10)}` : 'No update yet', go: 'goal', id: g.id });
  for (const p of pipsAll) if (p.status === 'PENDING' && (p.approvals?.[p.step]?.uids || []).includes(me)) todo.push({ text: `Approve improvement plan: ${p.name}`, sub: `${p.durationDays} days`, go: 'pip', id: p.id });
  for (const r of revs) if (r.increment?.status === 'RECOMMENDED' && (r.increment.approvals?.[r.increment.step]?.uids || []).includes(me)) todo.push({ text: `Approve increment: ${r.name}`, sub: `${r.increment.pct}%`, go: 'increments', id: r.cycleId });
  for (const f of fb) if (f.kind === 'REQUEST' && f.askedUid === me && !f.done) todo.push({ text: `Give feedback about ${nameOf(c, f.aboutUid)}`, sub: `Asked by ${nameOf(c, f.fromUid)}`, go: 'feedback', id: f.id });
  const t = today();
  const next = mts.filter((m) => (m.managerUid === me || m.employeeUid === me) && m.status === 'UPCOMING' && m.date >= t).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))[0];
  const praiseMine = fb.filter((f) => f.kind === 'PRAISE' && f.toUid === me);
  const recent = fb.filter((f) => (f.kind === 'PRAISE' && f.toUid === me) || (f.kind === 'FEEDBACK' && f.toUid === me)).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 4)
    .map((f) => ({ id: f.id, kind: f.kind, category: f.category, message: f.message, fromName: nameOf(c, f.fromUid), at: f.at }));
  const openReview = revs.filter((r) => r.uid === me && r.stage !== 'DONE').map((r) => cyById.get(r.cycleId)).find(Boolean);
  return ok({
    timeframe: tf, goals: myGoals, progress, todo,
    stats: { praise: praiseMine.length, praiseMonth: praiseMine.filter((f) => String(f.at).slice(0, 7) === t.slice(0, 7)).length, next: next ? { date: next.date, time: next.time, with: nameOf(c, next.managerUid === me ? next.employeeUid : next.managerUid) } : null, review: openReview ? { name: openReview.name, due: openReview.selfDue } : null },
    recent, flags: { isHr: c.isHr, isApprover: c.isApprover, isManager: c.isManager, isBp: c.cover.size > 0 },
  });
}

/** Daily: remind people whose review step is due within two days or overdue (once a day at most). */
export async function perfDaily(cid: string, c: C): Promise<{ reminded: number }> {
  const t = today(); let n = 0;
  const cys = (await list(cid, 'cycles')).filter((x) => x.status === 'LAUNCHED');
  for (const cy of cys) {
    for (const r of await list(cid, 'reviews', { cycleId: cy.id })) {
      if (r.remindedOn === t) continue;
      const who = r.stage === 'SELF' ? r.uid : r.stage === 'MANAGER' ? r.managerUid : '';
      const due = r.stage === 'SELF' ? cy.selfDue : cy.managerDue;
      if (!who || !due || addDays(t, 2) < due) continue;
      await mail(c, [who], `Reminder: ${r.stage === 'SELF' ? 'your self-review' : `review for ${r.name}`} (${cy.name})`, `Due ${due}. Open Performance → Reviews.`);
      await put('reviews', { ...r, remindedOn: t }); n++;
    }
  }
  try { await bpDaily(cid); } catch (e: any) { console.warn('[BP] daily failed:', e?.message || e); }
  return { reminded: n };
}

// ------------------------------------------------------------------ routing

type Who = 'any' | 'hr';
const ROUTES: Record<string, { method: 'GET' | 'POST'; who?: Who; run: (c: P, b: any, q: any) => Promise<Result> }> = {
  'perf-home': { method: 'GET', run: (c) => home(c) },
  'perf-intelligence': {method:'GET',run:(c,_b,q)=>intelligenceOverview(c,q)},
  'perf-intelligence-settings': {method:'GET',run:(c)=>intelligenceSettings(c)},
  'perf-intelligence-save': {method:'POST',run:(c,b)=>intelligenceSave(c,b)},
  'perf-goal-draft': {method:'POST',run:(c,b)=>goalDraft(c,b)},
  'perf-goal-work-link': {method:'POST',run:(c,b)=>goalWorkLink(c,b)},
  'perf-goals': { method: 'GET', run: (c, _b, q) => goalsList(c, q) },
  'perf-goal': { method: 'GET', run: (c, _b, q) => goalOne(c, q) },
  'perf-goal-save': { method: 'POST', run: (c, b) => goalSave(c, b) },
  'perf-goal-delete': { method: 'POST', run: (c, b) => goalDelete(c, b) },
  'perf-checkin': { method: 'POST', run: (c, b) => checkin(c, b) },
  'perf-feedback': { method: 'GET', run: (c, _b, q) => feedbackList(c, q) },
  'perf-praise': { method: 'POST', run: (c, b) => praise(c, b) },
  'perf-like': { method: 'POST', run: (c, b) => like(c, b) },
  'perf-feedback-give': { method: 'POST', run: (c, b) => giveFeedback(c, b) },
  'perf-note': { method: 'POST', run: (c, b) => note(c, b) },
  'perf-feedback-request': { method: 'POST', run: (c, b) => requestFeedback(c, b) },
  'perf-meetings': { method: 'GET', run: (c) => meetings(c) },
  'perf-meeting-save': { method: 'POST', run: (c, b) => meetingSave(c, b) },
  'perf-cycles': { method: 'GET', run: (c) => cycles(c) },
  'perf-cycle-options': { method: 'GET', run: (c) => cycleOptions(c) },
  'perf-cycle-save': { method: 'POST', run: (c, b) => cycleSave(c, b) },
  'perf-cycle-launch': { method: 'POST', run: (c, b) => cycleLaunch(c, b) },
  'perf-cycle-status': { method: 'POST', run: (c, b) => cycleStatus(c, b) },
  'perf-cycle-delete': { method: 'POST', run: (c, b) => cycleDelete(c, b) },
  'perf-reviews': { method: 'GET', run: (c, _b, q) => reviewsList(c, q) },
  'perf-review': { method: 'GET', run: (c, _b, q) => reviewOne(c, q) },
  'perf-review-save': { method: 'POST', run: (c, b) => reviewSave(c, b) },
  'perf-review-peers': { method: 'POST', run: (c, b) => reviewPeers(c, b) },
  'perf-review-ack': { method: 'POST', run: (c, b) => reviewAck(c, b) },
  'perf-calibration': { method: 'GET', run: (c, _b, q) => calibration(c, q) },
  'perf-calibrate': { method: 'POST', run: (c, b) => calibrate(c, b) },
  'perf-increments': { method: 'GET', run: (c, _b, q) => increments(c, q) },
  'perf-increment-rules': { method: 'POST', run: (c, b) => incrementRules(c, b) },
  'perf-increment-save': { method: 'POST', run: (c, b) => incrementSave(c, b) },
  'perf-increment-apply-rule': { method: 'POST', run: (c, b) => incrementApplyRule(c, b) },
  'perf-increment-decide': { method: 'POST', run: (c, b) => incrementDecide(c, b) },
  'perf-pips': { method: 'GET', run: (c) => pips(c) },
  'perf-pip-save': { method: 'POST', run: (c, b) => pipSave(c, b) },
  'perf-pip-decide': { method: 'POST', run: (c, b) => pipDecide(c, b) },
  'perf-pip-update': { method: 'POST', run: (c, b) => pipUpdate(c, b) },
};

export interface PerfRequest { method: string; action: string; query: Record<string, any>; body?: any; headers: Record<string, any> }
export async function routePerf(r: PerfRequest): Promise<Result> {
  const gated = await featureGate(r.headers, 'performance');
  if (gated) return gated;
  const route = ROUTES[r.action];
  if (!route) return fail(404, 'Unknown Performance action.');
  try {
    if (r.method !== route.method) return fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    const base = await load(ctx);
    const cover = await coverageOf(ctx.companyId, ctx.uid).catch(() => new Map<string, Set<string>>());
    const c: P = { ...base, cover, isManager: active(base).some((p) => managerOf(base, p.uid) === ctx.uid) };
    return await route.run(c, r.body && typeof r.body === 'object' ? r.body : {}, r.query || {});
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    if (err?.status && err.status < 500) return fail(err.status, err.message);
    console.error('[Perf] error:', err);
    return fail(500, err?.message || 'Performance request failed.');
  }
}
