/**
 * Payroll extras, reached through the same router as the rest of payroll (/api/leave/payroll-<action>):
 *   - salary revisions with arrears
 *   - reimbursements (expense claims)
 *   - full and final settlements
 *
 * Collections (closed to browsers by firestore.rules; every record carries companyId):
 *   payrollRevisions/{id}                 an effective-dated salary change: SCHEDULED > APPLIED (or CANCELLED)
 *   payrollClaims/{id}                    an expense claim: SUBMITTED > APPROVED > PAID (or REJECTED)
 *   payrollClaimFiles/{claimId}           the bill, kept apart from the claim so lists stay small
 *   payrollSettlements/{companyId__uid}   one full and final settlement per person: DRAFT > APPROVED > PAID
 */
import { hasFeature, serviceHasEnded } from './access.js';
import { historicalRevisionHash, prepareHistoricalSettlement, queuedCorrectionsFor } from './payrollHistoricalApi.js';
import { base64Bytes, ensureStorageRoom } from './usage.js';
import {
  addDays, cycleOf, daysBetween, isIsoDate, istToday, typeStartMonth,
} from '../../shared/leaveEngine.js';
import {
  calculateLine, daysInMonth, lineFacts, paidDaysFor, r2, splitCtc,
  type Adjustment, type PayrollLine, type PayrollSettings, type SalaryStructure,
} from '../../shared/payrollEngine.js';
import {
  arrearsFor, gratuityFor, noticeFor, settlementTotals, type GratuityResult, type NoticeResult, type PaidMonth, type SettlementTotals,
} from '../../shared/settlementEngine.js';
import { fyStartYear } from '../../shared/taxEngine.js';
import {
  balanceOf, db, effectiveProfile, entryData, findType, ledgerRef, loadPeople, loadProfiles, loadSettings, nowIso, personByUid,
  profileOf, str, userLedger, type Person,
} from './leaveCore.js';
import {
  PayrollError, actorName, clean, commitChunks, fail, grossOf, lineId, loadInputs, loadLines, loadLoans, loadPayrollSettings, loadStructures,
  money, needManage, needMonth, needOpenMonth, needView, ok, runOf, runPayrollTransaction, structureId, type Result, type Who,
} from './payrollKit.js';
import { createHash } from 'node:crypto';
import { claimFlags, suggestCategory, type Flag, type ScanInfo } from '../../shared/claimScan.js';
import { scanBill } from './claimQuickApi.js';
import { declarationFor, loadDeclaration, monthlyTds, paidLinesInFy, PRIOR_PAY_FIX, priorPayMissingSince, sumPaid } from './payrollTax.js';
import { recordVersion, guardFrozen } from './payrollControlsApi.js';
import { loadEsiContinuingEmployees } from './payrollEsi.js';
import { prepareRecoveryWrites } from './payrollRecoveries.js';
import { strictPayroll, canReviewPayroll, fingerprint, hasPayrollReviewers } from './payrollGovernance.js';

const isDate = (v: unknown): v is string => typeof v === 'string' && isIsoDate(v);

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

// ================================================================== salary revisions

interface RevisionDoc {
  companyId: string;
  uid: string;
  effectiveFrom: string;
  amounts: Record<string, number>;
  annualCtc: number;
  note: string;
  status: 'SCHEDULED' | 'APPLIED' | 'CANCELLED' | 'PENDING_REVIEW' | 'REJECTED';
  proposedByUid?: string;
  reviewedByUid?: string;
  reviewNote?: string;
  reviewedAt?: string;
  createdBy: string;
  createdAt: string;
  appliedAt?: string;
  appliedBy?: string;
  appliedMonth?: string;
  previousAmounts?: Record<string, number>;
  arrears?: { month: string; amount: number }[];
  arrearsTotal?: number;
}

const revisionOwner = (r: { id: string } & RevisionDoc) => r.uid;

async function loadRevisions(cid: string): Promise<(RevisionDoc & { id: string })[]> {
  const snap = await db().collection('payrollRevisions').where('companyId', '==', cid).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as RevisionDoc) }));
}

export async function dueRevisionCount(cid: string, month: string): Promise<number> {
  const all = await loadRevisions(cid);
  return all.filter((r) => ['SCHEDULED','PENDING_REVIEW'].includes(r.status) && r.effectiveFrom.slice(0, 7) <= month).length;
}

async function revisionsList(who: Who, q: any): Promise<Result> {
  needView(who);
  const uid = str(q?.uid, 128);
  const [all, people, structures, { settings }] = await Promise.all([loadRevisions(who.cid), loadPeople(who.cid), loadStructures(who.cid), loadPayrollSettings(who.cid)]);
  const items = all.filter((r) => !uid || r.uid === uid).map((r) => ({
    ...r, name: people.find((p) => p.uid === r.uid)?.name || '', empId: people.find((p) => p.uid === r.uid)?.empId || '',
    currentGross: structures.get(r.uid) ? grossOf(structures.get(r.uid)!, settings) : 0,
    newGross: grossOf({ amounts: r.amounts }, settings),
  })).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || a.name.localeCompare(b.name));
  return ok({ items, strict: await strictPayroll(who.cid), canReview: await canReviewPayroll(who) });
}

async function hasReconciledRevisionCorrection(cid: string, id: string) {
  const records = await db().collection('payrollHistoricalCorrections').where('companyId', '==', cid)
    .where('revisionId', '==', id).where('status', 'in', ['QUEUED', 'POSTED']).limit(1).get();
  return !records.empty;
}

async function saveRevision(who: Who, body: any): Promise<Result> {
  needManage(who);
  const { settings, configured } = await loadPayrollSettings(who.cid);
  if (!configured) throw new PayrollError(409, 'Set up payroll components first.');
  const uid = str(body?.uid, 128);
  const person = await personByUid(who.cid, uid);
  if (!person) return fail(404, 'Employee not found.');
  const structure = (await loadStructures(who.cid)).get(uid);
  if (!structure) throw new PayrollError(409, `${person.name} has no salary yet. Set the salary first; revisions change an existing salary.`);
  const effectiveFrom = str(body?.effectiveFrom, 10);
  const strict = await strictPayroll(who.cid);
  if (!isDate(effectiveFrom) || (!strict && effectiveFrom.slice(8, 10) !== '01')) throw new PayrollError(400, 'Choose a valid effective date. Legacy payroll requires the first of a month.');
  if (strict && !str(body?.note,300)) return fail(400,'Enter the authorization or appraisal reference.');
  let amounts = cleanAmounts(body?.amounts, settings);
  let annualCtc = body?.annualCtc !== undefined && body.annualCtc !== '' ? money(body.annualCtc, 'Annual CTC') : 0;
  if (Object.keys(amounts).length === 0) {
    if (!annualCtc) throw new PayrollError(400, 'Give the new amounts, or an annual CTC to split with the template.');
    const split = splitCtc(annualCtc, settings.ctcTemplate, settings.components);
    if (split.warnings.length) throw new PayrollError(400, split.warnings[0]);
    amounts = split.amounts;
  } else if (!annualCtc) {
    annualCtc = r2(grossOf({ amounts }, settings) * 12);
  }
  if (grossOf({ amounts }, settings) <= 0) throw new PayrollError(400, 'The new salary has no earnings.');

  const id = str(body?.id, 128);
  if (id) {
    const snap = await db().collection('payrollRevisions').doc(id).get();
    if (!snap.exists || snap.get('companyId') !== who.cid) return fail(404, 'Revision not found.');
    if (!['SCHEDULED','PENDING_REVIEW'].includes(snap.get('status'))) throw new PayrollError(409, 'Only an unapplied revision can be edited.');
    if (await hasReconciledRevisionCorrection(who.cid, id)) return fail(409, 'Reconcile the posted or queued historical correction before editing this revision.');
  }
  const ref = db().collection('payrollRevisions').doc(id || db().collection('payrollRevisions').doc().id);
  const doc: RevisionDoc = {
    companyId: who.cid, uid, effectiveFrom, amounts, annualCtc, note: str(body?.note, 300), status: strict ? 'PENDING_REVIEW' : 'SCHEDULED', proposedByUid: who.ctx.uid,
    createdBy: await actorName(who), createdAt: nowIso(),
  };
  await ref.set(doc);
  return ok({ id: ref.id });
}

/**
 * A salary revision proposed by an approved Performance increment. Never applied here: it waits for Finance or signatory
 * review (PENDING_REVIEW) when reviewers are configured or payroll is controlled; otherwise it is SCHEDULED and payroll
 * still has to apply it in Revisions before the month is finalised. Earnings are raised by `pct`; deductions are unchanged.
 * Runs once per review (fixed id). Returns why nothing was created when it cannot.
 */
