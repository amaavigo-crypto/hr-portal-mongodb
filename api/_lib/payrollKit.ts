/**
 * Shared building blocks for the payroll API files (payrollApi, payrollExtras, payrollTax):
 * request/response helpers, access checks and loaders. No handlers live here.
 */
import { authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { MongoFirestore } from './mongoFirestore.js';
import { hasPerm } from '../../shared/permissions.js';
import { buildMonth, monthRange } from './leaveApi.js';
import { pendingCorrections } from './leavePayroll.js';
import {
  companyLedger, companyRequests, db, effectiveProfile, loadPeople, loadProfiles, loadSettings, nowIso, personByUid, str,
  type Person,
} from './leaveCore.js';
import { allocateAttendance, overrideList, type AttendanceOverrides } from '../../shared/payrollAttendance.js';
import { daysBetween, isIsoDate } from '../../shared/leaveEngine.js';
import type { Approvals } from '../../shared/payrollControls.js';
import {
  daysInMonth, emptyPayrollSettings, maskAccount, paidDaysFor, payDaysFor, r2,
  type PayrollLine, type PayrollSettings, type RunTotals, type SalaryStructure,
} from '../../shared/payrollEngine.js';

void authErrorResponse;

export interface PayrollRequestIn {
  method: string;
  action: string;
  automated?: boolean;
  query: Record<string, any>;
  body: any;
  headers: Record<string, any>;
}

export interface Result {
  status: number;
  json: any;
}

export const ok = (json: Record<string, any> = {}): Result => ({ status: 200, json: { success: true, ...json } });
export const fail = (status: number, error: string): Result => ({ status, json: { success: false, error } });

export class PayrollError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface Who {
  ctx: AuthContext;
  cid: string;
  canManage: boolean;
  canView: boolean;
}

export async function whoIs(headers: Record<string, any>): Promise<Who> {
  const ctx = await requireActiveTenant(headers);
  if (!ctx.companyId) throw new PayrollError(403, 'Open this as a company user.');
  const canManage = ctx.isCompanyAdmin || hasPerm(ctx.perms, 'payroll.manage');
  return { ctx, cid: ctx.companyId, canManage, canView: canManage || hasPerm(ctx.perms, 'payroll.view') };
}

export const canViewPayrollIdentifiers = (w: Who) => w.canManage || hasPerm(w.ctx.perms, 'payroll.bank.view');
export const hasStatutoryExportPermission = (w: Who) => w.ctx.isCompanyAdmin || hasPerm(w.ctx.perms, 'payroll.statutory.export');

export const canViewPayrollAnalytics = (w: Who) => w.canView || hasPerm(w.ctx.perms, 'payroll.analytics');
export const canManagePayrollQueries = (w: Who) => w.canManage || hasPerm(w.ctx.perms, 'payroll.query.resolve');

export const needManage = (w: Who) => {
  if (!w.canManage) throw new PayrollError(403, 'You do not have permission to run payroll.');
};
export const needView = (w: Who) => {
  if (!w.canView) throw new PayrollError(403, 'You do not have access to payroll.');
};

// ------------------------------------------------------------------ small helpers

export const num = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
export const money = (v: unknown, label: string) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw new PayrollError(400, `${label} must be a number between 0 and 100,000,000.`);
  return r2(n);
};
export const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
export const isMonth = (m: unknown): m is string => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
export const needMonth = (m: unknown): string => {
  if (!isMonth(m)) throw new PayrollError(400, 'Choose a valid month.');
  return m;
};
/** Firestore rejects undefined values, so strip them before saving. */
export const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v));
export const structureId = (cid: string, uid: string) => `${cid}__${uid}`;
export const runId = (cid: string, month: string) => `${cid}__${month}`;
export const lineId = (cid: string, month: string, uid: string) => `${cid}__${month}__${uid}`;

export async function runPayrollTransaction<T>(operation: (tx: any) => Promise<T>): Promise<T> {
  const store = db();
  try {
    if (store instanceof MongoFirestore) return await store.runTransaction(operation, { requireAtomic: true });
    return await store.runTransaction(operation);
  } catch (error) {
    if ((error as { code?: string })?.code === 'PAYROLL_TRANSACTION_REQUIRED') {
      throw new PayrollError(503, 'Payroll reconciliation requires a transaction-capable MongoDB deployment.');
    }
    throw error;
  }
}

