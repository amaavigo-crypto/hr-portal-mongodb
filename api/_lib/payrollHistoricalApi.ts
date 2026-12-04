import { randomUUID } from 'node:crypto';
import { isIsoDate } from '../../shared/leaveEngine.js';
import { r2, sum } from '../../shared/payrollDecimal.js';
import { calculateLine, type HistoricalMovement, type LineInput } from '../../shared/payrollEngine.js';
import { db, nowIso, str } from './leaveCore.js';
import { guardFrozen } from './payrollControlsApi.js';
import { loadArchivedPayrollLine } from './payrollArchive.js';
import { applicablePolicy, blendSalarySegments, canReviewPayroll, fingerprint } from './payrollGovernance.js';
import { clean, fail, money, needManage, needMonth, needOpenMonth, needUnsettled, needView, ok, PayrollError, runOf, runPayrollTransaction, type LineDoc, type Result, type Who } from './payrollKit.js';
import { fullMonthFacts, monthlyTds } from './payrollTax.js';

interface Change {
  salary: Record<string, number>;
  salarySegmentStart?: string;
  revisionId?: string;
  attendance: { date: string; fraction: number }[];
}

const proposals = () => db().collection('payrollHistoricalCorrections');

async function loadSource(who: Who, month: string, uid: string) {
  const run = await runOf(who.cid, month);
  if (!run || run.status !== 'PAID') throw new PayrollError(409, 'Select a reconciled, paid source period.');
  return loadArchivedPayrollLine(run, uid);
}

function dateRange(line: LineDoc) {
  const unit = line.inputs.payDays / line.inputs.monthDays;
  const finalDay = line.inputs.monthDays - Math.round((line.inputs.postExitDays || 0) / unit);
  return { start: line.employee.joinDate, end: `${line.month}-${String(finalDay).padStart(2, '0')}`, unit };
}

function requireReplay(line: LineDoc) {
  const source = line.calculationSnapshot;
  if (source?.engineVersion !== 'monthly-decimal-v1' || !source.structure) throw new PayrollError(409, 'The source has no supported calculation snapshot.');
  if (source.salaryHasSegments !== false && !source.salarySegments?.length) throw new PayrollError(409, 'A segmented or unclassified salary needs segment-level historical inputs.');
  return { ...source, structure: source.structure };
}

export interface HistoricalSalaryRevision {
  effectiveFrom: string;
  amounts: Record<string, number>;
  reviewedByUid: string;
  reviewedAt: string;
}

export function historicalRevisionHash(revision: HistoricalSalaryRevision) {
  return fingerprint([revision.effectiveFrom, revision.amounts, revision.reviewedByUid, revision.reviewedAt]);
}

function correction(line: LineDoc, value: any, componentIds: Set<string>, revisionId: string): Change {
  const salary: Record<string, number> = {};
  if (value?.salary != null) {
    if (typeof value.salary !== 'object' || Array.isArray(value.salary)) throw new PayrollError(400, 'Enter salary changes by component.');
    for (const [id, amount] of Object.entries(value.salary)) {
      if (!componentIds.has(id)) throw new PayrollError(400, 'A corrected component is missing from the original policy.');
      if (amount === '' || amount == null) throw new PayrollError(400, 'Enter a corrected salary amount.');
      salary[id] = money(amount, 'Corrected salary component');
    }
  }
  const attendance: Change['attendance'] = [];
  const dates = new Set<string>();
  const original = line.calculationSnapshot?.payableByDate;
  const { start, end } = dateRange(line);
  if (value?.attendance != null) {
    if (!Array.isArray(value.attendance) || value.attendance.length > 31) throw new PayrollError(400, 'Enter at most 31 attendance corrections.');
    for (const change of value.attendance) {
      const date = change?.date;
      const fraction = change?.fraction;
      if (!original || typeof date !== 'string' || !Object.hasOwn(original, date) || date < start || date > end ||
        dates.has(date) || typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
        throw new PayrollError(400, 'Choose distinct dates within the original employment period with a payable fraction from 0 to 1.');
      }
      dates.add(date);
      attendance.push({ date, fraction });
    }
  }
  if (revisionId && Object.keys(salary).length) throw new PayrollError(400, 'Use the independently approved revision amounts for a revision replay.');
  if (!attendance.length && !Object.keys(salary).length && !revisionId) throw new PayrollError(400, 'Provide at least one historical correction.');
  const segments = line.calculationSnapshot?.salarySegments;
  const salarySegmentStart = value?.salarySegmentStart;
  if (segments && Object.keys(salary).length && !segments.some((segment) => segment.effectiveFrom === salarySegmentStart)) {
    throw new PayrollError(400, 'Select the archived effective salary segment to correct.');
  }
  return { salary, attendance, ...(revisionId ? { revisionId } : {}), ...(segments && Object.keys(salary).length ? { salarySegmentStart } : {}) };
}