export async function proposeRevisionFromIncrement(cid: string, i: { reviewId: string; uid: string; pct: number; approvedByUid: string; approvedBy: string; cycleName: string; effectiveFrom: string; promote?: boolean; newTitle?: string }): Promise<{ id: string; status: string } | { skipped: string }> {
  if (!(i.pct > 0)) return { skipped: 'No raise to apply.' };
  const { settings, configured } = await loadPayrollSettings(cid);
  if (!configured) return { skipped: 'Payroll is not set up for this company.' };
  const st = (await loadStructures(cid)).get(i.uid) as any;
  if (!st) return { skipped: 'This person has no salary in Payroll yet.' };
  const id = `${cid}__perfinc__${i.reviewId}`.replace(/[^A-Za-z0-9_-]/g, '_');
  const ref = db().collection('payrollRevisions').doc(id);
  const prev = await ref.get();
  if (prev.exists) return { id, status: String(prev.get('status')) };
  const factor = 1 + i.pct / 100;
  const earning = new Set(settings.components.filter((c) => c.kind === 'EARNING').map((c) => c.id));
  const amounts: Record<string, number> = {};
  for (const [k, v] of Object.entries(st.amounts || {})) amounts[k] = earning.has(k) ? r2(Number(v) * factor) : Number(v);
  if (grossOf({ amounts }, settings) <= 0) return { skipped: 'The current salary has no earnings.' };
  const annualCtc = r2((Number(st.annualCtc) || grossOf(st, settings) * 12) * factor);
  const review = (await strictPayroll(cid)) || (await hasPayrollReviewers(cid));
  const doc: RevisionDoc & Record<string, any> = {
    companyId: cid, uid: i.uid, effectiveFrom: i.effectiveFrom, amounts, annualCtc,
    note: `Performance increment ${i.pct}% (${i.cycleName || 'review cycle'})${i.promote ? `, promotion${i.newTitle ? ` to ${i.newTitle}` : ''}` : ''}, approved by ${i.approvedBy}. Review ${i.reviewId}.`.slice(0, 300),
    status: review ? 'PENDING_REVIEW' : 'SCHEDULED', proposedByUid: i.approvedByUid, createdBy: `Performance (${i.approvedBy})`, createdAt: nowIso(),
    source: 'PERFORMANCE', perfReviewId: i.reviewId, pct: i.pct,
  };
  await ref.set(doc);
  return { id, status: doc.status };
}

async function decideRevision(who: Who, body: any): Promise<Result> {
  needView(who);
  if (!await canReviewPayroll(who)) return fail(403,'Finance or signatory approval is required.');
  const ref=db().collection('payrollRevisions').doc(str(body?.id,128)), snap=await ref.get();
  if (!snap.exists||snap.get('companyId')!==who.cid) return fail(404,'Revision not found.');
  if (snap.get('status')!=='PENDING_REVIEW' || snap.get('proposedByUid')===who.ctx.uid || snap.get('uid')===who.ctx.uid) return fail(409,'Independent review is required.');
  const note=str(body?.note,300);
  if (!note||!['APPROVE','REJECT'].includes(body?.decision)) return fail(400,'Enter a decision and evidence reference.');
  await ref.update({status:body.decision==='APPROVE'?'SCHEDULED':'REJECTED',reviewedByUid:who.ctx.uid,reviewNote:note,reviewedAt:nowIso()});
  return ok({});
}

async function cancelRevision(who: Who, body: any): Promise<Result> {
  needManage(who);
  const ref = db().collection('payrollRevisions').doc(str(body?.id, 128));
  const snap = await ref.get();
  if (!snap.exists || snap.get('companyId') !== who.cid) return fail(404, 'Revision not found.');
  if (!['SCHEDULED','PENDING_REVIEW'].includes(snap.get('status'))) throw new PayrollError(409, 'Only an unapplied revision can be cancelled.');
  if (await hasReconciledRevisionCorrection(who.cid, ref.id)) return fail(409, 'Reconcile the posted or queued historical correction before cancelling this revision.');
  await ref.update({ status: 'CANCELLED' });
  return ok({});
}

/**
 * Makes every revision that is due by `month` live: the salary changes now, and the difference for months that
 * were already locked or paid becomes one arrears adjustment in `month`. With dryRun it only reports.
 */
async function applyRevisions(who: Who, body: any): Promise<Result> {
  needManage(who);
  const month = needMonth(body?.month);
  const dryRun = body?.dryRun === true;
  await needOpenMonth(who.cid, month);
  await guardFrozen(who.cid,month);
  const strict=await strictPayroll(who.cid);
  const [{ settings }, all, structures, people, by] = await Promise.all([
    loadPayrollSettings(who.cid), loadRevisions(who.cid), loadStructures(who.cid), loadPeople(who.cid), actorName(who),
  ]);
  const due = all.filter((r) => r.status === 'SCHEDULED' && r.effectiveFrom.slice(0, 7) <= month)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt));
  if (due.length === 0) return ok({ month, items: [], applied: false });
  if(strict && due.some(r=>!r.reviewedByUid)) return fail(409,'Re-submit legacy scheduled revisions for independent review before applying.');

  const retroactive = strict ? due.filter((revision) => revision.effectiveFrom.slice(0, 7) < month) : [];
  if (retroactive.some((revision) => due.filter((candidate) => candidate.uid === revision.uid).length > 1)) {
    return fail(409, 'Apply one backdated revision per employee at a time to avoid overlapping historical corrections.');
  }

  const earliest = due[0].effectiveFrom.slice(0, 7);
  const paidByMonth = new Map<string, Map<string, PayrollLine>>();
  const sourceRuns = new Map<string, { status: string; contentHash: string }>();
  const runSnap = await db().collection('payrollRuns').where('companyId', '==', who.cid).get();
  for (const d of runSnap.docs) {
    const m = String(d.get('month'));
    if (m >= earliest && m < month && ['DRAFT', 'APPROVED'].includes(String(d.get('status')))) {
      throw new PayrollError(409, `The ${m} payroll is still ${String(d.get('status')).toLowerCase()}. Lock or delete it first so the arrears for that month are worked out correctly.`);
    }
    if (m < earliest || m >= month || !['LOCKED', 'PAID'].includes(String(d.get('status')))) continue;
    sourceRuns.set(m, { status: d.get('status'), contentHash: d.get('contentHash') });
    const map = new Map<string, PayrollLine>();
    (await loadLines(who.cid, m)).forEach((l) => map.set(l.uid, l.line));
    paidByMonth.set(m, map);
  }

  const reconciled = new Map<string, { month: string; amount: number }[]>();
  for (const revision of retroactive) {
    if (!revision.reviewedByUid || !revision.reviewedAt) return fail(409, 'The backdated revision requires independent approval.');
    const revisionHash = historicalRevisionHash({
      effectiveFrom: revision.effectiveFrom, amounts: revision.amounts, reviewedByUid: revision.reviewedByUid, reviewedAt: revision.reviewedAt,
    });
    const [corrections, versions] = await Promise.all([
      db().collection('payrollHistoricalCorrections').where('companyId', '==', who.cid).where('uid', '==', revision.uid)
        .where('revisionHash', '==', revisionHash).get(),
      db().collection('payrollSalaryVersions').where('companyId', '==', who.cid).where('uid', '==', revision.uid).get(),
    ]);
    if (!versions.docs.length || versions.docs.some((doc) => doc.get('effectiveFrom') >= revision.effectiveFrom)) {
      return fail(409, 'Reconcile existing salary versions before applying a backdated revision.');
    }
    const periods: { month: string; amount: number }[] = [];
    for (const [period, lines] of paidByMonth) {
      if (period < revision.effectiveFrom.slice(0, 7) || !lines.has(revision.uid)) continue;
      const sourceRun = sourceRuns.get(period)!;
      const correction = corrections.docs.find((doc) => doc.get('month') === period && doc.get('change')?.revisionId === revision.id &&
        doc.get('sourceHash') === sourceRun.contentHash && ['QUEUED', 'POSTED'].includes(doc.get('status')) &&
        doc.get('postingMonth') <= month && (doc.get('status') !== 'QUEUED' || doc.get('postingMonth') === month));
      if (sourceRun.status !== 'PAID' || !correction) {
        return fail(409, `Reconcile the approved revision using the historical payroll correction for ${period} before applying it.`);
      }
      periods.push({ month: period, amount: correction.get('report').net });
    }
    reconciled.set(revision.id, periods.sort((a, b) => a.month.localeCompare(b.month)));
  }

  const items: any[] = [];
  const ops: { ref: any; data: any }[] = [];
  const uids = [...new Set(due.map(revisionOwner))];
  for (const uid of uids) {
    const mine = due.filter((r) => r.uid === uid);
    const st = structures.get(uid);
    const name = people.find((p) => p.uid === uid)?.name || uid;
    if (!st) {
      items.push({ uid, name, revisionIds: mine.map((r) => r.id), skipped: 'No salary on file.', arrearsTotal: 0, months: [] });
      continue;
    }
    const attributed = new Map<string, { month: string; amount: number }[]>();
    const monthsOut: { month: string; amount: number }[] = [];
    if (strict) {
      for (const revision of mine) {
        const matched = reconciled.get(revision.id) || [];
        attributed.set(revision.id, matched);
        monthsOut.push(...matched);
      }
    }
    for (const [m, lines] of (strict ? [] : [...paidByMonth.entries()]).sort((a, b) => a[0].localeCompare(b[0]))) {
      const line = lines.get(uid);
      if (!line) continue;
      const rev = [...mine].reverse().find((r) => r.effectiveFrom.slice(0, 7) <= m);
      if (!rev) continue;
      const paid: PaidMonth = {
        month: m, payDays: line.payDays, paidDays: line.paidDays,
        oldEarnings: Object.fromEntries(line.earnings.map((e) => [e.id, e.full])),
      };
      const res = arrearsFor(rev.amounts, settings.components, [paid]);
      if (res.months.length) {
        monthsOut.push(res.months[0]);
        attributed.set(rev.id, [...(attributed.get(rev.id) || []), res.months[0]]);
      }
    }
    const total = r2(monthsOut.reduce((n, x) => n + x.amount, 0));
    const last = mine[mine.length - 1];
    items.push({
      uid, name, revisionIds: mine.map((r) => r.id), effectiveFrom: mine[0].effectiveFrom, oldGross: grossOf(st, settings), newGross: grossOf({ amounts: last.amounts }, settings),
      arrearsTotal: total, months: monthsOut,
    });
    if (dryRun) continue;

    const now = nowIso();
    ops.push({
      ref: db().collection('payrollStructures').doc(structureId(who.cid, uid)),
      data: {
        ...st, amounts: last.amounts, annualCtc: last.annualCtc || st.annualCtc, updatedAt: now, updatedBy: by, updatedByUid: who.ctx.uid,
        history: [{ at: st.updatedAt, by: st.updatedBy, amounts: st.amounts, annualCtc: st.annualCtc }, ...(st.history || [])].slice(0, 20),
      },
    });
    for (const r of mine) {
      if (strict) {
        const versions = db().collection('payrollSalaryVersions');
        const first = (await versions.where('companyId', '==', who.cid).where('uid', '==', uid).get()).empty;
        ops.push({
          ref: versions.doc(`${structureId(who.cid, uid)}__revision__${r.id}`),
          data: { companyId: who.cid, uid, effectiveFrom: first ? '2000-01-01' : r.effectiveFrom,
            amounts: r.amounts, annualCtc: r.annualCtc, source: 'REVISION', revisionId: r.id, by, note: r.note, at: now },
        });
      } else {
        await recordVersion(who.cid, uid, { effectiveFrom: r.effectiveFrom, amounts: r.amounts, annualCtc: r.annualCtc, source: 'REVISION', by, note: r.note });
      }
      const rows = attributed.get(r.id) || [];
      ops.push({
        ref: db().collection('payrollRevisions').doc(r.id),
        data: clean({
          ...(({ id, ...rest }) => { void id; return rest; })(r), status: 'APPLIED', appliedAt: now, appliedBy: by, appliedMonth: month,
          previousAmounts: st.amounts, arrears: rows, arrearsTotal: r2(rows.reduce((n, x) => n + x.amount, 0)),
        }),
      });
    }
    if (!strict && total !== 0) {
      const first = monthsOut[0].month;
      const lastM = monthsOut[monthsOut.length - 1].month;
      ops.push({
        ref: db().collection('payrollAdjustments').doc(),
        data: {
          companyId: who.cid, uid, month, kind: total > 0 ? 'EARNING' : 'DEDUCTION', label: `Arrears (salary revision ${first}${first === lastM ? '' : ` to ${lastM}`})`,
          amount: Math.abs(total), note: 'Worked out automatically. PF, ESIC and professional tax are not recalculated on arrears.', by, createdAt: now, source: 'REVISION',
        },
      });
    }
  }
  if (!dryRun && strict) {
    if (ops.length > 400) return fail(409, 'Apply fewer salary revisions in one operation.');
    await runPayrollTransaction(async (tx) => { for (const operation of ops) tx.set(operation.ref, clean(operation.data)); });
  } else if (!dryRun) await commitChunks(ops);
  return ok({ month, items, applied: !dryRun });
}