export async function commitChunks(ops: { ref: any; data?: any; del?: boolean }[]) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db().batch();
    ops.slice(i, i + 400).forEach((o) => (o.del ? batch.delete(o.ref) : batch.set(o.ref, clean(o.data))));
    await batch.commit();
  }
}

export async function actorName(who: Who): Promise<string> {
  const p = await personByUid(who.cid, who.ctx.uid);
  return p?.name || who.ctx.email || who.ctx.uid;
}

// ------------------------------------------------------------------ settings

export async function loadPayrollSettings(cid: string): Promise<{ settings: PayrollSettings; configured: boolean }> {
  const snap = await db().collection('payrollSettings').doc(cid).get();
  if (!snap.exists) return { settings: emptyPayrollSettings(), configured: false };
  const base = emptyPayrollSettings();
  const d = snap.data() as Partial<PayrollSettings>;
  const settings: PayrollSettings = {
    ...base, ...d,
    pf: { ...base.pf, ...(d.pf || {}) }, esic: { ...base.esic, ...(d.esic || {}) },
    pt: { ...base.pt, ...(d.pt || {}), states: { ...(d.pt?.states || {}) } },
    lwf: { enabled: d.lwf?.enabled === true, states: { ...(d.lwf?.states || {}) } },
    company: { ...base.company, ...(d.company || {}) },
    gratuity: { ...base.gratuity, ...(d.gratuity || {}) },
    claims: { ...base.claims, ...(d.claims || {}) },
    tax: {
      ...base.tax, ...(d.tax || {}),
      new: { ...base.tax.new, ...(d.tax?.new || {}) }, old: { ...base.tax.old, ...(d.tax?.old || {}) },
      limits: { ...base.tax.limits, ...(d.tax?.limits || {}) },
    },
  };
  return { settings, configured: settings.components.length > 0 };
}

export interface StructureDoc extends SalaryStructure {
  sourceOfferId?: string;
  companyId: string;
  uid: string;
  annualCtc: number;
  pan: string;
  uan: string;
  esicNo: string;
  bankName: string;
  bankAccount: string;
  ifsc: string;
  updatedAt: string;
  updatedBy: string;
  updatedByUid?: string;
  history: { at: string; by: string; amounts: Record<string, number>; annualCtc: number }[];
}

export async function loadStructures(cid: string): Promise<Map<string, StructureDoc>> {
  const snap = await db().collection('payrollStructures').where('companyId', '==', cid).get();
  const m = new Map<string, StructureDoc>();
  snap.docs.forEach((d) => m.set(String((d.data() as any).uid), d.data() as StructureDoc));
  return m;
}

export const grossOf = (st: Pick<SalaryStructure, 'amounts'>, s: PayrollSettings) =>
  r2(s.components.filter((c) => c.kind === 'EARNING' && c.active).reduce((n, c) => n + (st.amounts[c.id] || 0), 0));

export interface InputRow {
  uid: string;
  name: string;
  email: string;
  empId: string;
  department: string;
  title: string;
  hasStructure: boolean;
  monthDays: number;
  /** Calendar-day allocation, available only when it reconciles to the aggregate payable days. */
  payableByDate?: Record<string, number>;
  postExitDays?: number;
  attendanceErrors?: string[];
  payDays: number;
  paidDays: number;
  lopDays: number;
  lop: { absent: number; halfDay: number; unpaidLeave: number; late: number; manual: number; corrections: number };
  paidLeaveDays: number;
  holidays: number;
  weeklyOffs: number;
  incompleteDays: number;
  preJoinDays: number;
  encashDays: number;
  joinDate: string;
  gender: string;
  warnings: string[];
}

