/** Payroll policy and profile review, operation serialization and durable audit evidence.
 * Existing tenants remain in legacy mode until an independently approved policy is published.
 * The strict workflow deliberately fails closed where approved inputs are unavailable.
 */
import { createHash, randomUUID } from 'node:crypto';
import { db, loadPeople, loadProfiles, nowIso } from './leaveCore.js';
import { isIsoDate, istToday } from '../../shared/leaveEngine.js';
import { paymentSummary, readControls, STEPS, type SalaryVersion, versionAsOf } from '../../shared/payrollControls.js';
import type { PayrollException, PayrollExceptionOwner, PayrollExceptionStatus } from '../../shared/payrollExceptions.js';
import { r2, type PayrollSettings } from '../../shared/payrollEngine.js';
import { clean, fail, loadPayrollSettings, loadStructures, needManage, needMonth, needView, ok, PayrollError, runId, runOf, type LineDoc, type RunDoc, type StructureDoc, type Who, type InputRow, type Result } from './payrollKit.js';

const col = () => db().collection('payrollGovernance');
const key = (cid: string, kind: string, suffix: string) => cid + '__' + kind + '__' + suffix;
const ref = (cid: string, kind: string, suffix: string) => col().doc(key(cid, kind, suffix));
function canonical(v: any): any {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, canonical(v[k])]));
  return v;
}
export const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const label = (x: unknown, max = 300) => String(x ?? '').trim().slice(0, max);
const asData = (s: any) => ({ id: s.id, ...s.data() });
const items = async (cid: string, kind: string): Promise<any[]> => (await col().where('companyId', '==', cid).where('kind', '==', kind).get()).docs.map(asData);
const write = (cid: string, kind: string, suffix: string, data: Record<string, unknown>) => ref(cid, kind, suffix).set(clean({ ...data, companyId: cid, kind }));
const actor = (w: Who) => w.ctx.uid;
export async function acquirePayrollWrite(who: Who, action: string): Promise<() => Promise<void>> {
  const lock = ref(who.cid, 'LOCK', 'company');
  const token = randomUUID();
  await db().runTransaction(async (tx: any) => {
    const prior = await tx.get(lock);
    if (prior.exists && prior.get('token')) throw new PayrollError(409, 'Another payroll operation is in progress. If it was interrupted, an administrator must verify its recovery before clearing the operation lock.');
    tx.set(lock, { companyId: who.cid, kind: 'LOCK', token, action, actorUid: actor(who), at: nowIso() });
  });
  return async () => {
    await db().runTransaction(async (tx: any) => {
      const prior = await tx.get(lock);
      if (prior.get('token') !== token) throw new Error('Payroll operation lock ownership changed');
      tx.set(lock, { companyId: who.cid, kind: 'LOCK', token: '', action, actorUid: actor(who), at: nowIso() });
    });
  };
}
export async function auditPayroll(who: Who, action: string, outcome: string, month = '', target = '', correlation = randomUUID()) {
  await write(who.cid, 'AUDIT', correlation, { action, outcome, month, target, actorUid: actor(who), at: nowIso() });
}
interface Policy {
  id: string; companyId: string; kind: string; status: 'PROPOSED' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  effectiveMonth: string; settings: PayrollSettings; hash: string; evidence: string; proposedBy: string; proposedAt: string;
  approvedBy?: string; approvedAt?: string; decisionNote?: string; maxRecoveryPct: number;
  withdrawnBy?: string; withdrawnAt?: string; withdrawNote?: string;
}
export async function applicablePolicy(cid: string, month: string): Promise<Policy | null> {
  const all = await items(cid, 'POLICY') as Policy[];
  return all.filter(p => p.status === 'APPROVED' && p.effectiveMonth <= month).sort((a,b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0] || null;
}
export async function strictPayroll(cid: string): Promise<boolean> {
  return (await items(cid, 'POLICY')).some(p => p.status === 'APPROVED');
}
const controls = async (cid: string) => readControls((await db().collection('payrollControls').doc(cid).get()).data());
const isReviewer = (c: Awaited<ReturnType<typeof controls>>, uid: string) => c.chain.finance.includes(uid) || c.chain.signatory.includes(uid);
/**
 * An HR approver verifies employee profiles, never their own and never one whose salary they last changed.
 * Only when no HR approver is free to do it may Finance or a signatory.
 */
function canVerifyProfile(c: Awaited<ReturnType<typeof controls>>, who: string, subject: { uid: string; editorUid: string }): boolean {
  const independent = (uid: string) => uid !== subject.uid && uid !== subject.editorUid;
  if (!independent(who)) return false;
  return c.chain.hr.some(independent) ? c.chain.hr.includes(who) : isReviewer(c, who);
}
export async function canReviewPayroll(who: Who): Promise<boolean> { return isReviewer(await controls(who.cid), actor(who)); }
const readyControls = (c: Awaited<ReturnType<typeof controls>>) => c.chain.enabled && c.sod.enabled && c.calendar.enabled && c.calendar.requireFreeze && c.chain.hr.length > 0 && c.chain.finance.length > 0 && c.chain.signatory.length > 0 && new Set([...c.chain.hr,...c.chain.finance,...c.chain.signatory]).size >= 3;
function profileHash(st: StructureDoc, joinDate: string) {
  return fingerprint({ amounts: st.amounts, annualCtc: st.annualCtc, state: st.state, ...(st.wageCategory ? { wageCategory: st.wageCategory } : {}), gender: st.gender || '', pfApplicable: st.pfApplicable, esicApplicable: st.esicApplicable, pfOnActualWage: st.pfOnActualWage, bankName: st.bankName, bankAccount: st.bankAccount, ifsc: st.ifsc, pan: st.pan, uan: st.uan, esicNo: st.esicNo, joinDate });
}
export async function readiness(cid: string) {
  const [people, profiles, structures, checks] = await Promise.all([loadPeople(cid), loadProfiles(cid), loadStructures(cid), items(cid, 'PROFILE')]);
  const byUid = new Map(checks.map(c => [c.uid, c]));
  return people.map(p => {
    const st = structures.get(p.uid), join = profiles.get(p.uid)?.joinDate || '', check = byUid.get(p.uid);
    const issues: string[] = [];
    if (!st || !Object.values(st.amounts || {}).some(v => v > 0)) issues.push('Missing salary structure');
    if (!isIsoDate(join)) issues.push('Missing verified joining date');
    if (st && (!st.pan || !st.state)) issues.push('Missing PAN or tax jurisdiction');
    if (st?.pfApplicable && !st.uan) issues.push('Missing provident fund identifier');
    if (st?.esicApplicable && !st.esicNo) issues.push('Missing ESI identifier');
    const bankReady = !!(st?.bankName && st.bankAccount && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(st.ifsc));
    const hash = st && isIsoDate(join) ? profileHash(st, join) : '';
    const verified = !!hash && check?.hash === hash && check?.status === 'VERIFIED';
    if (!verified) issues.push('Independent profile review required');
    return { uid: p.uid, name: p.name, empId: p.empId, department: p.department, active:p.active, hash, issues, bankReady, verified, bankVerified: bankReady && verified && check.bankVerified === true, verifiedAt: verified ? check.at : '', evidence: verified ? check.evidence : '', editorUid: st?.updatedByUid || '' };
  });
}
export async function requireControlledApproval(who: Who, run: RunDoc) {
  if (!(await strictPayroll(who.cid))) return;
  const [policy, c] = await Promise.all([applicablePolicy(who.cid, run.month), controls(who.cid)]);
  if (!policy || run.policyVersionId !== policy.id || run.policyHash !== policy.hash) throw new PayrollError(409, 'Recalculate using the independently approved policy for this period.');
  if (!readyControls(c) || c.periods[run.month]?.status !== 'FROZEN') throw new PayrollError(409, 'Three-stage approval, separation of duties and frozen inputs are required.');
  if (istToday().slice(0, 7) <= run.month) throw new PayrollError(409, 'The payroll period has not ended.');
  if (run.validationErrors?.length) throw new PayrollError(409, run.validationErrors[0]);
  if (run.skipped.some(s => s.reason !== 'Full and final settlement')) throw new PayrollError(409, 'Resolve omitted employees before approving payroll.');
}
export async function salaryVersionsFor(cid: string) {
  const snap = await db().collection('payrollSalaryVersions').where('companyId','==',cid).get();
  const versions = new Map<string, SalaryVersion[]>();
  for (const d of snap.docs) {
    const v = d.data() as SalaryVersion & { uid: string };
    versions.set(v.uid, [...(versions.get(v.uid) || []), v]);
  }
  return versions;
}
/** Use the historical salary. Mid-month changes are supported for a full calendar month of payable days,
 * with proration-enabled components; ambiguous cases are blocked pending a dated attendance allocation.
 */
export function salaryForPeriod(st: StructureDoc, versions: SalaryVersion[], input: InputRow, month: string, settings: PayrollSettings) {
  const errors: string[] = [];
  const start = month + '-01', end = month + '-' + String(input.monthDays).padStart(2,'0');
  const employmentStart = isIsoDate(input.joinDate) && input.joinDate > start && input.joinDate <= end ? input.joinDate : start;
  const first = versionAsOf(versions, employmentStart);
  const changes = versions.filter(v => v.effectiveFrom > employmentStart && v.effectiveFrom <= end).sort((a,b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.at.localeCompare(b.at));
  if (!first) { errors.push('No salary version effective on the first eligible day of payroll'); return { structure: st, errors }; }
  if (!changes.length) return { structure: { ...st, amounts: first.amounts, annualCtc: first.annualCtc }, errors };
  const dated=input.payableByDate;
  const validDated=dated && Object.keys(dated).length===input.monthDays && Object.entries(dated).every(([d,v])=>isIsoDate(d)&&d>=start&&d<=end&&Number.isFinite(v)&&v>=0&&v<=(input.payDays||input.monthDays)/input.monthDays+1e-9) && r2(Object.values(dated).reduce((a,b)=>a+b,0))===input.paidDays;
  if (!validDated && (settings.daysBasis !== 'CALENDAR' || input.paidDays !== input.monthDays)) {
    errors.push('Mid-period revision requires verified dated payable-day allocation'); return { structure: { ...st, amounts: first.amounts, annualCtc: first.annualCtc }, errors };
  }
  const byDate = new Map<string, SalaryVersion>([[start, first]]);
  for (const v of changes) byDate.set(v.effectiveFrom, v);
  const segments = [...byDate.entries()].map(([effectiveFrom, version]) => ({ effectiveFrom, amounts: version.amounts }));
  const blended = blendSalarySegments(segments, input, settings, validDated ? dated : undefined);
  return { structure: { ...st, amounts: blended.amounts, annualCtc: changes[changes.length - 1].annualCtc }, errors: blended.errors, segments };
}

export interface PayrollSalarySegment {
  effectiveFrom: string;
  amounts: Record<string, number>;
}

export function blendSalarySegments(
  segments: PayrollSalarySegment[], input: Pick<InputRow, 'monthDays' | 'paidDays'>, settings: PayrollSettings,
  payableByDate?: Record<string, number>,
) {
  const errors: string[] = [];
  const totals = segments.map((segment, index) => {
    const next = segments[index + 1]?.effectiveFrom;
    if (payableByDate) return Object.entries(payableByDate)
      .filter(([date]) => date >= segment.effectiveFrom && (!next || date < next)).reduce((units, [, value]) => units + value, 0);
    return (next ? Number(next.slice(8)) : input.monthDays + 1) - Number(segment.effectiveFrom.slice(8));
  });
  const amounts: Record<string, number> = {};
  for (const id of new Set(segments.flatMap((segment) => Object.keys(segment.amounts)))) {
    const values = segments.map((segment) => segment.amounts[id] || 0);
    if (values.every((value) => value === values[0])) {
      amounts[id] = values[0];
      continue;
    }
    const component = settings.components.find((candidate) => candidate.id === id);
    if (!component || !component.prorate || component.kind !== 'EARNING') {
      errors.push('Mid-period change to a non-prorated component requires Finance review: ' + id);
    }
    amounts[id] = r2(values.reduce((total, value, index) => total + value * totals[index] / (input.paidDays || input.monthDays), 0));
  }
  return { amounts, errors };
}
const checklist = [
  ['INPUTS','HR','Attendance and payroll inputs reconciled'],
  ['REVIEW','HR','HR, Finance and signatory approval'],
  ['BANK','Finance','Bank payment and reconciliation'],
  ['STATUTORY','Finance','Statutory filings and acknowledgement'],
  ['ACCOUNTING','Finance','Accounting journal reconciliation'],
  ['DOCUMENTS','HR','Document Governance records and archive'],
] as const;
function exceptionsForMonth(cid: string, month: string) {
  return col().where('companyId', '==', cid).where('kind', '==', 'EXCEPTION').where('month', '==', month);
}

export async function newCalculationExceptions(
  cid: string, month: string, actorUid: string, issues: { owner: PayrollExceptionOwner; summary: string }[],
) {
  const existing = await exceptionsForMonth(cid, month).get();
  const known = new Set(existing.docs.map((entry) => entry.id));
  return issues.flatMap(({ summary, owner }) => {
    const target = ref(cid, 'EXCEPTION', fingerprint([month, summary]));
    if (known.has(target.id)) return [];
    known.add(target.id);
    const at = nowIso();
    return [{ ref: target, data: {
      companyId: cid, kind: 'EXCEPTION', month, summary, owner, status: 'OPEN', at, updatedAt: at,
      events: [{ at, status: 'OPEN', note: 'Flagged during payroll calculation', actorUid }],
    } }];
  });
}

export function preparePayrollSourceException(cid: string, month: string, actorUid: string, source: string, eventId: string, summary: string) {
  const at = nowIso();
  return {
    ref: ref(cid, 'EXCEPTION', fingerprint([month, source, eventId])),
    data: {
      companyId: cid, kind: 'EXCEPTION', month, summary, owner: 'FINANCE', status: 'OPEN',
      source, at, updatedAt: at, events: [{ at, status: 'OPEN', note: 'Recorded from ' + source, actorUid }],
    },
  };
}

function canHandleException(who: Who, c: Awaited<ReturnType<typeof controls>>, owner: PayrollExceptionOwner) {
  if (!c.chain.enabled) return who.canManage;
  return (owner === 'HR' ? c.chain.hr : c.chain.finance).includes(actor(who));
}

async function updateException(who: Who, month: string, body: Record<string, unknown>): Promise<Result> {
  needView(who);
  if ((await runOf(who.cid, month))?.closedAt) return fail(409, 'The payroll period is closed. Record a correction in an open period.');
  const c = await controls(who.cid);
  if (!body.id) {
    needManage(who);
    const summary = label(body.summary, 500);
    const owner = body.owner;
    if (!summary || (owner !== 'HR' && owner !== 'FINANCE')) return fail(400, 'Enter an exception and assign it to HR or Finance.');
    const id = fingerprint([month, summary]);
    const target = ref(who.cid, 'EXCEPTION', id);
    const existing = await target.get();
    if (existing.exists) return ok({ id: target.id });
    const at = nowIso();
    await write(who.cid, 'EXCEPTION', id, {
      month, summary, owner, status: 'OPEN', updatedAt: at, at,
      events: [{ at, status: 'OPEN', note: 'Exception recorded', actorUid: actor(who) }],
    });
    return ok({ id: target.id });
  }

  const target = col().doc(label(body.id, 250));
  const current = (await target.get()).data() as (PayrollException & { companyId: string; kind: string }) | undefined;
  if (!current || current.companyId !== who.cid || current.kind !== 'EXCEPTION' || current.month !== month) return fail(404, 'Exception not found.');
  if (!canHandleException(who, c, current.owner)) return fail(403, 'The assigned payroll role must update this exception.');
  const status = body.status as PayrollExceptionStatus;
  const note = label(body.note, 500);
  if (!['OPEN', 'INVESTIGATING', 'RESOLVED'].includes(status) || !note) return fail(400, 'Choose a status and record the action taken.');
  if (status === current.status) return fail(409, 'Select a different exception status.');
  const at = nowIso();
  await target.update({ status, updatedAt: at, events: [...current.events, { at, status, note, actorUid: actor(who) }] });
  return ok({ id: target.id });
}

async function closePayrollPeriod(who: Who, month: string): Promise<Result> {
  needView(who);
  const c = await controls(who.cid);
  if (!c.chain.signatory.includes(actor(who))) return fail(403, 'An authorized signatory must close payroll.');
  if (!readyControls(c) || c.periods[month]?.status !== 'FROZEN') return fail(409, 'Configure independent approvals and freeze the period first.');
  const exceptions = await exceptionsForMonth(who.cid, month).get();
  if (exceptions.docs.some((entry) => entry.get('status') !== 'RESOLVED')) return fail(409, 'Resolve the open payroll exceptions before closure.');
  const id = runId(who.cid, month);
  const runRef = db().collection('payrollRuns').doc(id);
  const paymentRef = db().collection('payrollPayments').doc(id);
  return db().runTransaction(async (tx: any) => {
    const run = (await tx.get(runRef)).data() as RunDoc | undefined;
    if (!run || run.companyId !== who.cid || run.status !== 'PAID') return fail(409, 'Reconcile and release payroll before closing the period.');
    if (run.closedAt) return ok({ closedAt: run.closedAt });
    const approvals = STEPS.map((step) => run.approvals?.[step]);
    if (!run.policyVersionId || !run.contentHash || approvals.some((approval) => approval?.hash !== run.contentHash) ||
      new Set(approvals.map((approval) => approval?.uid)).size !== STEPS.length) {
      return fail(409, 'The paid run must have an approved policy and three independent approvals for its fingerprint.');
    }
    const policy = (await tx.get(col().doc(run.policyVersionId))).data() as Policy | undefined;
    if (!policy || policy.companyId !== who.cid || policy.kind !== 'POLICY' || policy.status !== 'APPROVED' ||
      policy.effectiveMonth > month || policy.hash !== run.policyHash) return fail(409, 'The approved policy must match the paid run.');
    const payment = (await tx.get(paymentRef)).data();
    if (!payment || payment.companyId !== who.cid || payment.status !== 'CLOSED' || !Array.isArray(payment.instructions)) return fail(409, 'Close the reconciled payment batch first.');
    const totals = paymentSummary(payment.instructions);
    if ((!totals.allPaid && totals.count !== 0) || r2(totals.total) !== run.totals.net) return fail(409, 'Payment results must reconcile with net payroll.');
    const journal = (await tx.get(db().collection('payrollAccountingJournals').doc(id))).data();
    if (!journal || journal.companyId !== who.cid || journal.runHash !== run.contentHash || !journal.acknowledgement?.reference) {
      return fail(409, 'Prepare and reconcile the accounting journal before closing the period.');
    }
    const evidence = [];
    for (const [code, , title] of checklist) {
      const task = (await tx.get(ref(who.cid, 'TASK', month + '__' + code))).data();
      if (!task || task.companyId !== who.cid || task.status !== 'DONE' || !task.evidence) {
        return fail(409, `Record closure evidence for ${title.toLowerCase()}.`);
      }
      if (task.by === actor(who)) return fail(409, 'An independent signatory must verify recorded closure evidence.');
      evidence.push({ code, reference: task.evidence, recordedByUid: task.by, recordedAt: task.at });
    }
    const closedAt = nowIso();
    tx.set(runRef, clean({
      ...run, closedAt, closedByUid: actor(who), closureEvidence: evidence,
      events: [...run.events, { at: closedAt, by: actor(who), action: 'PERIOD_CLOSED', note: 'Payment and closure evidence reconciled' }].slice(-100),
    }));
    return ok({ closedAt });
  });
}

export async function routeGovernance(action: string, method: string, who: Who, b: any, q: any): Promise<Result|null> {
  if (action === 'governance') {
    if (method !== 'GET') return fail(405,'Method not allowed.');
    needView(who);
    const month = needMonth(q.month);
    const [policies, profiles, runs, tasks, audits, c, settings] = await Promise.all([items(who.cid,'POLICY'),readiness(who.cid),db().collection('payrollRuns').where('companyId','==',who.cid).get(),items(who.cid,'TASK'),items(who.cid,'AUDIT'),controls(who.cid),loadPayrollSettings(who.cid)]);
    const summaries = runs.docs.map(d => d.data() as RunDoc).sort((a,b)=>b.month.localeCompare(a.month));
    const run = summaries.find(x=>x.month===month);
    const allTasks = checklist.map(([code,owner,title]) => ({ code,owner,title,status:'OPEN',evidence:'', ...tasks.find(t=>t.month===month && t.code===code) }));
    const policyRows = policies.map(({settings: _settings, ...rest})=>rest).sort((a,b)=>b.effectiveMonth.localeCompare(a.effectiveMonth));
    const register = (await exceptionsForMonth(who.cid, month).get()).docs.map(asData).map(({ companyId: _cid, kind: _kind, ...entry }) => ({
      ...entry, canUpdate: canHandleException(who, c, entry.owner),
    })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const exceptions = [...(run?.validationErrors||[]),...(run?.warnings||[]),...(run?.skipped||[]).map(s=>s.name+': '+s.reason)];
    return ok({month, policies:policyRows, profiles:profiles.map(({editorUid, ...p})=>({ ...p, canVerify: canVerifyProfile(c, actor(who), { uid: p.uid, editorUid }) })), strict:policyRows.some(p=>p.status==='APPROVED'), configured:settings.configured, settingsHash:fingerprint(settings.settings), controlReady:readyControls(c), canReview:isReviewer(c,actor(who)), canClose:c.chain.signatory.includes(actor(who)), canWithdraw:who.ctx.isCompanyAdmin||c.chain.signatory.includes(actor(who)), run:run?{month:run.month,status:run.status,closedAt:run.closedAt||'',totals:run.totals,policyVersionId:run.policyVersionId||''}:null, trends:summaries.slice(0,12).reverse().map(x=>({month:x.month,status:x.status,totals:x.totals})), exceptions, exceptionRegister: register, tasks:allTasks, audit:audits.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,100)});
  }
  if (!['policy-propose','policy-decide','policy-withdraw','profile-verify','governance-task','close-period','governance-exception'].includes(action)) return null;
  if (method !== 'POST') return fail(405,'Method not allowed.');
  if (action === 'governance-exception') return updateException(who, needMonth(b.month), b);
  if (action === 'close-period') return closePayrollPeriod(who, needMonth(b.month));
  if (action === 'policy-propose') {
    needManage(who);
    const effectiveMonth = needMonth(b.effectiveMonth);
    const {settings,configured} = await loadPayrollSettings(who.cid);
    if (!configured) return fail(409,'Configure payroll first.');
    if (fingerprint(settings)!==b.expectedHash) return fail(409,'Payroll settings changed; refresh before proposing.');
    const evidence=label(b.evidence,500);
    const maxRecoveryPct=Number(b.maxRecoveryPct);
    if (!evidence || !Number.isFinite(maxRecoveryPct) || maxRecoveryPct<=0 || maxRecoveryPct>100) return fail(400,'Enter approved policy/CA reference and permitted recovery percentage.');
    if ((await items(who.cid,'POLICY')).some(p=>p.effectiveMonth===effectiveMonth && p.status!=='REJECTED' && p.status!=='WITHDRAWN')) return fail(409,'A policy for this effective month already exists.');
    const id=randomUUID();
    await write(who.cid,'POLICY',id,{status:'PROPOSED',effectiveMonth,settings,hash:fingerprint(settings),evidence,maxRecoveryPct,proposedBy:actor(who),proposedAt:nowIso()});
    return ok({id:key(who.cid,'POLICY',id)});
  }
  if (action === 'policy-decide') {
    needView(who);
    const c=await controls(who.cid);
    if (!isReviewer(c,actor(who))) return fail(403,'Finance or signatory review required.');
    const pRef=col().doc(label(b.id,250)), snap=await pRef.get(), p=snap.data() as Policy|undefined;
    if (!p || p.companyId!==who.cid || p.kind!=='POLICY') return fail(404,'Policy not found.');
    if (p.status!=='PROPOSED'||p.proposedBy===actor(who)) return fail(409,'An independent reviewer must decide the proposed policy.');
    const decision=label(b.decision), note=label(b.note,500);
    if (!['APPROVED','REJECTED'].includes(decision)||!note||b.expectedHash!==p.hash) return fail(400,'Choose a decision, review the fingerprint, and enter a reason.');
    if (decision==='APPROVED'&&!readyControls(c)) return fail(409,'Configure independent approvers, separation of duties and mandatory input freeze first.');
    await pRef.update({status:decision,approvedBy:actor(who),approvedAt:nowIso(),decisionNote:note});
    return ok({ status: decision, month: p.effectiveMonth });
  }
  if (action === 'policy-withdraw') {
    // Takes an approved policy out of force, which ends controlled payroll so the approval chain, separation of duties and
    // input freeze can be changed again. Months already approved or closed keep their record.
    needView(who);
    const c=await controls(who.cid);
    if (!who.ctx.isCompanyAdmin && !c.chain.signatory.includes(actor(who))) return fail(403,'Only the final signatory or a company administrator can withdraw a payroll policy.');
    const pRef=col().doc(label(b.id,250)), snap=await pRef.get(), p=snap.data() as Policy|undefined;
    if (!p || p.companyId!==who.cid || p.kind!=='POLICY') return fail(404,'Policy not found.');
    if (p.status!=='APPROVED') return fail(409,'Only an approved policy can be withdrawn.');
    const note=label(b.note,500);
    if (!note.trim()) return fail(400,'Enter the reason for withdrawing the policy.');
    await pRef.update({status:'WITHDRAWN',withdrawnBy:actor(who),withdrawnAt:nowIso(),withdrawNote:note});
    await auditPayroll(who,'POLICY_WITHDRAWN','SUCCESS',p.effectiveMonth,p.id);
    return ok({ status: 'WITHDRAWN', month: p.effectiveMonth });
  }
  if (action === 'profile-verify') {
    needView(who);
    const c=await controls(who.cid);
    if (!c.chain.hr.includes(actor(who)) && !isReviewer(c,actor(who))) return fail(403,'HR approver verification required.');
    const uid=label(b.uid,128), p=(await readiness(who.cid)).find(x=>x.uid===uid);
    if (!p || !p.hash) return fail(409,'Complete the employee payroll profile first.');
    if (p.editorUid===actor(who)||uid===actor(who)) return fail(403,'An independent person must verify the profile.');
    if (!canVerifyProfile(c,actor(who),{uid,editorUid:p.editorUid})) return fail(403,'An HR approver must verify this profile.');
    if (p.hash!==b.expectedHash||p.issues.some(x=>x!=='Independent profile review required')) return fail(409,'Resolve missing information and refresh the profile.');
    const evidence=label(b.evidence,500);
    if (!evidence) return fail(400,'Enter the verification evidence reference.');
    if (b.bankVerified===true&&!p.bankReady) return fail(400,'Bank information is incomplete.');
    await write(who.cid,'PROFILE',uid,{uid,hash:p.hash,status:'VERIFIED',bankVerified:b.bankVerified===true,evidence,by:actor(who),at:nowIso()});
    return ok({});
  }
  needManage(who);
  const month=needMonth(b.month), code=label(b.code), evidence=label(b.evidence,500);
  if ((await runOf(who.cid, month))?.closedAt) return fail(409, 'The payroll period has been closed.');
  if (!checklist.some(x=>x[0]===code)||!evidence) return fail(400,'Choose a task and enter evidence.');
  if (!['DONE','OPEN'].includes(b.status)) return fail(400,'Choose a valid task status.');
  await write(who.cid,'TASK',month+'__'+code,{month,code,status:b.status,evidence,by:actor(who),at:nowIso()});
  return ok({});
}