// ================================================================== reimbursements

interface ClaimDoc {
  companyId: string;
  uid: string;
  category: string;
  description: string;
  amount: number;
  expenseDate: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'PAID';
  approvedAmount: number;
  decisionNote: string;
  decidedBy: string;
  decidedAt: string;
  paidMonth: string;
  hasBill: boolean;
  billName: string;
  createdAt: string;
  /** Photos kept for this claim (the pictures themselves live in payrollClaimFiles). A bill is the receipt; proof is anything else the approver may want to see. */
  files?: ClaimFile[];
  /** What the AI read off the bill, kept so the approver can compare it with what was claimed. */
  scan?: ScanInfo | null;
  /** Things for the approver to look at (duplicate, amount not matching the bill). Never blocks the claim. */
  flags?: Flag[];
  billHash?: string;
  vendor?: string;
}
interface ClaimFile { id: string; kind: 'BILL' | 'PROOF'; name: string; type: string; takenAt: string }

const BILL_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_BILL_CHARS = 700_000; // base64 text; about 500 KB of file, which keeps the document under the 1 MB limit

export async function loadApprovedClaims(cid: string): Promise<(ClaimDoc & { id: string })[]> {
  const snap = await db().collection('payrollClaims').where('companyId', '==', cid).where('status', '==', 'APPROVED').get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as ClaimDoc) }));
}

async function reportsOf(cid: string, uid: string): Promise<Set<string>> {
  const profiles = await loadProfiles(cid);
  return new Set([...profiles.values()].filter((p) => p.managerUid === uid).map((p) => p.uid));
}

/** True when this person manages someone (so they get the claims approval list). */
export async function isLineManager(cid: string, uid: string): Promise<boolean> {
  return (await reportsOf(cid, uid)).size > 0;
}

/** What the browser gets for a claim. The file hash is never sent; flags and the bill reading go to approvers only. */
const claimView = (c: ClaimDoc & { id: string }, name = '', forApprover = false) => {
  const { billHash, flags, scan, ...rest } = c;
  void billHash;
  return { ...rest, name, ...(forApprover ? { flags: flags || [], scan: scan || null } : {}) };
};

const MAX_FILES = 6;
const fileDocId = (claimId: string, fileId: string) => `${claimId}__${fileId}`;
const hashOf = (data: string) => createHash('sha256').update(data).digest('hex').slice(0, 32);