export async function loadInputs(cid: string, month: string, ps: PayrollSettings, overrides: Record<string, AttendanceOverrides> = {}, includeUids: string[] = [], controlled = false, exitOverrides: Record<string,string> = {}): Promise<{ rows: InputRow[]; people: Person[]; notes: string[] }> {
  const { from, to } = monthRange(month);
  const monthDays = daysInMonth(month);
  const payDays = payDaysFor(ps, month);
  const [{ settings: ls, configured }, people, profiles, requests, ledger, attSnap, structures] = await Promise.all([
    loadSettings(cid), loadPeople(cid), loadProfiles(cid), companyRequests(cid), companyLedger(cid),
    db().collection('leaveAttendance').where('companyId', '==', cid).where('month', '==', month).get(),
    loadStructures(cid),
  ]);
  const leaveReady = configured && ls.locations.length > 0;
  const notes: string[] = [];
  if (!leaveReady) notes.push('Leave & attendance is not set up, so every day is treated as paid and no loss of pay is applied.');
  if (ps.attendanceMode === 'ATTENDANCE' && !leaveReady) notes.push('Attendance mode needs leave & attendance to be set up.');

  const recs = new Map<string, Map<string, any>>();
  attSnap.docs.forEach((d) => {
    const x = d.data() as any;
    if (!recs.has(x.uid)) recs.set(x.uid, new Map());
    recs.get(x.uid)!.set(x.date, x);
  });
  const fixes = (await pendingCorrections(cid, month)).filter((correction) => !correction.historicalProposalId);
  const unpaidTypes = new Set(ls.types.filter((t) => t.paid === false || t.isLop).map((t) => t.id));

  const exits = new Map<string,string>();
  if(controlled){
    const snap=await db().collection('lifecycleExits').where('companyId','==',cid).get();
    for(const d of snap.docs){const x=d.data() as any;if(['APPROVED','COMPLETED'].includes(x.status)&&isIsoDate(x.lastWorkingDay))exits.set(x.uid,x.lastWorkingDay);}
    for(const [uid,date] of Object.entries(exitOverrides))exits.set(uid,date);
  }
  const extra = new Set(includeUids);
  const rows: InputRow[] = people.filter((p) => extra.has(p.uid) || (controlled && exits.has(p.uid) ? exits.get(p.uid)!>=from : p.active)).map((p) => {
    const prof = effectiveProfile(ls, p, profiles.get(p.uid));
    const explicitJoin = profiles.get(p.uid)?.joinDate;
    const join = explicitJoin && isIsoDate(explicitJoin) ? explicitJoin : '';
    const warnings: string[] = [];
    const mine = requests.filter((r) => r.uid === p.uid);

    let unpaidLeave = 0;
    const unpaidByDate: Record<string,number> = {};
    mine.filter((r) => (r.status === 'APPROVED' || r.status === 'CANCEL_REQUESTED') && unpaidTypes.has(r.typeId)).forEach((r) =>
      r.detail.forEach((d) => { if (d.date >= from && d.date <= to) { unpaidLeave += d.value; unpaidByDate[d.date]=(unpaidByDate[d.date]||0)+d.value; } }));

    let absent = 0, halfDay = 0, late = 0, incomplete = 0, paidLeave = 0, holidays = 0, weeklyOffs = 0;
    let dayRecords: {date:string;status:string}[] = [];
    if (leaveReady) {
      const m = buildMonth(ls, prof.locationId, prof.joinDate, month, recs.get(p.uid) || new Map(), mine);
      dayRecords=m.days;
      incomplete = m.summary.incomplete;
      paidLeave = Math.max(0, r2(m.summary.leave - unpaidLeave));
      holidays = m.summary.holidays;
      weeklyOffs = m.summary.weeklyOffs;
      if (ps.attendanceMode === 'ATTENDANCE') {
        absent = m.summary.absent;
        halfDay = r2(m.summary.halfDay * 0.5);
        if (ps.deductLateMarks) late = m.summary.lateDeductionDays;
      }
    }
    if (incomplete > 0) warnings.push(`${incomplete} day(s) have a check-in but no check-out. Fix them in Attendance before running payroll.`);

    let preJoin = 0;
    if (!join) warnings.push('No joining date is set, so this person is paid for the full month.');
    else if (join > to) preJoin = payDays;
    else if (join > from) preJoin = Math.min(payDays, daysBetween(from, join));

    const manual = r2(overrideList(overrides[p.uid]).reduce((sum,o)=>sum+o.lopDelta,0));
    const corrections = r2(fixes.filter((c) => c.uid === p.uid).reduce((n, c) => n + c.lopDelta, 0));
    if (corrections !== 0) warnings.push(`Includes ${corrections > 0 ? '+' : ''}${corrections} loss-of-pay day(s) corrected from an earlier locked month.`);
    const lopDays = Math.max(0, r2(absent + halfDay + unpaidLeave + late + manual + corrections));
    const payable: Record<string,number> = {};
    if (leaveReady && join && ps.daysBasis==='CALENDAR' && !late && !manual && !corrections && !incomplete) {
      for (const d of dayRecords) {
        const absence=ps.attendanceMode==='ATTENDANCE' ? (d.status==='ABSENT'?1:d.status==='HALF_DAY'?0.5:0) : 0;
        payable[d.date]=d.date<join||d.status==='NOT_EMPLOYED'?0:Math.max(0,1-absence-(unpaidByDate[d.date]||0));
      }
    }
    const allocation=controlled?allocateAttendance({from,to,join,exit:exits.get(p.uid),payDays,days:dayRecords,unpaid:unpaidByDate,attendance:ps.attendanceMode==='ATTENDANCE',lateEvery:ps.attendanceMode==='ATTENDANCE'&&ps.deductLateMarks?ls.lateMarksPerHalfDay:0,override:overrides[p.uid]}):null;
    if(allocation&&corrections!==0)allocation.errors.push('Historical leave correction requires original-period monetary reconciliation.');
    const payableByDate=Object.keys(payable).length===monthDays && r2(Object.values(payable).reduce((a,b)=>a+b,0))===paidDaysFor(payDays,lopDays,preJoin)?payable:undefined;
    const encash = r2(-ledger.filter((e) => e.uid === p.uid && e.kind === 'ENCASH' && e.date >= from && e.date <= to).reduce((n, e) => n + e.delta, 0));
    return {
      uid: p.uid, name: p.name, email: p.email, empId: p.empId, department: p.department, title: p.title,
      hasStructure: structures.has(p.uid), monthDays, ...(payableByDate?{payableByDate}:{}), payDays, paidDays: paidDaysFor(payDays, lopDays, preJoin), lopDays,
      lop: { absent, halfDay, unpaidLeave: r2(unpaidLeave), late, manual, corrections }, paidLeaveDays: paidLeave, holidays, weeklyOffs,
      incompleteDays: incomplete, preJoinDays: preJoin, encashDays: Math.max(0, encash), joinDate: join, gender: prof.gender || '', warnings,
      ...(allocation?{payableByDate:allocation.payableByDate,paidDays:allocation.paidDays,preJoinDays:allocation.preJoinDays,postExitDays:allocation.postExitDays,lopDays:allocation.lopDays,lop:{...allocation.lop,corrections},incompleteDays:allocation.incomplete,attendanceErrors:allocation.errors}:{}),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { rows, people, notes };
}

export interface RunDoc {
  companyId: string;
  month: string;
  status: 'DRAFT' | 'APPROVED' | 'LOCKED' | 'PAID';
  totals: RunTotals;
  warnings: string[];
  skipped: { uid: string; name: string; reason: string }[];
  overrides: Record<string, AttendanceOverrides>;
  calculatedAt: string;
  calculatedBy: string;
  /** Who calculated or changed the run (its makers). Used for separation of duties. */
  calculatedByUid?: string;
  touchedBy?: string[];
  /** Fingerprint of the calculated figures; the approvals below are valid only while it is unchanged. */
  contentHash?: string;
  policyVersionId?: string;
  fundingRequired?: boolean;
  calculationVersionId?: string;
  policyHash?: string;
  /** Exact rules used by the calculation, retained alongside the locked lines. */
  calculationRules?: PayrollSettings;
  validationErrors?: string[];
  deferredRecoveries?: boolean;
  closedAt?: string;
  closedByUid?: string;
  closureEvidence?: { code: string; reference: string; recordedByUid: string; recordedAt: string }[];
  companySnapshot?: PayrollSettings['company'] & { pfRegNo: string; esiRegNo: string; ptRegNo: string; lwfRegNo: string };
  approvals?: Approvals;
  approvedAt?: string;
  approvedBy?: string;
  approvedByUid?: string;
  lockedAt?: string;
  lockedBy?: string;
  paidAt?: string;
  paidBy?: string;
  paidOn?: string;
  paidRef?: string;
  events: { at: string; by: string; action: string; note: string }[];
}

export async function runOf(cid: string, month: string): Promise<RunDoc | null> {
  const snap = await db().collection('payrollRuns').doc(runId(cid, month)).get();
  return snap.exists ? (snap.data() as RunDoc) : null;
}

export async function needOpenMonth(cid: string, month: string) {
  const run = await runOf(cid, month);
  if (run && run.status !== 'DRAFT') {
    throw new PayrollError(409, run.status === 'APPROVED'
      ? `The ${month} payroll is approved. Reopen it before changing anything.`
      : `The ${month} payroll is ${run.status.toLowerCase()} and cannot change. Add this to next month instead.`);
  }
}

export interface LoanDoc {
  companyId: string;
  uid: string;
  label: string;
  approvalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED';
  startMonth?: string;
  authorizationReference?: string;
  proposedByUid?: string;
  reviewedByUid?: string;
  principal: number;
  installment: number;
  balance: number;
  active: boolean;
  appliedMonths: string[];
  note: string;
  by: string;
  createdAt: string;
}

export async function loadLoans(cid: string): Promise<(LoanDoc & { id: string })[]> {
  const snap = await db().collection('payrollLoans').where('companyId', '==', cid).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as LoanDoc) }));
}