async function replay(who: Who, month: string, uid: string, value: unknown) {
  const { run, line } = await loadSource(who, month, uid);
  const source = requireReplay(line);
  const settings = run.calculationRules!;
  const revisionId = str((value as { revisionId?: unknown } | null)?.revisionId, 128);
  const componentIds = new Set(settings.components.filter((component) => component.active).map((component) => component.id));
  const change = correction(line, value, componentIds, revisionId);
  let revision: HistoricalSalaryRevision | undefined;
  if (revisionId) {
    if (!/^[a-zA-Z0-9_-]+$/.test(revisionId)) throw new PayrollError(400, 'Choose an approved salary revision.');
    const doc = (await db().collection('payrollRevisions').doc(revisionId).get()).data();
    if (!doc || doc.companyId !== who.cid || doc.uid !== uid) throw new PayrollError(404, 'Salary revision not found.');
    if (!['SCHEDULED', 'APPLIED'].includes(doc.status) || !doc.reviewedByUid || !doc.reviewedAt ||
      !isIsoDate(doc.effectiveFrom) || doc.effectiveFrom > dateRange(line).end) {
      throw new PayrollError(409, 'An independently approved revision effective in this payroll is required.');
    }
    if (Object.entries(doc.amounts).some(([id, amount]) => !componentIds.has(id) && amount !== 0)) {
      throw new PayrollError(409, 'The approved revision uses components missing from the archived policy.');
    }
    revision = doc as HistoricalSalaryRevision;
  }
  const byDate = { ...source.payableByDate };
  for (const edit of change.attendance) byDate[edit.date] = edit.fraction * dateRange(line).unit;
  const baseline: LineInput = {
    settings, month, structure: { ...source.structure, amounts: source.salaryAmounts },
    payDays: line.inputs.payDays, paidDays: line.inputs.paidDays, encashDays: line.inputs.encashDays,
    historicalMovements: line.line.historicalMovements,
    esiContinued: source.esiContinued,
    adjustments: line.line.adjustments, loanRecoveries: line.line.loans, reimbursements: line.line.reimbursements,
  };
  function calculate(input: LineInput) {
    if (settings.tax.mode !== 'AUTO') return calculateLine(input);
    if (!source.taxReplay) throw new PayrollError(409, 'The archived annual tax projection inputs are missing.');
    const current = calculateLine({ ...input, tds: 0 });
    const tax = monthlyTds({
      ...source.taxReplay, settings, month, current,
      fullMonth: fullMonthFacts(settings, input.structure, month, input.payDays),
    });
    return calculateLine({ ...input, tds: tax.tds });
  }
  const original = calculate(baseline);
  const expected = line.line;
  const financial = (result: typeof original) => ({
    gross: result.gross, deductions: result.totalDeductions, net: result.net, employerCost: result.employerCost,
    tds: result.tds, statutory: result.statutory,
  });
  if (fingerprint(financial(original)) !== fingerprint(financial(expected))) {
    throw new PayrollError(409, 'The original calculation could not be reproduced.');
  }
  const paidDays = change.attendance.length ? r2(sum(Object.values(byDate))) : baseline.paidDays;
  let amounts = { ...source.salaryAmounts, ...change.salary };
  let segments = source.salarySegments?.map((segment) => segment.effectiveFrom === change.salarySegmentStart
    ? { ...segment, amounts: { ...segment.amounts, ...change.salary } }
    : segment);
  if (revision) {
    const employmentStart = [month + '-01', dateRange(line).start || month + '-01'].sort().at(-1)!;
    const effectiveFrom = revision.effectiveFrom > employmentStart ? revision.effectiveFrom : employmentStart;
    const prior = segments || [{ effectiveFrom: employmentStart, amounts: source.salaryAmounts }];
    if (prior.some((segment) => segment.effectiveFrom > effectiveFrom)) {
      throw new PayrollError(409, 'A later archived salary version overlaps this revision. Reconcile the effective dates before applying it.');
    }
    const revisedAmounts = Object.fromEntries([...componentIds].map((id) => [id, revision.amounts[id] || 0]));
    segments = [...prior.filter((segment) => segment.effectiveFrom < effectiveFrom), { effectiveFrom, amounts: revisedAmounts }];
    if (segments.length > 1 && !source.payableByDate && (settings.daysBasis !== 'CALENDAR' || paidDays !== line.inputs.monthDays)) {
      throw new PayrollError(409, 'The revision needs archived daily payable units for this period.');
    }
  }
  if (segments?.length) {
    const blended = blendSalarySegments(segments, { monthDays: line.inputs.monthDays, paidDays }, settings,
      source.payableByDate ? byDate : undefined);
    if (blended.errors.length) throw new PayrollError(409, blended.errors[0]);
    amounts = blended.amounts;
  }
  const corrected = calculate({ ...baseline, paidDays, structure: { ...baseline.structure, amounts } });
  if (corrected.blocking) throw new PayrollError(409, 'The correction produces a blocked payroll calculation. Review the source inputs.');
  const difference = (next: number, previous: number) => r2(sum([next, -previous]));
  const statutory = Object.fromEntries([...new Set([...Object.keys(original.statutory), ...Object.keys(corrected.statutory)])].map((field) => {
    const key = field as keyof typeof original.statutory;
    return [field, difference(corrected.statutory[key] || 0, original.statutory[key] || 0)];
  }));
  const report = {
    gross: difference(corrected.gross, original.gross), deductions: difference(corrected.totalDeductions, original.totalDeductions),
    net: difference(corrected.net, original.net), employerCost: difference(corrected.employerCost, original.employerCost),
    tds: difference(corrected.tds, original.tds), statutory,
  };
  const result = {
    month, uid, sourceVersionId: run.calculationVersionId, sourceHash: run.contentHash, change,
    ...(revision ? { revisionId, revisionHash: historicalRevisionHash(revision) } : {}),
    original: financial(original), corrected: financial(corrected), report,
  };
  return { ...result, hash: fingerprint(result) };
}