async function myClaims(who: Who): Promise<Result> {
  const snap = await db().collection('payrollClaims').where('companyId', '==', who.cid).where('uid', '==', who.ctx.uid).get();
  const { settings } = await loadPayrollSettings(who.cid);
  const all = snap.docs.map((d) => claimView({ id: d.id, ...(d.data() as ClaimDoc) })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok({
    items: all.filter((c) => c.status !== 'DRAFT'), drafts: all.filter((c) => c.status === 'DRAFT'),
    categories: settings.claims.categories, billRequiredAbove: settings.claims.billRequiredAbove,
  });
}

function cleanFile(f: any): { kind: 'BILL' | 'PROOF'; name: string; type: string; data: string; takenAt: string } {
  const type = String(f?.type || '');
  if (!BILL_TYPES.includes(type)) throw new PayrollError(400, 'Photos must be JPG, PNG or WebP (a bill can also be a PDF).');
  const kind = f?.kind === 'PROOF' ? 'PROOF' : 'BILL';
  if (kind === 'PROOF' && type === 'application/pdf') throw new PayrollError(400, 'A proof must be a photo.');
  if (typeof f?.data !== 'string' || !f.data) throw new PayrollError(400, 'One of the photos is empty.');
  if (f.data.length > MAX_BILL_CHARS) throw new PayrollError(400, 'A photo is too large. Take it again or use a smaller one.');
  const taken = typeof f?.takenAt === 'string' && !Number.isNaN(Date.parse(f.takenAt)) ? new Date(f.takenAt).toISOString() : nowIso();
  return { kind, name: str(f?.name, 100) || (kind === 'BILL' ? 'bill' : 'proof'), type, data: f.data, takenAt: taken };
}

async function loadMyDraft(who: Who, id: string) {
  const ref = db().collection('payrollClaims').doc(str(id, 128));
  const snap = await ref.get();
  if (!snap.exists || snap.get('companyId') !== who.cid || snap.get('uid') !== who.ctx.uid || snap.get('status') !== 'DRAFT') throw new PayrollError(404, 'This draft was not found. It may have been sent already.');
  return { ref, doc: snap.data() as ClaimDoc };
}

/** Creates a draft claim or adds photos to one. Anything typed so far is kept too. Nothing is sent to an approver. */
async function saveDraft(who: Who, body: any): Promise<Result> {
  const incoming: any[] = Array.isArray(body?.files) ? body.files : [];
  const keep = (v: unknown, max: number) => str(v, max);
  let ref; let doc: ClaimDoc;
  if (body?.id) ({ ref, doc } = await loadMyDraft(who, body.id));
  else {
    ref = db().collection('payrollClaims').doc();
    doc = {
      companyId: who.cid, uid: who.ctx.uid, category: '', description: '', amount: 0, expenseDate: '', status: 'DRAFT', approvedAmount: 0, decisionNote: '',
      decidedBy: '', decidedAt: '', paidMonth: '', hasBill: false, billName: '', createdAt: nowIso(), files: [],
    };
  }
  const files = [...(doc.files || [])];
  if (files.length + incoming.length > MAX_FILES) throw new PayrollError(400, `A claim can have up to ${MAX_FILES} photos.`);
  const writes: { id: string; data: any }[] = [];
  for (const raw of incoming) {
    const f = cleanFile(raw);
    const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    files.push({ id, kind: f.kind, name: f.name, type: f.type, takenAt: f.takenAt });
    writes.push({ id, data: { companyId: who.cid, uid: who.ctx.uid, claimId: ref.id, kind: f.kind, name: f.name, type: f.type, data: f.data } });
    if (f.kind === 'BILL' && !doc.billHash) doc.billHash = hashOf(f.data);
  }
  await ensureStorageRoom(who.cid, writes.reduce((n, w) => n + base64Bytes(w.data.data), 0));
  for (const w of writes) await db().collection('payrollClaimFiles').doc(fileDocId(ref.id, w.id)).set(w.data);
  const bill = files.find((f) => f.kind === 'BILL');
  const next: ClaimDoc = {
    ...doc, files, hasBill: !!bill, billName: bill ? bill.name : '',
    ...(body?.category !== undefined ? { category: keep(body.category, 60) } : {}),
    ...(body?.description !== undefined ? { description: keep(body.description, 300) } : {}),
    ...(body?.expenseDate !== undefined ? { expenseDate: isDate(body.expenseDate) ? body.expenseDate : '' } : {}),
    ...(body?.amount !== undefined ? { amount: Math.max(0, Math.min(1_000_000, Number(body.amount) || 0)) } : {}),
  };
  await ref.set(next);
  return ok({ draft: claimView({ id: ref.id, ...next }) });
}

async function removeDraftFile(who: Who, body: any): Promise<Result> {
  const { ref, doc } = await loadMyDraft(who, body?.id);
  const fileId = str(body?.fileId, 60);
  const files = (doc.files || []).filter((f) => f.id !== fileId);
  if (files.length === (doc.files || []).length) return fail(404, 'That photo was not found.');
  await db().collection('payrollClaimFiles').doc(fileDocId(ref.id, fileId)).delete();
  const bill = files.find((f) => f.kind === 'BILL');
  const next: ClaimDoc = { ...doc, files, hasBill: !!bill, billName: bill ? bill.name : '', billHash: bill ? doc.billHash || '' : '', scan: bill ? doc.scan ?? null : null };
  await ref.set(next);
  return ok({ draft: claimView({ id: ref.id, ...next }) });
}

/** Reads the bill photo of a draft so the form can be filled in. Never blocks: when AI is off or cannot read it, the person types the details. */
async function scanDraft(who: Who, body: any): Promise<Result> {
  const { ref, doc } = await loadMyDraft(who, body?.id);
  const bill = (doc.files || []).find((f) => f.kind === 'BILL');
  if (!bill) return fail(400, 'Add a photo of the bill first.');
  const { settings } = await loadPayrollSettings(who.cid);
  const cats = settings.claims.categories;
  const file = await db().collection('payrollClaimFiles').doc(fileDocId(ref.id, bill.id)).get();
  if (!file.exists) return fail(404, 'The bill photo is missing. Add it again.');
  const r = await scanBill(who.cid, who.ctx.uid, { type: String(file.get('type')), data: String(file.get('data')), name: bill.name }, cats, istToday());
  if (r.notABill) return ok({ scanned: false, notABill: true });
  if (!r.scan) return ok({ scanned: false, off: !!r.off, note: r.off ? '' : 'The bill could not be read. Please type the details.' });
  // This company's earlier claims show which category a shop usually belongs to.
  const past = await db().collection('payrollClaims').where('companyId', '==', who.cid).get();
  const history = past.docs.map((d) => d.data() as ClaimDoc).filter((c) => c.status !== 'DRAFT' && c.status !== 'REJECTED' && c.vendor).map((c) => ({ vendor: c.vendor!, category: c.category }));
  const sug = suggestCategory(r.scan.vendor, cats, history);
  const category = sug.reason === 'HISTORY' ? sug.category : r.scan.category || sug.category;
  await ref.set({ ...doc, scan: r.scan, vendor: r.scan.vendor });
  return ok({ scanned: true, scan: r.scan, category, categoryReason: sug.reason === 'HISTORY' ? 'HISTORY' : r.scan.category ? 'AI' : sug.reason });
}

async function submitClaim(who: Who, body: any): Promise<Result> {
  const { settings } = await loadPayrollSettings(who.cid);
  const category = str(body?.category, 60);
  if (!settings.claims.categories.includes(category)) return fail(400, 'Choose a claim category.');
  const amount = money(body?.amount, 'Amount');
  if (amount <= 0) return fail(400, 'Enter the amount you spent.');
  if (amount > 1_000_000) return fail(400, 'Claims above 10,00,000 need to be raised with HR directly.');
  const expenseDate = str(body?.expenseDate, 10);
  if (!isDate(expenseDate)) return fail(400, 'Enter the date of the expense.');
  if (expenseDate > istToday()) return fail(400, 'The expense date cannot be in the future.');
  if (expenseDate < addDays(istToday(), -366)) return fail(400, 'Claims older than a year cannot be raised.');
  const description = str(body?.description, 300);
  if (!description) return fail(400, 'Say what the expense was for.');

  // A claim either comes from a draft (photos already uploaded) or, as before, from one bill sent in the same request.
  let ref; let base: ClaimDoc | null = null;
  if (body?.draftId) ({ ref, doc: base } = await loadMyDraft(who, body.draftId));
  else ref = db().collection('payrollClaims').doc();
  let files: ClaimFile[] = base?.files ? [...base.files] : [];
  let billHash = base?.billHash || '';
  const bill = body?.bill;
  if (!base) {
    if (bill) {
      const f = cleanFile({ ...bill, kind: 'BILL' });
      const id = 'f0';
      files = [{ id, kind: 'BILL', name: f.name, type: f.type, takenAt: f.takenAt }];
      billHash = hashOf(f.data);
      await ensureStorageRoom(who.cid, base64Bytes(f.data));
      await db().collection('payrollClaimFiles').doc(fileDocId(ref.id, id)).set({ companyId: who.cid, uid: who.ctx.uid, claimId: ref.id, kind: 'BILL', name: f.name, type: f.type, data: f.data });
    }
  }
  const hasBill = files.some((f) => f.kind === 'BILL');
  if (!hasBill && amount > settings.claims.billRequiredAbove) return fail(400, `Attach the bill for claims above ${settings.claims.billRequiredAbove}.`);

  const scan = base?.scan || null;
  const all = await db().collection('payrollClaims').where('companyId', '==', who.cid).get();
  const others = all.docs.map((d) => ({ id: d.id, ...(d.data() as ClaimDoc) }));
  const flags = claimFlags({ id: ref.id, uid: who.ctx.uid, amount, expenseDate, billHash, vendor: scan?.vendor }, scan, others);
  const billMeta = files.find((f) => f.kind === 'BILL');
  const doc: ClaimDoc = {
    companyId: who.cid, uid: who.ctx.uid, category, description, amount, expenseDate, status: 'SUBMITTED', approvedAmount: 0, decisionNote: '',
    decidedBy: '', decidedAt: '', paidMonth: '', hasBill, billName: billMeta ? billMeta.name : '', createdAt: nowIso(),
    files, scan, flags, billHash, vendor: scan?.vendor || '',
  };
  await ref.set(doc);
  return ok({ id: ref.id });
}

async function withdrawClaim(who: Who, body: any): Promise<Result> {
  const ref = db().collection('payrollClaims').doc(str(body?.id, 128));
  const snap = await ref.get();
  if (!snap.exists || snap.get('companyId') !== who.cid || snap.get('uid') !== who.ctx.uid) return fail(404, 'Claim not found.');
  if (snap.get('status') !== 'SUBMITTED' && snap.get('status') !== 'DRAFT') throw new PayrollError(409, 'Only a claim that is still waiting can be withdrawn.');
  await ref.delete();
  for (const f of ((snap.get('files') as ClaimFile[]) || [])) await db().collection('payrollClaimFiles').doc(fileDocId(ref.id, f.id)).delete();
  if (snap.get('hasBill')) await db().collection('payrollClaimFiles').doc(ref.id).delete().catch(() => undefined); // claims made before photos had their own records
  return ok({});
}

async function claimsList(who: Who, q: any): Promise<Result> {
  const reports = await reportsOf(who.cid, who.ctx.uid);
  if (!who.canView && reports.size === 0) throw new PayrollError(403, 'You do not have access to claims.');
  const status = str(q?.status, 20);
  const snap = await db().collection('payrollClaims').where('companyId', '==', who.cid).get();
  const people = await loadPeople(who.cid);
  const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as ClaimDoc) }))
    .filter((c) => c.status !== 'DRAFT' && (who.canView ? true : reports.has(c.uid)) && (!status || c.status === status))
    .map((c) => claimView(c, people.find((p) => p.uid === c.uid)?.name || '', true))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok({ items, scope: who.canView ? 'ALL' : 'REPORTS' });
}

async function decideClaim(who: Who, body: any): Promise<Result> {
  const ref = db().collection('payrollClaims').doc(str(body?.id, 128));
  const snap = await ref.get();
  if (!snap.exists || snap.get('companyId') !== who.cid) return fail(404, 'Claim not found.');
  const c = snap.data() as ClaimDoc;
  if (c.uid === who.ctx.uid) throw new PayrollError(403, 'Someone else has to decide on your own claim.');
  const reports = await reportsOf(who.cid, who.ctx.uid);
  if (!who.canManage && !reports.has(c.uid)) throw new PayrollError(403, 'You can only decide on claims from your own team.');
  if (c.status !== 'SUBMITTED') throw new PayrollError(409, `This claim is already ${c.status.toLowerCase()}.`);
  const note = str(body?.note, 300);
  const by = await actorName(who);
  if (body?.decision === 'REJECT') {
    if (!note) return fail(400, 'Say why the claim is rejected.');
    await ref.update({ status: 'REJECTED', decisionNote: note, decidedBy: by, decidedAt: nowIso() });
    return ok({});
  }
  const approved = body?.approvedAmount !== undefined && body.approvedAmount !== '' ? money(body.approvedAmount, 'Approved amount') : c.amount;
  if (approved <= 0 || approved > c.amount) return fail(400, 'The approved amount must be above zero and no more than the claim.');
  if (approved < c.amount && !note) return fail(400, 'Say why only part of the claim is approved.');
  await ref.update({ status: 'APPROVED', approvedAmount: approved, decisionNote: note, decidedBy: by, decidedAt: nowIso() });
  return ok({});
}

