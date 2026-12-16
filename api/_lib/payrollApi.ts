/**
 * Payroll API (one router, reached as /api/leave/payroll-<action> so it needs no extra serverless function).
 *
 * Who can do what:
 *   - everyone signed in to an active company: see their own payslips (only after a run is locked)
 *   - payroll.view: read runs, salaries, inputs and any payslip (read-only)
 *   - payroll.manage (and the company admin): set up payroll, edit salaries, calculate, approve, lock
 *
 * Collections (closed to browsers by firestore.rules; every record carries companyId):
 *   payrollSettings/{companyId}              components, statutory settings, professional tax slabs
 *   payrollStructures/{companyId__uid}       one person's salary and statutory/bank identifiers
 *   payrollAdjustments/{id}                  one-off earnings or deductions for a month
 *   payrollLoans/{id}                        advances and loans recovered in instalments
 *   payrollRuns/{companyId__YYYY-MM}         one run per month: DRAFT > APPROVED > LOCKED > PAID
 *   payrollRunLines/{companyId__month__uid}  each person's calculated line (a snapshot, immutable once locked)
 *
 * Also routed from here: payrollExtras.ts (salary revisions, expense claims, full and final settlements) and
 * payrollTax.ts (tax declarations, TDS projection, annual tax statement). Shared helpers live in payrollKit.ts.
 */
import { authErrorResponse, featureGate } from './authContext.js';
import { monthRange } from './leaveApi.js';
import { companyLedger, companyRequests, db, loadPeople, loadProfiles, nowIso, personByUid, str } from './leaveCore.js';
import { overrideList, updateDatedOverrides } from '../../shared/payrollAttendance.js';
import { isIsoDate, istToday } from '../../shared/leaveEngine.js';
import {
  INDIAN_STATES, calculateLine, isTdsComponent, lineFacts, maskAccount, r2, splitCtc, starterPayrollSettings, totalsOf,
  type Adjustment, type CtcTemplateRow, type LwfRule, type PayComponent, type PayrollSettings, type PtSlab, type WageFloorRule,
} from '../../shared/payrollEngine.js';
import { fyStartYear, sanitizeTaxSettings } from '../../shared/taxEngine.js';
import {
  PayrollError, actorName, canManagePayrollQueries, canViewPayrollAnalytics, canViewPayrollIdentifiers, hasStatutoryExportPermission, clean, commitChunks, fail, grossOf, lineId, loadInputs, loadLines, loadLoans, loadPayrollSettings, loadStructures, maskStatutoryIdentifiers,
  money, needManage, needMonth, needOpenMonth, needView, num, ok, runId, runOf, runPayrollTransaction, slug, stripBank, structureId, whoIs,
  type InputRow, type LineDoc, type LoanDoc, type PayrollRequestIn, type Result, type RunDoc, type StructureDoc, type Who,
  needUnsettled,
} from './payrollKit.js';
import { createPayrollQuery, listPayrollQueries, replyToPayrollQuery } from './payrollQueriesApi.js';
import { loadPayrollProjectSources, payrollAnalytics, projectCostShares } from './payrollAnalytics.js';
import { loadEsiContinuingEmployees } from './payrollEsi.js';
import { routePayrollParity } from './payrollParityApi.js';
import { routePayrollFiling } from './payrollFilingRegister.js';
import { followPayrollEvent, recordUnexpectedPayrollFailure, reviewPayrollWorkflow, runPayrollWorkflow } from './payrollAutomation.js';
import { archiveOnLock, archivePayrollVersion, loadArchivedPayrollLine } from './payrollArchive.js';
import { routePayrollDocuments } from './payrollDocuments.js';
import { loadQueuedHistoricalMovements, routeHistoricalPayroll } from './payrollHistoricalApi.js';
import { routeAccounting } from './accountingApi.js';
import { approveProblem, guardFrozen, loadControls, noteChange, paymentBlocksPaid, recordVersion, releaseProblem, routeControls, runHash } from './payrollControlsApi.js';
import { acquirePayrollWrite, applicablePolicy, auditPayroll, canReviewPayroll, fingerprint, newCalculationExceptions, readiness, requireControlledApproval, routeGovernance, salaryForPeriod, salaryVersionsFor, strictPayroll } from './payrollGovernance.js';
import { routeStatutory } from './statutoryApi.js';
import { payrollChecks } from './flagsApi.js';
import { dueRevisionCount, isLineManager, loadApprovedClaims, routeExtras, settledHistoricalIds, settledMap } from './payrollExtras.js';
import {
  declarationFor, fullMonthFacts, getDeclaration, listDeclarations, loadDeclarations, monthlyTds, paidLinesInFy, PRIOR_PAY_FIX, priorPayMissingSince, saveDeclaration, sumPaid, taxPreview,
  taxStatement, tdsRegister, verifyDeclaration, requestRegimeChange, reviewRegimeChange,
} from './payrollTax.js';

export { PayrollError, loadPayrollSettings };
export type { PayrollRequestIn };
export function sanitizePayrollSettings(input: any): PayrollSettings {
  if (!input || typeof input !== 'object') throw new PayrollError(400, 'Settings are missing.');
  const usedIds = new Set<string>();
  const usedCodes = new Set<string>();
  const components: PayComponent[] = (Array.isArray(input.components) ? input.components : []).slice(0, 40).map((c: any, i: number) => {
    const kind: PayComponent['kind'] = c?.kind === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING';
    let id = slug(str(c?.id, 40)) || slug(str(c?.code, 12)) || `item-${i + 1}`;
    let n = 2;
    const base = id;
    while (usedIds.has(id)) id = `${base}-${n++}`;
    usedIds.add(id);
    let code = str(c?.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '') || `C${i + 1}`;
    while (usedCodes.has(code)) code = `${code}X`;
    usedCodes.add(code);
    return {
      id, code, name: str(c?.name, 60) || code, kind, active: c?.active !== false,
      prorate: kind === 'EARNING' ? c?.prorate !== false : false,
      pfWage: kind === 'EARNING' && c?.pfWage === true,
      esicWage: kind === 'EARNING' && c?.esicWage !== false,
      isBasic: kind === 'EARNING' && c?.isBasic === true ? true : undefined,
      isHra: kind === 'EARNING' && c?.isHra === true ? true : undefined,
      isTds: kind === 'DEDUCTION' && c?.isTds === true ? true : undefined,
    } as PayComponent;
  });
  let basicSeen = false;
  components.forEach((c) => {
    if (c.isBasic) {
      if (basicSeen) c.isBasic = undefined;
      basicSeen = true;
    }
  });
  const ids = new Set(components.filter((c) => c.kind === 'EARNING').map((c) => c.id));

  const ctcTemplate: CtcTemplateRow[] = (Array.isArray(input.ctcTemplate) ? input.ctcTemplate : [])
    .filter((r: any) => ids.has(str(r?.componentId, 40)))
    .slice(0, 40)
    .map((r: any) => ({
      componentId: str(r.componentId, 40),
      mode: ['PERCENT_OF_CTC', 'PERCENT_OF_BASIC', 'FIXED', 'BALANCE'].includes(r.mode) ? r.mode : 'FIXED',
      value: num(r.value, 0, 100_000_000, 0),
    }));
  if (ctcTemplate.filter((r) => r.mode === 'BALANCE').length > 1) throw new PayrollError(400, 'Only one component can be the balancing component.');

  const states: Record<string, PtSlab[]> = {};
  for (const [state, slabs] of Object.entries<any>(input.pt?.states || {})) {
    if (!INDIAN_STATES.includes(state) || !Array.isArray(slabs)) continue;
    states[state] = slabs.slice(0, 20).map((s: any) => ({
      from: num(s?.from, 0, 100_000_000, 0),
      to: s?.to === null || s?.to === '' || s?.to === undefined ? null : num(s.to, 0, 100_000_000, 0),
      amount: num(s?.amount, 0, 100_000, 0),
      ...(s?.febAmount !== undefined && s?.febAmount !== null && s?.febAmount !== '' ? { febAmount: num(s.febAmount, 0, 100_000, 0) } : {}),
      gender: s?.gender === 'F' || s?.gender === 'M' ? s.gender : 'ANY',
    }));
  }
  const defaultState = INDIAN_STATES.includes(str(input.pt?.defaultState, 60)) ? str(input.pt.defaultState, 60) : '';

  const lwfStates: Record<string, LwfRule> = {};
  for (const [state, rule] of Object.entries<any>(input.lwf?.states || {})) {
    if (!INDIAN_STATES.includes(state) || !rule || typeof rule !== 'object') continue;
    const months = Array.from(new Set((Array.isArray(rule.months) ? rule.months : []).map((m: any) => Math.trunc(Number(m))).filter((m: number) => m >= 1 && m <= 12))).sort((a: any, b: any) => a - b) as number[];
    lwfStates[state] = { months, employee: num(rule.employee, 0, 100_000, 0), employer: num(rule.employer, 0, 100_000, 0) };
  }

  const wageFloors: WageFloorRule[] = [];
  const floorKeys = new Set<string>();
  if (input.wageFloors !== undefined && (!Array.isArray(input.wageFloors) || input.wageFloors.length > 150)) {
    throw new PayrollError(400, 'Provide up to 150 approved wage-floor rules.');
  }
  for (const row of input.wageFloors || []) {
    const state = str(row?.state, 60);
    const category = str(row?.category, 60).toUpperCase();
    const componentIds = [...new Set<string>(Array.isArray(row?.componentIds) ? row.componentIds : [])];
    const monthlyFloor = money(row?.monthlyFloor, 'Monthly wage floor');
    const key = fingerprint([state, category]);
    if (!INDIAN_STATES.includes(state) || !category || monthlyFloor <= 0 || floorKeys.has(key) ||
      !componentIds.length || componentIds.some((id) => !components.some((component) => component.id === id && component.active && component.kind === 'EARNING'))) {
      throw new PayrollError(400, 'Wage floor rules need a unique state and category, a positive floor and qualifying active earnings.');
    }
    floorKeys.add(key);
    wageFloors.push({ state, category, monthlyFloor, componentIds });
  }
  const esiContinuity = input.esic?.continuity;
  if (esiContinuity && (!Number.isInteger(esiContinuity.anchorMonth) || esiContinuity.anchorMonth < 1 ||
    esiContinuity.anchorMonth > 12 || !Number.isInteger(esiContinuity.periodMonths) || esiContinuity.periodMonths < 1 ||
    esiContinuity.periodMonths > 12 || 12 % esiContinuity.periodMonths !== 0)) {
    throw new PayrollError(400, 'Set an ESIC start month from 1 to 12 and a contribution period that divides 12 months.');
  }
  return {
    ...(wageFloors.length ? { wageFloors } : {}),
    daysBasis: input.daysBasis === 'FIXED_30' ? 'FIXED_30' : 'CALENDAR',
    attendanceMode: input.attendanceMode === 'ATTENDANCE' ? 'ATTENDANCE' : 'LEAVE_ONLY',
    deductLateMarks: input.deductLateMarks === true,
    encashmentBase: input.encashmentBase === 'GROSS' ? 'GROSS' : 'BASIC',
    components, ctcTemplate,
    pf: {
      enabled: input.pf?.enabled !== false,
      employeePct: num(input.pf?.employeePct, 0, 100, 12), employerPct: num(input.pf?.employerPct, 0, 100, 12),
      edliPct: num(input.pf?.edliPct, 0, 100, 0.5), adminPct: num(input.pf?.adminPct, 0, 100, 0.5),
      wageCeiling: num(input.pf?.wageCeiling, 0, 100_000_000, 15000),
    },
    esic: {
      enabled: input.esic?.enabled !== false,
      employeePct: num(input.esic?.employeePct, 0, 100, 0.75), employerPct: num(input.esic?.employerPct, 0, 100, 3.25),
      wageCeiling: num(input.esic?.wageCeiling, 0, 100_000_000, 21000),
      ...(esiContinuity ? { continuity: { anchorMonth: esiContinuity.anchorMonth, periodMonths: esiContinuity.periodMonths } } : {}),
    },
    pt: { enabled: input.pt?.enabled !== false, defaultState, states },
    lwf: { enabled: input.lwf?.enabled === true, states: lwfStates },
    company: {
      legalName: str(input.company?.legalName, 120), address: str(input.company?.address, 300),
      tan: str(input.company?.tan, 12).toUpperCase(), pan: str(input.company?.pan, 12).toUpperCase(),
    },
    gratuity: {
      enabled: input.gratuity?.enabled !== false, minYears: num(input.gratuity?.minYears, 0, 50, 5), daysPerYear: num(input.gratuity?.daysPerYear, 0, 365, 15),
      divisor: Math.max(1, num(input.gratuity?.divisor, 1, 365, 26)), cap: num(input.gratuity?.cap, 0, 1_000_000_000, 2_000_000),
    },
    defaultNoticeDays: num(input.defaultNoticeDays, 0, 365, 30),
    claims: {
      categories: ((cats) => (cats.length ? cats : ['Other']))([...new Set<string>((Array.isArray(input.claims?.categories) ? input.claims.categories : []).map((c: any) => str(c, 40)).filter(Boolean))].slice(0, 20)),
      billRequiredAbove: num(input.claims?.billRequiredAbove, 0, 100_000_000, 500),
    },
    tax: sanitizeTaxSettings(input.tax),
  };
}