export async function loadQueuedHistoricalMovements(cid: string, month: string) {
  const queued = await proposals().where('companyId', '==', cid).where('postingMonth', '==', month).where('status', '==', 'QUEUED').get();
  return queued.docs.map((doc) => ({
    uid: String(doc.get('uid')),
    movement: { id: doc.id, sourceMonth: doc.get('month'), hash: doc.get('hash'), amount: doc.get('report')?.net } as HistoricalMovement,
  })).sort((a, b) => a.movement.id.localeCompare(b.movement.id));
}

/** Scheduled corrections for one person, from a month onwards. */
export async function queuedCorrectionsFor(cid: string, uid: string, fromMonth: string) {
  const queued = await proposals().where('companyId', '==', cid).where('uid', '==', uid).where('status', '==', 'QUEUED').get();
  return queued.docs.filter((doc) => String(doc.get('postingMonth')) >= fromMonth).map((doc) => ({
    postingMonth: String(doc.get('postingMonth')),
    movement: { id: doc.id, sourceMonth: doc.get('month'), hash: doc.get('hash'), amount: doc.get('report')?.net } as HistoricalMovement,
  })).sort((a, b) => a.movement.id.localeCompare(b.movement.id));
}

export async function prepareHistoricalSettlement(tx: any, cid: string, month: string, lines: LineDoc[], at: string, byUid: string) {
  const movements = lines.flatMap((line) => (line.line.historicalMovements || []).map((movement) => ({ uid: line.uid, movement })));
  if (new Set(movements.map((entry) => entry.movement.id)).size !== movements.length) throw new PayrollError(409, 'Duplicate historical correction in locked payroll.');
  const writes = await Promise.all(movements.map(async ({ uid, movement }) => {
    const ref = proposals().doc(movement.id);
    const correction = (await tx.get(ref)).data();
    if (!correction || correction.companyId !== cid || correction.uid !== uid || correction.postingMonth !== month ||
      correction.month !== movement.sourceMonth || correction.hash !== movement.hash ||
      correction.status !== 'QUEUED' || correction.report.net !== movement.amount) {
      throw new PayrollError(409, 'A historical correction no longer matches the locked payment.');
    }
    const linked = await Promise.all((correction.leaveCorrectionIds || []).map(async (id: string) => {
      const source = db().collection('leavePayrollInputs').doc(id);
      const leave = (await tx.get(source)).data();
      if (!leave || leave.companyId !== cid || leave.uid !== uid || leave.applyMonth !== month ||
        leave.historicalProposalId !== movement.id || leave.status !== 'PENDING') {
        throw new PayrollError(409, 'A linked leave correction has changed.');
      }
      return { ref: source, data: { ...leave, status: 'APPLIED', appliedAt: at } };
    }));
    return [{ ref, data: { ...correction, status: 'POSTED', postedAt: at, postedByUid: byUid } }, ...linked];
  }));
  return writes.flat();
}