async function claimBill(who: Who, q: any): Promise<Result> {
  const id = str(q?.id, 128);
  const claim = await db().collection('payrollClaims').doc(id).get();
  if (!claim.exists || claim.get('companyId') !== who.cid) return fail(404, 'Claim not found.');
  const owner = claim.get('uid') === who.ctx.uid;
  if (!owner && !who.canView && !(await reportsOf(who.cid, who.ctx.uid)).has(String(claim.get('uid')))) throw new PayrollError(403, 'You cannot open this bill.');
  // A photo of the claim (fileId), or the bill: the first bill photo, or the single file kept by older claims.
  const files = (claim.get('files') as ClaimFile[]) || [];
  const wanted = str(q?.fileId, 60);
  const meta = wanted ? files.find((f) => f.id === wanted) : files.find((f) => f.kind === 'BILL');
  const file = await db().collection('payrollClaimFiles').doc(meta ? fileDocId(id, meta.id) : id).get();
  if (!file.exists) return fail(404, 'No bill was attached.');
  return ok({ name: file.get('name'), type: file.get('type'), data: file.get('data') });
}

// ================================================================== full and final settlement

type SettlementReason = 'RESIGNATION' | 'TERMINATION' | 'RETIREMENT' | 'DEATH' | 'OTHER';
const REASONS: SettlementReason[] = ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'DEATH', 'OTHER'];

interface SettlementInput {
  reason: SettlementReason;
  lastWorkingDay: string;
  resignationDate: string;
  noticeRequiredDays: number | null;
  noticeServedDays: number | null;
  recoverNotice: boolean;
  encashDays: number | null;
  encashTypeId: string;
  forceGratuity: boolean;
  extras: Adjustment[];
}

interface SettlementCalc {
  line: PayrollLine;
  gratuity: GratuityResult;
  notice: NoticeResult;
  overpaid: { amount: number; months: { month: string; amount: number }[] };
  totals: SettlementTotals;
  inputs: { payDays: number; paidDays: number; lopDays: number; postExitDays: number; salaryAlreadyPaid: boolean; encashLedgerExtra: number; adjustmentIds?: string[]; corrections?: { id: string; postingMonth: string }[] };
  tax: { regime: string; annualTax: number; taxDeductedSoFar: number; priorPayMissing?: boolean } | null;
  warnings: string[];
  joinDate: string;
}

export interface SettlementDoc {
  companyId: string;
  uid: string;
  status: 'DRAFT' | 'APPROVED' | 'PAID';
  employee: { name: string; empId: string; department: string; title: string; pan: string; bankName: string; bankAccountMasked: string; ifsc: string };
  input: SettlementInput;
  calc: SettlementCalc;
  events: { at: string; by: string; action: string; note: string }[];
  createdAt: string;
  paidOn?: string;
  paidRef?: string;
  companySnapshot?: PayrollSettings['company'];
  provisionalExitEvent?: string;
  approvedByUid?: string;
  approvedHash?: string;
  paymentEvidence?: { amount: number; direction?: 'PAID' | 'RECEIVED'; reference: string; evidence: string; reconciledByUid: string; reconciledAt: string };
}

const settlementId = (cid: string, uid: string) => `${cid}__${uid}`;

/** Historical corrections that a full and final settlement already carries. */
export async function settledHistoricalIds(cid: string): Promise<Set<string>> {
  const snap = await db().collection('payrollSettlements').where('companyId', '==', cid).get();
  return new Set(snap.docs.map((d) => d.data() as SettlementDoc).filter((x) => !x.provisionalExitEvent)
    .flatMap((x) => (x.calc?.line?.historicalMovements || []).map((m) => m.id)));
}

export async function settledMap(cid: string): Promise<Map<string, string>> {
  const snap = await db().collection('payrollSettlements').where('companyId', '==', cid).get();
  const m = new Map<string, string>();
  snap.docs.forEach((d) => { const x = d.data() as SettlementDoc; if (!x.provisionalExitEvent) m.set(x.uid, x.input.lastWorkingDay.slice(0, 7)); });
  return m;
}

function parseSettlementInput(raw: any, settings: PayrollSettings): SettlementInput {
  const lastWorkingDay = str(raw?.lastWorkingDay, 10);
  if (!isDate(lastWorkingDay)) throw new PayrollError(400, 'Enter the last working day.');
  const resignationDate = str(raw?.resignationDate, 10);
  if (resignationDate && !isDate(resignationDate)) throw new PayrollError(400, 'The resignation date is not a valid date.');
  const optNum = (v: unknown, label: string, max: number) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new PayrollError(400, `${label} must be between 0 and ${max}.`);
    return r2(n);
  };
  const extras: Adjustment[] = (Array.isArray(raw?.extras) ? raw.extras : []).slice(0, 20).map((e: any) => {
    const label = str(e?.label, 80);
    const amount = money(e?.amount, 'Extra amount');
    if (!label || amount <= 0) throw new PayrollError(400, 'Each extra item needs a label and an amount above zero.');
    return { kind: e?.kind === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING', label, amount } as Adjustment;
  });
  void settings;
  return {
    reason: REASONS.includes(raw?.reason) ? raw.reason : 'RESIGNATION', lastWorkingDay, resignationDate,
    noticeRequiredDays: optNum(raw?.noticeRequiredDays, 'Notice period', 365), noticeServedDays: optNum(raw?.noticeServedDays, 'Notice served', 365),
    recoverNotice: raw?.recoverNotice === true, encashDays: optNum(raw?.encashDays, 'Leave days to pay out', 400),
    encashTypeId: str(raw?.encashTypeId, 40), forceGratuity: raw?.forceGratuity === true, extras,
  };
}

/** True when that month's locked or paid run already includes this person. */
async function paidInRun(cid: string, month: string, uid: string): Promise<boolean> {
  const run = await runOf(cid, month);
  return !!run && ['LOCKED', 'PAID'].includes(run.status) && (await db().collection('payrollRunLines').doc(lineId(cid, month, uid)).get()).exists;
}

/**
 * One-off earnings and deductions that no salary run will ever pay once this person is settled: those for the final month
 * or later whose run has not locked their pay. A settled person is left out of those runs, so the settlement pays them.
 */
async function unpaidAdjustments(cid: string, uid: string, lwdMonth: string, controlled: boolean) {
  const snap = await db().collection('payrollAdjustments').where('companyId', '==', cid).where('uid', '==', uid).get();
  const open: { id: string; month: string; kind: Adjustment['kind']; label: string; amount: number; approvalStatus?: string; reviewedByUid?: string }[] = [];
  for (const doc of snap.docs) {
    const a = { ...(doc.data() as any), id: doc.id };
    if (String(a.month) < lwdMonth || a.approvalStatus === 'REJECTED') continue;
    if (await paidInRun(cid, a.month, uid)) continue;
    open.push(a);
  }
  if (controlled && open.some((a) => a.approvalStatus !== 'APPROVED' || !a.reviewedByUid)) {
    throw new PayrollError(409, 'Review the pending earnings and deductions for this person before the settlement.');
  }
  return open.sort((a, b) => a.month.localeCompare(b.month) || a.id.localeCompare(b.id));
}

