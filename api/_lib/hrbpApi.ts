/**
 * HR Business Partner (Phase 3) API, reached as /api/hrbp/<action>.
 *
 * One server-only collection, hrbpItems, told apart by `kind`; every record carries a companyId.
 *
 *   map-*      HRBP-001  employee business mapping (business unit, cost centre, client allocation, billable, HRBP)
 *   bu-*       HRBP-002  business units
 *   org / headcount / resource   HRBP-002..004  org structure and chart, headcount against approved numbers (by department, manager or company), resource planning (computed)
 *   pos-*      HRBP-002  positions, so vacant and critical roles show on the org chart
 *   transfer-* HRBP-002  department / business unit / manager moves, kept in step with the mapping and org chart
 *   talent-*   HRBP-005  quarterly talent review (9-box, flight risk)
 *   kpi-*      HRBP-006  KPI governance
 *   pip-*      HRBP-007  performance improvement plan workflow
 *   survey-*   HRBP-008  anonymous pulse surveys (results hidden below 5 answers)
 *   recog-*    HRBP-009  peer recognition
 *   well-*     HRBP-010  wellness programs
 *   need-*     HRBP-011  training needs
 *   path-* / assign-*  HRBP-012  learning paths and assignments
 *   cert-*     HRBP-013  certification and compliance tracker
 *   retention-*, succ-*   retention and succession planning
 *   dash       leadership dashboard (computed)       me   my own HRBP details (everyone)
 *   prob-*, okr-*, promo-*, qc-*   probation, OKRs, promotions, quarterly review round (talentCycleApi.ts)
 */
import { createHash } from 'node:crypto';
import { aiJson } from './openaiHelper.js';
import { loadPayrollSettings, loadStructures, grossOf } from './payrollKit.js';
import { loadPayrollProjectSources, projectSourcesOn, projectCostShares, splitCost } from './payrollAnalytics.js';
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant, type AuthContext, featureGate } from './authContext.js';
import { loadPeople, loadProfiles, notify, profileId, type Person } from './leaveCore.js';
import { syncDepartmentManagers } from './deptManager.js';
import { wouldCycle } from '../../shared/lifecycleEngine.js';
import { routeCycle } from './talentCycleApi.js';
import { legacyPerformanceOn, LEGACY_OFF_MESSAGE } from './pmCore.js';
import { reconcileHrbp } from './hrbpOrg.js';
import { routePlanner } from './projectPlannerApi.js';
import { routeProjectManager } from './projectManagerApi.js';
import { routeBp } from './bpApi.js';
import { nineBoxLevel } from '../../shared/pmEngine.js';
import {
  allocationSummary, allocationPeak, activeAllocations, certStatus, cleanAllocations, kpiAttainment, kpiStatus, nineBox, pipTransition, successionGap, surveyAggregate, validatePipPlan,
  PIP_FINAL, type PipAction, type PipStatus, type Readiness, type SurveyQuestion,
} from '../../shared/hrbpEngine.js';

export interface HrbpRequest { method: string; action: string; query: Record<string, any>; body?: any; headers: Record<string, any> }
type Result = { status: number; json: any };
interface Item { id: string; companyId: string; kind: string; [k: string]: any }

const db = () => adminDb();
const nowIso = () => new Date().toISOString();
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const str = (v: unknown, max = 300) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max));
const num = (v: unknown): number | null => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const ok = (extra: Record<string, any> = {}): Result => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string, extra: Record<string, any> = {}): Result => ({ status, json: { success: false, error, ...extra } });
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const oneOf = <T extends string>(v: unknown, list: readonly T[], dflt: T): T => (list.includes(str(v, 40) as T) ? (str(v, 40) as T) : dflt);

const canManage = (ctx: AuthContext) => ctx.isCompanyAdmin || ctx.perms.includes('hrbp.manage');
const canView = (ctx: AuthContext) => canManage(ctx) || ctx.perms.includes('hrbp.view');

// ------------------------------------------------------------------ storage

async function listK(cid: string, kind: string): Promise<Item[]> {
  const s = await db().collection('hrbpItems').where('companyId', '==', cid).where('kind', '==', kind).get();
  return s.docs.map((d) => d.data() as Item);
}
async function getK(cid: string, id: string, kind: string): Promise<Item | null> {
  if (!id) return null;
  const s = await db().collection('hrbpItems').doc(id).get();
  const it = s.exists ? (s.data() as Item) : null;
  return it && it.companyId === cid && it.kind === kind ? it : null;
}
const putK = (it: Item) => db().collection('hrbpItems').doc(it.id).set(clean(it));
const newId = () => db().collection('hrbpItems').doc().id;