async function queueHistoricalCorrection(who: Who, body: any): Promise<Result> {
  if (!(await canReviewPayroll(who))) return fail(403, 'A Finance or signatory reviewer must schedule payment.');
  const id = str(body?.id, 80);
  if (!/^[a-f0-9-]{36}$/.test(id)) return fail(400, 'Choose a reviewed historical correction.');
  const postingMonth = needMonth(body?.postingMonth);
  const target = proposals().doc(id);
  const prior = (await target.get()).data();
  if (!prior || prior.companyId !== who.cid) return fail(404, 'Historical proposal not found.');
  if (prior.hash !== body?.hash) return fail(409, 'Confirm the reviewed correction fingerprint.');
  if (prior.status === 'QUEUED' && prior.postingMonth === postingMonth) return ok({ id, status: 'QUEUED' });
  if (prior.status !== 'REVIEWED' || who.ctx.uid === prior.proposedByUid) return fail(409, 'An independently reviewed correction is required.');
  if (postingMonth <= prior.month) return fail(400, 'Select a payroll period after the source period.');
  const accountingReference = str(body?.accountingReference, 500);
  const statutoryReference = str(body?.statutoryReference, 500);
  const recoveryReference = str(body?.recoveryReference, 500);
  if (!accountingReference || !statutoryReference || (prior.report.net < 0 && !recoveryReference)) {
    return fail(400, 'Record the original-period accounting and statutory disposition, and authorization for any recovery.');
  }
  if (prior.report.net < 0 && !(await applicablePolicy(who.cid, postingMonth))) {
    return fail(409, 'A reviewed recovery policy is required in the posting period.');
  }
  const existingLeave = await db().collection('leavePayrollInputs').where('companyId', '==', who.cid)
    .where('sourceMonth', '==', prior.month).where('uid', '==', prior.uid).get();
  const coveredDates = new Set<string>(prior.change.attendance.map((entry: { date: string }) => entry.date));
  const linkedLeave = existingLeave.docs.map((doc) => ({ id: doc.id, ref: doc.ref, record: doc.data() }));
  if (linkedLeave.some(({ record }) => record.status !== 'PENDING' || record.applyMonth !== postingMonth ||
    record.historicalProposalId || !record.affectedDates?.length ||
    record.affectedDates.some((date: string) => !coveredDates.has(date)))) {
    return fail(409, 'Match every pending leave correction date and its posting month before scheduling this payment.');
  }
  await needOpenMonth(who.cid, postingMonth);
  await guardFrozen(who.cid, postingMonth);
  await needUnsettled(who.cid, prior.uid, postingMonth);
  const mapping = await db().collection('accountingMappings').doc(who.cid).get();
  if (!mapping.get('ledgers')?.historicalPayrollClearing) return fail(409, 'Configure the historical payroll clearing ledger before scheduling a correction.');
  if ((await replay(who, prior.month, prior.uid, prior.change)).hash !== prior.hash) return fail(409, 'The archived calculation no longer matches this correction.');
  await runPayrollTransaction(async (tx) => {
    const current = (await tx.get(target)).data();
    if (!current || fingerprint(current) !== fingerprint(prior)) throw new PayrollError(409, 'The correction changed before scheduling.');
    const linked = await Promise.all(linkedLeave.map(async (entry) => ({ ...entry, fresh: (await tx.get(entry.ref)).data() })));
    if (linked.some((entry) => fingerprint(entry.fresh) !== fingerprint(entry.record))) throw new PayrollError(409, 'A pending leave correction changed.');
    for (const entry of linked) tx.update(entry.ref, { historicalProposalId: id });
    tx.set(target, clean({
      ...current, postingMonth, status: 'QUEUED', accountingReference, statutoryReference, recoveryReference,
      leaveCorrectionIds: linked.map((entry) => entry.id),
      queuedByUid: who.ctx.uid, queuedAt: nowIso(),
    }));
  });
  return ok({ id, status: 'QUEUED' });
}