async function computeSettlement(cid: string, person: Person, structure: SalaryStructure & { pan?: string }, input: SettlementInput, settings: PayrollSettings): Promise<SettlementCalc> {
  const warnings: string[] = [];
  const uid = person.uid;
  const lwd = input.lastWorkingDay;
  const lwdMonth = lwd.slice(0, 7);
  const profile = await profileOf(cid, uid);
  const joinDate = profile?.joinDate && isDate(profile.joinDate) ? profile.joinDate : '';
  if (joinDate && lwd < joinDate) throw new PayrollError(400, 'The last working day is before the joining date.');
  if (!joinDate) warnings.push('No joining date is recorded, so gratuity cannot be worked out. Set it in Leave & attendance.');
  if (lwd > addDays(istToday(), 120)) throw new PayrollError(400, 'The last working day is too far in the future.');

  const controlled=await strictPayroll(cid);
  const { rows } = await loadInputs(cid, lwdMonth, settings, {}, [uid], controlled, {[uid]:lwd});
  const row = rows.find((r) => r.uid === uid);
  if (!row) throw new PayrollError(404, 'Could not find this person in the payroll inputs.');

  const run = await runOf(cid, lwdMonth);
  const lineSnap = run ? await db().collection('payrollRunLines').doc(lineId(cid, lwdMonth, uid)).get() : null;
  const inRun = !!(lineSnap && lineSnap.exists);
  if (run && run.status === 'APPROVED' && inRun) throw new PayrollError(409, `The ${lwdMonth} payroll is approved and includes this person. Reopen it first so it can leave them out.`);
  const alreadyPaid = !!(run && ['LOCKED', 'PAID'].includes(run.status) && inRun);
  if (alreadyPaid) warnings.push(`The ${lwdMonth} payroll was already locked with this person's salary, so the final month's salary is not paid again here.`);
  if (run && run.status === 'DRAFT' && inRun) warnings.push(`The ${lwdMonth} draft payroll includes this person. They will be left out of it the next time it is calculated.`);

  const d = parseInt(lwd.slice(8, 10), 10);
  const postExit = row.payDays === 30 ? Math.max(0, 30 - Math.min(30, d)) : Math.max(0, row.monthDays - d);
  const lop = r2(row.lopDays + postExit);
  if(controlled&&!alreadyPaid&&(row.attendanceErrors?.length||row.incompleteDays))throw new PayrollError(409,'Resolve final-period attendance: '+(row.attendanceErrors||[]).join('; '));
  const paidDays = alreadyPaid ? 0 : controlled ? row.paidDays : paidDaysFor(row.payDays, lop, row.preJoinDays);
  const encash = input.encashDays ?? (alreadyPaid ? 0 : row.encashDays);
  const encashLedgerExtra = Math.max(0, r2(encash - (alreadyPaid ? 0 : row.encashDays)));
  const oneOffs = await unpaidAdjustments(cid, uid, lwdMonth, controlled);
  if (oneOffs.length) warnings.push(`Includes ${oneOffs.length} one-off earning(s) or deduction(s) entered for payroll: ${oneOffs.map((a) => `${a.label} (${a.month})`).join(', ')}. Do not add them again as other items.`);

  const loanList = (await loadLoans(cid)).filter((l) => l.uid === uid && l.active && l.balance > 0 && (!controlled || l.approvalStatus === 'APPROVED'));
  const loanRecoveries = loanList.map((l) => ({ id: l.id, label: l.label, amount: r2(l.balance) }));
  const claims = (await loadApprovedClaims(cid)).filter((c) => c.uid === uid);
  const reimbursements = claims.map((c) => ({ id: c.id, label: `${c.category}: ${c.description}`.slice(0, 80), amount: c.approvedAmount }));

  // salary paid for months after the last working day has to be taken back
  const runSnap = await db().collection('payrollRuns').where('companyId', '==', cid).get();
  const overMonths: { month: string; amount: number }[] = [];
  for (const rd of runSnap.docs) {
    const m = String(rd.get('month'));
    if (m <= lwdMonth || !['LOCKED', 'PAID'].includes(String(rd.get('status')))) continue;
    const ls = await db().collection('payrollRunLines').doc(lineId(cid, m, uid)).get();
    if (!ls.exists) continue;
    const l = (ls.data() as any).line as PayrollLine;
    const amt = r2(l.net - (l.reimbursementTotal || 0));
    if (amt > 0) overMonths.push({ month: m, amount: amt });
  }
  overMonths.sort((a, b) => a.month.localeCompare(b.month));
  const overpaid = { amount: r2(overMonths.reduce((n, x) => n + x.amount, 0)), months: overMonths };
  if (overpaid.amount > 0) warnings.push(`Salary of ${overpaid.amount} was paid for months after the last working day and is recovered here.`);

  // scheduled corrections the person's salary runs will no longer reach
  const corrections: Awaited<ReturnType<typeof queuedCorrectionsFor>> = [];
  for (const c of await queuedCorrectionsFor(cid, uid, lwdMonth)) {
    if (!(await paidInRun(cid, c.postingMonth, uid))) corrections.push(c);
  }
  if (corrections.length) warnings.push(`Includes ${corrections.length} scheduled historical correction(s): ${corrections.map((c) => `${c.movement.sourceMonth} (${c.movement.amount})`).join(', ')}.`);

  const base = {
    ...(corrections.length ? { historicalMovements: corrections.map((c) => c.movement) } : {}),
    settings, structure: { ...structure, gender: ((row.gender as SalaryStructure['gender']) || structure.gender || '') as SalaryStructure['gender'] }, month: lwdMonth,
    paidDays, payDays: row.payDays, encashDays: encash, adjustments: [...input.extras, ...oneOffs.map((a): Adjustment => ({ kind: a.kind, label: a.label, amount: a.amount }))], loanRecoveries, reimbursements,
    esiContinued: (await loadEsiContinuingEmployees(cid, lwdMonth, settings)).has(uid),
  };
  let line = calculateLine(base);
  let tax: SettlementCalc['tax'] = null;
  if (settings.tax.mode === 'AUTO') {
    const fy = fyStartYear(lwdMonth);
    const [paidMap, declDoc] = await Promise.all([paidLinesInFy(cid, fy, lwdMonth), loadDeclaration(cid, uid, fy)]);
    const decl = declarationFor(settings, declDoc);
    const zero = { gross: 0, basic: 0, hra: 0, epf: 0, pt: 0 };
    const r = monthlyTds({ settings, decl, month: lwdMonth, paid: sumPaid(paidMap.get(uid), settings.components), current: line, fullMonth: zero, monthsAfter: 0 });
    line = calculateLine({ ...base, tds: r.tds });
    const since = priorPayMissingSince(lwdMonth, paidMap, joinDate, declDoc);
    if (since) warnings.push(`Income tax may be under-deducted: payroll here starts at ${since}, and this person's pay since April is not recorded. ${PRIOR_PAY_FIX.replace('Then calculate again.', 'Then save this settlement again.')}`);
    tax = { regime: r.regime, annualTax: r.annualTax, taxDeductedSoFar: r.taxDeductedSoFar, ...(since ? { priorPayMissing: true } : {}) };
  }
  if (line.wageFloorFailed) throw new PayrollError(409, 'Resolve the applicable wage floor before settling this employee.');
  // the settlement works out its own net (it may be negative), so the monthly shortfall warning does not apply
  line.warnings = line.warnings.filter((w) => !w.startsWith('Deductions exceed pay'));
  line.blocking = false;

  const wageIds = settings.components.filter((c) => c.kind === 'EARNING' && c.active && (c.pfWage || c.isBasic)).map((c) => c.id);
  const lastWage = r2(wageIds.reduce((n, id) => n + (structure.amounts[id] || 0), 0));
  const gratuity = gratuityFor({ settings: settings.gratuity, joinDate, lastDay: lwd, lastWage, forceEligible: input.forceGratuity || input.reason === 'DEATH' });

  const noNotice = input.reason === 'DEATH' || input.reason === 'RETIREMENT';
  const required = noNotice ? 0 : input.noticeRequiredDays ?? settings.defaultNoticeDays;
  const served = input.noticeServedDays ?? (input.resignationDate ? Math.max(0, daysBetween(input.resignationDate, lwd)) : required);
  const notice = noticeFor({ requiredDays: required, servedDays: served, monthlyGross: grossOf(structure, settings), recover: input.recoverNotice });
  if (notice.shortfallDays > 0 && !input.recoverNotice) warnings.push(`Notice is short by ${notice.shortfallDays} day(s) and no recovery is being taken.`);

  const totals = settlementTotals(line, gratuity.amount, notice.recovery, overpaid.amount);
  if (totals.recoverable > 0) warnings.push(`The employee owes ${totals.recoverable} after this settlement. It is shown as recoverable, not paid out.`);
  if (loanRecoveries.length) warnings.push('Outstanding loans are recovered in full from this settlement.');
  return {
    line, gratuity, notice, overpaid, totals, tax, warnings, joinDate,
    inputs: { payDays: row.payDays, paidDays, lopDays: lop, postExitDays: postExit, salaryAlreadyPaid: alreadyPaid, encashLedgerExtra, ...(oneOffs.length ? { adjustmentIds: oneOffs.map((a) => a.id) } : {}),
      ...(corrections.length ? { corrections: corrections.map((c) => ({ id: c.movement.id, postingMonth: c.postingMonth })) } : {}),
    },
  };
}

async function loadSettlement(cid: string, uid: string): Promise<SettlementDoc | null> {
  const snap = await db().collection('payrollSettlements').doc(settlementId(cid, uid)).get();
  return snap.exists ? (snap.data() as SettlementDoc) : null;
}

function employeeBlock(person: Person, st: SalaryStructure & { pan?: string; bankName?: string; bankAccount?: string; ifsc?: string }): SettlementDoc['employee'] {
  const acct = st.bankAccount || '';
  return {
    name: person.name, empId: person.empId, department: person.department, title: person.title, pan: st.pan || '', bankName: st.bankName || '',
    bankAccountMasked: acct.length <= 4 ? acct : `${'X'.repeat(acct.length - 4)}${acct.slice(-4)}`, ifsc: st.ifsc || '',
  };
}

function exitSettlementInputs(exit: { lastWorkingDay: string; resignationDate: string; reason: string; noticeRequiredDays: number; noticeServedDays: number; clearance?: { status: string; dues: number; label: string }[] }) {
  return {
    lastWorkingDay: exit.lastWorkingDay, resignationDate: exit.resignationDate,
    reason: ({ END_OF_CONTRACT: 'OTHER', ABSCONDING: 'TERMINATION' } as Record<string, string>)[exit.reason] || exit.reason,
    noticeRequiredDays: exit.noticeRequiredDays, noticeServedDays: exit.noticeServedDays,
    extras: (exit.clearance || []).filter((item) => item.status === 'DUES' && item.dues > 0)
      .map((item) => ({ kind: 'DEDUCTION', label: `No-dues: ${item.label.slice(0, 60)}`, amount: item.dues })),
  };
}

