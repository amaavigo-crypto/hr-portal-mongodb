/**
 * Performance Management: shared plumbing for every /api/pm action.
 *
 * Nine server-only collections, each record carrying its companyId so companies never see each other's data:
 *   pmSettings   one per company: framework (draft + approved versions), SOP library, timings
 *   pmTemplates  KRA/KPI template per designation
 *   pmPlans      one per employee per role period (KPIs + targets, behaviours, SOPs with acknowledgement)
 *   pmEvidence   work done, linked to a KPI, verified by the manager
 *   pmCheckins   monthly manager check-in
 *   pmCycles     one per company per quarter
 *   pmReviews    one per employee per quarter, with a frozen copy of the plan it was scored against
 *   pmDevPlans   development / improvement / recognition plan that follows a review
 *   pmLog        audit trail, exceptions and conduct hand-offs (told apart by `kind`)
 *   pmProbation  probation reviews, only for companies without HR Business Partner
 *   pmAnnual     the saved year record of one person
 */
import { adminDb } from './firebaseAdmin.js';
import type { AuthContext } from './authContext.js';
import { loadPeople, loadProfiles, notify, type Person } from './leaveCore.js';
import {
  DEFAULT_COMPETENCIES, DEFAULT_MIN_RATED, DEFAULT_WEIGHTS, istToday,
  type Checkpoint, type Competency, type Framework, type FrameworkVersion, type ReviewEvery, type RoleGroup, type Weights,
} from '../../shared/pmEngine.js';

export const COLL = {
  settings: 'pmSettings', templates: 'pmTemplates', plans: 'pmPlans', evidence: 'pmEvidence', checkins: 'pmCheckins',
  cycles: 'pmCycles', reviews: 'pmReviews', growth: 'pmDevPlans', log: 'pmLog', probation: 'pmProbation', annual: 'pmAnnual',
} as const;
export type Coll = keyof typeof COLL;

export interface Doc { id: string; companyId: string; createdAt?: string; updatedAt?: string; [k: string]: any }
export type Result = { status: number; json: any };

export const db = () => adminDb();
export const nowIso = () => new Date().toISOString();
export const today = istToday;
export const str = (v: unknown, max = 300) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max));
export const num = (v: unknown): number | null => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
export const ok = (extra: Record<string, any> = {}): Result => ({ status: 200, json: { success: true, ...extra } });
export const fail = (status: number, error: string, extra: Record<string, any> = {}): Result => ({ status, json: { success: false, error, ...extra } });
export const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
/**
 * The earlier Performance module (pm* collections, /api/pm/<old actions>, its daily job) and the duplicate HRBP performance
 * screens (talent review, KPIs, HRBP improvement plans, OKRs, promotions, quarterly round) are switched off. Their records are
 * kept. Set LEGACY_PERFORMANCE=on to switch them back on (tests of the old module do this).
 */