interface Ctx { ctx: AuthContext; cid: string; people: Person[]; byKey: Map<string, Person>; who: string }
async function load(ctx: AuthContext): Promise<Ctx> {
  const cid = ctx.companyId!;
  const people = await loadPeople(cid);
  const byKey = new Map<string, Person>();
  for (const p of people) { byKey.set(p.uid, p); byKey.set(p.docId, p); }
  const me = byKey.get(ctx.uid);
  return { ctx, cid, people, byKey, who: me?.name || ctx.email };
}
/** Employees are given by either id; both are looked up in this company's people only. */
const person = (c: Ctx, id: unknown): Person | null => { const p = c.byKey.get(str(id, 100)); return p && p.active ? p : null; };
const nameOf = (c: Ctx, uid?: string) => (uid ? c.byKey.get(uid)?.name || '' : '');
const quarterOf = (d = today()) => `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
const isQuarter = (s: string) => /^\d{4}-Q[1-4]$/.test(s);

// ------------------------------------------------------------------ generic kinds

interface KindSpec {
  kind: string;
  /** Returns the fields to store, or an error. `prev` is the record being edited. */
  build: (b: any, c: Ctx, prev: Item | null) => { value?: Record<string, any>; error?: string };
  /** One record per this key (upsert) instead of always creating. */
  unique?: (v: Record<string, any>) => string;
  /** Adds computed fields when listing. */
  decorate?: (it: Item, c: Ctx) => Record<string, any>;
  read?: 'manage' | 'any';
  write?: 'manage';
}

const requirePerson = (c: Ctx, id: unknown): { p?: Person; error?: string } => { const p = person(c, id); return p ? { p } : { error: 'Choose an employee from your company.' }; };

const SPECS: Record<string, KindSpec> = {
  rule:{kind:'hrbpAssignment',unique:v=>`${v.businessUnitId}__${v.department.toLowerCase()}`,build:(b,c)=>{const hr=person(c,b.hrbpUid);if(!hr)return {error:'Choose an active HRBP.'};return {value:{businessUnitId:str(b.businessUnitId,100),department:str(b.department,80),hrbpUid:hr.uid,hrbpName:hr.name,active:b.active===true}};}},
  bu: {
    kind: 'businessUnit', unique: (v) => v.name.toLowerCase(),
    build: (b, c) => {
      const name = str(b.name, 80);
      if (!name) return { error: 'Give the business unit a name.' };
      const head = b.headUid ? person(c, b.headUid) : null;
      if (b.headUid && !head) return { error: 'The head must be an employee of your company.' };
      const dh = b.defaultHrbpUid ? person(c, b.defaultHrbpUid) : null;
      if (b.defaultHrbpUid && !dh) return { error: 'The default HRBP must be an employee of your company.' };
      return { value: { name, active:b.active!==false, headUid: head?.uid || '', headName: head?.name || '', defaultHrbpUid: dh?.uid || '', defaultHrbpName: dh?.name || '', description: str(b.description, 300) } };
    },
  },
  cost: {
    kind: 'costCentre', unique: (v) => v.code.toLowerCase(),
    build: (b, c) => {
      const code = str(b.code, 40), name = str(b.name, 100);
      if (!code || !name) return { error: 'Enter a cost centre code and name.' };
      const owner = b.ownerUid ? person(c, b.ownerUid) : null;
      if (b.ownerUid && !owner) return { error: 'The owner must be an active employee of your company.' };
      const budget = num(b.budget);
      if (budget !== null && budget < 0) return { error: 'Budget must not be negative.' };
      return { value: { code, name, ownerUid: owner?.uid || '', ownerName: owner?.name || '', budget, active: b.active !== false } };
    },
  },
  map: {
    kind: 'mapping', unique: (v) => v.employeeUid, read: 'manage',
    build: (b, c) => {
      const r = requirePerson(c, b.employeeUid);
      if (!r.p) return { error: r.error };
      const hr = b.hrbpUid ? person(c, b.hrbpUid) : null;
      if (b.hrbpUid && !hr) return { error: 'The HRBP must be an employee of your company.' };
      const alloc = cleanAllocations(b.clientAllocation);
      if (!alloc.value) return { error: alloc.error };
      const legacyBillable = b.billable === true || b.billable === 'true';
      if (!legacyBillable && alloc.value.some(a => a.billable === undefined)) return { error: 'Specify whether each allocation is billable.' };
      const allocations = alloc.value.map(a => ({ ...a, billable: a.billable ?? legacyBillable }));
      const summary = allocationSummary(allocations, legacyBillable);
      if (allocationPeak(allocations) > 100) return { error: 'Overlapping allocations cannot exceed 100 percent.' };
      const billable = allocations.some(a=>a.billable) || (!allocations.length && legacyBillable);
      return { value: {
        employeeUid: r.p.uid, employeeName: r.p.name, businessUnitId:str(b.businessUnitId,100),costCentreId:str(b.costCentreId,100),businessUnit: str(b.businessUnit, 80), costCentre: str(b.costCentre, 40), clientAllocation: allocations, billable, billablePercent: summary.billablePercent,
        hrbpUid: hr?.uid || '', hrbpName: hr?.name || '', employmentStatus: oneOf(b.employmentStatus, ['PROBATION', 'CONFIRMED', 'NOTICE', 'CONTRACT', 'EXITED'] as const, 'CONFIRMED'),
        managerUid: b.managerUid ? person(c, b.managerUid)?.uid || '' : '', notes: str(b.notes, 500), draft: false,
      } };
    },
  },
  pos: {
    kind: 'position', read: 'any',
    build: (b, c) => {
      const title = str(b.title, 100);
      if (!title) return { error: 'Give the position a title.' };
      const rt = b.reportsToUid ? person(c, b.reportsToUid) : null;
      if (b.reportsToUid && !rt) return { error: 'The manager must be an employee of your company.' };
      const status = oneOf(b.status, ['VACANT', 'FILLED', 'APPROVED_VACANCY', 'ON_HOLD', 'PLANNED', 'CLOSED'] as const, 'VACANT');
      const inc = status === 'FILLED' && b.incumbentUid ? person(c, b.incumbentUid) : null;
      if (status === 'FILLED' && !inc) return { error: 'The person in the role must be an employee of your company.' };
      return { value: {
        title, department: str(b.department, 80), businessUnit: str(b.businessUnit, 80), reportsToPositionId:str(b.reportsToPositionId,100),grade:str(b.grade,40),criticalReason:str(b.criticalReason,300), reviewRequired:false, reportsToUid: rt?.uid || '', reportsToName: rt?.name || '',
        critical: b.critical === true || b.critical === 'true', status, incumbentUid: inc?.uid || '', incumbentName: inc?.name || '',
        requisitionRef: str(b.requisitionRef, 60), notes: str(b.notes, 500),
      } };
    },
  },
  talent: {
    kind: 'talentReview', unique: (v) => `${v.employeeUid}__${v.quarter}`, read: 'manage',
    build: (b, c) => {
      const r = requirePerson(c, b.employeeUid);
      if (!r.p) return { error: r.error };
      const quarter = str(b.quarter, 10) || quarterOf();
      if (!isQuarter(quarter)) return { error: 'Quarter must look like 2026-Q4.' };
      const performance = num(b.performance), potential = num(b.potential);
      if (!nineBox(performance as number, potential as number)) return { error: 'Rate performance and potential from 1 (low) to 3 (high).' };
      return { value: { employeeUid: r.p.uid, employeeName: r.p.name, quarter, performance, potential, flightRisk: oneOf(b.flightRisk, ['LOW', 'MEDIUM', 'HIGH'] as const, 'LOW'), readiness: str(b.readiness, 60), notes: str(b.notes, 1500) } };
    },
    decorate: (it) => ({ box: nineBox(it.performance, it.potential) }),
  },
  kpi: {
    kind: 'kpi', read: 'manage',
    build: (b, c, prev) => {
      const scope = oneOf(b.scope, ['EMPLOYEE', 'DEPARTMENT'] as const, 'EMPLOYEE');
      let owner: Record<string, any> = {};
      if (scope === 'EMPLOYEE') {
        const r = requirePerson(c, b.employeeUid);
        if (!r.p) return { error: r.error };
        owner = { employeeUid: r.p.uid, employeeName: r.p.name, department: r.p.department };
      } else {
        const d = str(b.department, 80);
        if (!d) return { error: 'Choose a department.' };
        owner = { employeeUid: '', employeeName: '', department: d };
      }
      const name = str(b.name, 120);
      const target = num(b.target);
      if (!name) return { error: 'Name the KPI.' };
      if (target === null || target <= 0) return { error: 'Target must be a number above zero.' };
      const actual = b.actual === undefined ? prev?.actual ?? null : num(b.actual);
      if (actual !== null && actual < 0) return { error: 'Actual cannot be negative.' };
      const period = str(b.period, 10) || quarterOf();
      const measurementMode=oneOf(b.measurementMode,['MANUAL','VERIFIED_COUNT'] as const,'MANUAL');
      const weight=num(b.weight)??1;if(weight<=0||weight>100)return {error:'Weight must be greater than zero and at most 100.'};
      const pmTargetRef=str(b.pmTargetRef,260);
      if(measurementMode==='VERIFIED_COUNT'&&(scope!=='EMPLOYEE'||!pmTargetRef||!isQuarter(period)))return {error:'Select an employee, approved PM target and quarter for evidence counting.'};
      return { value: { scope, ...owner, name, unit: str(b.unit, 20), direction: oneOf(b.direction, ['HIGHER', 'LOWER'] as const, 'HIGHER'), target, actual:measurementMode==='VERIFIED_COUNT'?null:actual, period,measurementMode,pmTargetRef:measurementMode==='VERIFIED_COUNT'?pmTargetRef:'',weight,updatedAt: nowIso() } };
    },
    decorate: (it) => { const a = kpiAttainment(it.target, it.actual, it.direction); return { attainment: a, status: kpiStatus(a) }; },
  },
  need: {
    kind: 'trainingNeed', read: 'manage',
    build: (b, c) => {
      const r = requirePerson(c, b.employeeUid);
      if (!r.p) return { error: r.error };
      const skill = str(b.skill, 120);
      if (!skill) return { error: 'Name the skill or topic.' };
      return { value: { employeeUid: r.p.uid, employeeName: r.p.name, skill, source: oneOf(b.source, ['REVIEW', 'MANAGER', 'SELF', 'PIP', 'OTHER'] as const, 'MANAGER'), priority: oneOf(b.priority, ['LOW', 'MEDIUM', 'HIGH'] as const, 'MEDIUM'), status: oneOf(b.status, ['OPEN', 'PLANNED', 'DONE'] as const, 'OPEN'), notes: str(b.notes, 500) } };
    },
  },
  path: {
    kind: 'learningPath', read: 'any',
    build: (b) => {
      const name = str(b.name, 120);
      if (!name) return { error: 'Name the learning path.' };
      const steps = (Array.isArray(b.steps) ? b.steps : []).slice(0, 20).map((s: any) => ({ title: str(s?.title, 120), type: oneOf(s?.type, ['COURSE', 'READING', 'PROJECT', 'CERTIFICATION'] as const, 'COURSE'), hours: Math.max(0, Math.min(500, num(s?.hours) ?? 0)) }));
      if (!steps.length || steps.some((s: any) => !s.title)) return { error: 'Add at least one step, and give every step a title.' };
      return { value: { name, role: str(b.role, 80), steps } };
    },
  },
  cert: {
    kind: 'cert', read: 'manage',
    build: (b, c) => {
      const r = requirePerson(c, b.employeeUid);
      if (!r.p) return { error: r.error };
      const name = str(b.name, 120);
      if (!name) return { error: 'Name the certificate or compliance item.' };
      const issuedOn = str(b.issuedOn, 10), expiresOn = str(b.expiresOn, 10);
      if ((issuedOn && !isDate(issuedOn)) || (expiresOn && !isDate(expiresOn))) return { error: 'Dates must look like 2026-12-31.' };
      if (issuedOn && expiresOn && expiresOn < issuedOn) return { error: 'The expiry date is before the issue date.' };
      return { value: { employeeUid: r.p.uid, employeeName: r.p.name, name, issuer: str(b.issuer, 120), issuedOn, expiresOn, mandatory: b.mandatory === true || b.mandatory === 'true' } };
    },
    decorate: (it) => ({ status: certStatus(it.expiresOn, today()) }),
  },
  retention: {
    kind: 'retention', unique: (v) => v.employeeUid, read: 'manage',
    build: (b, c) => {
      const r = requirePerson(c, b.employeeUid);
      if (!r.p) return { error: r.error };
      const owner = b.ownerUid ? person(c, b.ownerUid) : null;
      const review = str(b.reviewOn, 10);
      if (review && !isDate(review)) return { error: 'Review date must look like 2026-12-31.' };
      return { value: { employeeUid: r.p.uid, employeeName: r.p.name, risk: oneOf(b.risk, ['LOW', 'MEDIUM', 'HIGH'] as const, 'MEDIUM'), reasons: str(b.reasons, 800), actions: str(b.actions, 1500), ownerUid: owner?.uid || '', ownerName: owner?.name || '', status: oneOf(b.status, ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'LEFT'] as const, 'OPEN'), reviewOn: review } };
    },
  },
  succ: {
    kind: 'succession', unique: (v) => v.role.toLowerCase(), read: 'manage',
    build: (b, c) => {
      const role = str(b.role, 100);
      if (!role) return { error: 'Name the role.' };
      const inc = b.incumbentUid ? person(c, b.incumbentUid) : null;
      const successors: { employeeUid: string; employeeName: string; readiness: Readiness }[] = [];
      for (const s of (Array.isArray(b.successors) ? b.successors : []).slice(0, 5)) {
        const p = person(c, s?.employeeUid);
        if (!p) return { error: 'Every successor must be an employee of your company.' };
        if (inc && p.uid === inc.uid) return { error: 'A person cannot be their own successor.' };
        if (successors.some((x) => x.employeeUid === p.uid)) return { error: `${p.name} is listed twice.` };
        successors.push({ employeeUid: p.uid, employeeName: p.name, readiness: oneOf(s?.readiness, ['READY_NOW', 'ONE_TO_TWO_YEARS', 'THREE_PLUS_YEARS'] as const, 'THREE_PLUS_YEARS') });
      }
      return { value: { role, incumbentUid: inc?.uid || '', incumbentName: inc?.name || '', critical: b.critical === true || b.critical === 'true', successors, notes: str(b.notes, 800) } };
    },
    decorate: (it) => ({ gap: successionGap({ critical: !!it.critical, successors: it.successors || [] }) }),
  },
  well: {
    kind: 'wellness', read: 'any',
    build: (b, _c, prev) => {
      const title = str(b.title, 120);
      if (!title) return { error: 'Give the program a title.' };
      const date = str(b.date, 10);
      if (date && !isDate(date)) return { error: 'Date must look like 2026-12-31.' };
      return { value: { title, type: oneOf(b.type, ['EVENT', 'PROGRAM', 'CHALLENGE'] as const, 'EVENT'), date, description: str(b.description, 800), active: b.active !== false, participants: prev?.participants || [] } };
    },
  },
};

async function genericList(spec: KindSpec, c: Ctx, q: any): Promise<Result> {
  let items = await listK(c.cid, spec.kind);
  if (q.employeeUid) { const p = person(c, q.employeeUid) || c.byKey.get(str(q.employeeUid, 100)); items = items.filter((i) => i.employeeUid === p?.uid); }
  if (q.quarter) items = items.filter((i) => i.quarter === String(q.quarter));
  const evidence=spec.kind==='kpi'?(await goalCheckins(c.cid)).rows:[];
  const out = items.map((i) => {const v=spec.kind==='kpi'?{...i,actual:kpiActual(i,evidence)}:i;return {...v,...(spec.decorate?spec.decorate(v,c):{})};});
  // Wellness: a person sees whether they joined, never who else did.
  if (spec.kind === 'wellness') {
    const m = canManage(c.ctx);
    return ok({ items: out.map(({ participants, ...r }: any) => ({ ...r, joined: (participants || []).includes(c.ctx.uid), participantCount: (participants || []).length, ...(m ? { participants } : {}) })) });
  }
  return ok({ items: out.sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))) });
}

async function genericSave(spec: KindSpec, c: Ctx, b: any, approval?: Item): Promise<Result> {
  const governed=['mapping','position','businessUnit','costCentre','hrbpAssignment','kpi'].includes(spec.kind);
  const guard=db().collection('hrbpItems').doc(c.cid+'__hrbp_revision');
  const guardBefore=governed?await guard.get():null;
  const policy=governed?await governancePolicy(c.cid):null;
  const prev = b.id ? await getK(c.cid, str(b.id, 100), spec.kind) : null;
  if (b.id && !prev) return fail(404, 'Not found.');
  const built = spec.build(b, c, prev);
  if (!built.value) return fail(400, built.error || 'Not valid.');
  if (spec.kind === 'position' && built.value.status === 'FILLED') {
    const occupied = (await listK(c.cid, 'position')).find(x => x.id !== prev?.id && x.status === 'FILLED' && x.incumbentUid === built.value!.incumbentUid);
    if (occupied) return fail(409, 'This employee already occupies a filled position. Vacate or transfer that position first.');
    if (built.value.incumbentUid === built.value.reportsToUid) return fail(400, 'A position cannot report to its own incumbent.');
  }
  if(spec.kind==='mapping'){
    const v=built.value,units=await listK(c.cid,'businessUnit'),costs=await listK(c.cid,'costCentre');
    const unit=v.businessUnitId?units.find(x=>x.id===v.businessUnitId):units.find(x=>String(x.name).toLowerCase()===String(v.businessUnit).toLowerCase());
    const cost=v.costCentreId?costs.find(x=>x.id===v.costCentreId):costs.find(x=>String(x.code).toLowerCase()===String(v.costCentre).toLowerCase());
    if(v.businessUnitId&&!unit||v.costCentreId&&(!cost||cost.active===false))return fail(400,'Choose valid company masters.');
    if(unit){v.businessUnitId=unit.id;v.businessUnit=unit.name;}
    if(cost){v.costCentreId=cost.id;v.costCentre=cost.code;}
    const employee=person(c,v.employeeUid)!;v.department=employee.department;v.designation=employee.title;
    if(!v.hrbpUid){
      const rules=(await listK(c.cid,'hrbpAssignment')).filter(x=>x.active&&(!x.businessUnitId||x.businessUnitId===v.businessUnitId)&&(!x.department||x.department.toLowerCase()===employee.department.toLowerCase())).sort((a,b)=>Number(!!b.businessUnitId)*2+Number(!!b.department)-Number(!!a.businessUnitId)*2-Number(!!a.department));
      const hr=person(c,rules[0]?.hrbpUid||unit?.defaultHrbpUid);if(hr){v.hrbpUid=hr.uid;v.hrbpName=hr.name;}
    }
    if(policy?.enabled&&v.employmentStatus==='EXITED'&&prev?.employmentStatus!=='EXITED')return fail(400,'Complete the employee exit in People first.');
    if(policy?.enabled&&prev?.employmentStatus==='EXITED'&&v.employmentStatus!=='EXITED')return fail(400,'An exited employee cannot be reactivated through HRBP.');
    if(policy?.enabled&&(!unit||unit.active===false||!cost||cost.active===false||!v.hrbpUid))return fail(400,'Business unit, active cost centre and HRBP are required.');
  }
  if(spec.kind==='kpi'&&built.value.measurementMode==='VERIFIED_COUNT'){
    const [kind,goalId,...rest]=String(built.value.pmTargetRef).split('|');
    if(kind!=='goal'||!goalId||rest.length)return fail(400,'Select a Performance goal.');
    const doc=await db().collection('perfGoals').doc(goalId).get(),goal=doc.data() as any;
    if(!goal||goal.companyId!==c.cid||goal.scope!=='INDIVIDUAL'||goal.ownerUid!==built.value.employeeUid)return fail(400,'Select a Performance goal belonging to this employee.');
    built.value.pmGoalId=goalId;delete built.value.pmPlanId;delete built.value.pmKpiId;
  }
  if(spec.kind==='hrbpAssignment'&&built.value.businessUnitId&&!(await getK(c.cid,built.value.businessUnitId,'businessUnit')))return fail(400,'Invalid business unit.');
  if(policy?.enabled&&spec.kind==='position'&&built.value.status==='FILLED'&&(await listK(c.cid,'mapping')).some(x=>x.employeeUid===built.value!.incumbentUid&&x.employmentStatus==='EXITED'))return fail(400,'An exited employee cannot occupy a position.');
  if(spec.kind==='position'&&built.value.reportsToPositionId){
    const by=new Map((await listK(c.cid,'position')).map(x=>[x.id,x]));
    let parent=built.value.reportsToPositionId;const seen=new Set<string>(prev?[prev.id]:[]);
    while(parent){if(seen.has(parent))return fail(409,'Circular position reporting is not allowed.');seen.add(parent);const x=by.get(parent);if(!x||x.status==='CLOSED')return fail(400,'Choose an open parent position in this company.');parent=x.reportsToPositionId||'';}
  }
  // A mapping saved without an HRBP gets its business unit's default HRBP, when the unit has one.
  if (spec.kind === 'mapping' && !built.value.hrbpUid && built.value.businessUnit) {
    const unit = (await listK(c.cid, 'businessUnit')).find((u) => String(u.name).toLowerCase() === String(built.value!.businessUnit).toLowerCase());
    const dh = unit?.defaultHrbpUid ? person(c, unit.defaultHrbpUid) : null;
    if (dh) { built.value.hrbpUid = dh.uid; built.value.hrbpName = dh.name; }
  }
  let existing = prev;
  if (!existing && spec.unique) {
    const key = spec.unique(built.value);
    existing = (await listK(c.cid, spec.kind)).find((i) => spec.unique!(i as any) === key) || null;
  }
  const it: Item = { ...(existing || {}), ...built.value, id: existing?.id || (spec.kind==='mapping'?c.cid+'__hrbp_mapping__'+built.value.employeeUid:newId()), companyId: c.cid, kind: spec.kind, createdAt: existing?.createdAt || nowIso(), createdBy: existing?.createdBy || c.who, updatedAt: nowIso(), updatedBy: c.who };
  if(governed){
    const col=db().collection('hrbpItems'),revision=JSON.stringify(existing||null);
    if(approval&&approval.before!==revision)return fail(409,'Record changed after submission. Reject and resubmit.');
    if(policy?.enabled&&!approval){const id=newId();await putK({id,companyId:c.cid,kind:'hrbpApproval',status:'PENDING',recordKind:spec.kind,body:clean({...b,id:existing?.id}),before:revision,summary:String(it.employeeName||it.title||it.name||it.code||it.hrbpName||spec.kind),proposed:it,submittedBy:c.ctx.uid,submittedName:c.who,createdAt:nowIso()});return ok({pending:true,requestId:id,item:it});}
    const auditId=newId();
    const result=await (db() as any).runTransaction(async(tx:any)=>{
      const lock=await tx.get(guard),current=await tx.get(col.doc(it.id)),req=approval?await tx.get(col.doc(approval.id)):null;
      if(JSON.stringify(lock.data()||null)!==JSON.stringify(guardBefore?.data()||null)||JSON.stringify(current.data()||null)!==revision)return fail(409,'Concurrent change detected. Reload and retry.');
      if(approval&&(!req?.exists||req.data().status!=='PENDING'||req.data().submittedBy===c.ctx.uid))return fail(409,'Approval is no longer pending or was submitted by you.');
      const applied={...it,...(approval?{approvedBy:c.ctx.uid,approvedAt:nowIso()}: {})};
      tx.set(col.doc(it.id),clean(applied));
      tx.set(col.doc(auditId),clean({id:auditId,companyId:c.cid,kind:'hrbpHistory',recordKind:spec.kind,recordId:it.id,effectiveDate:today(),before:existing||null,after:applied,actor:c.ctx.uid,actorName:c.who,createdAt:nowIso()}));
      if(approval)tx.set(col.doc(approval.id),clean({...approval,status:'APPROVED',decidedBy:c.ctx.uid,decidedAt:nowIso(),recordId:it.id}));
      tx.set(guard,{id:guard.id,companyId:c.cid,kind:'hrbpRevision',version:auditId});return ok();
    },{requireAtomic:!!policy?.enabled});
    if(result.status!==200)return result;
  }else await putK(it);
  const shown=spec.kind==='kpi'?{...it,actual:kpiActual(it,(await goalCheckins(c.cid)).rows)}:it;
  return ok({ item: { ...shown, ...(spec.decorate ? spec.decorate(shown, c) : {}) } });
}

async function genericDelete(spec: KindSpec, c: Ctx, b: any): Promise<Result> {
  const it = await getK(c.cid, str(b.id, 100), spec.kind);
  if (!it) return fail(404, 'Not found.');
  if (['position','costCentre','businessUnit','hrbpAssignment'].includes(spec.kind)||(['mapping','kpi'].includes(spec.kind)&&(await governancePolicy(c.cid))?.enabled)) return fail(409, 'Keep the record for history. Close the position or deactivate the cost centre instead.');
  await db().collection('hrbpItems').doc(it.id).delete();
  return ok();
}

// ------------------------------------------------------------------ transfers

async function transferList(c: Ctx): Promise<Result> {
  return ok({ items: (await listK(c.cid, 'transfer')).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 100) });
}

/**
 * Moves someone to another department, business unit or manager. The employee record, reporting line and HRBP mapping
 * are all updated here, so the org chart and headcount follow without a second edit.
 */
async function transferSave(c: Ctx, b: any, approval?:Item, executionDay=today()): Promise<Result> {
  const policy=await governancePolicy(c.cid),col=db().collection('hrbpItems'),guard=col.doc(c.cid+'__hrbp_revision'),guardBefore=policy?.enabled?await guard.get():null;
  const p = person(c, b.employeeUid);
  if (!p) return fail(400, 'Choose an employee from your company.');
  const profiles = await loadProfiles(c.cid);
  const prof = profiles.get(p.uid);
  const maps = await mappingsByUid(c.cid);
  const m = maps.get(p.uid);
  const department = str(b.department, 80);
  const businessUnit = str(b.businessUnit, 80);
  const newMgr = b.managerUid ? person(c, b.managerUid) : null;
  if (b.managerUid && !newMgr) return fail(400, 'The new manager must be an employee of your company.');
  const effectiveDate = str(b.effectiveDate, 10) || today();
  if (!isDate(effectiveDate)) return fail(400, 'Enter the effective date as a real date.');
  if (effectiveDate > executionDay && !policy?.enabled) return fail(400, 'Enable controlled HRBP to schedule a future transfer.');
  if (!Number.isFinite(Date.parse(effectiveDate+'T00:00:00Z')) || new Date(effectiveDate+'T00:00:00Z').toISOString().slice(0,10)!==effectiveDate) return fail(400,'Enter a valid calendar date.');
  const reason = str(b.reason, 300);
  if (!reason) return fail(400, 'Say why the person is being moved.');
  const changesDept = !!department && department !== p.department;
  const changesBu = !!businessUnit && businessUnit !== (m?.businessUnit || '');
  const changesMgr = !!newMgr && newMgr.uid !== (prof?.managerUid || '');
  if (!changesDept && !changesBu && !changesMgr) return fail(400, 'Nothing is changing. Choose a new department, business unit or manager.');
  if (changesMgr) {
    const org = c.people.map((x) => ({ uid: x.uid, name: x.name, managerUid: profiles.get(x.uid)?.managerUid || '' }));
    if (wouldCycle(org, p.uid, newMgr!.uid)) return fail(409, 'That would make a reporting loop (someone would end up reporting to themselves).');
  }

  if(policy?.enabled){
    if(!m||m.draft||m.employmentStatus==='EXITED')return fail(400,'Complete active employee business mapping first.');
    if(changesDept&&!newMgr&&prof?.managerManual!==true)return fail(400,'Select the reporting manager for the new department.');
    const unit=changesBu?(await listK(c.cid,'businessUnit')).find(x=>x.active!==false&&String(x.name).toLowerCase()===businessUnit.toLowerCase()):null;
    if(changesBu&&!unit)return fail(400,'Select an active business unit.');
    const managerNow=newMgr?.uid||prof?.managerUid||'';
    const it:Item={id:newId(),companyId:c.cid,kind:'transfer',employeeUid:p.uid,employeeName:p.name,effectiveDate,reason,createdAt:nowIso(),createdBy:c.who,from:{department:p.department,businessUnit:m.businessUnit||'',managerName:nameOf(c,prof?.managerUid)},to:{department:changesDept?department:p.department,businessUnit:changesBu?unit!.name:m.businessUnit||'',managerName:nameOf(c,managerNow)}};
    const before=JSON.stringify({department:p.department,managerUid:prof?.managerUid||'',mapping:m});
    if(approval&&approval.before!==before)return fail(409,'Employee mapping or reporting changed; reject and resubmit.');
    if(!approval){const id=newId();await putK({id,companyId:c.cid,kind:'hrbpApproval',recordKind:'transfer',status:'PENDING',body:clean(b),before,proposed:it,summary:p.name,submittedBy:c.ctx.uid,submittedName:c.who,createdAt:nowIso()});return ok({pending:true,requestId:id,item:it});}
    if(effectiveDate>executionDay){
      const reqRef=col.doc(approval.id);
      return (db() as any).runTransaction(async(tx:any)=>{const s=await tx.get(reqRef),x=s.data();if(!x||x.companyId!==c.cid||x.status!=='PENDING'||x.submittedBy===c.ctx.uid)return fail(409,'Request changed.');tx.set(reqRef,clean({...x,status:'SCHEDULED',decidedBy:c.ctx.uid,decidedName:c.who,decidedAt:nowIso(),effectiveDate,attempts:0}));return ok({scheduled:true,effectiveDate});},{requireAtomic:true});
    }
    const empRef=db().collection('employees').doc(p.docId),profRef=db().collection('leaveProfiles').doc(profileId(c.cid,p.uid)),mapRef=col.doc(m.id),reqRef=col.doc(approval.id),audit=col.doc();
    const occupied=(await listK(c.cid,'position')).filter(x=>x.status==='FILLED'&&x.incumbentUid===p.uid);
    const posRefs=occupied.map(x=>col.doc(x.id));
    return (db() as any).runTransaction(async(tx:any)=>{
      const lock=await tx.get(guard),emp=await tx.get(empRef),profile=await tx.get(profRef),mapping=await tx.get(mapRef),req=await tx.get(reqRef);
      const ps=await Promise.all(posRefs.map(ref=>tx.get(ref)));
      if(JSON.stringify(lock.data()||null)!==JSON.stringify(guardBefore?.data()||null)||JSON.stringify(mapping.data()||null)!==JSON.stringify(m)||!emp.exists||emp.data().companyId!==c.cid||String(emp.data().departmentName||'')!==p.department||String(profile.data()?.managerUid||'')!==(prof?.managerUid||'')||(approval.status==='SCHEDULED'?(req.data()?.status!=='SCHEDULED'||req.data()?.decidedBy!==c.ctx.uid):req.data()?.status!=='PENDING')||req.data()?.submittedBy===c.ctx.uid)return fail(409,'Concurrent change detected; reload and review.');
      if(changesDept)tx.update(empRef,{departmentName:department});
      if(newMgr)tx.set(profRef,clean({...profile.data(),uid:p.uid,companyId:c.cid,managerUid:newMgr.uid,managerManual:true,updatedAt:nowIso()}));
      const next={...m,department:it.to.department,managerUid:managerNow,businessUnit:it.to.businessUnit,...(unit?{businessUnitId:unit.id}:{}),updatedBy:c.who,updatedAt:nowIso()};
      tx.set(mapRef,clean(next));tx.set(col.doc(it.id),clean({...it,approvedBy:c.ctx.uid,approvalId:approval.id}));
      for(let i=0;i<ps.length;i++){const x=ps[i].data();if(x?.companyId===c.cid&&x.incumbentUid===p.uid)tx.set(posRefs[i],clean({...x,reviewRequired:true,vacancyReason:'Approved transfer: reconcile position and reporting links',updatedAt:nowIso(),updatedBy:c.who}));}
      tx.set(reqRef,clean({...approval,status:'APPROVED',recordId:it.id,decidedBy:c.ctx.uid,decidedAt:approval.decidedAt||nowIso(),executedAt:nowIso(),executedBy:approval.status==='SCHEDULED'?'System':c.ctx.uid}));
      tx.set(audit,clean({id:audit.id,companyId:c.cid,kind:'hrbpHistory',recordKind:'transfer',recordId:it.id,effectiveDate,before:m,after:next,actor:c.ctx.uid,actorName:c.who,createdAt:nowIso()}));
      tx.set(guard,{id:guard.id,companyId:c.cid,kind:'hrbpRevision',version:audit.id});return ok({item:it});
    },{requireAtomic:true});
  }
  if (changesDept) await db().collection('employees').doc(p.docId).update({ departmentName: department });
  if (changesMgr) {
    // A manager picked by hand sticks and is not overridden by the department head.
    await db().collection('leaveProfiles').doc(profileId(c.cid, p.uid)).set(clean({ ...(prof || { uid: p.uid }), uid: p.uid, managerUid: newMgr!.uid, managerManual: true, companyId: c.cid, updatedAt: nowIso() }));
  } else if (changesDept && prof && prof.managerManual !== true) {
    await syncDepartmentManagers(c.cid, { uids: [p.uid] });
  }
  const managerNow = changesMgr ? newMgr!.uid : (await loadProfiles(c.cid)).get(p.uid)?.managerUid || '';
  const base: Item = m || { id: newId(), companyId: c.cid, kind: 'mapping', employeeUid: p.uid, employeeName: p.name, businessUnit: '', costCentre: '', clientAllocation: [], billable: false, hrbpUid: '', hrbpName: '', employmentStatus: 'CONFIRMED', notes: '', draft: true, createdAt: nowIso(), createdBy: c.who };
  await putK({ ...base, businessUnit: changesBu ? businessUnit : base.businessUnit, managerUid: managerNow, updatedAt: nowIso(), updatedBy: c.who });

  const it: Item = {
    id: newId(), companyId: c.cid, kind: 'transfer', employeeUid: p.uid, employeeName: p.name, effectiveDate, reason, createdAt: nowIso(), createdBy: c.who,
    from: { department: p.department, businessUnit: m?.businessUnit || '', managerName: nameOf(c, prof?.managerUid) },
    to: { department: changesDept ? department : p.department, businessUnit: changesBu ? businessUnit : m?.businessUnit || '', managerName: nameOf(c, managerNow) },
  };
  await putK(it);
  return ok({ item: it });
}

// ------------------------------------------------------------------ PIP workflow

const PIP_NOTIFY = 'Performance improvement plan';

async function pipList(c: Ctx, q: any): Promise<Result> {
  let items = await listK(c.cid, 'pip');
  if (q.employeeUid) items = items.filter((i) => i.employeeUid === String(q.employeeUid));
  return ok({ items: items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))) });
}

async function pipSave(c: Ctx, b: any): Promise<Result> {
  const prev = b.id ? await getK(c.cid, str(b.id, 100), 'pip') : null;
  if (b.id && !prev) return fail(404, 'Plan not found.');
  if (prev && prev.status !== 'DRAFT') return fail(409, 'Only a draft plan can be edited. Use check-ins and extensions for a running plan.');
  const p = prev ? person(c, prev.employeeUid) : person(c, b.employeeUid);
  if (!p) return fail(400, 'Choose an employee from your company.');
  const goals = (Array.isArray(b.goals) ? b.goals : []).map((g: any) => ({ text: str(g?.text, 300), dueOn: str(g?.dueOn, 10), done: false }));
  const plan = { startOn: str(b.startOn, 10), endOn: str(b.endOn, 10), reason: str(b.reason, 1500), goals };
  const err = validatePipPlan(plan);
  if (err) return fail(400, err);
  if (!prev && (await listK(c.cid, 'pip')).some((i) => i.employeeUid === p.uid && !PIP_FINAL.includes(i.status))) return fail(409, `${p.name} already has an open improvement plan.`);
  const mgr = (await loadProfiles(c.cid)).get(p.uid)?.managerUid || '';
  const it: Item = {
    ...(prev || {}), id: prev?.id || newId(), companyId: c.cid, kind: 'pip', employeeUid: p.uid, employeeName: p.name, managerUid: mgr, managerName: nameOf(c, mgr), ...plan,
    status: 'DRAFT', checkins: prev?.checkins || [], events: [...(prev?.events || []), { at: nowIso(), by: c.who, action: prev ? 'Edited draft' : 'Created draft' }],
    createdAt: prev?.createdAt || nowIso(), updatedAt: nowIso(),
  };
  await putK(it);
  return ok({ item: it });
}

async function pipAct(c: Ctx, b: any): Promise<Result> {
  const id = str(b.id, 100);
  const action = str(b.action, 20) as PipAction;
  const note = str(b.note, 1500);
  if (['fail', 'cancel', 'extend', 'complete'].includes(action) && !note) return fail(400, 'Add a note explaining the decision.');
  if (action === 'extend' && (!isDate(str(b.endOn, 10)))) return fail(400, 'Give the new end date.');
  const ref = db().collection('hrbpItems').doc(id);
  const res = await db().runTransaction(async (tx: any) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? (snap.data() as Item) : null;
    if (!cur || cur.companyId !== c.cid || cur.kind !== 'pip') return { err: fail(404, 'Plan not found.') };
    const t = pipTransition(cur.status as PipStatus, action);
    if (!t.ok) return { err: fail(409, t.error || 'Not allowed.') };
    const next: Item = { ...cur, events: [...cur.events, { at: nowIso(), by: c.who, action, note }], updatedAt: nowIso() };
    if (t.to) next.status = t.to;
    if (action === 'checkin') {
      const rating = num(b.rating);
      if (rating !== null && (rating < 1 || rating > 5)) return { err: fail(400, 'Rating must be 1 to 5.') };
      if (!note) return { err: fail(400, 'Add a note for the check-in.') };
      const doneIdx: number[] = Array.isArray(b.goalsDone) ? b.goalsDone.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n < cur.goals.length) : [];
      next.goals = cur.goals.map((g: any, i: number) => ({ ...g, done: doneIdx.includes(i) ? true : g.done }));
      next.checkins = [...cur.checkins, { at: nowIso(), by: c.who, note, rating }];
    }
    if (action === 'extend') {
      if (str(b.endOn, 10) <= cur.endOn) return { err: fail(400, 'The new end date must be after the current one.') };
      if ((new Date(str(b.endOn, 10)).getTime() - new Date(cur.startOn).getTime()) / 86400000 > 180) return { err: fail(400, 'A plan cannot run beyond 180 days in total.') };
      next.endOn = str(b.endOn, 10);
    }
    if (action === 'complete' && next.goals.some((g: any) => !g.done) && !b.confirmIncomplete) return { err: fail(409, 'Some goals are not marked done. Confirm to complete anyway.', { needsConfirm: true }) };
    tx.set(ref, clean(next));
    return { next };
  });
  if ('err' in res && res.err) return res.err;
  const next = (res as { next: Item }).next;
  if (action === 'start') {
    const emp = c.byKey.get(next.employeeUid);
    const mgr = c.byKey.get(next.managerUid);
    await notify(c.cid, [emp?.email || '', mgr?.email || ''], `${PIP_NOTIFY} started`, `Hello,\n\nA performance improvement plan has started for ${next.employeeName} (${next.startOn} to ${next.endOn}).\nReason: ${next.reason}\n\nGoals:\n${next.goals.map((g: any) => `- ${g.text}${g.dueOn ? ` (by ${g.dueOn})` : ''}`).join('\n')}\n\nThe plan is a support structure with regular check-ins. Please speak to your HR business partner with any questions.`);
  }
  return ok({ item: next });
}

// ------------------------------------------------------------------ surveys (anonymous)

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 24);

async function surveyList(c: Ctx): Promise<Result> {
  const surveys = await listK(c.cid, 'survey');
  const mine = new Set((await db().collection('hrbpItems').where('companyId', '==', c.cid).where('kind', '==', 'surveyDone').get()).docs.filter((d) => d.get('uidHash') === hash(`${c.cid}:${c.ctx.uid}`)).map((d) => d.get('surveyId')));
  const manage = canManage(c.ctx);
  const rows = surveys.filter((s) => manage || s.status === 'OPEN').map((s) => ({ id: s.id, title: s.title, status: s.status, questions: s.questions, closesOn: s.closesOn || '', createdAt: s.createdAt, answered: mine.has(s.id) }));
  return ok({ items: rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) });
}

async function surveySave(c: Ctx, b: any): Promise<Result> {
  const title = str(b.title, 120);
  if (!title) return fail(400, 'Give the survey a title.');
  const qs: SurveyQuestion[] = (Array.isArray(b.questions) ? b.questions : []).slice(0, 15).map((q: any, i: number) => ({ id: `q${i + 1}`, text: str(q?.text, 200), type: q?.type === 'text' ? 'text' : 'scale' }));
  if (!qs.length || qs.some((q) => !q.text)) return fail(400, 'Add at least one question, and write every question.');
  const closesOn = str(b.closesOn, 10);
  if (closesOn && !isDate(closesOn)) return fail(400, 'Closing date must look like 2026-12-31.');
  const it: Item = { id: newId(), companyId: c.cid, kind: 'survey', title, questions: qs, closesOn, status: 'OPEN', createdAt: nowIso(), createdBy: c.who };
  await putK(it);
  // Everyone in the company is asked to answer. Failures to send never undo the survey.
  const emails = c.people.filter((p) => p.active && p.email).map((p) => p.email);
  await notify(c.cid, emails, `New pulse survey: ${title}`, `Hello,\n\nA short pulse survey is open: "${title}".\n\nYou can answer it in HR Business Partner > Pulse surveys. It is anonymous: your name is never stored with your answers.${closesOn ? `\n\nIt closes on ${closesOn}.` : ''}\n\nThank you.`).catch(() => undefined);
  return ok({ item: it, notified: emails.length });
}

async function surveyClose(c: Ctx, b: any): Promise<Result> {
  const s = await getK(c.cid, str(b.id, 100), 'survey');
  if (!s) return fail(404, 'Survey not found.');
  await putK({ ...s, status: 'CLOSED', closedAt: nowIso() });
  return ok();
}

async function surveyRespond(c: Ctx, b: any): Promise<Result> {
  const s = await getK(c.cid, str(b.surveyId, 100), 'survey');
  if (!s || s.status !== 'OPEN') return fail(404, 'This survey is not open.');
  if (s.closesOn && s.closesOn < today()) return fail(409, 'This survey has closed.');
  const answers: Record<string, any> = {};
  for (const q of s.questions as SurveyQuestion[]) {
    const v = b.answers?.[q.id];
    if (q.type === 'scale') {
      const n = Number(v);
      if (v === undefined || v === '' || !Number.isInteger(n) || n < 1 || n > 5) return fail(400, `Answer "${q.text}" from 1 to 5.`);
      answers[q.id] = n;
    } else answers[q.id] = str(v, 1000);
  }
  // The marker says "this person answered"; the response itself carries no identity and only the day, not the time.
  const markerRef = db().collection('hrbpItems').doc(`${c.cid}__done__${s.id}__${hash(`${c.cid}:${c.ctx.uid}`)}`);
  const respRef = db().collection('hrbpItems').doc();
  const res = await db().runTransaction(async (tx: any) => {
    const m = await tx.get(markerRef);
    if (m.exists) return false;
    tx.set(markerRef, { id: markerRef.id, companyId: c.cid, kind: 'surveyDone', surveyId: s.id, uidHash: hash(`${c.cid}:${c.ctx.uid}`) });
    tx.set(respRef, { id: respRef.id, companyId: c.cid, kind: 'surveyResponse', surveyId: s.id, answers, day: today() });
    return true;
  });
  return res ? ok() : fail(409, 'You have already answered this survey.');
}

async function surveyResults(c: Ctx, q: any): Promise<Result> {
  const s = await getK(c.cid, str(q.surveyId, 100), 'survey');
  if (!s) return fail(404, 'Survey not found.');
  const snap = await db().collection('hrbpItems').where('companyId', '==', c.cid).where('kind', '==', 'surveyResponse').get();
  const responses = snap.docs.map((d) => d.data() as Item).filter((r) => r.surveyId === s.id).map((r) => ({ answers: r.answers }));
  const people = c.people.filter((p) => p.active).length;
  return ok({ survey: { id: s.id, title: s.title, status: s.status }, participation: { responses: responses.length, people, percent: people ? Math.round((responses.length / people) * 100) : 0 }, results: surveyAggregate(s.questions, responses) });
}

// ------------------------------------------------------------------ recognition and wellness

export const VALUES = ['Ownership', 'Teamwork', 'Customer first', 'Innovation', 'Integrity'] as const;

async function recogList(c: Ctx): Promise<Result> {
  const items = (await listK(c.cid, 'recognition')).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 60);
  return ok({ items, values: VALUES });
}

async function recogGive(c: Ctx, b: any): Promise<Result> {
  const to = person(c, b.toUid);
  if (!to) return fail(400, 'Choose a colleague.');
  if (to.uid === c.ctx.uid) return fail(400, 'You cannot recognise yourself.');
  const value = oneOf(b.value, VALUES, 'Teamwork');
  const message = str(b.message, 500);
  if (message.length < 10) return fail(400, 'Say what they did, in at least a sentence.');
  const day = today();
  const mine = (await listK(c.cid, 'recognition')).filter((r) => r.fromUid === c.ctx.uid && String(r.createdAt).slice(0, 10) === day);
  if (mine.length >= 5) return fail(429, 'You have given five recognitions today. Come back tomorrow.');
  const it: Item = { id: newId(), companyId: c.cid, kind: 'recognition', fromUid: c.ctx.uid, fromName: c.who, toUid: to.uid, toName: to.name, value, message, createdAt: nowIso() };
  await putK(it);
  await notify(c.cid, [to.email], `${c.who} recognised you`, `Hello ${to.name},\n\n${c.who} recognised you for "${value}":\n\n${message}\n\nWell done!`);
  return ok({ item: it });
}

async function wellJoin(c: Ctx, b: any): Promise<Result> {
  const it = await getK(c.cid, str(b.id, 100), 'wellness');
  if (!it || !it.active) return fail(404, 'Program not found.');
  const set = new Set<string>(it.participants || []);
  if (b.leave) set.delete(c.ctx.uid); else set.add(c.ctx.uid);
  await putK({ ...it, participants: [...set] });
  return ok({ joined: set.has(c.ctx.uid) });
}

// ------------------------------------------------------------------ learning assignments

async function assignList(c: Ctx, q: any): Promise<Result> {
  let items = await listK(c.cid, 'learningAssign');
  if (!canManage(c.ctx)) items = items.filter((i) => i.employeeUid === c.ctx.uid);
  else if (q.employeeUid) items = items.filter((i) => i.employeeUid === String(q.employeeUid));
  const paths = new Map((await listK(c.cid, 'learningPath')).map((p) => [p.id, p]));
  return ok({ items: items.map((i) => { const p = paths.get(i.pathId); return { ...i, pathName: p?.name || '(removed)', steps: p?.steps || [], percent: p?.steps?.length ? Math.round(((i.done || []).length / p.steps.length) * 100) : 0 }; }) });
}

async function pathAssign(c: Ctx, b: any): Promise<Result> {
  const path = await getK(c.cid, str(b.pathId, 100), 'learningPath');
  if (!path) return fail(404, 'Learning path not found.');
  const ids: string[] = Array.isArray(b.employeeUids) ? b.employeeUids : [];
  if (!ids.length) return fail(400, 'Choose at least one employee.');
  const dueOn = str(b.dueOn, 10);
  if (dueOn && !isDate(dueOn)) return fail(400, 'Due date must look like 2026-12-31.');
  const existing = await listK(c.cid, 'learningAssign');
  const made: Item[] = [];
  for (const id of new Set(ids)) {
    const p = person(c, id);
    if (!p) return fail(400, 'One of the employees was not found in your company.');
    if (existing.some((e) => e.pathId === path.id && e.employeeUid === p.uid)) continue;
    const it: Item = { id: newId(), companyId: c.cid, kind: 'learningAssign', pathId: path.id, employeeUid: p.uid, employeeName: p.name, done: [], dueOn, assignedAt: nowIso(), assignedBy: c.who };
    await putK(it);
    made.push(it);
  }
  if (made.length) await notify(c.cid, made.map((m) => c.byKey.get(m.employeeUid)?.email || ''), `New learning path: ${path.name}`, `Hello,\n\nYou have been assigned the learning path "${path.name}" (${path.steps.length} steps).${dueOn ? `\nPlease complete it by ${dueOn}.` : ''}\n\nOpen HR Business Partner > My development to see the steps and tick them off.`);
  return ok({ assigned: made.length, skipped: ids.length - made.length });
}

async function pathProgress(c: Ctx, b: any): Promise<Result> {
  const it = await getK(c.cid, str(b.id, 100), 'learningAssign');
  if (!it) return fail(404, 'Not found.');
  if (it.employeeUid !== c.ctx.uid && !canManage(c.ctx)) return fail(403, 'This is not your learning path.');
  const path = await getK(c.cid, it.pathId, 'learningPath');
  const step = Number(b.step);
  if (!path || !Number.isInteger(step) || step < 0 || step >= path.steps.length) return fail(400, 'Step not found.');
  const done = new Set<number>(it.done || []);
  if (b.done === false) done.delete(step); else done.add(step);
  await putK({ ...it, done: [...done].sort((a, b2) => a - b2), updatedAt: nowIso() });
  return ok({ percent: Math.round((done.size / path.steps.length) * 100) });
}

// ------------------------------------------------------------------ computed views

async function mappingsByUid(cid: string) { return new Map((await listK(cid, 'mapping')).map((m) => [m.employeeUid as string, m])); }

async function orgView(c: Ctx): Promise<Result> {
  const [maps, units, profiles, positions] = await Promise.all([mappingsByUid(c.cid), listK(c.cid, 'businessUnit'), loadProfiles(c.cid), listK(c.cid, 'position')]);
  const active = c.people.filter((p) => p.active && profiles.get(p.uid)?.hidden !== true);
  const bu = new Map<string, { name: string; head: string; people: number; billable: number; departments: Record<string, number>; hrbps: Set<string> }>();
  const slot = (name: string) => { if (!bu.has(name)) bu.set(name, { name, head: '', people: 0, billable: 0, departments: {}, hrbps: new Set() }); return bu.get(name)!; };
  units.forEach((u) => { slot(u.name).head = u.headName || ''; });
  let unmapped = 0;
  const awaiting: { uid: string; name: string; department: string; reason: 'NO_MAPPING' | 'DRAFT'; status: string }[] = [];
  for (const p of active) {
    const m = maps.get(p.uid);
    // A draft (made by the system when someone joined or was confirmed) still needs HR to assign the business unit and HRBP.
    if (!m || m.draft === true) { unmapped++; awaiting.push({ uid: p.uid, name: p.name, department: p.department, reason: m ? 'DRAFT' : 'NO_MAPPING', status: m?.employmentStatus || '' }); continue; }
    const s = slot(m.businessUnit || 'No business unit');
    s.people++;
    if (allocationSummary(m.clientAllocation||[],!!m.billable).billablePercent>0 || (!m.clientAllocation?.length && m.billable)) s.billable++;
    s.departments[p.department || 'No department'] = (s.departments[p.department || 'No department'] || 0) + 1;
    if (m.hrbpName) s.hrbps.add(m.hrbpName);
  }
  const hrbpLoad: Record<string, number> = {};
  maps.forEach((m) => { if (m.hrbpName) hrbpLoad[m.hrbpName] = (hrbpLoad[m.hrbpName] || 0) + 1; });

  // Reporting structure: who reports to whom, how many directly (span of control) and in total.
  const activeIds = new Set(active.map((p) => p.uid));
  const nodes = active.map((p) => {
    const m = maps.get(p.uid);
    const mgr = profiles.get(p.uid)?.managerUid || '';
    return { uid: p.uid, name: p.name, title: p.title, department: p.department, empId: p.empId, managerUid: activeIds.has(mgr) && mgr !== p.uid ? mgr : '', businessUnit: m?.businessUnit || '', hrbp: m?.hrbpName || '', billable: !!m?.billable, mapped: !!m && m.draft !== true };
  });
  const kids = new Map<string, string[]>();
  nodes.forEach((n) => { if (n.managerUid) kids.set(n.managerUid, [...(kids.get(n.managerUid) || []), n.uid]); });
  const totalUnder = (uid: string, seen = new Set<string>()): number => {
    if (seen.has(uid)) return 0;
    seen.add(uid);
    return (kids.get(uid) || []).reduce((a, k) => a + 1 + totalUnder(k, seen), 0);
  };
  const spans = nodes.filter((n) => kids.has(n.uid)).map((n) => ({ uid: n.uid, name: n.name, title: n.title, direct: kids.get(n.uid)!.length, total: totalUnder(n.uid) })).sort((a, b) => b.direct - a.direct || a.name.localeCompare(b.name));
  const average = spans.length ? Math.round((spans.reduce((a, x) => a + x.direct, 0) / spans.length) * 10) / 10 : 0;
  const vacant = positions.filter((x) => ['VACANT', 'APPROVED_VACANCY'].includes(x.status));
  return ok({
    units: [...bu.values()].map((u) => ({ ...u, hrbps: [...u.hrbps] })), unmapped, total: active.length, hrbpLoad, awaiting,
    tree: { nodes, spans, averageSpan: average },
    positions: positions.map((x) => ({ id: x.id, title: x.title, department: x.department, reportsToUid: activeIds.has(x.reportsToUid) ? x.reportsToUid : '', reportsToName: x.reportsToName || '', critical: !!x.critical, status: x.status, incumbentName: x.incumbentName || '' })),
    vacantCount: vacant.length, criticalVacant: vacant.filter((x) => x.critical).length,
  });
}

async function headcountView(c: Ctx, by = 'department'): Promise<Result> {
  const [maps, budgets, reqs, profiles] = await Promise.all([
    mappingsByUid(c.cid),
    db().collection('hiringBudgets').where('companyId', '==', c.cid).get(),
    db().collection('requisitions').where('companyId', '==', c.cid).get(),
    loadProfiles(c.cid),
  ]);
  const active = c.people.filter((p) => p.active && profiles.get(p.uid)?.hidden !== true);
  const rows = new Map<string, { department: string; headcount: number; billable: number; approved: number | null; openVacancies: number }>();
  const slot = (d: string) => { const k = d || 'No department'; if (!rows.has(k)) rows.set(k, { department: k, headcount: 0, billable: 0, approved: null, openVacancies: 0 }); return rows.get(k)!; };
  const mode = ['department', 'manager', 'company'].includes(by) ? by : 'department';
  // How people are grouped: by department (the default), by their manager, or the whole company as one row.
  const groupOf = (p: Person) => (mode === 'company' ? 'Whole company' : mode === 'manager' ? c.byKey.get(profiles.get(p.uid)?.managerUid || '')?.name || 'No manager' : p.department);
  for (const p of active) { const s = slot(groupOf(p)); s.headcount++; if (maps.get(p.uid)?.billable) s.billable++; }
  // Approved numbers and open vacancies are kept per department, so they add up for the company and are not available per manager.
  if (mode !== 'manager') {
    budgets.docs.forEach((d) => { const s = slot(mode === 'company' ? 'Whole company' : String(d.get('departmentName'))); const a = d.get('approvedHeadcount'); if (a !== null && a !== undefined) s.approved = (s.approved ?? 0) + Number(a); });
    reqs.docs.forEach((d) => { if (['JD_DRAFT', 'JOB_OPEN'].includes(d.get('status'))) slot(mode === 'company' ? 'Whole company' : String(d.get('departmentName'))).openVacancies += Number(d.get('vacancies')) || 0; });
  }
  const out = [...rows.values()].map((r) => ({ ...r, gap: r.approved === null ? null : r.approved - r.headcount - r.openVacancies })).sort((a, b) => a.department.localeCompare(b.department));
  return ok({ by: mode, rows: out, total: { headcount: out.reduce((a, r) => a + r.headcount, 0), billable: out.reduce((a, r) => a + r.billable, 0), openVacancies: out.reduce((a, r) => a + r.openVacancies, 0) } });
}

async function resourceView(c: Ctx): Promise<Result> {
  const maps = await listK(c.cid, 'mapping');
  const clients = new Map<string, number>();
  const people = maps.filter((m) => c.byKey.get(m.employeeUid)?.active).map((m) => {
    const s = allocationSummary(m.clientAllocation || [], !!m.billable);
    activeAllocations(m.clientAllocation || []).filter((a: any) => a.billable ?? !!m.billable).forEach((a: any) => clients.set(a.client, (clients.get(a.client) || 0) + a.percent / 100));
    return { employeeUid: m.employeeUid, name: m.employeeName, businessUnit: m.businessUnit, total: s.total, billablePercent: s.billablePercent, state: s.state, clients: activeAllocations(m.clientAllocation || []).map((a: any) => `${a.client} ${a.percent}% (${(a.billable ?? !!m.billable) ? 'billable' : 'non-billable'})`) };
  });
  const count = (st: string) => people.filter((p) => p.state === st).length;
  return ok({ people, bench: people.filter((p) => p.state === 'BENCH'), over: people.filter((p) => p.state === 'OVER'), summary: { over: count('OVER'), full: count('FULL'), partial: count('PARTIAL'), bench: count('BENCH'), nonBillable: count('NON_BILLABLE') }, clients: [...clients].map(([client, fte]) => ({ client, fte: Math.round(fte * 100) / 100 })).sort((a, b) => b.fte - a.fte) });
}

async function dashboard(c: Ctx): Promise<Result> {
  const [org, head, res, kpis, pips, talent, retention, succ, certs, surveys, recog] = await Promise.all([
    orgView(c), headcountView(c), resourceView(c), listK(c.cid, 'kpi'), listK(c.cid, 'pip'), listK(c.cid, 'talentReview'), listK(c.cid, 'retention'), listK(c.cid, 'succession'), listK(c.cid, 'cert'), listK(c.cid, 'survey'), listK(c.cid, 'recognition'),
  ]);
  const quarter = quarterOf();
  const qTalent = talent.filter((t) => t.quarter === quarter);
  const evidence=(await goalCheckins(c.cid)).rows;
  const kpiStatuses = kpis.filter((k) => k.period === quarter).map((k) => kpiStatus(kpiAttainment(k.target, kpiActual(k,evidence), k.direction)));
  const latestSurvey = surveys.filter((s) => s.status === 'CLOSED' || s.status === 'OPEN').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  let pulse: any = null;
  if (latestSurvey) { const r = (await surveyResults(c, { surveyId: latestSurvey.id })).json; pulse = { title: latestSurvey.title, participation: r.participation, overall: r.results?.visible ? r.results.overall : null, hidden: !r.results?.visible }; }
  const critical = succ.filter((s) => s.critical);
  return ok({
    quarter,
    headcount: head.json.total, org: { unmapped: org.json.unmapped, units: org.json.units.length },
    resource: res.json.summary,
    talent: { reviewed: qTalent.length, highRisk: qTalent.filter((t) => t.flightRisk === 'HIGH').length, stars: qTalent.filter((t) => t.performance === 3 && t.potential === 3).length },
    kpi: { green: kpiStatuses.filter((s) => s === 'GREEN').length, amber: kpiStatuses.filter((s) => s === 'AMBER').length, red: kpiStatuses.filter((s) => s === 'RED').length },
    pip: { active: pips.filter((p) => p.status === 'ACTIVE' || p.status === 'EXTENDED').length, draft: pips.filter((p) => p.status === 'DRAFT').length },
    retention: { open: retention.filter((r) => r.status === 'OPEN' || r.status === 'IN_PROGRESS').length, highRisk: retention.filter((r) => r.risk === 'HIGH' && r.status !== 'RESOLVED' && r.status !== 'LEFT').length },
    succession: { criticalRoles: critical.length, withoutSuccessor: critical.filter((s) => successionGap({ critical: true, successors: s.successors || [] }) === 'NO_SUCCESSOR').length },
    certs: { expired: certs.filter((x) => certStatus(x.expiresOn, today()) === 'EXPIRED').length, expiring: certs.filter((x) => certStatus(x.expiresOn, today()) === 'EXPIRING').length },
    pulse, recognitionLast30: recog.filter((r) => Date.now() - new Date(r.createdAt).getTime() < 30 * 86400000).length,
    attention: [
      ...(org.json.unmapped ? [`${org.json.unmapped} employee(s) have no business mapping or HRBP yet`] : []),
      ...(res.json.summary.over ? [`${res.json.summary.over} person(s) are allocated above 100 percent`] : []),
      ...(critical.filter((s) => successionGap({ critical: true, successors: s.successors || [] }) === 'NO_SUCCESSOR').length ? ['Critical roles without a ready successor'] : []),
      ...(certs.some((x) => certStatus(x.expiresOn, today()) === 'EXPIRED') ? ['Expired certificates need renewal'] : []),
    ],
  });
}

async function me(c: Ctx): Promise<Result> {
  const uid = c.ctx.uid;
  const [map, pips, certs, needs] = await Promise.all([listK(c.cid, 'mapping'), listK(c.cid, 'pip'), listK(c.cid, 'cert'), listK(c.cid, 'trainingNeed')]);
  const m = map.find((x) => x.employeeUid === uid);
  const pip = pips.find((p) => p.employeeUid === uid && (p.status === 'ACTIVE' || p.status === 'EXTENDED'));
  return ok({
    canManage: canManage(c.ctx), canView: canView(c.ctx),
    mapping: m ? { businessUnit: m.businessUnit, hrbpName: m.hrbpName, costCentre: m.costCentre } : null,
    pip: pip ? { id: pip.id, startOn: pip.startOn, endOn: pip.endOn, reason: pip.reason, goals: pip.goals, status: pip.status, checkins: pip.checkins.map((k: any) => ({ at: k.at, note: k.note, rating: k.rating })) } : null,
    certs: certs.filter((x) => x.employeeUid === uid).map((x) => ({ ...x, status: certStatus(x.expiresOn, today()) })),
    needs: needs.filter((x) => x.employeeUid === uid),
    myHrbp: m?.hrbpName || '',
  });
}

// ------------------------------------------------------------------ talent review suggestions from Performance

/**
 * Final ratings from the Performance module (perfReviews), latest finalised cycle per person. A review counts once its cycle
 * is finalised or released and it has a final (calibrated) rating. Old-module records (no stage / peerUids) are ignored.
 */
async function latestFinalRatings(cid: string): Promise<Map<string, { final: number; band: string; cycleKey: string; cycleName: string; status: string }>> {
  const [cs, rs] = await Promise.all([db().collection('perfCycles').where('companyId', '==', cid).get(), db().collection('perfReviews').where('companyId', '==', cid).get()]);
  const cycles = new Map<string, any>();
  for (const d of cs.docs) { const x = d.data() as any; if (typeof x.frequency === 'string' && x.sections && ['FINALISED', 'RELEASED'].includes(x.status)) cycles.set(x.id, x); }
  const out = new Map<string, { final: number; band: string; cycleKey: string; cycleName: string; status: string }>();
  for (const d of rs.docs) {
    const r = d.data() as any; const cy = cycles.get(r.cycleId);
    if (!cy || !Array.isArray(r.peerUids) || typeof r.final !== 'number' || !Number.isFinite(r.final)) continue;
    const key = String(cy.periodTo || cy.goalTimeframe || ''); const cur = out.get(r.uid);
    if (!cur || key > cur.cycleKey) out.set(r.uid, { final: r.final, band: String(r.band || ''), cycleKey: key, cycleName: String(cy.name || r.cycleName || ''), status: cy.status });
  }
  return out;
}

/**
 * The 9-box performance level suggested by each person's latest final Performance rating.
 * A suggestion only: HR still saves the talent review and always decides potential.
 */
async function talentSuggest(c: Ctx): Promise<Result> {
  const latest = await latestFinalRatings(c.cid);
  const items = [...latest.entries()]
    .map(([uid, r]) => ({ person: c.byKey.get(uid), r }))
    .filter(({ person: p }) => p && p.active !== false)
    .map(({ person: p, r }) => ({ employeeUid: p!.uid, employeeName: p!.name, cycleKey: r.cycleKey, cycleName: r.cycleName, overall: r.final, band: r.band, performance: nineBoxLevel(r.final), status: r.status }))
    .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  return ok({ items });
}

/** Goal check-ins per person (owner of the goal), for this quarter. Check-ins are recorded work, never a rating. */
async function goalCheckins(cid: string): Promise<{ owner: Map<string, string>; rows: any[] }> {
  const [gs, cs] = await Promise.all([db().collection('perfGoals').where('companyId', '==', cid).get(), db().collection('perfCheckins').where('companyId', '==', cid).get()]);
  const owner = new Map<string, string>();
  for (const d of gs.docs) { const g = d.data() as any; if (g.scope === 'INDIVIDUAL' && g.ownerUid) owner.set(g.id, g.ownerUid); }
  return { owner, rows: cs.docs.map((d) => d.data() as any).filter((x) => x.goalId && owner.has(x.goalId)) };
}

// ------------------------------------------------------------------ controlled governance
async function governancePolicy(cid:string){return getK(cid,cid+'__hrbp_policy','hrbpPolicy');}
const canApprove=(c:Ctx)=>c.ctx.isCompanyAdmin||c.ctx.perms.includes('hrbp.approve');
/** Count only check-ins recorded on the explicitly selected Performance goal (perfGoals), in the KPI's quarter.
 * No conversion from attendance, hours, generic evidence, or review ratings into actual outcomes.
 */

function kpiActual(k:Record<string,any>,checkins:any[]):number|null{
 if(k.measurementMode!=='VERIFIED_COUNT')return k.actual??null;
 if(!k.pmGoalId||!k.employeeUid)return null;
 return checkins.filter(x=>x.goalId===k.pmGoalId&&/^\d{4}-\d{2}-\d{2}/.test(String(x.at||''))&&quarterOf(String(x.at).slice(0,10))===k.period).length;
}
async function pmTargets(c:Ctx):Promise<Result>{
 const snap=await db().collection('perfGoals').where('companyId','==',c.cid).get();
 const items=snap.docs.flatMap(d=>{const g=d.data() as any;if(!g||g.scope!=='INDIVIDUAL'||!person(c,g.ownerUid))return [];return [{id:'goal|'+g.id,name:nameOf(c,g.ownerUid)+' · '+g.title+(g.timeframe?' ('+g.timeframe+')':''),employeeUid:g.ownerUid,target:g.target,planStatus:g.status}];});
 return ok({items});
}
async function governanceView(c:Ctx):Promise<Result>{
 const [policy,requests,history,events]=await Promise.all([governancePolicy(c.cid),listK(c.cid,'hrbpApproval'),listK(c.cid,'hrbpHistory'),listK(c.cid,'hrbpEvent')]);
 return ok({enabled:!!policy?.enabled,canConfigure:c.ctx.isCompanyAdmin,canApprove:canApprove(c),uid:c.ctx.uid,events:events.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0,100),requests:requests.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,100).map(({before,...x})=>x),history:history.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,100).map(x=>({...x,summary:x.after?.employeeName||x.after?.title||x.after?.name||x.after?.code||x.recordKind}))});
}
async function governanceEnable(c:Ctx):Promise<Result>{
 if(!c.ctx.isCompanyAdmin)return fail(403,'Company administrator required.');
 const id=c.cid+'__hrbp_policy',col=db().collection('hrbpItems'),ref=col.doc(id),guard=col.doc(c.cid+'__hrbp_revision');
 return (db() as any).runTransaction(async(tx:any)=>{const s=await tx.get(ref);await tx.get(guard);if(!s.exists){tx.set(ref,{id,companyId:c.cid,kind:'hrbpPolicy',enabled:true,createdAt:nowIso(),createdBy:c.ctx.uid});tx.set(guard,{id:guard.id,companyId:c.cid,kind:'hrbpRevision',version:newId()});}return ok({enabled:true});},{requireAtomic:true});
}
async function governanceDecide(c:Ctx,b:any):Promise<Result>{
 if(!canApprove(c))return fail(403,'HRBP approval permission required.');
 const id=str(b.id,100),req=await getK(c.cid,id,'hrbpApproval');
 if(!req||req.status!=='PENDING')return fail(409,'Request is not pending.');
 if(req.submittedBy===c.ctx.uid)return fail(403,'You cannot decide your own request.');
 if(b.decision==='REJECT'){const reason=str(b.reason,300);if(!reason)return fail(400,'Enter rejection reason.');const ref=db().collection('hrbpItems').doc(id);return db().runTransaction(async(tx:any)=>{const s=await tx.get(ref),x=s.data();if(!x||x.companyId!==c.cid||x.status!=='PENDING')return fail(409,'Request changed.');tx.set(ref,clean({...x,status:'REJECTED',reason,decidedBy:c.ctx.uid,decidedAt:nowIso()}));return ok();});}
 if(b.decision!=='APPROVE')return fail(400,'Unknown decision.');
 if(req.recordKind==='transfer')return transferSave(c,req.body,req);
 const spec=Object.values(SPECS).find(s=>s.kind===req.recordKind);
 if(!spec||!['mapping','position','businessUnit','costCentre','hrbpAssignment','kpi'].includes(spec.kind))return fail(400,'Unsupported request.');
 return genericSave(spec,c,req.body,req);
}
/** Execute only previously independently approved transfers. Recheck the source snapshot and current graph.
 * A stale business decision requires human review; transient errors remain retryable. No public route accepts an execution date.
 */
export async function sweepScheduledHrbpTransfers(cid:string,day=today()){
 const out={applied:0,review:0,failed:0};if(!(await governancePolicy(cid))?.enabled)return out;
 const requests=(await listK(cid,'hrbpApproval')).filter(x=>x.recordKind==='transfer'&&x.status==='SCHEDULED'&&x.effectiveDate<=day);
 const col=db().collection('hrbpItems');
 for(const req of requests){
  let result:Result;
  try{
   if(!req.decidedBy||req.decidedBy===req.submittedBy)result=fail(409,'Independent approval missing.');
   else {
    const ctx:AuthContext={uid:req.decidedBy,email:'',companyId:cid,companyStatus:'ACTIVE',perms:[],isCompanyAdmin:false,isPlatformAdmin:false};
    const c=await load(ctx);c.who='System (scheduled transfer)';
    if(!person(c,req.decidedBy))result=fail(409,'Approver no longer active; review required.');
    else result=await transferSave(c,req.body,req,day);
   }
  }catch{result=fail(503,'Transient execution error; retry scheduled.');}
  if(result.status===200){out.applied++;continue;}
  const permanent=result.status<500;const ref=col.doc(req.id);
  await db().runTransaction(async(tx:any)=>{const s=await tx.get(ref),x=s.data();if(x?.companyId===cid&&x.status==='SCHEDULED')tx.set(ref,clean({...x,status:permanent?'NEEDS_REVIEW':'SCHEDULED',attempts:Number(x.attempts||0)+1,lastAttemptAt:nowIso(),lastError:result.json.error||'Execution failed'}));});
  if(permanent)out.review++;else out.failed++;
 }
 return out;
}
let scheduledSweep=false;
export async function sweepScheduledHrbpTransfersAll(){
 if(scheduledSweep)return;scheduledSweep=true;
 try{const s=await db().collection('hrbpItems').where('kind','==','hrbpPolicy').get();
 for(const d of s.docs){const x=d.data();if(!x?.enabled||!x.companyId)continue;try{const co=await db().collection('companies').doc(x.companyId).get();if(co.data()?.status==='ACTIVE')await sweepScheduledHrbpTransfers(x.companyId);}catch{console.warn('[HRBP] scheduled transfer pass failed');}}
 }finally{scheduledSweep=false;}
}
async function workforceView(c:Ctx):Promise<Result>{
 const [maps,positions,kpis,plans,reviewed,checks,profiles,policy,requests]=await Promise.all([listK(c.cid,'mapping'),listK(c.cid,'position'),listK(c.cid,'kpi'),loadPayrollProjectSources(c.cid),latestFinalRatings(c.cid),goalCheckins(c.cid),loadProfiles(c.cid),governancePolicy(c.cid),listK(c.cid,'hrbpApproval')]);
 const byMap=new Map(maps.map(x=>[x.employeeUid,x])),active=c.people.filter(p=>p.active&&profiles.get(p.uid)?.hidden!==true&&byMap.get(p.uid)?.employmentStatus!=='EXITED'),activeIds=new Set(active.map(p=>p.uid));
 const verifiedRows=checks.rows;
 const evidence=new Map<string,number>();for(const x of checks.rows){if(quarterOf(String(x.at||'').slice(0,10))!==quarterOf())continue;const u=checks.owner.get(x.goalId)!;evidence.set(u,(evidence.get(u)||0)+1);}
 const issues:{code:string;employee?:string;detail:string}[]=[];
 const rows=active.map(p=>{
 const m=byMap.get(p.uid),a=allocationSummary(m?.clientAllocation||[],!!m?.billable),sources=projectSourcesOn(plans.get(p.uid)||[],today()),plannerPercent=sources.filter(x=>x.source!=='MANUAL').reduce((n,x)=>n+x.pct,0);
 const unifiedPercent=policy?.enabled?sources.reduce((n,x)=>n+x.pct,0):plannerPercent||a.total;const billablePercent=plannerPercent?(sources.every(x=>typeof x.billable==='boolean')?sources.filter(x=>x.billable).reduce((n,x)=>n+x.pct,0):null):policy?.enabled?sources.filter(x=>x.billable).reduce((n,x)=>n+x.pct,0):a.billablePercent;
 if(policy?.enabled&&!plannerPercent&&a.total!==unifiedPercent)issues.push({code:'ALLOCATION_NOT_APPROVED',employee:p.name,detail:'Manual assignments need an approved mapping and explicit start/end dates for payroll costing.'});
 const targets=kpis.filter(x=>x.employeeUid===p.uid&&x.period===quarterOf()),results=targets.map(x=>({value:kpiAttainment(x.target,kpiActual(x,verifiedRows),x.direction),weight:Number(x.weight)||1}));
 const achievement=results.length&&results.every(x=>x.value!==null)?Math.round(results.reduce((n,x)=>n+Math.min(100,x.value??0)*x.weight,0)/results.reduce((n,x)=>n+x.weight,0)):null;
 if(!m||m.draft)issues.push({code:'MAPPING_PENDING',employee:p.name,detail:'Complete business mapping.'});
 if(m&&!m.hrbpUid)issues.push({code:'HRBP_MISSING',employee:p.name,detail:'Assign HRBP.'});
 if(m&&!m.costCentreId)issues.push({code:'COST_CENTRE_UNLINKED',employee:p.name,detail:'Link cost centre master.'});
 if(a.total>100||plannerPercent>100)issues.push({code:'OVERALLOCATED',employee:p.name,detail:'Allocation exceeds 100% in a source.'});
 if(a.total&&plannerPercent)issues.push({code:'ALLOCATION_RECONCILE',employee:p.name,detail:'Planner is authoritative today; overlapping manual allocation is excluded. Review whether this is intended.'});
 if(plannerPercent&&billablePercent===null)issues.push({code:'BILLABILITY_UNKNOWN',employee:p.name,detail:'Planner does not record chargeability. Billability is unknown rather than guessed.'});
 if(achievement===null)issues.push({code:'TARGETS_INCOMPLETE',employee:p.name,detail:'No complete numeric KPI results this quarter.'});
 const rv=reviewed.get(p.uid);
 return {uid:p.uid,name:p.name,department:p.department,costCentre:m?.costCentre||'',mappingPercent:a.total,billablePercent,plannerPercent,unifiedPercent,targetAchievement:achievement,verifiedEvidence:evidence.get(p.uid)||0,performanceReview:rv?{cycle:rv.cycleName||rv.cycleKey,score:rv.final}:null};});
 const occupied=new Set(positions.filter(x=>x.status==='FILLED').map(x=>x.incumbentUid));
 for(const x of positions){const incumbent=c.byKey.get(x.incumbentUid);if(x.status==='FILLED'&&incumbent?.active&&incumbent.title&&incumbent.title!==x.title)issues.push({code:'POSITION_TITLE_REVIEW',employee:incumbent.name,detail:'Employee title differs from occupied position; review approved promotion or role mapping.'});}
 for(const p of active)if(!occupied.has(p.uid))issues.push({code:'POSITION_UNMAPPED',employee:p.name,detail:'No filled position linked.'});
 for(const x of positions){if(x.status==='FILLED'&&!activeIds.has(x.incumbentUid))issues.push({code:'POSITION_REVIEW',detail:x.title+': inactive or missing incumbent.'});if(x.reviewRequired)issues.push({code:'VACANCY_DECISION',detail:x.title+': '+(x.vacancyReason||'review position status.')});if(x.critical&&['VACANT','APPROVED_VACANCY'].includes(x.status))issues.push({code:'CRITICAL_VACANCY',detail:x.title+': critical vacancy.'});}
 const evaluated=rows.filter(x=>x.targetAchievement!==null);
 let salaryCosts:null|{total:number;covered:number;byCostCentre:{name:string;amount:number}[];byProject:{name:string;amount:number}[]}=null;
 if(c.ctx.isCompanyAdmin||c.ctx.perms.includes('payroll.view')||c.ctx.perms.includes('payroll.manage')||c.ctx.perms.includes('payroll.analytics')){
 const [{settings,configured},structures]=await Promise.all([loadPayrollSettings(c.cid),loadStructures(c.cid)]);
 if(configured){const buckets=new Map<string,number>(),projects=new Map<string,number>();let covered=0,total=0;for(const row of rows){const st=structures.get(row.uid);if(!st)continue;const gross=grossOf(st,settings),key=row.costCentre||'Unmapped';covered++;total+=gross;buckets.set(key,(buckets.get(key)||0)+gross);
 const day=today(),{shares}=projectCostShares(day.slice(0,7),{paidDays:1,payDays:1,monthDays:1,payableByDate:{[day]:1}},plans.get(row.uid)||[]);for(const part of splitCost(gross,shares))projects.set(part.name,(projects.get(part.name)||0)+part.amount);
 }const report=(m:Map<string,number>)=>[...m].map(([name,amount])=>({name,amount:Math.round(amount*100)/100}));salaryCosts={total:Math.round(total*100)/100,covered,byCostCentre:report(buckets),byProject:report(projects)};}}
 return ok({quarter:quarterOf(),headcount:rows.length,mapped:rows.filter(x=>byMap.has(x.uid)&&!byMap.get(x.uid)?.draft).length,targetAchievement:evaluated.length?Math.round(evaluated.reduce((n,x)=>n+(x.targetAchievement||0),0)/evaluated.length):null,evaluated:evaluated.length,billableAllocation:rows.filter(x=>x.billablePercent!==null).length?Math.round(rows.reduce((n,x)=>n+(x.billablePercent??0),0)/rows.filter(x=>x.billablePercent!==null).length):null,billabilityCoverage:rows.filter(x=>x.billablePercent!==null).length,pending:requests.filter(x=>x.status==='PENDING').length,controlled:!!policy?.enabled,salaryCosts,issues:canManage(c.ctx)?issues:issues.map(({employee,...i})=>i),rows:canManage(c.ctx)?rows:[],detailsAllowed:canManage(c.ctx),positions:positions.map(x=>({id:x.id,title:x.title,status:x.status,incumbentName:x.incumbentName,department:x.department,reportsToPositionId:x.reportsToPositionId||'',critical:!!x.critical}))});
}
async function workforceInsights(c:Ctx):Promise<Result>{
 const x=(await workforceView(c)).json,facts={headcount:x.headcount,mapped:x.mapped,evaluated:x.evaluated,targetAchievement:x.targetAchievement,billableAllocation:x.billableAllocation,pending:x.pending,issues:Object.entries((x.issues as any[]).reduce((a:Record<string,number>,i)=>{a[i.code]=(a[i.code]||0)+1;return a;},{}))};
 const fallback=facts.issues.map(([code,count])=>({finding:code.replaceAll('_',' '),recommendation:'Review '+count+' flagged records.'}));
 const answer=await aiJson({cid:c.cid,feature:'hrbp-workforce',system:'Advisory HR operations assistant. Use supplied aggregate facts only. Do not infer personal attributes or recommend employment decisions. Never claim to execute changes. Return JSON with insights array, each finding and recommendation strings, maximum five.',user:JSON.stringify(facts),cacheKey:JSON.stringify(facts),maxTokens:600});
 const insights=Array.isArray(answer.data?.insights)?answer.data.insights.slice(0,5).map((a:any)=>({finding:str(a?.finding,200),recommendation:str(a?.recommendation,400)})).filter((a:any)=>a.finding&&a.recommendation):[];
 return ok({insights:insights.length?insights:fallback,source:insights.length?'AI':'RULES',notice:answer.off?'AI key not configured.':answer.error?'AI unavailable.':''});
}
// ------------------------------------------------------------------ router

type Who = 'any' | 'manage' | 'view';
const ROUTES: Record<string, { method: 'GET' | 'POST'; who: Who }> = {
  'pm-target-list':{method:'GET',who:'manage'},'governance-reconcile':{method:'POST',who:'manage'},'governance-view':{method:'GET',who:'manage'},'governance-enable':{method:'POST',who:'manage'},'governance-decide':{method:'POST',who:'manage'},'workforce':{method:'GET',who:'view'},'workforce-insights':{method:'POST',who:'view'},
  me: { method: 'GET', who: 'any' },
  'transfer-list': { method: 'GET', who: 'view' }, 'transfer-save': { method: 'POST', who: 'manage' },
  org: { method: 'GET', who: 'view' }, headcount: { method: 'GET', who: 'view' }, resource: { method: 'GET', who: 'view' }, dash: { method: 'GET', who: 'view' },
  'pip-list': { method: 'GET', who: 'manage' }, 'pip-save': { method: 'POST', who: 'manage' }, 'pip-act': { method: 'POST', who: 'manage' },
  'survey-list': { method: 'GET', who: 'any' }, 'survey-save': { method: 'POST', who: 'manage' }, 'survey-close': { method: 'POST', who: 'manage' }, 'survey-respond': { method: 'POST', who: 'any' }, 'survey-results': { method: 'GET', who: 'manage' },
  'recog-list': { method: 'GET', who: 'any' }, 'recog-give': { method: 'POST', who: 'any' },
  'well-join': { method: 'POST', who: 'any' },
  'talent-suggest': { method: 'GET', who: 'manage' },
  'assign-list': { method: 'GET', who: 'any' }, 'path-assign': { method: 'POST', who: 'manage' }, 'path-progress': { method: 'POST', who: 'any' },
};
for (const [prefix, spec] of Object.entries(SPECS)) {
  const readWho: Who = prefix === 'bu' || prefix === 'pos' ? 'view' : spec.read === 'any' ? 'any' : 'manage';
  ROUTES[`${prefix}-list`] = { method: 'GET', who: readWho };
  ROUTES[`${prefix}-save`] = { method: 'POST', who: 'manage' };
  ROUTES[`${prefix}-delete`] = { method: 'POST', who: 'manage' };
}

const RETIRED_ACTIONS = /^(talent-(save|delete)|kpi-(save|delete)|pip-(save|act)|okr-(save|update|close|delete)|promo-(propose|act)|qc-(open|tick))$/;
export async function routeHrbp(r: HrbpRequest): Promise<Result> {
  const gated = await featureGate(r.headers, 'hrbp');
  if (gated) return gated;
  // Business Partners (roles, scopes, approval routing, the partner's inbox) live in bpApi.ts.
  const bp = await routeBp(r);
  if (bp) return bp;
  // Duplicates of the new Performance module are switched off (records kept, still readable). Probation stays on.
  if (!legacyPerformanceOn() && RETIRED_ACTIONS.test(r.action)) return fail(410, LEGACY_OFF_MESSAGE);
  // Probation, OKRs, promotions and the quarterly review round live in talentCycleApi.ts.
  const cycle = await routeCycle(r);
  if (cycle) return cycle;
  // The AI project planner and skill profiles live in projectPlannerApi.ts.
  const manager = await routeProjectManager(r);
  if (manager) return manager;
  const planner = await routePlanner(r);
  if (planner) return planner;
  const route = ROUTES[r.action];
  if (!route) return fail(404, 'Unknown HR Business Partner action.');
  try {
    if (r.method !== route.method) return fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    if (route.who === 'manage' && !canManage(ctx)) return fail(403, 'You do not have permission to do this.');
    if (route.who === 'view' && !canView(ctx)) return fail(403, 'You do not have permission to do this.');
    const c = await load(ctx);
    const b = r.body && typeof r.body === 'object' ? r.body : {};
    const [prefix, verb] = [r.action.slice(0, r.action.lastIndexOf('-')), r.action.slice(r.action.lastIndexOf('-') + 1)];
    const spec = SPECS[prefix];
    if (spec && (verb === 'list' || verb === 'save' || verb === 'delete')) {
      return verb === 'list' ? await genericList(spec, c, r.query) : verb === 'save' ? await genericSave(spec, c, b) : await genericDelete(spec, c, b);
    }
    switch (r.action) {
      case 'pm-target-list':return await pmTargets(c);
      case 'governance-reconcile':return ok({result:await reconcileHrbp(c.cid),transfers:await sweepScheduledHrbpTransfers(c.cid)});
      case 'governance-view':return await governanceView(c);
      case 'governance-enable':return await governanceEnable(c);
      case 'governance-decide':return await governanceDecide(c,b);
      case 'workforce':return await workforceView(c);
      case 'workforce-insights':return await workforceInsights(c);
      case 'me': return await me(c);
      case 'org': return await orgView(c);
      case 'headcount': return await headcountView(c, str(r.query.by, 20));
      case 'transfer-list': return await transferList(c);
      case 'transfer-save': return await transferSave(c, b);
      case 'resource': return await resourceView(c);
      case 'dash': return await dashboard(c);
      case 'pip-list': return await pipList(c, r.query);
      case 'pip-save': return await pipSave(c, b);
      case 'pip-act': return await pipAct(c, b);
      case 'survey-list': return await surveyList(c);
      case 'survey-save': return await surveySave(c, b);
      case 'survey-close': return await surveyClose(c, b);
      case 'survey-respond': return await surveyRespond(c, b);
      case 'survey-results': return await surveyResults(c, r.query);
      case 'recog-list': return await recogList(c);
      case 'recog-give': return await recogGive(c, b);
      case 'well-join': return await wellJoin(c, b);
      case 'talent-suggest': return await talentSuggest(c);
      case 'assign-list': return await assignList(c, r.query);
      case 'path-assign': return await pathAssign(c, b);
      default: return await pathProgress(c, b);
    }
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    console.error('[HRBP] error:', err);
    return fail(500, err?.message || 'HR Business Partner request failed.');
  }
}