async function getSettings(who: Who): Promise<Result> {
  needView(who);
  const { settings, configured } = await loadPayrollSettings(who.cid);
  return ok({ settings, configured, states: INDIAN_STATES, canManage: who.canManage });
}

async function saveSettings(who: Who, body: any): Promise<Result> {
  needManage(who);
  const settings = sanitizePayrollSettings(body?.settings);
  await db().collection('payrollSettings').doc(who.cid).set(clean({ ...settings, companyId: who.cid, updatedAt: nowIso() }));
  return ok({ settings });
}

async function applyStarter(who: Who): Promise<Result> {
  needManage(who);
  const prev = await loadPayrollSettings(who.cid);
  if (prev.configured) throw new PayrollError(409, 'Payroll is already set up. Edit the existing setup instead.');
  const company = await db().collection('companies').doc(who.cid).get();
  const settings = starterPayrollSettings();
  settings.company.legalName = str(company.get('name'), 120);
  await db().collection('payrollSettings').doc(who.cid).set(clean({ ...settings, companyId: who.cid, updatedAt: nowIso() }));
  return ok({ settings });
}

// ------------------------------------------------------------------ salary structures


function cleanAmounts(raw: any, s: PayrollSettings): Record<string, number> {
  const out: Record<string, number> = {};
  const known = new Set(s.components.map((c) => c.id));
  for (const [k, v] of Object.entries<any>(raw || {})) {
    if (!known.has(k)) continue;
    const n = money(v, `Amount for ${k}`);
    if (n !== 0) out[k] = n;
  }
  return out;
}

const yes = (v: unknown, dflt: boolean) => {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return dflt;
  return !/^(n|no|false|0|na|n\/a)$/.test(t);
};

function buildStructure(cid: string, uid: string, b: any, s: PayrollSettings, prev: StructureDoc | undefined, by: string): StructureDoc {
  const state = str(b?.state, 60);
  if (state && !INDIAN_STATES.includes(state)) throw new PayrollError(400, `Unknown state ${state}.`);
  const amounts = cleanAmounts(b?.amounts, s);
  const doc: StructureDoc = {
    companyId: cid, uid, amounts, annualCtc: b?.annualCtc !== undefined && b?.annualCtc !== '' ? money(b.annualCtc, 'Annual CTC') : prev?.annualCtc || 0,
    state: state || prev?.state || '', wageCategory: str(b?.wageCategory ?? prev?.wageCategory, 60).toUpperCase(), gender: prev?.gender || '',
    pfApplicable: b?.pfApplicable !== undefined ? b.pfApplicable === true : prev?.pfApplicable ?? true,
    esicApplicable: b?.esicApplicable !== undefined ? b.esicApplicable === true : prev?.esicApplicable ?? true,
    pfOnActualWage: b?.pfOnActualWage !== undefined ? b.pfOnActualWage === true : prev?.pfOnActualWage ?? false,
    pan: str(b?.pan ?? prev?.pan, 20).toUpperCase(), uan: str(b?.uan ?? prev?.uan, 20), esicNo: str(b?.esicNo ?? prev?.esicNo, 20),
    bankName: str(b?.bankName ?? prev?.bankName, 80), bankAccount: str(b?.bankAccount ?? prev?.bankAccount, 30).replace(/\s+/g, ''),
    ifsc: str(b?.ifsc ?? prev?.ifsc, 15).toUpperCase(),
    ...(prev?.sourceOfferId ? { sourceOfferId: prev.sourceOfferId } : {}),
    updatedAt: nowIso(), updatedBy: by,
    history: prev ? [{ at: prev.updatedAt, by: prev.updatedBy, amounts: prev.amounts, annualCtc: prev.annualCtc }, ...(prev.history || [])].slice(0, 20) : [],
  };
  return doc;
}

/**
 * Gives a new joiner a salary structure from the approved offer CTC (lakhs per year), unless they already have one.
 * Used by the automatic joining step. Never throws; the note says what happened.
 */
export async function createStructureFromOffer(cid: string, uid: string, ctcLpa: number, by: string, source: { offerId: string; joiningDate: string }): Promise<{ done: boolean; note: string }> {
  try {
    const { settings, configured } = await loadPayrollSettings(cid);
    if (!configured) return { done: false, note: 'Payroll is not set up yet, so no salary structure was created. Add it in Payroll > Salary structures.' };
    const ref = db().collection('payrollStructures').doc(structureId(cid, uid));
    if ((await ref.get()).exists) return { done: true, note: 'Salary structure already existed.' };
    const annual = Math.round(Number(ctcLpa) * 100000);
    if (!Number.isFinite(annual) || annual <= 0) return { done: false, note: 'The offer has no CTC, so no salary structure was created.' };
    const split = splitCtc(annual, settings.ctcTemplate, settings.components);
    if (split.warnings.length) return { done: false, note: `Salary structure not created: ${split.warnings[0]} Set it up in Payroll > Salary structures.` };
    const built = buildStructure(cid, uid, { amounts: split.amounts, annualCtc: annual }, settings, undefined, by);
    if (!isIsoDate(source.joiningDate)) return { done: false, note: 'The approved offer needs a valid joining date.' };
    const at = nowIso();
    const sourceHash = fingerprint([cid, uid, source.offerId, source.joiningDate, annual]);
    const version = db().collection('payrollSalaryVersions').doc(`${structureId(cid, uid)}__${sourceHash}`);
    const receipts = db().collection('payrollWorkflowReceipts');
    const receipt = receipts.doc(sourceHash);
    const activationId = fingerprint([cid, 'PAY-WF-002', sourceHash]);
    const activation = receipts.doc(activationId);
    const created = await runPayrollTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return false;
      if ((await tx.get(version)).exists) throw new PayrollError(409, 'A salary version already exists for this accepted offer.');
      tx.set(ref, clean({ ...built, sourceOfferId: source.offerId }));
      tx.set(version, {
        companyId: cid, uid, effectiveFrom: source.joiningDate, amounts: built.amounts, annualCtc: built.annualCtc,
        source: 'OFFER', offerId: source.offerId, by, at,
      });
      tx.set(receipt, {
        companyId: cid, month: source.joiningDate.slice(0, 7), workflow: 'PAY-WF-003', eventId: sourceHash,
        requestHash: sourceHash, status: 'COMPLETED', actorUid: 'payroll-onboarding',
        createdAt: at, completedAt: at, result: ok({ outcome: { salaryAssigned: true } }),
      });
      tx.set(activation, {
        companyId: cid, month: source.joiningDate.slice(0, 7), workflow: 'PAY-WF-002', eventId: sourceHash,
        requestHash: sourceHash, status: 'COMPLETED', actorUid: 'payroll-onboarding',
        createdAt: at, completedAt: at,
        result: ok({ outcome: { salaryAssigned: true, requiresProfileVerification: true } }),
      });
      return true;
    });
    return { done: true, note: created
      ? `Salary structure created from the offer (${ctcLpa} LPA). Add bank and statutory information for independent profile verification.`
      : 'Salary structure already existed.' };
  } catch (e: any) {
    return { done: false, note: `Salary structure not created: ${e?.message || 'unknown problem'}.` };
  }
}