export interface LineDoc {
  companyId: string;
  month: string;
  uid: string;
  employee: {
    name: string; empId: string; department: string; title: string; email: string; joinDate: string; state: string;
    pan: string; uan: string; esicNo: string; bankName: string; bankAccountMasked: string; ifsc: string;
  };
  bank: { account: string };
  inputs: Pick<InputRow, 'monthDays' | 'payDays' | 'paidDays' | 'lopDays' | 'lop' | 'paidLeaveDays' | 'holidays' | 'weeklyOffs' | 'encashDays' | 'preJoinDays' | 'postExitDays'>;
  line: PayrollLine;
  /** How the income tax for this month was worked out (AUTO tax mode only). */
  tax?: { regime: string; annualTax: number; taxDeductedSoFar: number; monthsLeft: number; taxableIncome: number };
  createdAt: string;
  calculationSnapshot?: {
    policyHash: string;
    salaryAmounts: Record<string, number>;
    annualCtc: number;
    payableByDate?: Record<string, number>;
    manualAdjustments?: import('../../shared/payrollAttendance.js').DatedOverride[];
    engineVersion?: 'monthly-decimal-v1';
    salaryHasSegments?: boolean;
    esiContinued?: boolean;
    salarySegments?: import('./payrollGovernance.js').PayrollSalarySegment[];
    projectCostShares?: import('./payrollAnalytics.js').ProjectCostShare[];
    projectAllocationConflict?: boolean;
    structure?: Pick<SalaryStructure, 'state' | 'wageCategory' | 'gender' | 'pfApplicable' | 'esicApplicable' | 'pfOnActualWage'>;
    adjustmentIds?: string[];
    autoTds?: number;
    taxReplay?: Pick<Parameters<typeof import('./payrollTax.js').monthlyTds>[0], 'decl' | 'paid' | 'fullMonth'>;
  };
}