export const legacyPerformanceOn = () => String(process.env.LEGACY_PERFORMANCE || '').toLowerCase() === 'on';
export const LEGACY_OFF_MESSAGE = 'This part of the old Performance module is switched off. Use Performance (goals, reviews, calibration, increments and improvement plans). Existing records are kept.';
export const lc = (s: unknown) => str(s, 200).toLowerCase();
export const slug = (s: unknown) => lc(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'none';

// ------------------------------------------------------------------ storage

export async function list(cid: string, coll: Coll, eq: Record<string, string> = {}): Promise<Doc[]> {
  let q: any = db().collection(COLL[coll]).where('companyId', '==', cid);
  for (const [k, v] of Object.entries(eq)) q = q.where(k, '==', v);
  const s = await q.get();
  return s.docs.map((d: any) => d.data() as Doc);
}
export async function get(cid: string, coll: Coll, id: string): Promise<Doc | null> {
  if (!id) return null;
  const s = await db().collection(COLL[coll]).doc(id).get();
  const d = s.exists ? (s.data() as Doc) : null;
  return d && d.companyId === cid ? d : null;
}
export async function put(coll: Coll, d: Doc): Promise<Doc> {
  const next = clean({ ...d, updatedAt: nowIso(), createdAt: d.createdAt || nowIso() });
  await db().collection(COLL[coll]).doc(d.id).set(next);
  return next;
}
export const del = (coll: Coll, id: string) => db().collection(COLL[coll]).doc(id).delete();
export const newId = (coll: Coll) => db().collection(COLL[coll]).doc().id;

// ------------------------------------------------------------------ who is asking

export interface C {
  ctx: AuthContext; cid: string; people: Person[]; byUid: Map<string, Person>; who: string; me: Person | undefined;
  /** employee uid -> reporting manager uid */
  manager: Map<string, string>;
  /** pm.manage or company admin: runs setup, approves plans and reviews */
  isHr: boolean;
  /** pm.approve: may also approve reviews and amend final ones */
  isApprover: boolean;
  /** may see grouped figures */
  canReports: boolean;
  /** names of the departments this person heads (limits what a department head sees in Reports) */
  headOf: string[];
  system: boolean;
}

export async function load(ctx: AuthContext): Promise<C> {
  const cid = ctx.companyId!;
  const [people, profiles, depts] = await Promise.all([loadPeople(cid), loadProfiles(cid), db().collection('departments').where('companyId', '==', cid).get()]);
  const byUid = new Map<string, Person>();
  for (const p of people) { byUid.set(p.uid, p); if (!byUid.has(p.docId)) byUid.set(p.docId, p); }
  const manager = new Map<string, string>();
  for (const p of people) manager.set(p.uid, profiles.get(p.uid)?.managerUid || '');
  const me = byUid.get(ctx.uid);
  const headOf: string[] = depts.docs.map((d: any) => d.data() as any)
    .filter((x: any) => byUid.get(String(x.headUserId || ''))?.uid === ctx.uid).map((x: any) => str(x.name, 80)).filter(Boolean);
  const isHr = ctx.isCompanyAdmin || ctx.perms.includes('pm.manage');
  const isApprover = ctx.isCompanyAdmin || ctx.perms.includes('pm.approve');
  return { ctx, cid, people, byUid, who: me?.name || ctx.email, me, manager, isHr, isApprover, canReports: isHr || isApprover || ctx.perms.includes('pm.view') || headOf.length > 0, headOf, system: false };
}

/** Work done by the system itself (the daily job): no signed-in person. */
export async function loadSystem(cid: string): Promise<C> {
  const ctx: AuthContext = { uid: 'system', email: '', companyId: cid, companyStatus: 'ACTIVE', perms: [], isCompanyAdmin: false, isPlatformAdmin: false };
  const c = await load(ctx);
  return { ...c, who: 'System', me: undefined, isHr: false, isApprover: false, canReports: false, system: true };
}

export const active = (c: C) => c.people.filter((p) => p.active);
export const nameOf = (c: C, uid?: string) => (uid ? c.byUid.get(uid)?.name || '' : '');
export const managerOf = (c: C, uid: string): string => { const m = c.manager.get(uid) || ''; const p = m ? c.byUid.get(m) : null; return p && p.active && p.uid !== uid ? p.uid : ''; };
export const reportsOf = (c: C, mgr: string) => active(c).filter((p) => managerOf(c, p.uid) === mgr);
export const isManagerOf = (c: C, uid: string) => !!uid && managerOf(c, uid) === c.ctx.uid;
export const hasReports = (c: C, uid: string) => active(c).some((p) => managerOf(c, p.uid) === uid);
/** The person, their manager, HR and approvers may see one person's records. */
export const canSee = (c: C, uid: string) => c.ctx.uid === uid || isManagerOf(c, uid) || c.isHr || c.isApprover;
const holdersOf = async (c: C, perm: string): Promise<string[]> => {
  const snap = await db().collection('employees').where('companyId', '==', c.cid).get();
  const out: string[] = [];
  for (const d of snap.docs) {
    const x = d.data() as any;
    const perms: string[] = Array.isArray(x.perms) ? x.perms : Array.isArray(x.permissions) ? x.permissions : [];
    if (x.active !== false && (x.isCompanyAdmin === true || perms.includes(perm))) out.push(String(x.authUid || d.id));
  }
  return out;
};
export const hrUids = (c: C) => holdersOf(c, 'pm.manage');
export const approverUids = (c: C) => holdersOf(c, 'pm.approve');

// ------------------------------------------------------------------ settings

export interface SopDef {
  documentId: string; title: string; departments: string[]; designations: string[]; critical: boolean;
  checkpoints?: Checkpoint[]; processOwnerUid?: string; trainingRequired?: boolean; effectiveFrom?: string; reviewDate?: string;
  /** Induction video for this process (https link). */
  videoUrl?: string;
}
/** One entry of the approved learning list. `topics` are matched against what a review says needs work. */
export interface LearningItem { id: string; title: string; url: string; topics: string[] }
export interface Timing { selfDays: number; managerDays: number; hrDays: number; publishDelayDays: number; remindEvery: number; escalateAfter: number }
/** The top-level weights / behaviours / role groups are HR's working copy. Only `active` (approved) is used by plans and reviews. */
export interface Settings extends Doc {
  weights: Weights; competencies: Competency[]; managerExtras: boolean; roleGroups: RoleGroup[]; minRatedShare: number; sops: SopDef[]; timing: Timing;
  feedUrl: string; feedLast: string; setupDone: boolean; setupDoneAt: string; aiOn: boolean;
  reviewEvery: ReviewEvery; learning: LearningItem[];
  /** Days after joining on which a probation review is due. Empty = off. */
  probationDays: number[];
  active: FrameworkVersion | null; scheduled: FrameworkVersion | null; history: FrameworkVersion[];
  submittedBy: string; submittedAt: string;
}
export const draftFramework = (s: Settings): Framework => clean({ weights: s.weights, roleGroups: s.roleGroups, competencies: s.competencies, managerExtras: s.managerExtras, minRatedShare: s.minRatedShare, scale: s.scale });
/** The framework in force: the approved one, or the working copy before the first approval. */
export const frameworkOf = (s: Settings): FrameworkVersion => s.active || { ...draftFramework(s), version: 0, effectiveFrom: '', approvedBy: '', approvedAt: '' };
export const DEFAULT_TIMING: Timing = { selfDays: 7, managerDays: 7, hrDays: 5, publishDelayDays: 2, remindEvery: 3, escalateAfter: 7 };
export async function settingsOf(cid: string): Promise<Settings> {
  const d = (await get(cid, 'settings', cid)) as Settings | null;
  const base: Settings = {
    id: cid, companyId: cid, weights: { ...DEFAULT_WEIGHTS }, competencies: DEFAULT_COMPETENCIES.map((x) => ({ ...x })), managerExtras: true, roleGroups: [], minRatedShare: DEFAULT_MIN_RATED, sops: [],
    timing: { ...DEFAULT_TIMING }, feedUrl: '', feedLast: '', setupDone: false, setupDoneAt: '', aiOn: false,
    active: null, scheduled: null, history: [], submittedBy: '', submittedAt: '', reviewEvery: 'QUARTER', learning: [], probationDays: [],
  };
  const s: Settings = d ? { ...base, ...d, timing: { ...DEFAULT_TIMING, ...(d.timing || {}) } } : base;
  // Companies set up before framework approval existed: what they run today counts as version 1.
  if (s.setupDone && !s.active) s.active = { ...draftFramework(s), version: 1, effectiveFrom: s.setupDoneAt.slice(0, 10), approvedBy: 'Existing setup', approvedAt: s.setupDoneAt };
  return s;
}

// ------------------------------------------------------------------ audit trail and exceptions

/** Append-only. Nothing here is ever changed or deleted. */
export async function audit(c: C, ref: string, action: string, detail = '', subjectUid = ''): Promise<void> {
  const id = newId('log');
  await put('log', { id, companyId: c.cid, kind: 'AUDIT', ref, action, detail: str(detail, 800), subjectUid, actor: c.who, actorUid: c.ctx.uid, at: nowIso() });
}

/** The three ways an exception is handled (the spec's 15 cases fold into these). */
export type Behaviour = 'BLOCK' | 'REMIND' | 'LOG';
export const EXCEPTIONS: Record<string, { label: string; behaviour: Behaviour }> = {
  SETUP_UNFINISHED: { label: 'Performance setup is not finished', behaviour: 'BLOCK' },
  NO_MANAGER: { label: 'No reporting manager', behaviour: 'BLOCK' },
  NO_TEMPLATE: { label: 'No KRA/KPI template for this designation', behaviour: 'BLOCK' },
  NO_PLAN_FOR_REVIEW: { label: 'Review waiting for an approved plan', behaviour: 'BLOCK' },
  TARGETS_LATE: { label: 'Targets not set on time', behaviour: 'REMIND' },
  PLAN_ACK_LATE: { label: 'Targets not acknowledged', behaviour: 'REMIND' },
  SOP_ACK_LATE: { label: 'SOP not acknowledged', behaviour: 'REMIND' },
  CHECKIN_LATE: { label: 'Monthly check-in missed', behaviour: 'REMIND' },
  REVIEW_LATE: { label: 'Review step is late', behaviour: 'REMIND' },
  REVIEW_DISPUTED: { label: 'Employee disagrees with a review', behaviour: 'LOG' },
  CRITICAL_SOP: { label: 'Critical SOP marked not compliant', behaviour: 'LOG' },
  RATING_PATTERN: { label: 'Unusual rating pattern', behaviour: 'LOG' },
  NO_EVIDENCE: { label: 'KPI rated without evidence', behaviour: 'LOG' },
  ROLE_CHANGED: { label: 'Department or designation changed', behaviour: 'LOG' },
  MANAGER_CHANGED: { label: 'Manager changed', behaviour: 'LOG' },
  SOP_VERSION_CHANGED: { label: 'SOP has a new version', behaviour: 'LOG' },
  SOP_REVIEW_DUE: { label: 'SOP is due for review', behaviour: 'REMIND' },
  EXTENDED_LEAVE: { label: 'Long approved leave in the review period', behaviour: 'LOG' },
  NO_SOP: { label: 'No SOP applies to a department', behaviour: 'LOG' },
  IMPORT_UNMATCHED: { label: 'Imported work could not be matched', behaviour: 'LOG' },
  FEED_FAILED: { label: 'Evidence feed could not be read', behaviour: 'LOG' },
  OWNERSHIP_DISPUTED: { label: 'Someone says a work item is not theirs', behaviour: 'REMIND' },
  AI_DISCARDED: { label: 'AI answer discarded', behaviour: 'LOG' },
};
const exId = (code: string, ref: string) => `${code}__${ref}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 140);
/** One open entry per situation per record; raising it again while open only refreshes it. Returns true when newly opened. */
export async function raise(c: C, code: string, ref: string, o: { subjectUid?: string; text: string; notify?: string[] }): Promise<boolean> {
  const id = exId(code, ref);
  const prev = await get(c.cid, 'log', id);
  const def = EXCEPTIONS[code] || { label: code, behaviour: 'LOG' as Behaviour };
  const opening = !prev || prev.status !== 'OPEN';
  await put('log', {
    ...(prev || {}), id, companyId: c.cid, kind: 'EXCEPTION', code, label: def.label, behaviour: def.behaviour, ref,
    subjectUid: o.subjectUid || '', subjectName: nameOf(c, o.subjectUid), text: str(o.text, 800), status: 'OPEN',
    openedAt: opening ? nowIso() : prev!.openedAt, times: (prev?.times || 0) + (opening ? 1 : 0), resolvedAt: '', resolution: '',
  });
  if (opening) {
    await audit(c, ref, `EXCEPTION_${code}`, o.text, o.subjectUid || '');
    if (o.notify?.length) await tell(c, o.notify, `Performance: ${def.label}`, o.text);
  }
  return opening;
}
export async function clear(c: C, code: string, ref: string, note: string): Promise<void> {
  const id = exId(code, ref);
  const prev = await get(c.cid, 'log', id);
  if (prev && prev.status === 'OPEN') {
    await put('log', { ...prev, status: 'RESOLVED', resolvedAt: nowIso(), resolution: str(note, 400), resolvedBy: c.who });
    await audit(c, ref, `RESOLVED_${code}`, note, prev.subjectUid || '');
  }
}

// ------------------------------------------------------------------ messages and reminders

export async function tell(c: C, uids: string[], subject: string, body: string): Promise<void> {
  const emails = Array.from(new Set(uids)).map((u) => c.byUid.get(u)?.email || '').filter(Boolean);
  if (emails.length) await notify(c.cid, emails, subject, `${body}\n\nOpen the HR portal → Performance to do this.`);
}
/** True when a reminder with this key has not been sent in the last `every` days. Marks it as sent on the record (caller saves). */
export function remindNow(rec: Doc, key: string, every: number, on = today()): boolean {
  const last = rec.reminded?.[key];
  if (last && Date.parse(`${on}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`) < every * 86_400_000) return false;
  rec.reminded = { ...(rec.reminded || {}), [key]: on };
  return true;
}

// ------------------------------------------------------------------ route table shape

/** any = every signed-in company user (the action checks the person itself); hr = pm.manage; approver = HR or pm.approve; reports = grouped figures. */
export type Who = 'any' | 'hr' | 'approver' | 'reports';
export interface Route { method: 'GET' | 'POST'; who: Who; run: (c: C, b: any, q: Record<string, any>) => Promise<Result> }
export const bad = (msg: string) => fail(400, msg);
export const denied = (msg = 'You cannot do this.') => fail(403, msg);
export const notFound = (what = 'It') => fail(404, `${what} was not found.`);