async function structures(who: Who): Promise<Result> {
  needView(who);
  const [{ settings }, people, map] = await Promise.all([loadPayrollSettings(who.cid), loadPeople(who.cid), loadStructures(who.cid)]);
  const rows = people.filter((p) => p.active).map((p) => {
    const st = map.get(p.uid);
    return {
      uid: p.uid, name: p.name, email: p.email, empId: p.empId, department: p.department, title: p.title,
      hasStructure: !!st, monthlyGross: st ? grossOf(st, settings) : 0, annualCtc: st?.annualCtc || 0, state: st?.state || '',
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return ok({ rows });
}

async function structureOf(who: Who, q: any): Promise<Result> {
  needView(who);
  const uid = str(q.uid, 128);
  const person = await personByUid(who.cid, uid);
  if (!person) return fail(404, 'Employee not found.');
  const snap = await db().collection('payrollStructures').doc(structureId(who.cid, uid)).get();
  const structure = snap.exists ? snap.data() as StructureDoc : null;
  if (structure && !canViewPayrollIdentifiers(who)) {
    Object.assign(structure, {
      bankAccount: maskAccount(structure.bankAccount || ''), pan: maskAccount(structure.pan || ''),
      uan: maskAccount(structure.uan || ''), esicNo: maskAccount(structure.esicNo || ''),
    });
  }
  return ok({ person: { uid: person.uid, name: person.name, empId: person.empId }, structure });
}

async function saveStructure(who: Who, body: any): Promise<Result> {
  needManage(who);
  const uid = str(body?.uid, 128);
  const person = await personByUid(who.cid, uid);
  if (!person) return fail(404, 'Employee not found.');
  const { settings, configured } = await loadPayrollSettings(who.cid);
  if (!configured) throw new PayrollError(409, 'Set up payroll components first.');
  const ref = db().collection('payrollStructures').doc(structureId(who.cid, uid));
  const prev = await ref.get();
  const doc = buildStructure(who.cid, uid, body, settings, prev.exists ? (prev.data() as StructureDoc) : undefined, await actorName(who));
  if (Object.keys(doc.amounts).length === 0) throw new PayrollError(400, 'Enter at least one salary component.');
  doc.updatedByUid = who.ctx.uid;
  await ref.set(doc);
  const before = prev.exists ? (prev.data() as StructureDoc) : undefined;
  if (!before || JSON.stringify(before.amounts) !== JSON.stringify(doc.amounts) || before.annualCtc !== doc.annualCtc) {
    await recordVersion(who.cid, uid, { effectiveFrom: isIsoDate(body?.effectiveFrom) ? body.effectiveFrom : istToday(), amounts: doc.amounts, annualCtc: doc.annualCtc, source: 'EDIT', by: doc.updatedBy, note: str(body?.versionNote, 200) });
  }
  return ok({});
}

async function splitCtcAction(who: Who, body: any): Promise<Result> {
  needManage(who);
  const { settings } = await loadPayrollSettings(who.cid);
  const res = splitCtc(money(body?.annualCtc, 'Annual CTC'), settings.ctcTemplate, settings.components);
  return ok(res);
}

async function importStructures(who: Who, body: any): Promise<Result> {
  needManage(who);
  const { settings, configured } = await loadPayrollSettings(who.cid);
  if (!configured) throw new PayrollError(409, 'Set up payroll components first.');
  const rows: Record<string, string>[] = Array.isArray(body?.rows) ? body.rows.slice(0, 1000) : [];
  const [people, existing, by] = await Promise.all([loadPeople(who.cid), loadStructures(who.cid), actorName(who)]);
  const errors: { row: number; error: string }[] = [];
  const ops: { ref: any; data: any }[] = [];
  const versions: { uid: string; amounts: Record<string, number>; annualCtc: number }[] = [];
  const seen = new Set<string>();
  rows.forEach((raw, i) => {
    const r: Record<string, string> = {};
    Object.entries(raw || {}).forEach(([k, v]) => (r[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = String(v ?? '').trim()));
    const person = people.find((p) => p.email === (r.email || '').toLowerCase());
    if (!person) return errors.push({ row: i + 2, error: `No employee with email ${r.email || '(empty)'}` });
    if (seen.has(person.uid)) return errors.push({ row: i + 2, error: `${person.email} appears twice in this file` });
    seen.add(person.uid);
    try {
      const amounts: Record<string, number> = {};
      settings.components.forEach((c) => {
        const cell = r[c.code.toLowerCase()];
        if (cell !== undefined && cell !== '') amounts[c.id] = money(cell.replace(/,/g, ''), c.code);
      });
      let annualCtc = r.annualctc ? money(r.annualctc.replace(/,/g, ''), 'annual_ctc') : 0;
      let usedAmounts = amounts;
      if (Object.keys(amounts).length === 0) {
        if (!annualCtc) throw new PayrollError(400, 'Give salary component columns or annual_ctc');
        const split = splitCtc(annualCtc, settings.ctcTemplate, settings.components);
        if (split.warnings.length) throw new PayrollError(400, split.warnings[0]);
        usedAmounts = split.amounts;
      } else if (!annualCtc) {
        annualCtc = r2(grossOf({ amounts }, settings) * 12);
      }
      const prev = existing.get(person.uid);
      const doc = buildStructure(who.cid, person.uid, {
        amounts: usedAmounts, annualCtc, state: r.state, pan: r.pan || undefined, uan: r.uan || undefined, esicNo: r.esicno || undefined,
        bankName: r.bankname || undefined, bankAccount: r.bankaccount || undefined, ifsc: r.ifsc || undefined,
        pfApplicable: yes(r.pf, prev?.pfApplicable ?? true), esicApplicable: yes(r.esic, prev?.esicApplicable ?? true),
      }, settings, prev, by);
      doc.updatedByUid = who.ctx.uid;
      ops.push({ ref: db().collection('payrollStructures').doc(structureId(who.cid, person.uid)), data: doc });
      if (!prev || JSON.stringify(prev.amounts) !== JSON.stringify(doc.amounts) || prev.annualCtc !== doc.annualCtc) {
        versions.push({ uid: person.uid, amounts: doc.amounts, annualCtc: doc.annualCtc });
      }
    } catch (e: any) {
      errors.push({ row: i + 2, error: e?.message || 'Invalid row' });
    }
  });
  await commitChunks(ops);
  for (const v of versions) await recordVersion(who.cid, v.uid, { effectiveFrom: istToday(), amounts: v.amounts, annualCtc: v.annualCtc, source: 'IMPORT', by });
  return ok({ saved: ops.length, errors });
}

// ------------------------------------------------------------------ monthly inputs (phase 1)


async function inputs(who: Who, q: any): Promise<Result> {
  needView(who);
  const month = needMonth(q.month);
  const { settings } = await loadPayrollSettings(who.cid);
  const run = await db().collection('payrollRuns').doc(runId(who.cid, month)).get();
  const overrides = run.exists ? (run.get('overrides') || {}) : {};
  const { rows, notes } = await loadInputs(who.cid, month, settings, overrides);
  // The HR-reviewed leave summary: what feeds payroll, what is still pending, and the approval state of the month.
  const { from, to } = monthRange(month);
  const [ledger, requests] = await Promise.all([companyLedger(who.cid), companyRequests(who.cid)]);
  const summary = rows.map((r) => {
    const mine = requests.filter((q) => q.uid === r.uid);
    const pendingLeave = Math.round(mine.filter((q) => ['PENDING', 'INFO_REQUESTED'].includes(q.status))
      .reduce((n, q) => n + q.detail.filter((d) => d.date >= from && d.date <= to).reduce((m, d) => m + d.value, 0), 0) * 100) / 100;
    const adjustments = Math.round(ledger.filter((e) => e.uid === r.uid && (e.kind === 'ADJUST') && e.date >= from && e.date <= to).reduce((n, e) => n + e.delta, 0) * 100) / 100;
    return { ...r, leave: { paid: r.paidLeaveDays, unpaid: r.lop.unpaidLeave, adjustments, corrections: r.lop.corrections, pending: pendingLeave } };
  });
  const monthRun = await runOf(who.cid, month);
  const pendingNote = summary.some((r) => r.leave.pending > 0) ? ['Some leave for this month is still waiting for approval. It is not counted yet; decide it before locking payroll.'] : [];
  return ok({ month, attendanceMode: settings.attendanceMode, daysBasis: settings.daysBasis, notes: [...notes, ...pendingNote], rows: summary, runStatus: monthRun?.status || 'NOT_RUN' });
}

// ------------------------------------------------------------------ adjustments and loans


async function adjustments(who: Who, q: any): Promise<Result> {
  needView(who);
  const month = needMonth(q.month);
  const snap = await db().collection('payrollAdjustments').where('companyId', '==', who.cid).where('month', '==', month).get();
  const people = await loadPeople(who.cid);
  const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })).map((a) => ({ ...a, name: people.find((p) => p.uid === a.uid)?.name || '' }));
  return ok({ month, items: items.sort((a, b) => String(a.name).localeCompare(String(b.name))), canReview: await canReviewPayroll(who) });
}

async function saveAdjustment(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const person = await personByUid(who.cid, str(body?.uid, 128));
  if (!person) return fail(400, 'Choose an employee.');
  const label = str(body?.label, 80);
  if (!label) return fail(400, 'Give the adjustment a label, such as Bonus or Arrears.');
  const amount = money(body?.amount, 'Amount');
  if (amount <= 0) return fail(400, 'Enter an amount above zero.');
  await needOpenMonth(who.cid, month);
  await guardFrozen(who.cid, month);
  await needUnsettled(who.cid, person.uid, month);
  const strict=await strictPayroll(who.cid);
  const evidence=str(body?.note,300);
  if(strict && !evidence) return fail(400,'Enter an authorization reference for this earning or deduction.');
  const id = db().collection('payrollAdjustments').doc().id;
  await db().collection('payrollAdjustments').doc(id).set({
    approvalStatus: strict?'PENDING':'APPROVED', proposedByUid:who.ctx.uid,
    companyId: who.cid, uid: person.uid, month, kind: body?.kind === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING', label, amount,
    note: str(body?.note, 300), by: await actorName(who), createdAt: nowIso(),
  });
  await noteChange(who, month, 'An adjustment was added');
  return ok({ id });
}

async function decideAdjustment(who:Who,body:any):Promise<Result>{
  needView(who);
  if(!await canReviewPayroll(who))return fail(403,'Finance or signatory approval is required.');
  const ref=db().collection('payrollAdjustments').doc(str(body?.id,128)),snap=await ref.get();
  if(!snap.exists||snap.get('companyId')!==who.cid)return fail(404,'Adjustment not found.');
  if(snap.get('approvalStatus')!=='PENDING'||snap.get('proposedByUid')===who.ctx.uid||snap.get('uid')===who.ctx.uid)return fail(409,'Independent review is required.');
  const month=needMonth(snap.get('month')),note=str(body?.note,300);
  if(!note||!['APPROVE','REJECT'].includes(body?.decision))return fail(400,'Decision and evidence required.');
  await needOpenMonth(who.cid,month);await guardFrozen(who.cid,month);
  await needUnsettled(who.cid,String(snap.get('uid')),month);
  await ref.update({approvalStatus:body.decision==='APPROVE'?'APPROVED':'REJECTED',reviewedByUid:who.ctx.uid,reviewNote:note,reviewedAt:nowIso()});
  await noteChange(who,month,'An adjustment was reviewed');
  return ok({ month, status: body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED' });
}

async function deleteAdjustment(who: Who, body: any): Promise<Result> {
  needManage(who);
  const ref = db().collection('payrollAdjustments').doc(str(body?.id, 128));
  const snap = await ref.get();
  if (!snap.exists || snap.get('companyId') !== who.cid) return fail(404, 'Adjustment not found.');
  await needOpenMonth(who.cid, String(snap.get('month')));
  await guardFrozen(who.cid, String(snap.get('month')));
  await needUnsettled(who.cid, String(snap.get('uid')), String(snap.get('month')));
  await ref.delete();
  await noteChange(who, String(snap.get('month')), 'An adjustment was removed');
  return ok({});
}


async function loans(who: Who): Promise<Result> {
  needView(who);
  const [list, people] = await Promise.all([loadLoans(who.cid), loadPeople(who.cid)]);
  return ok({ strict: await strictPayroll(who.cid), items: list.map((l) => ({ ...l, name: people.find((p) => p.uid === l.uid)?.name || '' })).sort((a, b) => a.name.localeCompare(b.name)) });
}

async function saveLoan(who: Who, body: any): Promise<Result> {
  needManage(who);
  const person = await personByUid(who.cid, str(body?.uid, 128));
  if (!person) return fail(400, 'Choose an employee.');
  const label = str(body?.label, 80) || 'Loan';
  const principal = money(body?.principal, 'Amount');
  const installment = money(body?.installment, 'Monthly instalment');
  if (principal <= 0 || installment <= 0) return fail(400, 'Enter the amount and the monthly instalment.');
  if (installment > principal) return fail(400, 'The instalment cannot be more than the amount.');
  const strict = await strictPayroll(who.cid);
  const startMonth = strict ? needMonth(body?.startMonth) : undefined;
  const authorizationReference = str(body?.authorizationReference, 500);
  if (strict && !authorizationReference) return fail(400, 'Record employee authorization before proposing a recovery.');
  if (startMonth) { await needOpenMonth(who.cid, startMonth); await guardFrozen(who.cid, startMonth); }
  const id = db().collection('payrollLoans').doc().id;
  const doc: LoanDoc = {
    companyId: who.cid, uid: person.uid, label, principal, installment, balance: principal, active: !strict, appliedMonths: [],
    ...(strict ? { approvalStatus: 'PENDING', startMonth, authorizationReference, proposedByUid: who.ctx.uid } : {}),
    note: str(body?.note, 300), by: await actorName(who), createdAt: nowIso(),
  };
  await db().collection('payrollLoans').doc(id).set(clean(doc));
  return ok({ id });
}

async function reviewLoan(who: Who, body: any): Promise<Result> {
  needView(who);
  if (!(await canReviewPayroll(who))) return fail(403, 'Finance or signatory review is required.');
  const id = str(body?.id, 128);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return fail(400, 'Select a loan or advance.');
  const ref = db().collection('payrollLoans').doc(id);
  const loan = (await ref.get()).data() as LoanDoc | undefined;
  if (!loan || loan.companyId !== who.cid) return fail(404, 'Loan not found.');
  if (loan.uid === who.ctx.uid || loan.proposedByUid === who.ctx.uid) return fail(403, 'Independent review is required.');
  if (loan.balance <= 0) return fail(409, 'The recovery has already been repaid.');
  const decision = body?.decision;
  const status = loan.approvalStatus || 'PENDING';
  const allowed: Record<string, string[]> = { PENDING: ['APPROVE', 'REJECT'], APPROVED: ['PAUSE'], PAUSED: ['RESUME'] };
  const evidence = str(body?.evidence, 500);
  if (!evidence || !allowed[status]?.includes(decision)) return fail(400, 'Choose an available recovery decision and record evidence.');
  const approved = await db().collection('payrollRuns').where('companyId', '==', who.cid).where('status', 'in', ['APPROVED', 'LOCKED']).get();
  for (const run of approved.docs) {
    const line = await db().collection('payrollRunLines').doc(lineId(who.cid, run.get('month'), loan.uid)).get();
    if ((line.data() as LineDoc | undefined)?.line.loans.some((recovery) => recovery.id === id)) {
      return fail(409, 'Reconcile or reopen the payroll run containing this recovery first.');
    }
  }
  const nextStatus = decision === 'APPROVE' || decision === 'RESUME' ? 'APPROVED' : decision === 'REJECT' ? 'REJECTED' : 'PAUSED';
  const startMonth = loan.startMonth || (nextStatus === 'APPROVED' ? needMonth(body?.startMonth) : '');
  if (decision === 'APPROVE') { await needOpenMonth(who.cid, startMonth); await guardFrozen(who.cid, startMonth); }
  const authorizationReference = loan.authorizationReference || str(body?.authorizationReference, 500);
  if (nextStatus === 'APPROVED' && !authorizationReference) return fail(400, 'Record employee authorization for the recovery.');
  const disbursementReference = str(body?.disbursementReference, 500);
  if (decision === 'APPROVE' && !disbursementReference) return fail(400, 'Record proof that the loan or advance was disbursed.');
  await ref.update(clean({
    approvalStatus: nextStatus, active: nextStatus === 'APPROVED', ...(startMonth ? { startMonth } : {}),
    authorizationReference, reviewedByUid: who.ctx.uid, reviewedAt: nowIso(),
    ...(disbursementReference ? { disbursementReference } : {}),
    recoveryEvents: [...((loan as LoanDoc & { recoveryEvents?: unknown[] }).recoveryEvents || []),
      { status: nextStatus, actorUid: who.ctx.uid, at: nowIso(), evidence }],
  }));
  return ok({ status: nextStatus, month: startMonth });
}

async function closeLoan(who: Who, body: any): Promise<Result> {
  needManage(who);
  if (await strictPayroll(who.cid)) return fail(409, 'A Finance reviewer must pause this controlled recovery.');
  const ref = db().collection('payrollLoans').doc(str(body?.id, 128));
  const snap = await ref.get();
  if (!snap.exists || snap.get('companyId') !== who.cid) return fail(404, 'Loan not found.');
  await ref.update({ active: false });
  return ok({});
}

// ------------------------------------------------------------------ the run


async function calculateRun(who: Who, month: string, overridePatch?: RunDoc['overrides']): Promise<{ run: RunDoc; lines: LineDoc[] }> {
  const existing = await runOf(who.cid, month);
  if (existing && existing.status !== 'DRAFT') throw new PayrollError(409, `The ${month} payroll is ${existing.status.toLowerCase()}. ${existing.status === 'APPROVED' ? 'Reopen it to recalculate.' : 'It can no longer change.'}`);
  const current = await loadPayrollSettings(who.cid);
  const policy = await applicablePolicy(who.cid, month);
  const strict = await strictPayroll(who.cid);
  const ps = policy?.settings || current.settings;
  const policyHash = fingerprint(ps);
  const configured = ps.components.length > 0;
  const verification = strict ? await readiness(who.cid) : [];
  const versions = strict ? await salaryVersionsFor(who.cid) : new Map();
  const validationErrors: string[] = [];
  if (strict && !policy) validationErrors.push('No approved payroll policy for the selected month.');
  if (!configured) throw new PayrollError(409, 'Set up payroll components first.');
  const overrides = overridePatch || existing?.overrides || {};
  const auto = ps.tax.mode === 'AUTO';
  const fy = fyStartYear(month);
  const [{ rows, notes }, structures, adjSnap, loanList, by, claimList, settled, dueRevs, paidMap, decls, projectSources, queuedMovements, esiContinuing] = await Promise.all([
    loadInputs(who.cid, month, ps, overrides, [], strict),
    loadStructures(who.cid),
    db().collection('payrollAdjustments').where('companyId', '==', who.cid).where('month', '==', month).get(),
    loadLoans(who.cid),
    actorName(who),
    loadApprovedClaims(who.cid),
    settledMap(who.cid),
    dueRevisionCount(who.cid, month),
    auto ? paidLinesInFy(who.cid, fy, month) : Promise.resolve(new Map()),
    auto ? loadDeclarations(who.cid, fy) : Promise.resolve(new Map()),
    loadPayrollProjectSources(who.cid),
    loadQueuedHistoricalMovements(who.cid, month),
    loadEsiContinuingEmployees(who.cid, month, ps),
  ]);
  const reserved = await db().collection('payrollRuns').where('companyId','==',who.cid).where('status','==','LOCKED').get();
  if (reserved.docs.some(d=>d.get('month')!==month && d.get('deferredRecoveries')===true)) throw new PayrollError(409, 'Reconcile the existing locked payroll before calculating another period; its claims and loan recoveries are reserved.');
  const rawAdj = [...adjSnap.docs].sort((a, b) => a.id.localeCompare(b.id)).map((d) => ({ ...d.data(), id: d.id } as any));
  if(strict && rawAdj.some(a=>a.approvalStatus!=='REJECTED' && (a.approvalStatus!=='APPROVED'||!a.reviewedByUid))) validationErrors.push('Review all proposed earnings and deductions before approving payroll.');
  const adj=rawAdj.filter(a=>a.approvalStatus!=='REJECTED' && (!strict || (a.approvalStatus==='APPROVED'&&a.reviewedByUid)));
  const lines: LineDoc[] = [];
  const skipped: RunDoc['skipped'] = [];
  const warnings: string[] = [...notes];
  const { to } = monthRange(month);
  const now = nowIso();
  if (strict) {
    if (loanList.some((loan) => loan.active && loan.balance > 0 && loan.approvalStatus !== 'APPROVED')) {
      validationErrors.push('Independently authorize legacy loan recoveries before payroll approval.');
    }
    if (dueRevs > 0) validationErrors.push('Apply approved salary revisions before finalizing.');
    if (notes.some(n => n.includes('not set up'))) validationErrors.push('Attendance and leave configuration is incomplete.');
    const requests = await companyRequests(who.cid);
    if (requests.some(r => ['PENDING','INFO_REQUESTED','CANCEL_REQUESTED'].includes(r.status) && r.detail.some(d => d.date.slice(0,7)===month))) validationErrors.push('Resolve pending leave requests for this month.');
  }

  if (dueRevs > 0) warnings.push(`${dueRevs} salary revision(s) effective by ${month} have not been applied yet. Apply them in the Revisions tab first, or this run uses the old salary.`);
  const taxFacts = new Map<string, { regime: string; annualTax: number; taxDeductedSoFar: number; monthsLeft: number; taxableIncome: number }>();

  for (const r of rows) {
    let st = structures.get(r.uid);
    if (!st) {
      skipped.push({ uid: r.uid, name: r.name, reason: 'No salary structure' });
      continue;
    }
    const settledMonth = settled.get(r.uid);
    if (settledMonth && settledMonth <= month) {
      skipped.push({ uid: r.uid, name: r.name, reason: 'Full and final settlement' });
      continue;
    }
    let salaryHasSegments = false;
    let salarySegments: NonNullable<LineDoc['calculationSnapshot']>['salarySegments'];
    if (strict) {
      const check = verification.find(p=>p.uid===r.uid);
      if (!check?.verified || check.issues.length) validationErrors.push(r.name + ': payroll profile requires review.');
      if (r.lop.corrections !== 0) validationErrors.push(r.name + ': historical leave correction requires Finance review using original salary.');
      validationErrors.push(...(r.attendanceErrors||[]).map(e=>r.name+': '+e));
      const employeeVersions = versions.get(r.uid) || [];
      const selected = salaryForPeriod(st, employeeVersions, r, month, ps);
      st = selected.structure;
      salarySegments = selected.segments;
      salaryHasSegments = !!salarySegments?.length;
      validationErrors.push(...selected.errors.map(e=>r.name + ': ' + e));
    }
    const loanRecoveries = loanList
      .filter((l) => l.uid === r.uid && l.active && l.balance > 0 && !l.appliedMonths.includes(month) &&
        (!strict || (l.approvalStatus === 'APPROVED' && !!l.startMonth && l.startMonth <= month)))
      .map((l) => ({ id: l.id, label: l.label, amount: r2(Math.min(l.installment, l.balance)) }));
    const employeeAdjustments = adj.filter((a) => a.uid === r.uid);
    const adjustmentsFor: Adjustment[] = employeeAdjustments.map((a) => ({ kind: a.kind, label: a.label, amount: a.amount }));
    const reimbursements = claimList.filter((c) => c.uid === r.uid).map((c) => ({ id: c.id, label: `${c.category}: ${c.description}`.slice(0, 80), amount: c.approvedAmount }));
    const lineIn = {
      settings: ps, structure: { ...st, gender: (r.gender as any) || st.gender || '' },
      esiContinued: esiContinuing.has(r.uid),
      historicalMovements: queuedMovements.filter((entry) => entry.uid === r.uid).map((entry) => entry.movement),
      month, paidDays: r.paidDays, payDays: r.payDays, encashDays: r.encashDays, adjustments: adjustmentsFor, loanRecoveries, reimbursements,
    };
    let line = calculateLine(lineIn);
    let autoTds: number | undefined;
    let taxReplay: NonNullable<LineDoc['calculationSnapshot']>['taxReplay'];
    if (auto) {
      const pre = calculateLine({ ...lineIn, tds: 0 });
      taxReplay = {
        decl: declarationFor(ps, decls.get(r.uid)), paid: sumPaid(paidMap.get(r.uid), ps.components),
        fullMonth: fullMonthFacts(ps, lineIn.structure, month, r.payDays),
      };
      const t = monthlyTds({ ...taxReplay, settings: ps, month, current: pre });
      autoTds = t.tds;
      line = calculateLine({ ...lineIn, tds: autoTds });
      taxFacts.set(r.uid, { regime: t.regime, annualTax: t.annualTax, taxDeductedSoFar: t.taxDeductedSoFar, monthsLeft: t.monthsLeft, taxableIncome: t.taxableIncome });
    }
    if (strict) {
      const state = st.state || ps.pt.defaultState;
      if (ps.pt.enabled && !ps.pt.states[state]?.length) { line.blocking = true; line.warnings.push('Applicable professional tax rules are missing.'); }
      if (ps.lwf?.enabled && !ps.lwf.states[state]) { line.blocking = true; line.warnings.push('Applicable labour welfare rules are missing.'); }
      const recovery = line.loans.reduce((sum,l)=>sum+l.amount,0) + adjustmentsFor.filter(a=>a.kind==='DEDUCTION').reduce((sum,a)=>sum+a.amount,0);
      const historicalRecovery = lineIn.historicalMovements.reduce((total, movement) => total + Math.max(0, -movement.amount), 0);
      if (policy && r2(recovery + historicalRecovery) > r2(line.gross * policy.maxRecoveryPct / 100)) { line.blocking = true; line.warnings.push('Authorized recovery limit exceeded.'); }
    }
    r.warnings.forEach((w) => line.warnings.push(w));
    if (r.incompleteDays > 0) line.blocking = true;
    const projectCost = projectCostShares(month, r, projectSources.get(r.uid) || []);
    lines.push({
      companyId: who.cid, month, uid: r.uid,
      employee: {
        name: r.name, empId: r.empId, department: r.department, title: r.title, email: r.email, joinDate: r.joinDate, state: st.state || ps.pt.defaultState,
        pan: st.pan, uan: st.uan, esicNo: st.esicNo, bankName: st.bankName, bankAccountMasked: maskAccount(st.bankAccount || ''), ifsc: st.ifsc,
      },
      bank: { account: st.bankAccount || '' },
      inputs: {
        monthDays: r.monthDays, payDays: r.payDays, paidDays: r.paidDays, lopDays: r.lopDays, lop: r.lop, paidLeaveDays: r.paidLeaveDays,
        holidays: r.holidays, weeklyOffs: r.weeklyOffs, encashDays: r.encashDays, preJoinDays: r.preJoinDays, ...(r.postExitDays!==undefined?{postExitDays:r.postExitDays}:{}),
      },
      line, tax: taxFacts.get(r.uid), createdAt: now,
      calculationSnapshot: {
        engineVersion: 'monthly-decimal-v1',
        salaryHasSegments,
        ...(ps.esic.continuity ? { esiContinued: lineIn.esiContinued } : {}),
        ...(salarySegments ? { salarySegments } : {}),
        projectCostShares: projectCost.shares,
        projectAllocationConflict: projectCost.conflict,
        policyHash,
        salaryAmounts: st.amounts,
        annualCtc: st.annualCtc,
        structure: {
          state: lineIn.structure.state, gender: lineIn.structure.gender, wageCategory: lineIn.structure.wageCategory,
          pfApplicable: st.pfApplicable, esicApplicable: st.esicApplicable, pfOnActualWage: st.pfOnActualWage,
        },
        ...(r.payableByDate ? { payableByDate: r.payableByDate } : {}),
        manualAdjustments: overrideList(overrides[r.uid]),
        adjustmentIds: employeeAdjustments.map((adjustment) => adjustment.id),
        ...(autoTds === undefined ? {} : { autoTds, taxReplay }),
      },
    });
  }
  const includedMovements = new Set(lines.flatMap((entry) => (entry.line.historicalMovements || []).map((movement) => movement.id)));
  const settledMovements = await settledHistoricalIds(who.cid);
  if (queuedMovements.some((entry) => !includedMovements.has(entry.movement.id) && !settledMovements.has(entry.movement.id))) {
    throw new PayrollError(409, 'A scheduled historical correction has no eligible employee in this run. If they are leaving, save their full and final settlement again.');
  }
  if (auto) {
    const since = lines.map((l) => ({ name: l.employee.name, from: priorPayMissingSince(month, paidMap, l.employee.joinDate || '', decls.get(l.uid)) })).filter((x) => x.from);
    if (since.length) {
      const message = `Income tax may be under-deducted: payroll here starts at ${since[0].from}, and pay since April is not recorded for ${since.map((x) => x.name).join(', ')}. ${PRIOR_PAY_FIX}`;
      // Under an approved policy this stops approval; otherwise it is only a warning.
      (strict ? validationErrors : warnings).push(message);
    }
  }
  if (auto && lines.some((l) => !decls.get(l.uid) || decls.get(l.uid)?.status === 'NONE')) warnings.push('Some people have not submitted a tax declaration: they are taxed under the default regime with no deductions.');
  if (skipped.length) warnings.push(`${skipped.length} active employee(s) have no salary structure and are not in this run.`);
  if (lines.length === 0) warnings.push('No one is in this run yet. Add salary structures first.');
  if (istToday() <= to) warnings.push(`${month} has not ended yet: days still to come are counted as paid.`);

  // replace the previous draft lines
  const old = await db().collection('payrollRunLines').where('companyId', '==', who.cid).where('month', '==', month).get();
  const ids = new Set(lines.map(l => lineId(who.cid, month, l.uid)));
  const ops: { ref: any; data?: any; del?: boolean }[] = old.docs.filter(d=>!ids.has(d.id)).map((d) => ({ ref: d.ref, del: true }));
  lines.forEach((l) => ops.push({ ref: db().collection('payrollRunLines').doc(lineId(who.cid, month, l.uid)), data: l }));

  // Approvals stand only while the figures they approved are unchanged.
  const contentHash = runHash(month, lines);
  const keepApprovals = !!existing?.approvals && existing.contentHash === contentHash;
  const dropped = !!existing?.approvals && Object.keys(existing.approvals).length > 0 && !keepApprovals;
  const c = await loadControls(who.cid);
  const run: RunDoc = {
    policyVersionId: policy?.id || '', policyHash, calculationRules: ps, fundingRequired: strict, validationErrors,
    companySnapshot: { ...ps.company, pfRegNo: c.entity.pfRegNo, esiRegNo: c.entity.esiRegNo, ptRegNo: c.entity.ptRegNo, lwfRegNo: c.entity.lwfRegNo },
    companyId: who.cid, month, status: 'DRAFT', totals: totalsOf(lines.map((l) => l.line)), warnings, skipped, overrides,
    calculatedAt: now, calculatedBy: by, calculatedByUid: who.ctx.uid, touchedBy: [...new Set([...(existing?.touchedBy || []), who.ctx.uid])],
    contentHash, ...(keepApprovals ? { approvals: existing!.approvals } : {}),
    events: [
      ...(existing?.events || []),
      { at: now, by, action: 'CALCULATED', note: `${lines.length} people, net ${totalsOf(lines.map((l) => l.line)).net}` },
      ...(dropped ? [{ at: now, by, action: 'APPROVALS_CLEARED', note: 'The figures changed after approval' }] : []),
    ].slice(-100),
  };
  ops.push({ ref: db().collection('payrollRuns').doc(runId(who.cid, month)), data: run });
  if (strict) {
    const issues = [
      ...validationErrors.map((summary) => ({ owner: 'HR' as const, summary })),
      ...skipped.filter((entry) => entry.reason !== 'Full and final settlement')
        .map((entry) => ({ owner: 'HR' as const, summary: `${entry.name}: ${entry.reason}` })),
      ...lines.filter((entry) => entry.line.blocking)
        .map((entry) => ({ owner: 'FINANCE' as const, summary: `${entry.employee.name}: Review blocked payroll calculation` })),
    ];
    if (issues.length) ops.push(...await newCalculationExceptions(who.cid, month, who.ctx.uid, issues));
  }
  // One batch: do not publish a partially calculated payroll. Firestore-compatible limit.
  if (ops.length > 400) throw new PayrollError(409, 'Payroll exceeds the atomic batch capacity; configure a larger-run publication strategy before processing.');
  await commitChunks(ops);
  // Compare with last month and raise flags for HR to review. A problem here never stops the run.
  await payrollChecks(who.cid, month, lines, skipped).catch((e: any) => console.warn('[payroll] flag checks failed:', e?.message || e));
  return { run, lines };
}

async function calculate(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const { run, lines } = await calculateRun(who, month);
  return ok({ run, lines: lines.map(stripBank) });
}

async function runs(who: Who): Promise<Result> {
  needView(who);
  const snap = await db().collection('payrollRuns').where('companyId', '==', who.cid).get();
  const items = snap.docs.map((d) => d.data() as RunDoc).sort((a, b) => b.month.localeCompare(a.month));
  return ok({ items: items.map((r) => ({ month: r.month, status: r.status, totals: r.totals, calculatedAt: r.calculatedAt })) });
}

async function runDetail(who: Who, q: any): Promise<Result> {
  needView(who);
  const month = needMonth(q.month);
  const run = await runOf(who.cid, month);
  if (!run) return ok({ run: null, lines: [] });
  const lines = await loadLines(who.cid, month);
  return ok({ run, lines: lines.map(stripBank) });
}

async function setOverride(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const run = await runOf(who.cid, month);
  if (!run) throw new PayrollError(409, 'Calculate the run first.');
  if (run.status !== 'DRAFT') throw new PayrollError(409, 'Reopen the run before changing it.');
  await guardFrozen(who.cid, month);
  const uid = str(body?.uid, 128);
  const priorLines=await loadLines(who.cid,month);
  if(!priorLines.some(l=>l.uid===uid))return fail(404,'Employee is not in this payroll run.');
  const strict=await strictPayroll(who.cid);
  const date=str(body?.date,10), note=str(body?.note,200);
  const delta=Number(body?.lopDelta);
  if(body?.lopDelta===undefined||body.lopDelta===null||body.lopDelta===''||!Number.isFinite(delta)||Math.abs(delta)>(strict?1:31))return fail(400,'Enter a valid loss-of-pay adjustment.');
  if(delta!==0&&!note)return fail(400,'A reason is required for each adjustment.');
  const overrides={...run.overrides};
  const prior=overrideList(overrides[uid]);
  if(strict){
    if(body?.removeLegacy===true){
      if(delta!==0||!prior.some(o=>!o.date))return fail(400,'No undated adjustment to remove.');
      const keep=prior.filter(o=>!!o.date);
      if(keep.length)overrides[uid]=keep;else delete overrides[uid];
    } else {
      if(!isIsoDate(date)||date.slice(0,7)!==month)return fail(400,'Choose an actual date in this payroll period.');
      let entries;
      try{entries=updateDatedOverrides(overrides[uid],{date,lopDelta:r2(delta),note,updatedByUid:who.ctx.uid,updatedAt:nowIso()});}
      catch(e:any){return fail(409,e.message);}
      if(entries.length)overrides[uid]=entries;else delete overrides[uid];
    }
    const policy=await applicablePolicy(who.cid,month);
    const settings=policy?.settings||(await loadPayrollSettings(who.cid)).settings;
    const {rows}=await loadInputs(who.cid,month,settings,overrides,[],true);
    const row=rows.find(r=>r.uid===uid);
    if(!row)return fail(404,'Employee is not eligible in this period.');
    const problems=(row.attendanceErrors||[]).filter(e=>/override|adjustment/i.test(e));
    if(problems.length)return fail(400,problems.join('; '));
  }else{
    if(delta===0)delete overrides[uid];
    else overrides[uid]={lopDelta:r2(delta),note,...(isIsoDate(date)?{date}:{}),updatedByUid:who.ctx.uid,updatedAt:nowIso()};
  }
  const {run:next,lines}=await calculateRun(who,month,overrides);
  return ok({ run: next, lines: lines.map(stripBank) });
}

async function pushEvent(who: Who, month: string, patch: Partial<RunDoc>, action: string, note = '') {
  const run = (await runOf(who.cid, month))!;
  const by = await actorName(who);
  const next: RunDoc = { ...run, ...patch, events: [...run.events, { at: nowIso(), by, action, note }].slice(-100) };
  await db().collection('payrollRuns').doc(runId(who.cid, month)).set(clean(next));
  return { next: clean(next), by };
}

async function approve(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const run = await runOf(who.cid, month);
  if (!run) throw new PayrollError(409, 'Calculate the run first.');
  if (run.status !== 'DRAFT') throw new PayrollError(409, `This run is already ${run.status.toLowerCase()}.`);
  if (await strictPayroll(who.cid)) throw new PayrollError(409, 'Controlled payroll requires HR, Finance and signatory approval.');
  const duty = await approveProblem(who, run, month);
  if (duty) throw new PayrollError(409, duty);
  if (typeof body?.expectedHash !== 'string' || !body.expectedHash) throw new PayrollError(409, 'Review the exact payroll fingerprint before approving.');
  if (body?.expectedNet === undefined || !Number.isFinite(Number(body.expectedNet))) throw new PayrollError(400, 'Send the net pay total you reviewed.');
  // recalculate so that what is approved is exactly what is stored now
  const { run: fresh, lines } = await calculateRun(who, month);
  if (fresh.contentHash !== body.expectedHash || fresh.totals.net !== r2(Number(body.expectedNet))) {
    throw new PayrollError(409, `The figures changed since you last looked (net pay is now ${fresh.totals.net}). Review the run again.`);
  }
  if (lines.length === 0) throw new PayrollError(409, 'There is nobody in this run.');
  const blocked = lines.filter((l) => l.line.blocking);
  if (blocked.length) throw new PayrollError(409, `Fix these first: ${blocked.slice(0, 5).map((l) => l.employee.name).join(', ')}${blocked.length > 5 ? ` and ${blocked.length - 5} more` : ''}.`);
  if (!(body?.force === true) && istToday() <= monthRange(month).to) {
    throw new PayrollError(409, `${month} has not ended yet. Approve anyway only if you are sure the remaining days are paid.`);
  }
  const { next } = await pushEvent(who, month, { status: 'APPROVED', approvedAt: nowIso(), approvedBy: await actorName(who), approvedByUid: who.ctx.uid }, 'APPROVED', body?.force === true ? 'before month end' : '');
  return ok({ run: next });
}

async function reopen(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const run = await runOf(who.cid, month);
  if (!run) throw new PayrollError(409, 'Nothing to reopen.');
  if (run.status !== 'APPROVED') throw new PayrollError(409, run.status === 'DRAFT' ? 'This run is already a draft.' : `A ${run.status.toLowerCase()} run cannot be reopened.`);
  const { next } = await pushEvent(who, month, { status: 'DRAFT', approvedAt: undefined, approvedBy: undefined, approvedByUid: undefined, approvals: undefined }, 'REOPENED');
  return ok({ run: next });
}

async function lock(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const run = await runOf(who.cid, month);
  if (!run || run.status !== 'APPROVED') throw new PayrollError(409, 'Approve the run before locking it.');
  const lines = await loadLines(who.cid, month);
  await requireControlledApproval(who, run);
  if (!run.contentHash || runHash(month, lines) !== run.contentHash) throw new PayrollError(409, 'Approved payroll no longer matches its fingerprint. Reopen and approve again.');
  const hasVersionedLines = lines.some((line) => line.calculationSnapshot?.engineVersion);
  if (hasVersionedLines && (
    !run.calculationRules ||
    fingerprint(run.calculationRules) !== run.policyHash ||
    lines.some((line) => line.calculationSnapshot?.policyHash !== run.policyHash)
  )) throw new PayrollError(409, 'Approved calculation rules no longer match the payroll lines. Reopen and approve again.');
  const by = await actorName(who);
  const calculationVersionId = hasVersionedLines ? archivePayrollVersion(who.cid, month, run.contentHash) : undefined;
  const next: RunDoc = { ...run, calculationVersionId, status: 'LOCKED', deferredRecoveries: true, lockedAt: nowIso(), lockedBy: by, events: [...run.events, { at: nowIso(), by, action: 'LOCKED', note: 'awaiting payment reconciliation' }] };
  const ref = db().collection('payrollRuns').doc(runId(who.cid, month));
  await runPayrollTransaction(async (tx: any) => {
    const old = await tx.get(ref);
    if (old.get('status') !== 'APPROVED' || old.get('contentHash') !== run.contentHash) throw new PayrollError(409, 'Payroll changed before lock.');
    if (calculationVersionId) await archiveOnLock(tx, next, lines);
    tx.set(ref, clean(next));
  });
  return ok({ run: next });
}

async function markPaid(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const run = await runOf(who.cid, month);
  if (!run || run.status !== 'LOCKED') throw new PayrollError(409, 'Lock the run before marking it paid.');
  if (await paymentBlocksPaid(who.cid, month)) throw new PayrollError(409, 'Prepare, reconcile and close a bank payment batch in Payments before marking payroll paid.');
  const release = await releaseProblem(who, run, month);
  if (release) throw new PayrollError(409, release);
  const paidOn = isIsoDate(body?.paidOn) ? body.paidOn : istToday();
  const { next } = await pushEvent(who, month, { status: 'PAID', paidAt: nowIso(), paidBy: await actorName(who), paidOn, paidRef: str(body?.ref, 80) }, 'PAID', `on ${paidOn}`);
  return ok({ run: next });
}

async function deleteRun(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const run = await runOf(who.cid, month);
  if (!run) return ok({});
  if (run.status !== 'DRAFT') throw new PayrollError(409, 'Only a draft run can be deleted.');
  const old = await db().collection('payrollRunLines').where('companyId', '==', who.cid).where('month', '==', month).get();
  await commitChunks([...old.docs.map((d) => ({ ref: d.ref, del: true })), { ref: db().collection('payrollRuns').doc(runId(who.cid, month)), del: true }]);
  return ok({});
}

// ------------------------------------------------------------------ payslips and exports

async function me(who: Who): Promise<Result> {
  const [{ configured, settings }, isManager] = await Promise.all([loadPayrollSettings(who.cid), isLineManager(who.cid, who.ctx.uid)]);
  return ok({ configured, canManage: who.canManage, canView: who.canView, canViewAnalytics: canViewPayrollAnalytics(who), canManageQueries: canManagePayrollQueries(who), isCompanyAdmin: !!who.ctx.isCompanyAdmin, isManager, taxMode: settings.tax.mode });
}

async function myPayslips(who: Who): Promise<Result> {
  const [snap, runSnap] = await Promise.all([
    db().collection('payrollRunLines').where('companyId', '==', who.cid).where('uid', '==', who.ctx.uid).get(),
    db().collection('payrollRuns').where('companyId', '==', who.cid).get(),
  ]);
  const status = new Map<string, string>();
  runSnap.docs.forEach((d) => status.set(String(d.get('month')), String(d.get('status'))));
  const items = snap.docs.map((d) => d.data() as LineDoc)
    .filter((l) => status.get(l.month) === 'PAID')
    .map((l) => ({ month: l.month, gross: l.line.gross, deductions: l.line.totalDeductions, net: l.line.net, status: status.get(l.month) }))
    .sort((a, b) => b.month.localeCompare(a.month));
  return ok({ items });
}

async function mySalaryHistory(who: Who): Promise<Result> {
  const [runs, lines, versions] = await Promise.all([
    db().collection('payrollRuns').where('companyId', '==', who.cid).where('status', '==', 'PAID').get(),
    db().collection('payrollRunLines').where('companyId', '==', who.cid).where('uid', '==', who.ctx.uid).get(),
    db().collection('payrollSalaryVersions').where('companyId', '==', who.cid).where('uid', '==', who.ctx.uid).get(),
  ]);
  const months = new Set(lines.docs.map((line) => line.get('month')));
  const paid = runs.docs.filter((run) => months.has(run.get('month')) && run.get('lockedAt')).map((run) => ({
    end: monthRange(run.get('month')).to, lockedAt: run.get('lockedAt'),
  }));
  const records = versions.docs.flatMap((record) => {
    const version = record.data();
    if (!paid.some((run) => version.effectiveFrom <= run.end && version.at <= run.lockedAt)) return [];
    return [{ effectiveFrom: version.effectiveFrom === '2000-01-01' ? '' : version.effectiveFrom,
      recordedAt: version.at, annualCtc: version.annualCtc, source: version.source }];
  }).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.recordedAt.localeCompare(a.recordedAt));
  return ok({ records });
}

async function payslip(who: Who, q: any): Promise<Result> {
  const month = needMonth(q.month);
  const uid = str(q.uid, 128) || who.ctx.uid;
  const own = uid === who.ctx.uid;
  if (!own && !who.canView) {
    await auditPayroll(who, 'payslip-access', '403', month, uid);
    return fail(403, 'You do not have access to payroll.');
  }
  const run = await runOf(who.cid, month);
  if (!run || (own && !who.canView && run.status !== 'PAID')) return fail(404, 'No payslip for that month.');
  const archived = run.status === 'PAID' && run.calculationVersionId ? await loadArchivedPayrollLine(run, uid) : null;
  const l = archived?.line ?? (await db().collection('payrollRunLines').doc(lineId(who.cid, month, uid)).get()).data() as LineDoc | undefined;
  if (!l || l.companyId !== who.cid || l.month !== month || l.uid !== uid) return fail(404, 'No payslip for that month.');
  let company = (archived?.run || run).companySnapshot;
  if (!company) {
    const [{ settings }, ctl] = await Promise.all([loadPayrollSettings(who.cid), loadControls(who.cid)]);
    const { pfRegNo, esiRegNo, ptRegNo, lwfRegNo } = ctl.entity;
    company = { ...settings.company, pfRegNo, esiRegNo, ptRegNo, lwfRegNo };
  }
  // Shown on the payslip but not part of the payroll figures: the logo and a few profile details, read live.
  const [coSnap, profSnap] = await Promise.all([
    db().collection('companies').doc(who.cid).get(),
    db().collection('employeeProfiles').doc(`${who.cid}__${uid}`).get(),
  ]);
  const px: any = profSnap.exists && (profSnap.data() as any)?.companyId === who.cid ? profSnap.data() : {};
  const showIds = own || canViewPayrollIdentifiers(who);
  const details = {
    fatherName: str(px.fatherName, 120), gender: str(px.gender, 20) || ({ M: 'Male', F: 'Female', O: 'Other' } as Record<string, string>)[String((await loadProfiles(who.cid)).get(uid)?.gender || '')] || '', confirmationDate: str(px.confirmationDate, 10),
    pfNumber: showIds ? str(px.pfNumber, 40) : maskAccount(str(px.pfNumber, 40)),
  };
  await auditPayroll(who, 'payslip-access', '200', month, uid);
  return ok({ month, status: run.status, paidOn: run.paidOn || '', company: { ...company, logo: String((coSnap.data() as any)?.logoUrl || '') }, employee: showIds ? l.employee : maskStatutoryIdentifiers(l.employee), details, inputs: l.inputs, line: l.line, tax: l.tax || null });
}

async function exportRun(who: Who, q: any): Promise<Result> {
  needView(who);
  const month = needMonth(q.month);
  const run = await runOf(who.cid, month);
  if (!run || run.status === 'DRAFT') return fail(409, 'Approve the run before exporting.');
  const lines = await loadLines(who.cid, month);
  const kind = str(q.kind, 20);
  if (['pf', 'esic', 'pt', 'tds'].includes(kind) && await strictPayroll(who.cid) &&
    !hasStatutoryExportPermission(who) && !(await canReviewPayroll(who))) {
    return fail(403, 'Statutory export permission is required.');
  }
  let header: string[];
  let rows: (string | number)[][];
  switch (kind) {
    case 'bank':
      needManage(who);
      if (!['LOCKED', 'PAID'].includes(run.status)) return fail(409, 'Lock payroll before exporting bank details.');
      header = ['Employee ID', 'Name', 'Bank', 'Account number', 'IFSC', 'Net pay', 'Narration'];
      rows = lines.filter((l) => l.line.net > 0).map((l) => [l.employee.empId, l.employee.name, l.employee.bankName, l.bank.account, l.employee.ifsc, l.line.net, `Salary ${month}`]);
      break;
    case 'pf':
      header = ['UAN', 'Name', 'PF Wage', 'Employee PF', 'Employer PF', 'EDLI', 'Admin Charge'];
      rows = lines.filter((l) => l.line.statutory.pfEmployee > 0).map((l) => [l.employee.uan, l.employee.name, l.line.statutory.pfWage, l.line.statutory.pfEmployee, l.line.statutory.pfEmployer, l.line.statutory.edli, l.line.statutory.pfAdmin]);
      break;
    case 'esic':
      header = ['ESIC Number', 'Name', 'Paid Days', 'ESIC Wage', 'Employee ESIC', 'Employer ESIC'];
      rows = lines.filter((l) => l.line.statutory.esicEmployee > 0).map((l) => [l.employee.esicNo, l.employee.name, l.line.paidDays, l.line.statutory.esicWage, l.line.statutory.esicEmployee, l.line.statutory.esicEmployer]);
      break;
    case 'pt':
      header = ['Employee ID', 'Name', 'State', 'Gross', 'Professional Tax'];
      rows = lines.filter((l) => l.line.statutory.pt > 0).map((l) => [l.employee.empId, l.employee.name, l.employee.state, l.line.gross, l.line.statutory.pt]);
      break;
    case 'tds':
      header = ['Employee ID', 'Name', 'PAN', 'Gross', 'Income Tax (TDS)'];
      rows = lines.filter((l) => l.line.tds > 0).map((l) => [l.employee.empId, l.employee.name, l.employee.pan, l.line.gross, l.line.tds]);
      break;
    case 'register':
      header = ['Employee ID', 'Name', 'Department', 'Paid Days', 'LOP Days', 'Gross', 'PF', 'ESIC', 'Professional Tax', 'Income Tax (TDS)', 'Other Deductions', 'Reimbursements', 'Net Pay', 'Employer Cost'];
      rows = lines.map((l) => {
        const s = l.line.statutory;
        return [l.employee.empId, l.employee.name, l.employee.department, l.line.paidDays, l.inputs.lopDays, l.line.gross, s.pfEmployee, s.esicEmployee, s.pt,
          l.line.tds || 0, r2(l.line.totalDeductions - s.pfEmployee - s.esicEmployee - s.pt - (l.line.tds || 0)), l.line.reimbursementTotal || 0, l.line.net, l.line.employerCost];
      });
      break;
    default:
      return fail(400, 'Unknown export.');
  }
  return ok({ month, kind, header, rows, note: 'Generic CSV layouts, not the exact upload formats of the PF, ESIC or bank portals.' });
}

// ------------------------------------------------------------------ router

export async function routePayroll(r: PayrollRequestIn): Promise<Result> {
  try {
    const body = r.body && typeof r.body === 'object' ? r.body : {};
    const gated = await featureGate(r.headers, 'payroll');
    if (gated) return gated;
    let who: Who;
    try {
      who = await whoIs(r.headers);
    } catch (err) {
      if (err instanceof PayrollError) return fail(err.status, err.message);
      const known = authErrorResponse(err);
      if (known) return { status: known.status, json: known.json };
      throw err;
    }
    if (r.action === 'automation-review') return await reviewPayrollWorkflow(who, r);
    if (r.action === 'automation') return await runPayrollWorkflow(who, r, routePayroll);
    const GET = r.method === 'GET';
    const POST = r.method === 'POST';
    const release = POST ? await acquirePayrollWrite(who, r.action) : null;
    const dispatch = async (): Promise<Result> => {
    switch (r.action) {
      case 'me': if (GET) return await me(who); break;
      case 'queries': if (GET) return await listPayrollQueries(who, r.query.scope === 'queue'); break;
      case 'query-create': if (POST) return await createPayrollQuery(who, body); break;
      case 'query-reply': if (POST) return await replyToPayrollQuery(who, body); break;
      case 'my-salary-history': if (GET) return await mySalaryHistory(who); break;
      case 'my-payslips': if (GET) return await myPayslips(who); break;
      case 'payslip': if (GET) return await payslip(who, r.query); break;
      case 'settings': if (GET) return await getSettings(who); break;
      case 'save-settings': if (POST) return await saveSettings(who, body); break;
      case 'apply-starter': if (POST) return await applyStarter(who); break;
      case 'structures': if (GET) return await structures(who); break;
      case 'structure': if (GET) return await structureOf(who, r.query); break;
      case 'save-structure': if (POST) return await saveStructure(who, body); break;
      case 'split-ctc': if (POST) return await splitCtcAction(who, body); break;
      case 'import-structures': if (POST) return await importStructures(who, body); break;
      case 'inputs': if (GET) return await inputs(who, r.query); break;
      case 'adjustments': if (GET) return await adjustments(who, r.query); break;
      case 'save-adjustment': if (POST) return await saveAdjustment(who, body); break;
      case 'decide-adjustment': if (POST) return await decideAdjustment(who,body); break;
      case 'delete-adjustment': if (POST) return await deleteAdjustment(who, body); break;
      case 'loans': if (GET) return await loans(who); break;
      case 'review-loan': if (POST) return await reviewLoan(who, body); break;
      case 'save-loan': if (POST) return await saveLoan(who, body); break;
      case 'close-loan': if (POST) return await closeLoan(who, body); break;
      case 'analytics': if (GET) return await payrollAnalytics(who, r.query.month); break;
      case 'runs': if (GET) return await runs(who); break;
      case 'run': if (GET) return await runDetail(who, r.query); break;
      case 'calculate': if (POST) return await calculate(who, body); break;
      case 'set-override': if (POST) return await setOverride(who, body); break;
      case 'approve': if (POST) return await approve(who, body); break;
      case 'reopen': if (POST) return await reopen(who, body); break;
      case 'lock': if (POST) return await lock(who, body); break;
      case 'mark-paid': if (POST) return await markPaid(who, body); break;
      case 'delete-run': if (POST) return await deleteRun(who, body); break;
      case 'export': if (GET) return await exportRun(who, r.query); break;
      case 'tax-declaration': if (GET) return await getDeclaration(who, r.query); break;
      case 'save-tax-declaration': if (POST) return await saveDeclaration(who, body); break;
      case 'request-regime-change': if (POST) return await requestRegimeChange(who, body); break;
      case 'review-regime-change': if (POST) return await reviewRegimeChange(who, body); break;
      case 'verify-declaration': if (POST) return await verifyDeclaration(who, body); break;
      case 'tax-declarations': if (GET) return await listDeclarations(who, r.query); break;
      case 'tax-preview': if (GET) return await taxPreview(who, r.query); break;
      case 'tax-statement': if (GET) return await taxStatement(who, r.query); break;
      case 'tds-register': if (GET) return await tdsRegister(who, r.query); break;
      default: {
        const parity = await routePayrollParity(r.action, r.method, who, body, r.query);
        if (parity) return parity;
        const filing = await routePayrollFiling(r.action, r.method, who, body, r.query);
        if (filing) return filing;
        const documents = await routePayrollDocuments(r.action, r.method, who, body);
        if (documents) return documents;
        const historical = await routeHistoricalPayroll(r.action, r.method, who, body, r.query);
        if (historical) return historical;
        const gov = await routeGovernance(r.action, r.method, who, body, r.query);
        if (gov) return gov;
        const ctl = await routeControls(r.action, r.method, who, body, r.query, { calculateRun });
        if (ctl) return ctl;
        const stat = await routeStatutory(r.action, r.method, who, body, r.query);
        if (stat) return stat;
        const acc = await routeAccounting(r.action, r.method, who, body, r.query);
        if (acc) return acc;
        const extra = await routeExtras(r.action, r.method, who, body, r.query);
        if (extra) return extra;
        return fail(404, `Unknown payroll action '${r.action}'.`);
      }
    }
    return fail(405, 'Method not allowed.');
    };
    let result: Result;
    try {
      result = await dispatch();
      if (POST) await auditPayroll(who, r.action, String(result.status), typeof body.month === 'string' ? body.month.slice(0,7) : '', typeof body.uid === 'string' ? body.uid.slice(0,128) : '');
    } catch (err) {
      if (POST) {
        if (!(err instanceof PayrollError) && !authErrorResponse(err) && !r.automated) {
          await recordUnexpectedPayrollFailure(who, r).catch(() => undefined);
        }
        await auditPayroll(who, r.action, err instanceof PayrollError ? String(err.status) : 'ERROR');
      }
      throw err;
    } finally { if (release) await release(); }
    if (POST) await followPayrollEvent(who, r, result, routePayroll)
      .catch(() => recordUnexpectedPayrollFailure(who, r).catch(() => undefined));
    return result;
  } catch (err: any) {
    if (err instanceof PayrollError) return fail(err.status, err.message);
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    console.error('[Payroll] error:', err);
    return fail(500, err?.message || 'Payroll request failed.');
  }
}