async function unscheduleHistoricalCorrection(who: Who, body: any): Promise<Result> {
  if (!(await canReviewPayroll(who))) return fail(403, 'A Finance or signatory reviewer must release the scheduled correction.');
  const id = str(body?.id, 80);
  if (!/^[a-f0-9-]{36}$/.test(id)) return fail(400, 'Choose a scheduled historical correction.');
  const target = proposals().doc(id);
  const prior = (await target.get()).data();
  if (!prior || prior.companyId !== who.cid) return fail(404, 'Historical proposal not found.');
  const reason = str(body?.reason, 500);
  if (prior.status !== 'QUEUED' || prior.hash !== body?.hash || !reason) return fail(409, 'Confirm the scheduled correction and enter a reason.');
  await needOpenMonth(who.cid, prior.postingMonth);
  await guardFrozen(who.cid, prior.postingMonth);
  await needUnsettled(who.cid, prior.uid, prior.postingMonth);
  if (prior.revisionId) {
    const revision = (await db().collection('payrollRevisions').doc(prior.revisionId).get()).data();
    if (revision?.companyId === who.cid && revision.status === 'APPLIED') {
      return fail(409, 'This correction is committed to an applied salary revision. Reconcile it in the assigned period.');
    }
  }
  await runPayrollTransaction(async (tx) => {
    if (fingerprint((await tx.get(target)).data()) !== fingerprint(prior)) throw new PayrollError(409, 'The correction changed.');
    const linked = await Promise.all((prior.leaveCorrectionIds || []).map(async (id: string) => {
      const ref = db().collection('leavePayrollInputs').doc(id);
      return { ref, leave: (await tx.get(ref)).data() };
    }));
    if (linked.some(({ leave }) => !leave || leave.companyId !== who.cid || leave.historicalProposalId !== id || leave.status !== 'PENDING')) {
      throw new PayrollError(409, 'A linked leave correction changed before release.');
    }
    for (const entry of linked) tx.update(entry.ref, { historicalProposalId: '' });
    tx.update(target, { status: 'REVIEWED', leaveCorrectionIds: [], releasedAt: nowIso(), releasedByUid: who.ctx.uid, releaseReason: reason });
  });
  return ok({ id, status: 'REVIEWED' });
}