/** Called by the authorized Lifecycle approval path after its source transaction commits. */
export async function draftPayrollForApprovedExit(cid: string, uid: string, actorUid: string) {
  if (!(await hasFeature(cid, 'payroll')) || await serviceHasEnded(cid) || !(await strictPayroll(cid))) return;
  const exitRef = db().collection('lifecycleExits').doc(settlementId(cid, uid));
  const target = db().collection('payrollSettlements').doc(settlementId(cid, uid));
  const exit = (await exitRef.get()).data();
  if (!exit || exit.companyId !== cid || exit.uid !== uid || exit.status !== 'APPROVED' || !isDate(exit.lastWorkingDay)) return;
  const inputSeed = exitSettlementInputs(exit as Parameters<typeof exitSettlementInputs>[0]);
  const eventId = fingerprint([uid, exit.createdAt, inputSeed]);
  const workflow = 'PAY-WF-017';
  const month = exit.lastWorkingDay.slice(0, 7);
  const receipt = db().collection('payrollWorkflowReceipts').doc(fingerprint([cid, workflow, eventId]));
  if ((await receipt.get()).exists) return;
  let draft: SettlementDoc | undefined;
  try {
    const [{ settings, configured }, person, structures] = await Promise.all([
      loadPayrollSettings(cid), personByUid(cid, uid), loadStructures(cid),
    ]);
    const structure = structures.get(uid);
    if (configured && person && structure && inputSeed.extras.length <= 20) {
      const input = parseSettlementInput(inputSeed, settings);
      const calc = await computeSettlement(cid, person, structure, input, settings);
      const at = nowIso();
      draft = {
        companyId: cid, uid, status: 'DRAFT', employee: employeeBlock(person, structure), input, calc,
        provisionalExitEvent: eventId, createdAt: at,
        events: [{ at, by: 'Payroll automation', action: 'CREATED', note: 'Prepared from an approved exit for payroll review' }],
      };
    }
  } catch {
    // The source approval is already committed. The payroll operator owns reconciliation.
  }
  await runPayrollTransaction(async (tx) => {
    const [source, current, recorded] = await Promise.all([tx.get(exitRef), tx.get(target), tx.get(receipt)]);
    if (recorded.exists || !source.exists || fingerprint(source.data()) !== fingerprint(exit)) return;
    const existing = current.data() as SettlementDoc | undefined;
    if (existing && !existing.provisionalExitEvent) return;
    const at = nowIso();
    if (draft) tx.set(target, clean(draft));
    tx.set(receipt, {
      companyId: cid, month, workflow, eventId, requestHash: eventId, actorUid, createdAt: at, completedAt: at,
      status: draft ? 'COMPLETED' : 'REVIEW_REQUIRED',
      result: ok({ outcome: { draftPrepared: !!draft } }),
    });
  });
}

async function settlementsList(who: Who): Promise<Result> {
  needView(who);
  const [snap, exits, people] = await Promise.all([
    db().collection('payrollSettlements').where('companyId', '==', who.cid).get(),
    db().collection('lifecycleExits').where('companyId', '==', who.cid).where('status', 'in', ['APPROVED', 'COMPLETED']).get(),
    loadPeople(who.cid),
  ]);
  const activeExits = new Set(exits.docs.map((exit) => exit.get('uid')));
  const items = snap.docs.map((d) => d.data() as SettlementDoc)
    .filter((entry) => !entry.provisionalExitEvent || activeExits.has(entry.uid)).map((s) => ({
    uid: s.uid, name: s.employee.name, empId: s.employee.empId, status: s.status, reason: s.input.reason, lastWorkingDay: s.input.lastWorkingDay,
    net: s.calc.totals.net, payable: s.calc.totals.payable, recoverable: s.calc.totals.recoverable, paidOn: s.paidOn || '',
  })).sort((a, b) => b.lastWorkingDay.localeCompare(a.lastWorkingDay));
  const settled = new Set(items.map((item) => item.uid));
  const byUid = new Map(people.map((person) => [person.uid, person]));
  const pendingExits = exits.docs.flatMap((exit) => {
    const uid = exit.get('uid');
    const person = byUid.get(uid);
    const lastWorkingDay = exit.get('lastWorkingDay');
    if (settled.has(uid) || !person || !isIsoDate(lastWorkingDay)) return [];
    return [{ uid, name: person.name, empId: person.empId, lastWorkingDay }];
  }).sort((a, b) => a.lastWorkingDay.localeCompare(b.lastWorkingDay) || a.name.localeCompare(b.name));
  return ok({ items, pendingExits });
}

async function leaveBalances(cid: string, uid: string, lwd: string) {
  const { settings: ls, configured } = await loadSettings(cid);
  if (!configured) return [];
  const ledger = await userLedger(cid, uid);
  return ls.types.filter((t) => t.active && !t.isLop && t.paid)
    .map((t) => ({ typeId: t.id, name: t.name, balance: balanceOf(ledger, t.id, cycleOf(lwd, typeStartMonth(t, ls)).key) }))
    .filter((b) => b.balance > 0);
}

async function settlementOf(who: Who, q: any): Promise<Result> {
  const uid = str(q?.uid, 128) || who.ctx.uid;
  const own = uid === who.ctx.uid;
  if (!own) needView(who);
  const doc = await loadSettlement(who.cid, uid);
  if (own && !who.canView && (!doc || doc.status !== 'PAID')) return ok({ settlement: null, defaults: null });
  const { settings } = await loadPayrollSettings(who.cid);
  const person = await personByUid(who.cid, uid);
  if (!person) return fail(404, 'Employee not found.');
  const profile = await profileOf(who.cid, uid);
  const lwd = doc?.input.lastWorkingDay || istToday();
  const balances = who.canView ? await leaveBalances(who.cid, uid, lwd) : [];
  // an accepted exit in People carries the dates and the no-dues recoveries into the settlement
  let exitHint: any = null;
  if (who.canView) {
    const es = await db().collection('lifecycleExits').doc(`${who.cid}__${uid}`).get();
    const ex: any = es.exists ? es.data() : null;
    if (ex && ex.companyId === who.cid && ['APPROVED', 'COMPLETED'].includes(ex.status)) {
      exitHint = exitSettlementInputs(ex);
    }
  }
  const canReconcile = who.canView && (await strictPayroll(who.cid)
    ? doc?.approvedByUid !== who.ctx.uid && await canReviewPayroll(who)
    : who.canManage);
  const statement = doc && !who.canView ? { ...doc, paymentEvidence: undefined, approvedByUid: undefined, approvedHash: undefined } : doc;
  return ok({
    settlement: statement, canReconcile, company: doc?.companySnapshot || settings.company,
    exitHint, defaults: { name: person.name, joinDate: profile?.joinDate || '', noticeDays: settings.defaultNoticeDays, leaveBalances: balances, hasStructure: (await loadStructures(who.cid)).has(uid) },
  });
}

async function saveSettlement(who: Who, body: any): Promise<Result> {
  needManage(who);
  const { settings, configured } = await loadPayrollSettings(who.cid);
  if (!configured) throw new PayrollError(409, 'Set up payroll components first.');
  const uid = str(body?.uid, 128);
  const person = await personByUid(who.cid, uid);
  if (!person) return fail(404, 'Employee not found.');
  const structure = (await loadStructures(who.cid)).get(uid);
  if (!structure) throw new PayrollError(409, `${person.name} has no salary on file, so a settlement cannot be worked out.`);
  const prev = await loadSettlement(who.cid, uid);
  if (prev && prev.status !== 'DRAFT') throw new PayrollError(409, prev.status === 'PAID' ? 'This settlement has been paid and cannot change.' : 'Reopen the settlement before changing it.');
  const exitRef = db().collection('lifecycleExits').doc(settlementId(who.cid, uid));
  const source = prev?.provisionalExitEvent ? (await exitRef.get()).data() : undefined;
  if (prev?.provisionalExitEvent) {
    const exit = source;
    if (!exit || exit.companyId !== who.cid || !['APPROVED', 'COMPLETED'].includes(exit.status) ||
      exit.lastWorkingDay !== body?.lastWorkingDay || exit.resignationDate !== body?.resignationDate) {
      return fail(409, 'Confirm the dates against the approved exit before saving the proposed settlement.');
    }
  }
  const input = parseSettlementInput(body, settings);
  const calc = await computeSettlement(who.cid, person, structure, input, settings);
  const by = await actorName(who);
  const now = nowIso();
  const doc: SettlementDoc = {
    companyId: who.cid, uid, status: 'DRAFT', employee: employeeBlock(person, structure), input, calc,
    events: [...(prev?.events || []), { at: now, by, action: prev ? 'RECALCULATED' : 'CREATED', note: `net ${calc.totals.net}` }].slice(-50),
    createdAt: prev?.createdAt || now,
  };
  const target = db().collection('payrollSettlements').doc(settlementId(who.cid, uid));
  if (source && prev?.provisionalExitEvent) {
    return runPayrollTransaction(async (tx) => {
      const latest = await tx.get(exitRef);
      const current = await tx.get(target);
      if (!latest.exists || fingerprint(latest.data()) !== fingerprint(source) ||
        current.get('provisionalExitEvent') !== prev.provisionalExitEvent) {
        return fail(409, 'The approved exit or the provisional settlement changed. Refresh the draft before saving.');
      }
      tx.set(target, clean(doc));
      return ok({ settlement: doc });
    });
  }
  await target.set(clean(doc));
  return ok({ settlement: doc });
}

async function changeStatus(who: Who, uid: string, from: SettlementDoc['status'][], patch: Partial<SettlementDoc>, action: string, note = ''): Promise<SettlementDoc> {
  const doc = await loadSettlement(who.cid, uid);
  if (!doc) throw new PayrollError(404, 'No settlement for this person.');
  if (!from.includes(doc.status)) throw new PayrollError(409, `This settlement is ${doc.status.toLowerCase()}.`);
  const next: SettlementDoc = { ...doc, ...patch, events: [...doc.events, { at: nowIso(), by: await actorName(who), action, note }].slice(-50) };
  await db().collection('payrollSettlements').doc(settlementId(who.cid, uid)).set(clean(next));
  return next;
}