export async function loadLines(cid: string, month: string): Promise<LineDoc[]> {
  const snap = await db().collection('payrollRunLines').where('companyId', '==', cid).where('month', '==', month).get();
  return snap.docs.map((d) => d.data() as LineDoc).sort((a, b) => a.employee.name.localeCompare(b.employee.name));
}

export const maskStatutoryIdentifiers = <T extends { pan: string; uan: string; esicNo: string }>(employee: T): T => ({
  ...employee, pan: maskAccount(employee.pan || ''), uan: maskAccount(employee.uan || ''), esicNo: maskAccount(employee.esicNo || ''),
});

export const stripBank = ({ bank: _bank, calculationSnapshot, employee, ...line }: LineDoc) => {
  const masked = { ...line, employee: maskStatutoryIdentifiers(employee) };
  if (!calculationSnapshot) return masked;
  const { taxReplay: _taxReplay, ...snapshot } = calculationSnapshot;
  return { ...masked, calculationSnapshot: snapshot };
};

/** Once a settlement is approved its figures are fixed, so one-off items it covers can no longer change. */
export async function needUnsettled(cid: string, uid: string, month: string) {
  const s = (await db().collection('payrollSettlements').doc(`${cid}__${uid}`).get()).data() as any;
  if (s && ['APPROVED', 'PAID'].includes(s.status) && String(s.input?.lastWorkingDay || '').slice(0, 7) <= month) {
    throw new PayrollError(409, 'This person has an approved full and final settlement. Reopen it before changing their earnings or deductions.');
  }
}