export async function routeHistoricalPayroll(action: string, method: string, who: Who, body: any, query: any): Promise<Result | undefined> {
  if (!['historical-payroll', 'historical-source', 'historical-preview', 'historical-propose', 'historical-review', 'historical-post', 'historical-unschedule'].includes(action)) return;
  needView(who);
  if (action === 'historical-payroll' && method === 'GET') {
    const records = await proposals().where('companyId', '==', who.cid).where('month', '==', needMonth(query.month)).get();
    return ok({ records: records.docs.map((doc) => ({ id: doc.id, ...doc.data() })), canReview: await canReviewPayroll(who) });
  }
  if (action === 'historical-source' && method === 'GET') {
    const { run, line } = await loadSource(who, needMonth(query.month), str(query.uid, 128));
    const source = requireReplay(line);
    const revisions = await db().collection('payrollRevisions').where('companyId', '==', who.cid).where('uid', '==', line.uid)
      .where('status', '==', 'SCHEDULED').get();
    return ok({
      revisions: revisions.docs.filter((doc) => doc.get('reviewedByUid') && doc.get('effectiveFrom') <= dateRange(line).end)
        .map((doc) => ({ id: doc.id, effectiveFrom: doc.get('effectiveFrom') })),
      amounts: source.salaryAmounts, salarySegments: source.salarySegments || [], components: run.calculationRules?.components.filter((component) => component.active),
      payableByDate: source.payableByDate || {}, ...dateRange(line),
    });
  }
  if (method !== 'POST') return fail(405, 'Method not allowed.');
  if (action === 'historical-unschedule') return unscheduleHistoricalCorrection(who, body);
  if (action === 'historical-post') return queueHistoricalCorrection(who, body);
  if (action === 'historical-review') {
    if (!(await canReviewPayroll(who))) return fail(403, 'An authorized Finance or signatory reviewer is required.');
    const target = proposals().doc(str(body?.id, 80));
    const prior = (await target.get()).data();
    if (!prior || prior.companyId !== who.cid) return fail(404, 'Historical proposal not found.');
    if (prior.status !== 'PROPOSED') return fail(409, 'This proposal has already been reviewed.');
    if (prior.proposedByUid === who.ctx.uid) return fail(403, 'An independent reviewer is required.');
    const note = str(body?.note, 500);
    const status = body?.status;
    if (!note || !['REVIEWED', 'REJECTED'].includes(status) || body?.hash !== prior.hash) return fail(400, 'Confirm the preview fingerprint and provide review evidence.');
    if (status === 'REVIEWED' && (await replay(who, prior.month, prior.uid, prior.change)).hash !== prior.hash) {
      return fail(409, 'The historical calculation changed. Generate a new proposal.');
    }
    await target.update({ status, note, reviewedByUid: who.ctx.uid, reviewedAt: nowIso() });
    return ok({ id: target.id, status });
  }
  if (!['historical-preview', 'historical-propose'].includes(action)) return fail(405, 'Method not allowed.');
  needManage(who);
  const preview = await replay(who, needMonth(body?.month), str(body?.uid, 128), body?.change);
  if (action === 'historical-preview') return ok({ preview });
  const evidence = str(body?.evidence, 500);
  if (!evidence || body?.hash !== preview.hash) return fail(400, 'Review the current preview and provide source evidence.');
  const matching = await proposals().where('companyId', '==', who.cid).where('month', '==', preview.month).where('uid', '==', preview.uid).get();
  if (matching.docs.some((doc) => doc.get('status') !== 'REJECTED')) return fail(409, 'A proposal already exists for this employee and source period.');
  const id = randomUUID();
  await proposals().doc(id).set(clean({
    ...preview, companyId: who.cid, status: 'PROPOSED', evidence, proposedByUid: who.ctx.uid, proposedAt: nowIso(),
  }));
  return ok({ id, preview });
}