async function approveSettlement(who: Who, body: any): Promise<Result> {
  needManage(who);
  const uid = str(body?.uid, 128);
  const doc = await loadSettlement(who.cid, uid);
  if (!doc) throw new PayrollError(404, 'No settlement for this person.');
  if (doc.provisionalExitEvent) return fail(409, 'Review the approved exit details and save the draft before approval.');
  if (doc.status !== 'DRAFT') throw new PayrollError(409, `This settlement is already ${doc.status.toLowerCase()}.`);
  if (body?.expectedNet === undefined || !Number.isFinite(Number(body.expectedNet))) throw new PayrollError(400, 'Send the net amount you reviewed.');
  const { settings } = await loadPayrollSettings(who.cid);
  const person = await personByUid(who.cid, uid);
  const structure = (await loadStructures(who.cid)).get(uid);
  if (!person || !structure) throw new PayrollError(409, 'The salary or employee record is missing.');
  const calc = await computeSettlement(who.cid, person, structure, doc.input, settings);
  if (calc.totals.net !== r2(Number(body.expectedNet)) || fingerprint(calc) !== fingerprint(doc.calc)) {
    await db().collection('payrollSettlements').doc(settlementId(who.cid, uid)).set(clean({ ...doc, calc }));
    throw new PayrollError(409, `The figures changed since you last looked (net is now ${calc.totals.net}). Review the settlement again.`);
  }
  if (calc.tax?.priorPayMissing && await strictPayroll(who.cid)) throw new PayrollError(409, `Pay since April is not recorded, so income tax cannot be finalised. ${PRIOR_PAY_FIX.replace('Then calculate again.', 'Then save the settlement again.')}`);
  const next = await changeStatus(who, uid, ['DRAFT'], { status: 'APPROVED', calc, approvedByUid: who.ctx.uid, approvedHash: fingerprint(calc) }, 'APPROVED');
  return ok({ settlement: next });
}

async function reopenSettlement(who: Who, body: any): Promise<Result> {
  needManage(who);
  return ok({ settlement: await changeStatus(who, str(body?.uid, 128), ['APPROVED'], { status: 'DRAFT' }, 'REOPENED') });
}

async function deleteSettlement(who: Who, body: any): Promise<Result> {
  needManage(who);
  const uid = str(body?.uid, 128);
  const doc = await loadSettlement(who.cid, uid);
  if (!doc) return ok({});
  if (doc.status === 'PAID') throw new PayrollError(409, 'A paid settlement cannot be deleted.');
  await db().collection('payrollSettlements').doc(settlementId(who.cid, uid)).delete();
  return ok({});
}

async function paySettlement(who: Who, body: any): Promise<Result> {
  const strict = await strictPayroll(who.cid);
  if (strict) {
    needView(who);
    if (!(await canReviewPayroll(who))) return fail(403, 'Finance or signatory reconciliation is required.');
  } else {
    needManage(who);
  }
  const uid = str(body?.uid, 128);
  const doc = await loadSettlement(who.cid, uid);
  if (!doc || doc.status !== 'APPROVED') return fail(409, 'Approve the settlement before reconciling payment.');
  if (strict && (!doc.approvedByUid || !doc.approvedHash)) return fail(409, 'Reopen and approve this settlement to capture its calculation fingerprint.');
  if (strict && doc.approvedByUid === who.ctx.uid) return fail(403, 'An independent reviewer must reconcile settlement payment.');
  if (doc.approvedHash && doc.approvedHash !== fingerprint(doc.calc)) return fail(409, 'The settlement no longer matches its approval.');
  const paidOn = body?.paidOn;
  if (typeof paidOn !== 'string' || !isDate(paidOn) || paidOn > istToday()) return fail(400, 'Enter an actual payment or reconciliation date.');
  if (body?.amount === undefined || body.amount === '' || body.amount === null) return fail(400, 'Enter the reconciled amount.');
  const amount = money(body.amount, 'Reconciled amount');
  // A negative net is money the employee owes: reconcile what was received back from them, as a positive figure.
  const direction = doc.calc.totals.net < 0 ? 'RECEIVED' as const : 'PAID' as const;
  if (amount !== Math.abs(doc.calc.totals.net)) return fail(409, 'Reconciled amount differs from approved settlement.');
  const reference = str(body?.ref, 80);
  const evidence = str(body?.evidence, 500);
  if (!evidence || (amount > 0 && !reference)) return fail(400, 'Provide reconciliation evidence and the bank or receipt reference for any money moved.');

  if (reference) {
    const matches = await db().collection('payrollSettlements').where('companyId', '==', who.cid).where('paidRef', '==', reference).get();
    if (!matches.empty) return fail(409, 'The payment reference is already used by a settlement.');
  }
  // A prepared monthly payment can already include the employee or reserve their claims and loans.
  const lockedRuns = await db().collection('payrollRuns').where('companyId', '==', who.cid).where('status', '==', 'LOCKED').get();
  for (const run of lockedRuns.docs) {
    const line = await db().collection('payrollRunLines').doc(lineId(who.cid, String(run.get('month')), uid)).get();
    if (line.exists) return fail(409, 'Reconcile the locked monthly payroll for this employee first.');
  }

  const { settings: { company } } = await loadPayrollSettings(who.cid);
  const by = await actorName(who);
  const now = nowIso();
  const extra = doc.calc.inputs.encashLedgerExtra;
  let encashment: { ref: any; data: any } | undefined;
  if (extra > 0 && doc.input.encashTypeId) {
    const { settings, configured } = await loadSettings(who.cid);
    const type = configured ? findType(settings, doc.input.encashTypeId) : undefined;
    if (!type) return fail(409, 'The approved leave encashment type is no longer available.');
    encashment = {
      ref: ledgerRef(db().collection('leaveLedger').doc().id),
      data: entryData({
        companyId: who.cid, uid, typeId: type.id, cycle: cycleOf(doc.input.lastWorkingDay, typeStartMonth(type, settings)).key,
        delta: -extra, kind: 'ENCASH', date: doc.input.lastWorkingDay, note: 'Full and final settlement', by,
      }),
    };
  }

  const ref = db().collection('payrollSettlements').doc(settlementId(who.cid, uid));
  return runPayrollTransaction(async (tx: any) => {
    const current = (await tx.get(ref)).data() as SettlementDoc | undefined;
    if (!current || current.companyId !== who.cid || current.status !== 'APPROVED' || fingerprint(current) !== fingerprint(doc)) {
      return fail(409, 'The approved settlement changed. Refresh and reconcile again.');
    }
    const writes = await prepareRecoveryWrites(tx, who.cid, 'FNF', [{ uid, line: doc.calc.line }], [], now);
    // mark the corrections this settlement paid as posted, month by month
    for (const month of new Set((doc.calc.inputs.corrections || []).map((c) => c.postingMonth))) {
      const ids = new Set(doc.calc.inputs.corrections!.filter((c) => c.postingMonth === month).map((c) => c.id));
      const historicalMovements = (doc.calc.line.historicalMovements || []).filter((m) => ids.has(m.id));
      writes.push(...await prepareHistoricalSettlement(tx, who.cid, month, [{ uid, line: { ...doc.calc.line, historicalMovements } }] as any, now, who.ctx.uid));
    }
    if (encashment) writes.push(encashment);
    const next: SettlementDoc = {
      ...current, status: 'PAID', paidOn, paidRef: reference, companySnapshot: company,
      paymentEvidence: { amount, direction, reference, evidence, reconciledByUid: who.ctx.uid, reconciledAt: now },
      events: [...current.events, { at: now, by, action: 'PAID', note: `Reconciled on ${paidOn}` }].slice(-50),
    };
    for (const write of writes) tx.set(write.ref, clean(write.data));
    tx.set(ref, clean(next));
    return ok({ settlement: next });
  });
}

// ================================================================== router

export async function routeExtras(action: string, method: string, who: Who, body: any, q: Record<string, any>): Promise<Result | null> {
  const GET = method === 'GET';
  const POST = method === 'POST';
  const wrong = fail(405, 'Method not allowed.');
  switch (action) {
    case 'revisions': return GET ? revisionsList(who, q) : wrong;
    case 'save-revision': return POST ? saveRevision(who, body) : wrong;
    case 'decide-revision': return POST ? decideRevision(who, body) : wrong;
    case 'cancel-revision': return POST ? cancelRevision(who, body) : wrong;
    case 'apply-revisions': return POST ? applyRevisions(who, body) : wrong;
    case 'my-claims': return GET ? myClaims(who) : wrong;
    case 'submit-claim': return POST ? submitClaim(who, body) : wrong;
    case 'withdraw-claim': return POST ? withdrawClaim(who, body) : wrong;
    case 'claims': return GET ? claimsList(who, q) : wrong;
    case 'decide-claim': return POST ? decideClaim(who, body) : wrong;
    case 'claim-bill': return GET ? claimBill(who, q) : wrong;
    case 'claim-file': return GET ? claimBill(who, q) : wrong;
    case 'claim-draft-save': return POST ? saveDraft(who, body) : wrong;
    case 'claim-draft-scan': return POST ? scanDraft(who, body) : wrong;
    case 'claim-draft-remove-file': return POST ? removeDraftFile(who, body) : wrong;
    case 'settlements': return GET ? settlementsList(who) : wrong;
    case 'settlement': return GET ? settlementOf(who, q) : wrong;
    case 'save-settlement': return POST ? saveSettlement(who, body) : wrong;
    case 'approve-settlement': return POST ? approveSettlement(who, body) : wrong;
    case 'reopen-settlement': return POST ? reopenSettlement(who, body) : wrong;
    case 'pay-settlement': return POST ? paySettlement(who, body) : wrong;
    case 'delete-settlement': return POST ? deleteSettlement(who, body) : wrong;
    default: return null;
  }
}

void daysInMonth;
void lineFacts;
void effectiveProfile;
